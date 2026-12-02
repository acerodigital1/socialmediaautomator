"use client";

import { useRef, useState } from "react";
import type { TechPost } from "@/lib/contracts/tech";
import { preparePhoto, validatePhoto } from "@/lib/tech/image";
import type { TechClient } from "./tech-app";

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!res.ok) throw new Error(json?.error?.message ?? "Something went wrong. Try again.");
  return json as T;
}

/**
 * Fix a post the approver sent back: retake/replace the photo, correct the service or city, add
 * a note. Bottom sheet on phones, centred dialog on larger screens.
 */
export function FixSheet({
  post,
  client,
  onClose,
  onDone,
}: {
  post: TechPost;
  client: TechClient;
  onClose: () => void;
  onDone: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [service, setService] = useState(post.service_label);
  const [city, setCity] = useState(post.city);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const changed = !!file || service !== post.service_label || city !== post.city || note.trim().length > 0;

  function pick(f: File | undefined) {
    if (!f) return;
    const problem = validatePhoto(f);
    if (problem) return setError(problem);
    setError(null);
    setFile(f);
    if (preview) URL.revokeObjectURL(preview);
    setPreview(URL.createObjectURL(f));
  }

  async function submit() {
    setError(null);
    try {
      let photo_path: string | undefined;
      if (file) {
        setBusy("Preparing the photo…");
        const prepared = await preparePhoto(file);
        setBusy("Uploading the photo…");
        const signed = await postJson<{ path: string; signedUrl: string }>("/api/tech/upload-url", {
          content_type: prepared.contentType,
          bytes: prepared.blob.size,
        });
        const put = await fetch(signed.signedUrl, {
          method: "PUT",
          headers: { "Content-Type": prepared.contentType, "x-upsert": "false" },
          body: prepared.blob,
        });
        if (!put.ok) throw new Error("The photo didn't upload. Check your connection and try again.");
        photo_path = signed.path;
      }
      setBusy("Sending the fix…");
      await postJson(`/api/tech/posts/${post.id}/fix`, {
        ...(photo_path ? { photo_path } : {}),
        ...(service !== post.service_label ? { service_label: service } : {}),
        ...(city !== post.city ? { city } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="fix-title"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92dvh] w-full max-w-lg space-y-4 overflow-y-auto rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl"
      >
        <div>
          <h2 id="fix-title" className="text-lg font-bold">
            Fix this post
          </h2>
          <p className="text-sm text-neutral-600">
            {post.service_label} in {post.city}
          </p>
        </div>

        {post.fix_note && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-amber-900">The office asked</p>
            <p className="mt-0.5 text-amber-950">“{post.fix_note}”</p>
          </div>
        )}

        <section className="space-y-2">
          <h3 className="font-semibold">New photo</h3>
          <div className="flex items-center gap-3">
            <div className="h-24 w-20 shrink-0 overflow-hidden rounded-lg bg-neutral-100">
              {preview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview} alt="New photo" className="h-full w-full object-cover" />
              ) : post.design_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={post.design_url}
                  alt="Current design"
                  className="h-full w-full object-cover opacity-70"
                />
              ) : null}
            </div>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="min-h-11 rounded-xl border-2 border-neutral-300 px-4 font-semibold hover:border-neutral-500"
              >
                {file ? "Choose a different photo" : "Take or choose a photo"}
              </button>
              <p className="text-xs text-neutral-500">
                {file ? file.name : "Optional. Keep the old photo if it's fine."}
              </p>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept="image/*,.heic,.heif"
              aria-label="New photo"
              className="hidden"
              onChange={(e) => pick(e.target.files?.[0])}
            />
          </div>
        </section>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="font-semibold">Service</span>
            <select
              value={service}
              onChange={(e) => setService(e.target.value)}
              className="block h-12 w-full rounded-xl border-2 border-neutral-300 bg-white px-3"
            >
              {!client.services.some((s) => s.label === post.service_label) && (
                <option value={post.service_label}>{post.service_label}</option>
              )}
              {client.services.map((s) => (
                <option key={s.label} value={s.label}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-semibold">City</span>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="block h-12 w-full rounded-xl border-2 border-neutral-300 bg-white px-3"
            >
              {!client.cities.includes(post.city) && <option value={post.city}>{post.city}</option>}
              {client.cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="block space-y-1">
          <span className="font-semibold">
            Note to the office <span className="font-normal text-neutral-500">(optional)</span>
          </span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            maxLength={1000}
            placeholder="e.g. Retook it after cleanup"
            className="block w-full rounded-xl border-2 border-neutral-300 p-3 text-base"
          />
        </label>

        {error && (
          <p role="alert" className="text-sm text-red-800">
            {error}
          </p>
        )}

        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={!!busy}
            className="h-12 flex-1 rounded-xl border-2 border-neutral-300 font-bold disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!changed || !!busy}
            className="h-12 flex-[2] rounded-xl font-bold text-white disabled:opacity-50"
            style={{ backgroundColor: client.brandPrimary }}
          >
            {busy ?? "Send the fix"}
          </button>
        </div>
      </div>
    </div>
  );
}

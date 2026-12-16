"use client";

import { useEffect, useRef, useState } from "react";
import type { TechPost } from "@/lib/contracts/tech";
import { DESIGN_JPEG_QUALITY, preparePhoto, validatePhoto } from "@/lib/tech/image";
import { timeAgo } from "@/lib/time";
import type { TechClient } from "./tech-app";

const STATUS_TEXT: Record<TechPost["status"], string> = {
  queued: "Waiting to be designed.",
  generating: "Being designed. Check back in a minute.",
  pending_approval: "Waiting for the office to approve it.",
  needs_fix: "The office asked you to fix this post.",
  publishing: "Approved. Going out on Facebook and Instagram.",
  posted: "Posted on Facebook and Instagram.",
  scrapped: "Not used.",
  failed: "There was a problem. The office has been told.",
};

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
 * One upload as the approver sees it: the design, caption and hashtags (read-only). When the
 * office sends it back (needs_fix) it becomes editable: a new photo (same layout) and/or the
 * caption, with the office's note on top. Bottom sheet on phones, dialog on larger screens.
 */
export function PostSheet({
  post,
  client,
  onClose,
  onFixed,
}: {
  post: TechPost;
  client: TechClient;
  onClose: () => void;
  onFixed: () => void;
}) {
  const editable = post.status === "needs_fix";
  const own = post.source === "own";
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [caption, setCaption] = useState(post.caption ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const captionChanged = caption.trim() !== (post.caption ?? "").trim() && caption.trim().length > 0;
  const changed = !!file || captionChanged || note.trim().length > 0;

  function pick(f: File | undefined) {
    if (!f) return;
    const problem = validatePhoto(f);
    if (problem) return setError(problem);
    setError(null);
    setFile(f);
    setPreview(URL.createObjectURL(f));
  }

  async function submit() {
    setError(null);
    try {
      let photo_path: string | undefined;
      if (file) {
        setBusy("Preparing the photo…");
        const prepared = await preparePhoto(file, own ? { quality: DESIGN_JPEG_QUALITY } : {});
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
      setBusy(file ? "Making the new design…" : "Sending…");
      await postJson(`/api/tech/posts/${post.id}/fix`, {
        ...(photo_path ? { photo_path } : {}),
        ...(captionChanged ? { caption: caption.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      onFixed();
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
        aria-labelledby="post-sheet-title"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[94dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-neutral-100 bg-white px-4 py-3">
          <div className="min-w-0">
            <h2 id="post-sheet-title" className="truncate text-lg font-bold">
              {editable ? "Fix this post" : "Your post"}
            </h2>
            <p className="truncate text-sm text-neutral-600">
              {post.service_label} · {post.city} · {timeAgo(post.created_at)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={!!busy}
            aria-label="Close"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-neutral-300 text-lg font-bold"
          >
            ✕
          </button>
        </div>

        <div className="space-y-4 p-4">
          {editable && post.fix_note && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-900">The office asked</p>
              <p className="mt-0.5 text-amber-950">“{post.fix_note}”</p>
            </div>
          )}

          <div className="relative mx-auto aspect-[4/5] w-full overflow-hidden rounded-xl bg-neutral-100">
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={preview}
                alt="Your new photo"
                className="absolute inset-0 h-full w-full object-cover"
              />
            ) : post.design_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={post.design_url}
                alt={`Design for ${post.service_label} in ${post.city}`}
                className="absolute inset-0 h-full w-full object-contain"
              />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-neutral-600">
                The design isn&apos;t ready yet.
              </div>
            )}
            {preview && (
              <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2.5 py-1 text-xs font-semibold text-white">
                {own ? "New design: posted as it is" : "New photo: goes into the same design"}
              </span>
            )}
          </div>

          {editable && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                disabled={!!busy}
                className="min-h-11 rounded-xl border-2 border-neutral-300 px-4 font-semibold hover:border-neutral-500"
              >
                {file
                  ? own
                    ? "Choose a different design"
                    : "Choose a different photo"
                  : own
                    ? "Replace the design"
                    : "Replace the photo"}
              </button>
              {file && (
                <button
                  type="button"
                  onClick={() => {
                    setFile(null);
                    setPreview(null);
                  }}
                  className="min-h-11 font-medium underline underline-offset-4"
                >
                  Keep the old photo
                </button>
              )}
              <input
                ref={inputRef}
                type="file"
                accept="image/*,.heic,.heif"
                aria-label="New photo"
                className="hidden"
                onChange={(e) => pick(e.target.files?.[0])}
              />
            </div>
          )}

          {editable ? (
            <label className="block space-y-1">
              <span className="font-semibold">Caption</span>
              <textarea
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                rows={6}
                maxLength={2200}
                className="block w-full rounded-xl border-2 border-neutral-300 p-3 text-base"
              />
            </label>
          ) : (
            post.caption && (
              <p className="whitespace-pre-line leading-relaxed text-neutral-900">{post.caption}</p>
            )
          )}
          {post.hashtags && <p className="text-sm text-blue-800">{post.hashtags}</p>}

          {editable ? (
            <>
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
              <p className="text-xs text-neutral-500">
                {own
                  ? "You can replace your design and change the caption. The hashtags stay the same."
                  : "The layout and hashtags stay the same. You can change the photo and the caption."}
              </p>
              {error && (
                <p role="alert" className="text-sm text-red-800">
                  {error}
                </p>
              )}
              <button
                type="button"
                onClick={() => void submit()}
                disabled={!changed || !!busy}
                className="h-12 w-full rounded-xl font-bold text-white disabled:opacity-50"
                style={{ backgroundColor: client.brandPrimary }}
              >
                {busy ?? "Send back to the office"}
              </button>
            </>
          ) : (
            <p className="rounded-lg bg-neutral-50 p-3 text-sm text-neutral-700">
              {post.status === "publishing" && post.scheduled_for
                ? "Approved. Scheduled to go out soon (one post a day)."
                : STATUS_TEXT[post.status]}{" "}
              Only the office can change it.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

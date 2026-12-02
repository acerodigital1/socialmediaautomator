"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { MAX_FILES, preparePhoto, validatePhoto, type PreparedPhoto } from "@/lib/tech/image";
import { getUploadQueue, type QueueSnapshot } from "@/lib/tech/queue";
import { NotificationCard } from "@/components/pwa/notification-card";
import { MyUploads } from "./my-uploads";
import { SendQueue } from "./send-queue";
import type { TechClient } from "./tech-app";

type Picked = {
  id: string;
  file: File;
  previewUrl: string | null;
  state: "preparing" | "ready" | "error";
  prepared?: PreparedPhoto;
  error?: string;
};

const lastCityKey = (slug: string) => `acero:last-city:${slug}`;
const EMPTY: QueueSnapshot = { items: [], progress: {}, online: true, authExpired: false, lastSent: 0 };

/** Capability check (§8.1: by capability, not user agent): a touch device with a camera. */
function useCanCapture(): boolean {
  const [can, setCan] = useState(false);
  useEffect(() => {
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    if (!coarse || !navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => setCan(devices.some((d) => d.kind === "videoinput")))
      .catch(() => setCan(false));
  }, []);
  return can;
}

export function TechHome({
  client,
  techName,
  onAuthExpired,
}: {
  client: TechClient;
  techName: string;
  onAuthExpired: () => void;
}) {
  const queue = getUploadQueue(client.slug);
  const snapshot = useSyncExternalStore(queue.subscribe, queue.getSnapshot, () => EMPTY);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [service, setService] = useState<string>("");
  const [city, setCity] = useState<string>("");
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const canCapture = useCanCapture();
  const galleryRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const pickedRef = useRef<Picked[]>([]);
  pickedRef.current = picked;

  useEffect(() => {
    void queue.start();
  }, [queue]);

  useEffect(() => {
    const last = localStorage.getItem(lastCityKey(client.slug));

    if (last && client.cities.includes(last)) setCity(last);
  }, [client.slug, client.cities]);

  useEffect(() => {
    if (snapshot.authExpired) onAuthExpired();
  }, [snapshot.authExpired, onAuthExpired]);

  // Free preview memory when leaving the page.
  useEffect(
    () => () => pickedRef.current.forEach((p) => p.previewUrl && URL.revokeObjectURL(p.previewUrl)),
    [],
  );

  const addFiles = useCallback((files: File[]) => {
    if (files.length === 0) return;
    setNotice(null);
    const room = MAX_FILES - pickedRef.current.length;
    if (room <= 0) {
      setNotice({ kind: "error", text: `You can send up to ${MAX_FILES} photos at a time.` });
      return;
    }
    const accepted = files.slice(0, room);
    if (files.length > room) {
      setNotice({
        kind: "error",
        text: `Only ${MAX_FILES} photos at a time. ${files.length - room} ${files.length - room === 1 ? "was" : "were"} left out.`,
      });
    }
    const entries: Picked[] = accepted.map((file) => {
      const problem = validatePhoto(file);
      return {
        id: crypto.randomUUID(),
        file,
        previewUrl: problem ? null : URL.createObjectURL(file),
        state: problem ? "error" : "preparing",
        error: problem ?? undefined,
      };
    });
    setPicked((p) => [...p, ...entries]);

    // Prepare one at a time to keep phone memory low (HEIC decoding is heavy).
    void (async () => {
      for (const entry of entries.filter((e) => e.state === "preparing")) {
        try {
          const prepared = await preparePhoto(entry.file);
          const preview = URL.createObjectURL(prepared.blob);
          setPicked((p) =>
            p.map((x) => {
              if (x.id !== entry.id) return x;
              if (x.previewUrl) URL.revokeObjectURL(x.previewUrl);
              return { ...x, state: "ready", prepared, previewUrl: preview };
            }),
          );
        } catch (err) {
          setPicked((p) =>
            p.map((x) => (x.id === entry.id ? { ...x, state: "error", error: (err as Error).message } : x)),
          );
        }
      }
    })();
  }, []);

  // Paste images from the clipboard (desktop, §8.1).
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])].filter(
        (f) => f.type.startsWith("image/") || /\.hei[cf]$/i.test(f.name),
      );
      if (files.length) {
        e.preventDefault();
        addFiles(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addFiles]);

  function remove(id: string) {
    setPicked((p) => {
      const gone = p.find((x) => x.id === id);
      if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl);
      return p.filter((x) => x.id !== id);
    });
  }

  const ready = picked.filter((p) => p.state === "ready");
  const preparing = picked.some((p) => p.state === "preparing");
  const canSend = ready.length > 0 && !!service && !!city && !preparing;
  const sendLabel = ready.length > 1 ? `Create ${ready.length} posts` : "Create post";

  async function send() {
    if (!canSend) {
      setNotice({
        kind: "error",
        text: !ready.length
          ? "Add at least one photo."
          : !service
            ? "Pick the service you did."
            : !city
              ? "Pick the city."
              : "Wait for the photos to finish preparing.",
      });
      return;
    }
    localStorage.setItem(lastCityKey(client.slug), city);
    await queue.enqueue(
      ready.map((p) => ({
        blob: p.prepared!.blob,
        contentType: p.prepared!.contentType,
        fileName: p.file.name,
      })),
      service,
      city,
    );
    picked.forEach((p) => p.previewUrl && URL.revokeObjectURL(p.previewUrl));
    setPicked([]);
    setNotice({
      kind: "ok",
      text: `${ready.length === 1 ? "Your photo is" : `${ready.length} photos are`} on the way. You can keep working; they send in the background.`,
    });
  }

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    addFiles([...e.dataTransfer.files]);
  };

  const fileInputProps = {
    type: "file" as const,
    accept: "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif",
    className: "sr-only",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      addFiles([...(e.target.files ?? [])]);
      e.target.value = "";
    },
  };

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-32 pt-5 lg:pb-10">
      <h1 className="sr-only">Upload job photos</h1>
      <p className="mb-4 text-neutral-700 sm:hidden">
        Hi, <strong>{techName}</strong>
      </p>

      <div className="mb-4">
        <NotificationCard slug={client.slug} kind="tech" />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        {/* Photos */}
        <section aria-labelledby="photos-h" className="space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 id="photos-h" className="text-lg font-bold">
              1. Photos
            </h2>
            <span className="text-sm text-neutral-500">
              {picked.length}/{MAX_FILES}
            </span>
          </div>
          <p className="text-sm text-neutral-700">
            Bright, clear shots of finished work. No faces, house numbers or licence plates.
          </p>

          <div className="grid grid-cols-2 gap-3 lg:hidden">
            {canCapture && (
              <button
                type="button"
                onClick={() => cameraRef.current?.click()}
                className="flex min-h-14 items-center justify-center gap-2 rounded-xl text-base font-bold text-white"
                style={{ backgroundColor: client.brandPrimary }}
              >
                <CameraIcon /> Take photo
              </button>
            )}
            <button
              type="button"
              onClick={() => galleryRef.current?.click()}
              className={`flex min-h-14 items-center justify-center gap-2 rounded-xl border-2 bg-white text-base font-bold ${
                canCapture ? "" : "col-span-2"
              }`}
              style={{ borderColor: client.brandPrimary, color: client.brandPrimary }}
            >
              <UploadIcon /> Upload
            </button>
          </div>
          <input ref={cameraRef} {...fileInputProps} capture="environment" aria-label="Take photo" />
          <input ref={galleryRef} {...fileInputProps} multiple aria-label="Upload photos" />

          {/* Desktop drop zone */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => galleryRef.current?.click()}
            onKeyDown={(e) =>
              (e.key === "Enter" || e.key === " ") && (e.preventDefault(), galleryRef.current?.click())
            }
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`hidden min-h-56 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed bg-white p-6 text-center transition lg:flex ${
              dragging ? "border-[var(--brand)] bg-neutral-50" : "border-neutral-300 hover:border-neutral-400"
            }`}
          >
            <UploadIcon className="h-10 w-10 text-neutral-400" />
            <p className="text-lg font-semibold">Drag photos here</p>
            <p className="text-sm text-neutral-600">
              or click to choose, or paste with Ctrl+V. Up to {MAX_FILES} photos: JPEG, PNG, HEIC or WebP.
            </p>
          </div>

          {picked.length > 0 && (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
              {picked.map((p) => (
                <li
                  key={p.id}
                  className="relative aspect-square overflow-hidden rounded-lg border border-neutral-200 bg-neutral-100"
                >
                  {p.previewUrl && p.state !== "error" && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.previewUrl} alt={p.file.name} className="h-full w-full object-cover" />
                  )}
                  {p.state === "preparing" && (
                    <span className="absolute inset-x-0 bottom-0 bg-black/60 px-1 py-0.5 text-center text-xs text-white">
                      Preparing…
                    </span>
                  )}
                  {p.state === "error" && (
                    <div
                      className="flex h-full flex-col justify-center p-2 text-center text-xs text-red-800"
                      role="alert"
                    >
                      <span className="truncate font-semibold">{p.file.name}</span>
                      <span>{p.error}</span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => remove(p.id)}
                    aria-label={`Remove ${p.file.name}`}
                    className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black"
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Details + send */}
        <div className="space-y-6">
          <section aria-labelledby="service-h" className="space-y-3">
            <h2 id="service-h" className="text-lg font-bold">
              2. Service
            </h2>
            {client.services.length === 0 ? (
              <p className="text-neutral-600">No services set up yet. Ask your office.</p>
            ) : (
              <div role="radiogroup" aria-labelledby="service-h" className="flex flex-wrap gap-2">
                {client.services.map((s) => {
                  const on = service === s.label;
                  return (
                    <button
                      key={s.label}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setService(s.label)}
                      className={`min-h-12 rounded-full border-2 px-4 text-base font-semibold ${
                        on ? "text-white" : "bg-white text-neutral-800 hover:border-neutral-400"
                      }`}
                      style={
                        on
                          ? { backgroundColor: client.brandPrimary, borderColor: client.brandPrimary }
                          : { borderColor: "#d4d4d4" }
                      }
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section aria-labelledby="city-h" className="space-y-3">
            <h2 id="city-h" className="text-lg font-bold">
              3. City
            </h2>
            <select
              aria-labelledby="city-h"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="block h-14 w-full rounded-xl border-2 border-neutral-300 bg-white px-3 text-base font-medium outline-none focus-visible:border-[var(--brand)]"
            >
              <option value="">Choose a city…</option>
              {client.cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </section>

          {notice && (
            <p
              role={notice.kind === "error" ? "alert" : "status"}
              className={`rounded-lg border p-3 text-sm ${
                notice.kind === "error"
                  ? "border-red-300 bg-red-50 text-red-900"
                  : "border-green-300 bg-green-50 text-green-900"
              }`}
            >
              {notice.text}
            </p>
          )}

          {/* Send: sticky bottom bar on phones, inline on desktop */}
          <div className="fixed inset-x-0 bottom-0 z-10 border-t border-neutral-200 bg-white/95 p-3 backdrop-blur lg:static lg:border-0 lg:bg-transparent lg:p-0">
            <button
              type="button"
              onClick={() => void send()}
              aria-disabled={!canSend}
              className={`mx-auto flex h-14 w-full max-w-6xl items-center justify-center rounded-xl text-lg font-bold text-white ${
                canSend ? "" : "opacity-50"
              }`}
              style={{ backgroundColor: client.brandPrimary }}
            >
              {preparing ? "Preparing photos…" : sendLabel}
            </button>
          </div>

          <SendQueue
            snapshot={snapshot}
            onRetry={(id) => void queue.retryNow(id)}
            onRemove={(id) => void queue.remove(id)}
          />
          <MyUploads lastSent={snapshot.lastSent} client={client} />
        </div>
      </div>
    </main>
  );
}

function CameraIcon({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      className={className}
      aria-hidden
    >
      <path d="M3 8a2 2 0 0 1 2-2h2l2-2h6l2 2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
}

function UploadIcon({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      className={className}
      aria-hidden
    >
      <path d="M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </svg>
  );
}

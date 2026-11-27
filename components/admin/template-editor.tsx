"use client";

import { json, jsonParseLinter } from "@codemirror/lang-json";
import { linter, lintGutter } from "@codemirror/lint";
import CodeMirror from "@uiw/react-codemirror";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Template, formatTemplateErrors } from "@/lib/render/schema";

type Layout = "A" | "B";
type Sample = "short" | "long" | "extreme";
type PhotoChoice = "landscape" | "portrait" | "upload";
type HistoryEntry = { id: string; layout: Layout; created_at: string; template: unknown };
type Preview =
  | { state: "idle" }
  | { state: "rendering" }
  | { state: "ready"; url: string; ms: number; bytes: number; warnings: string[] }
  | { state: "error"; message: string; issues?: string[] };

const STARTER = {
  version: 1,
  width: 1080,
  height: 1350,
  background: "#FFFFFF",
  fonts: [],
  layers: [{ type: "image", source: "photo", x: 0, y: 0, w: 1080, h: 1350 }],
};

/** Pretty JSON in schema key order (Postgres jsonb reorders keys alphabetically by length). */
const pretty = (v: unknown) => {
  const parsed = Template.safeParse(v ?? STARTER);
  return JSON.stringify(parsed.success ? parsed.data : (v ?? STARTER), null, 2);
};

function validate(text: string): { template: unknown | null; issues: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { template: null, issues: [`JSON: ${(e as Error).message}`] };
  }
  const r = Template.safeParse(parsed);
  return r.success
    ? { template: parsed, issues: [] }
    : { template: null, issues: formatTemplateErrors(r.error) };
}

export function TemplateEditor(props: {
  clientId: string;
  clientSlug: string;
  initialLayout: Layout;
  initial: Record<Layout, unknown>;
}) {
  const { clientId } = props;
  const [layout, setLayout] = useState<Layout>(props.initialLayout);
  const [texts, setTexts] = useState<Record<Layout, string>>({
    A: pretty(props.initial.A),
    B: pretty(props.initial.B),
  });
  const [saved, setSaved] = useState<Record<Layout, string>>({
    A: props.initial.A ? pretty(props.initial.A) : "",
    B: props.initial.B ? pretty(props.initial.B) : "",
  });
  const [sample, setSample] = useState<Sample>("short");
  const [photo, setPhoto] = useState<PhotoChoice>(layout === "A" ? "landscape" : "portrait");
  const [uploadedPhoto, setUploadedPhoto] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview>({ state: "idle" });
  const [overlay, setOverlay] = useState(0);
  const [diffMode, setDiffMode] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastUrl = useRef<string | null>(null);

  const text = texts[layout];
  const { template, issues } = useMemo(() => validate(text), [text]);
  const dirty = text !== saved[layout];
  const reference =
    template && typeof (template as { reference?: unknown }).reference === "string"
      ? (template as { reference: string }).reference
      : null;

  const loadHistory = useCallback(async () => {
    const res = await fetch(`/api/admin/clients/${clientId}/template`, { cache: "no-store" });
    if (res.ok) setHistory(((await res.json()) as { history: HistoryEntry[] }).history);
  }, [clientId]);

  useEffect(() => {
    // Load the saved-versions list once; the effect only syncs with the server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadHistory();
  }, [loadHistory]);

  // Debounced live preview whenever the template or the sample inputs change.
  useEffect(() => {
    if (!template) return;
    if (photo === "upload" && !uploadedPhoto) return;
    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setPreview({ state: "rendering" });
      try {
        const res = await fetch("/api/admin/render-preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: ctrl.signal,
          body: JSON.stringify({
            template,
            clientId,
            sample,
            ...(photo === "upload" && uploadedPhoto ? { photoDataUrl: uploadedPhoto } : { photo }),
          }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as {
            error?: { message?: string; issues?: string[] };
          } | null;
          setPreview({
            state: "error",
            message: body?.error?.message ?? `Preview failed (${res.status}).`,
            issues: body?.error?.issues,
          });
          return;
        }
        const blob = await res.blob();
        if (lastUrl.current) URL.revokeObjectURL(lastUrl.current);
        const url = URL.createObjectURL(blob);
        lastUrl.current = url;
        setPreview({
          state: "ready",
          url,
          ms: Number(res.headers.get("X-Render-Ms") ?? 0),
          bytes: Number(res.headers.get("X-Render-Bytes") ?? blob.size),
          warnings: JSON.parse(
            decodeURIComponent(res.headers.get("X-Render-Warnings") ?? "%5B%5D"),
          ) as string[],
        });
      } catch (e) {
        if ((e as Error).name !== "AbortError") {
          setPreview({ state: "error", message: "Couldn't reach the server. Check your connection." });
        }
      }
    }, 700);
    return () => clearTimeout(timer);
  }, [template, sample, photo, uploadedPhoto, clientId]);

  const updateTemplate = useCallback(
    (mutate: (t: Record<string, unknown>) => void) => {
      let obj: Record<string, unknown>;
      try {
        obj = JSON.parse(texts[layout]) as Record<string, unknown>;
      } catch {
        obj = structuredClone(STARTER) as Record<string, unknown>;
      }
      mutate(obj);
      setTexts((t) => ({ ...t, [layout]: JSON.stringify(obj, null, 2) }));
    },
    [layout, texts],
  );

  const save = useCallback(async () => {
    if (!template || !dirty || busy) return;
    setBusy("Saving…");
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/clients/${clientId}/template`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ layout, template }),
      });
      const body = (await res.json()) as { template?: unknown; error?: { message: string } };
      if (!res.ok) throw new Error(body.error?.message ?? "Save failed.");
      const savedText = pretty(body.template);
      setTexts((t) => ({ ...t, [layout]: savedText }));
      setSaved((s) => ({ ...s, [layout]: savedText }));
      setNotice({ kind: "ok", text: `Layout ${layout} saved. The previous version is in History.` });
      void loadHistory();
    } catch (e) {
      setNotice({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }, [template, dirty, busy, clientId, layout, loadHistory]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save]);

  async function upload(kind: "canva-svg" | "reference", file: File) {
    setBusy(kind === "canva-svg" ? "Importing Canva SVG…" : "Uploading reference…");
    setNotice(null);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("kind", kind);
      form.set("layout", layout);
      const res = await fetch(`/api/admin/clients/${clientId}/brand-upload`, { method: "POST", body: form });
      const body = (await res.json()) as {
        path?: string;
        photo?: { width: number; height: number };
        photoIndex?: number;
        images?: unknown[];
        error?: { message: string };
      };
      if (!res.ok || !body.path) throw new Error(body.error?.message ?? "Upload failed.");
      updateTemplate((t) => {
        if (kind === "reference") {
          t.reference = body.path;
          return;
        }
        const layers = (Array.isArray(t.layers) ? t.layers : []) as Record<string, unknown>[];
        const existing = layers.find((l) => l.type === "svg");
        const focus = (existing?.photo as { focus?: unknown } | undefined)?.focus ?? "center";
        const layer = {
          type: "svg",
          path: body.path,
          x: 0,
          y: 0,
          w: 1080,
          h: 1350,
          photo: { ...body.photo, focus },
        };
        t.layers = existing ? layers.map((l) => (l === existing ? layer : l)) : [layer, ...layers];
      });
      setNotice({
        kind: "ok",
        text:
          kind === "canva-svg"
            ? `Imported. Photo slot = embedded image #${body.photoIndex} (${body.photo?.width}×${body.photo?.height}) of ${body.images?.length}. Save to keep it.`
            : "Reference uploaded. Use the overlay slider to compare. Save to keep it.",
      });
    } catch (e) {
      setNotice({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  function onUploadPhoto(file: File) {
    if (file.size > 10 * 1024 * 1024) {
      setNotice({ kind: "error", text: "Preview photos must be 10 MB or smaller." });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setUploadedPhoto(String(reader.result));
      setPhoto("upload");
    };
    reader.readAsDataURL(file);
  }

  const historyForLayout = history.filter((h) => h.layout === layout);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold">Template</h1>
          <div
            role="tablist"
            aria-label="Layout"
            className="inline-flex rounded-lg border border-neutral-300 bg-white p-0.5"
          >
            {(["A", "B"] as const).map((l) => (
              <button
                key={l}
                role="tab"
                aria-selected={layout === l}
                onClick={() => {
                  setLayout(l);
                  setPhoto(l === "A" ? "landscape" : "portrait");
                }}
                className={`min-h-10 rounded-md px-4 text-sm font-semibold ${
                  layout === l ? "bg-neutral-900 text-white" : "text-neutral-700 hover:bg-neutral-100"
                }`}
              >
                Layout {l}
                {texts[l] !== saved[l] && (
                  <span className="ml-1 text-amber-500" aria-label="unsaved">
                    ●
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex min-h-10 cursor-pointer items-center rounded-lg border border-neutral-300 bg-white px-3 text-sm font-medium hover:bg-neutral-50">
            Import Canva SVG
            <input
              type="file"
              accept=".svg,image/svg+xml"
              className="sr-only"
              onChange={(e) => e.target.files?.[0] && upload("canva-svg", e.target.files[0])}
            />
          </label>
          <label className="inline-flex min-h-10 cursor-pointer items-center rounded-lg border border-neutral-300 bg-white px-3 text-sm font-medium hover:bg-neutral-50">
            Upload reference PNG
            <input
              type="file"
              accept="image/png,image/jpeg"
              className="sr-only"
              onChange={(e) => e.target.files?.[0] && upload("reference", e.target.files[0])}
            />
          </label>
          <button
            onClick={() => void save()}
            disabled={!template || !dirty || !!busy}
            title="Ctrl/Cmd + S"
            className="min-h-10 rounded-lg bg-neutral-900 px-4 text-sm font-semibold text-white hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy === "Saving…" ? "Saving…" : dirty ? "Save layout " + layout : "Saved"}
          </button>
        </div>
      </div>

      {(notice || (busy && busy !== "Saving…")) && (
        <p
          role={notice?.kind === "error" ? "alert" : "status"}
          className={`rounded-lg border p-3 text-sm ${
            notice?.kind === "error"
              ? "border-red-300 bg-red-50 text-red-900"
              : "border-neutral-200 bg-white text-neutral-700"
          }`}
        >
          {busy && busy !== "Saving…" ? busy : notice?.text}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,540px)]">
        <section className="space-y-2" aria-label="Template JSON">
          <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
            <CodeMirror
              value={text}
              height="560px"
              extensions={[json(), linter(jsonParseLinter()), lintGutter()]}
              onChange={(v) => setTexts((t) => ({ ...t, [layout]: v }))}
              basicSetup={{ foldGutter: true, highlightActiveLine: true }}
              aria-label={`Layout ${layout} template JSON`}
            />
          </div>
          {issues.length > 0 ? (
            <ul
              role="alert"
              className="max-h-40 space-y-1 overflow-auto rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900"
            >
              {issues.map((i) => (
                <li key={i} className="font-mono text-xs">
                  {i}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-green-700">Valid template.</p>
          )}

          <details className="rounded-lg border border-neutral-200 bg-white p-3 text-sm">
            <summary className="cursor-pointer font-medium">History ({historyForLayout.length})</summary>
            {historyForLayout.length === 0 ? (
              <p className="mt-2 text-neutral-500">No earlier versions of layout {layout} yet.</p>
            ) : (
              <ul className="mt-2 divide-y divide-neutral-100">
                {historyForLayout.map((h) => (
                  <li key={h.id} className="flex items-center justify-between gap-2 py-2">
                    <span className="text-neutral-700">{new Date(h.created_at).toLocaleString()}</span>
                    <button
                      className="min-h-9 rounded-md border border-neutral-300 px-3 text-xs font-medium hover:bg-neutral-50"
                      onClick={() => setTexts((t) => ({ ...t, [layout]: pretty(h.template) }))}
                    >
                      Load into editor
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </details>
        </section>

        <section className="space-y-3" aria-label="Preview">
          <div className="flex flex-wrap gap-2 text-sm">
            <label className="flex items-center gap-1.5">
              <span className="text-neutral-600">Text</span>
              <select
                value={sample}
                onChange={(e) => setSample(e.target.value as Sample)}
                className="min-h-10 rounded-md border border-neutral-300 bg-white px-2"
              >
                <option value="short">Short</option>
                <option value="long">Long</option>
                <option value="extreme">Extreme</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-neutral-600">Photo</span>
              <select
                value={photo}
                onChange={(e) => setPhoto(e.target.value as PhotoChoice)}
                className="min-h-10 rounded-md border border-neutral-300 bg-white px-2"
              >
                <option value="landscape">Sample landscape</option>
                <option value="portrait">Sample portrait</option>
                <option value="upload" disabled={!uploadedPhoto}>
                  My photo
                </option>
              </select>
            </label>
            <label className="inline-flex min-h-10 cursor-pointer items-center rounded-md border border-neutral-300 bg-white px-3 font-medium hover:bg-neutral-50">
              Use my photo
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => e.target.files?.[0] && onUploadPhoto(e.target.files[0])}
              />
            </label>
          </div>

          <div className="relative aspect-[4/5] w-full overflow-hidden rounded-xl border border-neutral-200 bg-neutral-100">
            {preview.state === "ready" && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={preview.url}
                alt={`Layout ${layout} preview`}
                className="absolute inset-0 h-full w-full"
              />
            )}
            {reference && overlay > 0 && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/admin/brand-asset?path=${encodeURIComponent(reference)}`}
                alt="Canva reference overlay"
                className="pointer-events-none absolute inset-0 h-full w-full"
                style={{ opacity: overlay / 100, mixBlendMode: diffMode ? "difference" : "normal" }}
              />
            )}
            {(preview.state === "idle" || preview.state === "rendering") && (
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="rounded-full bg-white/90 px-3 py-1 text-sm text-neutral-700 shadow">
                  {template ? "Rendering…" : "Fix the template to see a preview"}
                </span>
              </div>
            )}
            {preview.state === "error" && (
              <div role="alert" className="absolute inset-0 flex items-center justify-center p-6">
                <p className="rounded-lg bg-white p-4 text-sm text-red-800 shadow">{preview.message}</p>
              </div>
            )}
          </div>

          <div className="space-y-2 rounded-lg border border-neutral-200 bg-white p-3 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="overlay" className="font-medium">
                Canva overlay
              </label>
              <input
                id="overlay"
                type="range"
                min={0}
                max={100}
                value={overlay}
                disabled={!reference}
                onChange={(e) => setOverlay(Number(e.target.value))}
                className="flex-1"
              />
              <span className="w-10 text-right tabular-nums">{overlay}%</span>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={diffMode}
                  disabled={!reference}
                  onChange={(e) => setDiffMode(e.target.checked)}
                />
                Difference
              </label>
            </div>
            {!reference && (
              <p className="text-neutral-500">Upload a reference PNG to compare against the Canva design.</p>
            )}
            {diffMode && reference && (
              <p className="text-neutral-500">
                At 100% with Difference on, matching pixels turn black; misaligned edges glow.
              </p>
            )}
            {preview.state === "ready" && (
              <p className="text-neutral-600">
                1080×1350 JPEG · {(preview.bytes / 1024).toFixed(0)} KB · rendered in {preview.ms} ms
              </p>
            )}
            {preview.state === "ready" && preview.warnings.length > 0 && (
              <ul className="space-y-1 text-amber-800">
                {preview.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import type { TechPost } from "@/lib/contracts/tech";
import { timeAgo } from "@/lib/time";
import { PostSheet } from "./post-sheet";
import type { TechClient } from "./tech-app";

const STATUS: Record<TechPost["status"], { label: string; className: string }> = {
  queued: { label: "Queued", className: "bg-neutral-200 text-neutral-800" },
  generating: { label: "Being designed", className: "bg-blue-100 text-blue-900" },
  pending_approval: { label: "Waiting for approval", className: "bg-amber-100 text-amber-900" },
  needs_fix: { label: "Needs a fix", className: "bg-red-100 text-red-900" },
  publishing: { label: "Posting…", className: "bg-blue-100 text-blue-900" },
  posted: { label: "Posted", className: "bg-green-100 text-green-900" },
  scrapped: { label: "Scrapped", className: "bg-neutral-200 text-neutral-600" },
  failed: { label: "Problem, office notified", className: "bg-red-100 text-red-900" },
};

type State = { kind: "loading" } | { kind: "error" } | { kind: "ready"; posts: TechPost[] };

/** The tech's last 20 uploads with status chips (§8.1). Refreshes every 20s while visible. */
export function MyUploads({ lastSent, client }: { lastSent: number; client: TechClient }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [open, setOpen] = useState<TechPost | null>(null);
  const [sentFix, setSentFix] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/tech/posts", { cache: "no-store" });
      if (!res.ok) throw new Error();
      const body = (await res.json()) as { posts: TechPost[] };
      setState({ kind: "ready", posts: body.posts });
    } catch {
      setState((s) => (s.kind === "ready" ? s : { kind: "error" }));
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, lastSent]);

  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && void load(), 20_000);
    return () => clearInterval(t);
  }, [load]);

  return (
    <section aria-labelledby="uploads-h" className="space-y-3">
      <h2 id="uploads-h" className="text-lg font-bold">
        My uploads
      </h2>
      {sentFix && (
        <p
          role="status"
          className="rounded-lg border border-green-300 bg-green-50 p-3 text-sm text-green-900"
        >
          Fix sent. It&apos;s back with the office for approval.
        </p>
      )}
      {state.kind === "ready" &&
        state.posts
          .filter((p) => p.status === "needs_fix")
          .map((p) => (
            <div key={`fix-${p.id}`} className="space-y-2 rounded-xl border-2 border-red-300 bg-red-50 p-3">
              <p className="font-semibold text-red-950">
                Fix needed: {p.service_label} in {p.city}
              </p>
              {p.fix_note && <p className="text-red-950">“{p.fix_note}”</p>}
              <button
                type="button"
                onClick={() => {
                  setSentFix(false);
                  setOpen(p);
                }}
                className="min-h-11 rounded-xl px-4 font-bold text-white"
                style={{ backgroundColor: client.brandPrimary }}
              >
                Fix it
              </button>
            </div>
          ))}
      {open && (
        <PostSheet
          post={open}
          client={client}
          onClose={() => setOpen(null)}
          onFixed={() => {
            setOpen(null);
            setSentFix(true);
            void load();
          }}
        />
      )}
      {state.kind === "loading" && <p className="text-neutral-500">Loading your uploads…</p>}
      {state.kind === "error" && (
        <p role="alert" className="text-sm text-red-800">
          Couldn&apos;t load your uploads.{" "}
          <button className="min-h-9 font-semibold underline" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {state.kind === "ready" && state.posts.length === 0 && (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-4 text-neutral-600">
          No uploads yet. Your first post will show up here.
        </p>
      )}
      {state.kind === "ready" && state.posts.length > 0 && (
        <ul className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white">
          {state.posts.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => {
                  setSentFix(false);
                  setOpen(p);
                }}
                aria-label={`Open ${p.service_label} in ${p.city}`}
                className="flex w-full items-center gap-3 p-3 text-left hover:bg-neutral-50"
              >
                <div className="h-14 w-11 shrink-0 overflow-hidden rounded bg-neutral-100">
                  {p.design_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.design_url} alt="" className="h-full w-full object-cover" loading="lazy" />
                  ) : (
                    <div className="flex h-full items-center justify-center text-neutral-400" aria-hidden>
                      ▢
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{p.service_label}</p>
                  <p className="truncate text-sm text-neutral-600">
                    {p.city} · {timeAgo(p.created_at)}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS[p.status].className}`}
                >
                  {p.status === "publishing" && p.scheduled_for ? "Scheduled" : STATUS[p.status].label}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

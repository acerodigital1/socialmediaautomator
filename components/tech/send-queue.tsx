"use client";

import type { QueueSnapshot } from "@/lib/tech/queue";

/** Photos waiting to send, with per-file progress and errors (§8.1 offline queue). */
export function SendQueue({
  snapshot,
  onRetry,
  onRemove,
}: {
  snapshot: QueueSnapshot;
  onRetry: (id?: string) => void;
  onRemove: (id: string) => void;
}) {
  const { items, progress, online } = snapshot;
  if (items.length === 0) return null;
  const waiting = items.filter((i) => i.status !== "failed").length;

  return (
    <section
      aria-labelledby="queue-h"
      className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="queue-h" className="font-bold text-amber-950" aria-live="polite">
          {waiting > 0 ? `${waiting} waiting to send` : "Some photos couldn't send"}
        </h2>
        {online && (
          <button
            type="button"
            onClick={() => onRetry()}
            className="min-h-10 rounded-lg border border-amber-400 bg-white px-3 text-sm font-semibold text-amber-950"
          >
            Retry now
          </button>
        )}
      </div>
      {!online && (
        <p className="text-sm text-amber-900">
          You&apos;re offline. Photos will send when you&apos;re back online.
        </p>
      )}
      <ul className="space-y-2">
        {items.map((i) => {
          const p = progress[i.id];
          const label =
            i.status === "uploading"
              ? `Uploading ${Math.round((p ?? 0) * 100)}%`
              : i.status === "creating"
                ? "Creating post…"
                : i.status === "failed"
                  ? "Couldn't send"
                  : i.attempts > 0
                    ? "Waiting to retry"
                    : "Waiting";
          return (
            <li key={i.id} className="rounded-lg bg-white p-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-medium">
                  {i.serviceLabel} · {i.city}
                </span>
                <span className="shrink-0 text-neutral-600">{label}</span>
              </div>
              <div
                className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-neutral-200"
                role="progressbar"
                aria-label={`${i.fileName} progress`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round((p ?? (i.status === "creating" ? 1 : 0)) * 100)}
              >
                <div
                  className="h-full bg-[var(--brand)] transition-[width]"
                  style={{ width: `${Math.round((p ?? (i.status === "creating" ? 1 : 0)) * 100)}%` }}
                />
              </div>
              {i.error && <p className="mt-1 text-xs text-red-800">{i.error}</p>}
              {i.status === "failed" && (
                <div className="mt-1 flex gap-2">
                  <button
                    type="button"
                    onClick={() => onRetry(i.id)}
                    className="min-h-9 text-xs font-semibold underline"
                  >
                    Try again
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemove(i.id)}
                    className="min-h-9 text-xs font-semibold text-red-800 underline"
                  >
                    Remove
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

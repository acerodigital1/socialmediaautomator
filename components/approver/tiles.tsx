"use client";

import { useState } from "react";
import type { Tile } from "@/lib/approver/days";
import { timeAgo } from "@/lib/time";

const COLORS = {
  green: "border-green-600 bg-green-50 text-green-900",
  amber: "border-amber-500 bg-amber-50 text-amber-950",
  red: "border-red-600 bg-red-50 text-red-900",
  muted: "border-neutral-300 bg-white text-neutral-700",
} as const;

/** "Days without a post" per platform (§8.2, §12). Tapping a tile opens the last post. */
export function PlatformTiles({ tiles, clientId }: { tiles: Tile[]; clientId: string }) {
  const [refresh, setRefresh] = useState<{ state: "idle" | "busy" | "done" | "error"; text?: string }>({
    state: "idle",
  });
  const checked =
    tiles
      .map((t) => t.checkedAt)
      .filter(Boolean)
      .sort()
      .at(-1) ?? null;

  async function onRefresh() {
    setRefresh({ state: "busy" });
    try {
      const res = await fetch("/api/platforms/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: clientId }),
      });
      const body = (await res.json().catch(() => null)) as { error?: { message: string } } | null;
      setRefresh(
        res.ok
          ? { state: "done", text: "Checking now. The tiles update in a minute or two." }
          : { state: "error", text: body?.error?.message ?? "Couldn't refresh. Try again later." },
      );
    } catch {
      setRefresh({ state: "error", text: "No connection. Try again." });
    }
  }

  return (
    <section aria-labelledby="tiles-h" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 id="tiles-h" className="text-sm font-bold uppercase tracking-wide text-neutral-600">
          Days without a post
        </h2>
        <div className="flex items-center gap-2 text-xs text-neutral-500">
          {checked && <span>Updated {timeAgo(checked)}</span>}
          <button
            type="button"
            onClick={() => void onRefresh()}
            disabled={refresh.state === "busy"}
            className="min-h-9 rounded-md border border-neutral-300 bg-white px-2.5 font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-60"
          >
            {refresh.state === "busy" ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>
      <ul className="grid grid-cols-3 gap-2 lg:gap-3">
        {tiles.map((t) => {
          const body = (
            <>
              <span className="text-xs font-semibold uppercase tracking-wide opacity-80">{t.label}</span>
              {t.state === "ok" ? (
                <>
                  <span className="text-3xl font-black tabular-nums lg:text-4xl">{t.days}</span>
                  <span className="text-xs">
                    {t.days === 1 ? "day" : "days"} · last {t.lastPostDate}
                  </span>
                </>
              ) : (
                <span className="py-2 text-sm font-semibold">
                  {t.state === "not_connected" ? "Not connected" : t.state === "off" ? "Off" : "No posts yet"}
                </span>
              )}
              {t.stale && t.state !== "not_connected" && t.state !== "off" && (
                <span className="text-[11px] opacity-70">Data may be out of date</span>
              )}
            </>
          );
          const cls = `flex min-h-24 flex-col justify-between gap-0.5 rounded-xl border-2 p-3 ${COLORS[t.color]}`;
          return (
            <li key={t.platform}>
              {t.url ? (
                <a
                  href={t.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${cls} hover:shadow-md`}
                  aria-label={`${t.label}: open last post`}
                >
                  {body}
                </a>
              ) : (
                <div className={cls}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      {refresh.text && (
        <p
          role="status"
          className={`text-sm ${refresh.state === "error" ? "text-red-800" : "text-neutral-600"}`}
        >
          {refresh.text}
        </p>
      )}
    </section>
  );
}

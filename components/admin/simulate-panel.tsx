"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { timeAgo } from "@/lib/time";

type Action = "sweep" | "process_queue" | "sync_platforms" | "reminders" | "auto_scrap";
type EventRow = { seq: number; type: string; actor: string; created_at: string; post_id: string | null };

const ACTIONS: { id: Action; label: string; help: string }[] = [
  {
    id: "sweep",
    label: "Run the sweeper",
    help: "What n8n does every 5 minutes: auto-scrap, claim queued photos, design posts without copy, publish approved posts, send reminders.",
  },
  {
    id: "process_queue",
    label: "Claim and design queued photos",
    help: "claim_next_posts → copy → render → pending → notify.",
  },
  { id: "sync_platforms", label: "Sync platform dates", help: "Sets the tiles from the latest posted post." },
  {
    id: "reminders",
    label: "Send due reminders",
    help: "Posts pending longer than reminder_hours, once each.",
  },
  { id: "auto_scrap", label: "Auto-scrap stale posts", help: "Posts pending longer than auto_scrap_hours." },
];

const STATUSES = [
  "queued",
  "generating",
  "pending_approval",
  "publishing",
  "posted",
  "scrapped",
  "failed",
] as const;

/** Admin "Simulate n8n" (§8.3): mock steps on demand, with live counts and the event log. */
export function SimulatePanel({
  clientId,
  clientSlug,
  mockOn,
}: {
  clientId: string;
  clientSlug: string;
  mockOn: boolean;
}) {
  const db = useMemo(() => createSupabaseBrowserClient(), []);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [events, setEvents] = useState<EventRow[]>([]);
  const [busy, setBusy] = useState<Action | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [posts, ev] = await Promise.all([
      db.from("posts").select("status").eq("client_id", clientId),
      db
        .from("post_events")
        .select("seq, type, actor, created_at, post_id")
        .eq("client_id", clientId)
        .order("seq", { ascending: false })
        .limit(25),
    ]);
    const c: Record<string, number> = {};
    for (const p of posts.data ?? []) c[p.status as string] = (c[p.status as string] ?? 0) + 1;
    setCounts(c);
    setEvents((ev.data ?? []) as EventRow[]);
  }, [db, clientId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [load]);

  async function run(action: Action) {
    setBusy(action);
    setResult(null);
    try {
      const res = await fetch("/api/admin/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: clientId, action }),
      });
      const body = (await res.json()) as {
        result?: Record<string, number>;
        ms?: number;
        error?: { message: string };
      };
      setResult(
        res.ok
          ? `Done in ${((body.ms ?? 0) / 1000).toFixed(1)} s. ${
              Object.entries(body.result ?? {})
                .map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`)
                .join(", ") || "OK"
            }`
          : (body.error?.message ?? "Failed."),
      );
    } catch {
      setResult("Couldn't reach the server.");
    } finally {
      setBusy(null);
      void load();
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Simulate n8n</h1>
          <p className="text-neutral-600">
            Runs the mock n8n steps on demand. Approve and reject in the{" "}
            <Link href={`/c/${clientSlug}`} className="underline">
              approver view
            </Link>
            ; upload in the{" "}
            <Link href={`/t/${clientSlug}`} className="underline">
              tech view
            </Link>
            .
          </p>
        </div>
      </div>

      {!mockOn && (
        <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
          N8N_MOCK is off, so the real n8n runs these steps. Turn it on to use this panel.
        </p>
      )}

      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {STATUSES.map((s) => (
          <li key={s} className="rounded-xl border border-neutral-200 bg-white p-3">
            <p className="text-xs uppercase tracking-wide text-neutral-500">{s.replace("_", " ")}</p>
            <p className="text-2xl font-bold tabular-nums">{counts[s] ?? 0}</p>
          </li>
        ))}
      </ul>

      <div className="grid gap-3 lg:grid-cols-2">
        {ACTIONS.map((a) => (
          <div
            key={a.id}
            className="flex items-start justify-between gap-3 rounded-xl border border-neutral-200 bg-white p-4"
          >
            <div>
              <p className="font-semibold">{a.label}</p>
              <p className="text-sm text-neutral-600">{a.help}</p>
            </div>
            <button
              onClick={() => void run(a.id)}
              disabled={!mockOn || busy !== null}
              className="min-h-10 shrink-0 rounded-lg bg-neutral-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
            >
              {busy === a.id ? "Running…" : "Run"}
            </button>
          </div>
        ))}
      </div>
      {result && (
        <p role="status" className="rounded-lg border border-neutral-200 bg-white p-3 text-sm">
          {result}
        </p>
      )}

      <section className="space-y-2">
        <h2 className="font-bold">Latest events</h2>
        {events.length === 0 ? (
          <p className="text-neutral-500">No events yet.</p>
        ) : (
          <ol className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white text-sm">
            {events.map((e) => (
              <li key={e.seq} className="flex items-center gap-3 px-3 py-2">
                <span className="w-24 shrink-0 text-neutral-500">{timeAgo(e.created_at)}</span>
                <span className="font-mono text-xs">{e.type}</span>
                <span className="text-neutral-500">{e.actor.split(":")[0]}</span>
                {e.post_id && (
                  <Link
                    href={`/c/${clientSlug}/post/${e.post_id}`}
                    className="ml-auto font-mono text-xs underline"
                  >
                    {e.post_id.slice(0, 8)}
                  </Link>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

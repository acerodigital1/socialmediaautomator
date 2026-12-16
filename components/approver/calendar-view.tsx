"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ApproverHeader, type SwitcherClient } from "@/components/approver/approver-header";
import type { ApproverClient } from "@/lib/approver/types";

export type CalendarItem = {
  id: string;
  calendar_id: string;
  position: number;
  scheduled_for: string;
  kind: string;
  topic: string;
  headline: string | null;
  badge: string | null;
  city: string | null;
  image_brief: string | null;
  caption_notes: string | null;
  status: "draft" | "planned" | "removed" | "post_created" | "skipped";
  post_id: string | null;
  post: { id: string; status: string; design_url: string | null } | null;
};
export type CalendarData = {
  id: string;
  month: string;
  status: "generating" | "pending_approval" | "approved" | "failed";
  attempt: number;
  research_summary: string | null;
  feedback_note: string | null;
  error: string | null;
  pending_since: string | null;
  decided_at: string | null;
  items: CalendarItem[];
};

const KIND_LABEL: Record<string, string> = {
  seasonal: "Seasonal",
  tip: "Tip",
  service: "Service",
  faq: "FAQ",
  trust: "Why us",
  local: "Local",
};

const POST_STATUS: Record<string, string> = {
  queued: "Being made",
  generating: "Being made",
  pending_approval: "Waiting for your approval",
  publishing: "Approved, goes out on its date",
  posted: "Posted",
  scrapped: "Scrapped",
  failed: "Couldn't be made",
};

function monthName(month: string) {
  const [y, m] = month.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

type Edit = { topic: string; headline: string; image_brief: string; removed: boolean };

/** The monthly AI content calendar for approvers (D90). */
export function CalendarView({
  client,
  switcher,
  userEmail,
  calendars,
}: {
  client: ApproverClient;
  switcher: SwitcherClient[];
  userEmail: string | null;
  calendars: CalendarData[];
}) {
  const [selected, setSelected] = useState(
    () => (calendars.find((c) => c.status === "pending_approval") ?? calendars[0])?.id ?? null,
  );
  const calendar = calendars.find((c) => c.id === selected) ?? null;

  return (
    <div
      className="flex min-h-dvh flex-col bg-neutral-50"
      style={{ ["--brand" as string]: client.brand_primary }}
    >
      <ApproverHeader client={client} switcher={switcher} userEmail={userEmail} live="polling" />
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-5 px-4 py-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link
              href={`/c/${client.slug}`}
              className="text-sm font-semibold text-neutral-600 hover:underline"
            >
              ← Posts
            </Link>
            <h1 className="text-2xl font-bold">Content calendar</h1>
          </div>
          {calendars.length > 1 && (
            <select
              aria-label="Month"
              value={selected ?? ""}
              onChange={(e) => setSelected(e.target.value)}
              className="min-h-10 rounded-lg border border-neutral-300 bg-white px-2 text-sm font-medium"
            >
              {calendars.map((c) => (
                <option key={c.id} value={c.id}>
                  {monthName(c.month)}
                </option>
              ))}
            </select>
          )}
        </div>

        {!calendar ? (
          <div className="rounded-2xl border border-dashed border-neutral-300 bg-white p-8 text-center text-neutral-600">
            No content calendar yet. On the 1st of each month the AI plans two posts a week for {client.name}{" "}
            and sends the plan here for your approval.
          </div>
        ) : (
          <CalendarBody key={calendar.id + calendar.status} calendar={calendar} client={client} />
        )}
      </main>
    </div>
  );
}

function CalendarBody({ calendar, client }: { calendar: CalendarData; client: ApproverClient }) {
  const router = useRouter();
  const [edits, setEdits] = useState<Record<string, Edit>>(() =>
    Object.fromEntries(
      calendar.items.map((i) => [
        i.id,
        { topic: i.topic, headline: i.headline ?? "", image_brief: i.image_brief ?? "", removed: false },
      ]),
    ),
  );
  const [editing, setEditing] = useState<string | null>(null);
  const [redo, setRedo] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pending = calendar.status === "pending_approval";
  const kept = useMemo(() => Object.values(edits).filter((e) => !e.removed).length, [edits]);
  const fmt = useMemo(
    () =>
      new Intl.DateTimeFormat("en-US", {
        timeZone: client.timezone,
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }),
    [client.timezone],
  );

  async function send(action: "APPROVE" | "REDO") {
    setBusy(true);
    setError(null);
    const items =
      action === "APPROVE"
        ? calendar.items
            .map((i) => {
              const e = edits[i.id];
              const changed: Record<string, unknown> = { id: i.id };
              if (e.removed) changed.removed = true;
              if (e.topic.trim() !== i.topic) changed.topic = e.topic.trim();
              if (e.headline.trim() !== (i.headline ?? "")) changed.headline = e.headline.trim();
              if (e.image_brief.trim() !== (i.image_brief ?? "")) changed.image_brief = e.image_brief.trim();
              return Object.keys(changed).length > 1 ? changed : null;
            })
            .filter(Boolean)
        : undefined;
    try {
      const res = await fetch(`/api/calendars/${calendar.id}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note: action === "REDO" ? note.trim() : null, items }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error?.message ?? "Couldn't save. Try again.");
        return;
      }
      router.refresh();
    } catch {
      setError("You seem to be offline. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-bold">{monthName(calendar.month)}</h2>
        <StatusChip status={calendar.status} />
      </div>

      {calendar.status === "generating" && (
        <p className="rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-700">
          The AI is researching {client.name}, its website and competitors and planning the month. You&apos;ll
          get a notification when the plan is ready (usually within a few minutes).
          {calendar.feedback_note && (
            <span className="mt-2 block">Your note: “{calendar.feedback_note}”</span>
          )}
        </p>
      )}
      {calendar.status === "failed" && (
        <p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">
          The plan couldn&apos;t be made{calendar.error ? `: ${calendar.error}` : "."} Our team has been told
          and will start it again.
        </p>
      )}
      {pending && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          Check the planned posts below. Change a topic or remove a post if you like, then approve the
          calendar. After that the AI makes each picture and caption a few days before its date, and sends the
          post to you for approval as usual.
        </p>
      )}

      {calendar.research_summary && (
        <details className="rounded-xl border border-neutral-200 bg-white p-4 text-sm">
          <summary className="cursor-pointer font-semibold">Why these topics</summary>
          <p className="mt-2 whitespace-pre-line text-neutral-700">{calendar.research_summary}</p>
        </details>
      )}

      <ol className="space-y-3">
        {calendar.items.map((item) => {
          const e = edits[item.id];
          const removed = pending ? e.removed : item.status === "removed";
          return (
            <li
              key={item.id}
              className={`rounded-xl border bg-white p-4 ${removed ? "border-dashed border-neutral-300 opacity-60" : "border-neutral-200"}`}
            >
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold">{fmt.format(new Date(item.scheduled_for))}</span>
                <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-900">
                  {KIND_LABEL[item.kind] ?? item.kind}
                </span>
                {item.city && <span className="text-neutral-600">{item.city}</span>}
                {!pending && <ItemStatus item={item} slug={client.slug} />}
              </div>

              {pending && editing === item.id ? (
                <div className="mt-3 space-y-2">
                  <Field
                    label="Topic"
                    value={e.topic}
                    max={160}
                    onChange={(v) => setEdits({ ...edits, [item.id]: { ...e, topic: v } })}
                  />
                  <Field
                    label="Headline on the picture"
                    value={e.headline}
                    max={60}
                    onChange={(v) => setEdits({ ...edits, [item.id]: { ...e, headline: v } })}
                  />
                  <Field
                    label="What the picture shows"
                    value={e.image_brief}
                    max={800}
                    multiline
                    onChange={(v) => setEdits({ ...edits, [item.id]: { ...e, image_brief: v } })}
                  />
                  <button
                    type="button"
                    onClick={() => setEditing(null)}
                    className="min-h-10 rounded-lg bg-neutral-900 px-4 text-sm font-semibold text-white"
                  >
                    Done
                  </button>
                </div>
              ) : (
                <div className="mt-2 space-y-1">
                  <p className={`font-semibold ${removed ? "line-through" : ""}`}>
                    {pending ? e.topic : item.topic}
                  </p>
                  {(pending ? e.headline : item.headline) && (
                    <p className="text-sm text-neutral-700">
                      Headline: {pending ? e.headline : item.headline}
                    </p>
                  )}
                  {(pending ? e.image_brief : item.image_brief) && (
                    <p className="text-sm text-neutral-500">
                      Picture: {pending ? e.image_brief : item.image_brief}
                    </p>
                  )}
                </div>
              )}

              {pending && editing !== item.id && (
                <div className="mt-3 flex gap-2">
                  {!e.removed && (
                    <button
                      type="button"
                      onClick={() => setEditing(item.id)}
                      className="min-h-10 rounded-lg border border-neutral-300 px-3 text-sm font-semibold"
                    >
                      Edit
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setEdits({ ...edits, [item.id]: { ...e, removed: !e.removed } })}
                    className="min-h-10 rounded-lg border border-neutral-300 px-3 text-sm font-semibold"
                  >
                    {e.removed ? "Keep this post" : "Remove"}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {error && (
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
          {error}
        </p>
      )}

      {pending && !redo && (
        <div className="sticky bottom-3 flex flex-wrap gap-2 rounded-2xl border border-neutral-200 bg-white p-3 shadow-lg">
          <button
            type="button"
            disabled={busy || kept === 0}
            onClick={() => void send("APPROVE")}
            className="min-h-12 flex-1 rounded-xl bg-green-600 px-4 font-bold text-white disabled:opacity-50"
          >
            {busy ? "Saving…" : `Approve calendar (${kept} post${kept === 1 ? "" : "s"})`}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setRedo(true)}
            className="min-h-12 rounded-xl border border-neutral-300 px-4 font-semibold"
          >
            Ask for a new plan
          </button>
        </div>
      )}
      {pending && redo && (
        <div className="space-y-2 rounded-2xl border border-neutral-200 bg-white p-4">
          <label htmlFor="redo-note" className="block font-semibold">
            What should the AI change?
          </label>
          <textarea
            id="redo-note"
            value={note}
            maxLength={1000}
            rows={3}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. More about drain cleaning, nothing about water heaters this month."
            className="w-full rounded-lg border border-neutral-300 p-2"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || !note.trim()}
              onClick={() => void send("REDO")}
              className="min-h-11 rounded-xl bg-neutral-900 px-4 font-semibold text-white disabled:opacity-50"
            >
              {busy ? "Sending…" : "Send to the AI"}
            </button>
            <button
              type="button"
              onClick={() => setRedo(false)}
              className="min-h-11 rounded-xl px-4 font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function StatusChip({ status }: { status: CalendarData["status"] }) {
  const map = {
    generating: ["Being planned", "bg-neutral-100 text-neutral-700"],
    pending_approval: ["Waiting for your approval", "bg-amber-100 text-amber-900"],
    approved: ["Approved", "bg-green-100 text-green-900"],
    failed: ["Couldn't be planned", "bg-red-100 text-red-900"],
  } as const;
  const [label, cls] = map[status];
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${cls}`}>{label}</span>;
}

function ItemStatus({ item, slug }: { item: CalendarItem; slug: string }) {
  if (item.status === "removed") return <span className="text-xs text-neutral-500">Removed</span>;
  if (item.status === "skipped")
    return <span className="text-xs text-neutral-500">Skipped (date passed)</span>;
  if (item.status === "planned") return <span className="text-xs text-neutral-500">Planned</span>;
  if (item.status === "post_created" && item.post) {
    const label = POST_STATUS[item.post.status] ?? item.post.status;
    return item.post.status === "pending_approval" ? (
      <Link
        href={`/c/${slug}/post/${item.post.id}`}
        className="text-xs font-semibold text-amber-800 underline"
      >
        {label}
      </Link>
    ) : (
      <span className="text-xs text-neutral-600">{label}</span>
    );
  }
  return null;
}

function Field({
  label,
  value,
  max,
  multiline,
  onChange,
}: {
  label: string;
  value: string;
  max: number;
  multiline?: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <label className="block text-sm">
      <span className="font-semibold">{label}</span>
      {multiline ? (
        <textarea
          value={value}
          maxLength={max}
          rows={3}
          onChange={(e) => onChange(e.target.value)}
          className="mt-1 w-full rounded-lg border border-neutral-300 p-2"
        />
      ) : (
        <input
          value={value}
          maxLength={max}
          onChange={(e) => onChange(e.target.value)}
          className="mt-1 min-h-10 w-full rounded-lg border border-neutral-300 px-2"
        />
      )}
    </label>
  );
}

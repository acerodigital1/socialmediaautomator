"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildTiles, type PlatformRow } from "@/lib/approver/days";
import { fetchMemberNames, fetchPlatformRows, fetchPostLists } from "@/lib/approver/queries";
import { isScheduled, scheduledLabel } from "@/lib/approver/schedule";
import {
  namesFromHistory,
  type ApproverClient,
  type ApproverPost,
  type PostLists,
} from "@/lib/approver/types";
import { useDecisions, type Toast } from "@/lib/approver/use-decisions";
import type { DecisionResponse } from "@/lib/contracts/approver";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { timeAgo } from "@/lib/time";
import { useDocumentTitle } from "@/lib/use-document-title";
import { ApproverHeader, type SwitcherClient } from "./approver-header";
import { PostCard } from "./post-card";
import { RejectDialog, type RejectTarget } from "./reject-dialog";
import { PlatformTiles } from "./tiles";
import { NotificationCard } from "@/components/pwa/notification-card";

type Tab = "pending" | "posted" | "scrapped";
const TABS: { id: Tab; label: string }[] = [
  { id: "pending", label: "Pending" },
  { id: "posted", label: "Posted" },
  { id: "scrapped", label: "Scrapped" },
];

export function ApproverApp(props: {
  client: ApproverClient;
  initialLists: PostLists;
  initialPlatforms: PlatformRow[];
  initialNames: Record<string, string>;
  switcher: SwitcherClient[];
  userEmail: string | null;
  initialTab: Tab;
  /** The latest monthly content calendar (D90), if there is one. */
  calendar?: { status: string; month: string } | null;
}) {
  const { client } = props;
  const db = useMemo(() => createSupabaseBrowserClient(), []);
  const [lists, setLists] = useState<PostLists>(props.initialLists);
  const [platforms, setPlatforms] = useState<PlatformRow[]>(props.initialPlatforms);
  const [names, setNames] = useState(() => ({
    ...namesFromHistory([
      ...props.initialLists.pending,
      ...props.initialLists.posted,
      ...props.initialLists.scrapped,
    ]),
    ...props.initialNames,
  }));
  const [tab, setTab] = useState<Tab>(props.initialTab);
  const [selected, setSelected] = useState<Record<Tab, string | null>>({
    pending: null,
    posted: null,
    scrapped: null,
  });
  const [rejecting, setRejecting] = useState<ApproverPost | null>(null);
  const [live, setLive] = useState<"connecting" | "live" | "polling">("connecting");
  const [loadError, setLoadError] = useState(false);
  const [online, setOnline] = useState(true);
  const [help, setHelp] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const pendingIdsRef = useRef(new Set(props.initialLists.pending.map((p) => p.id)));
  const selectedRef = useRef(selected);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  const describe = useCallback(
    (
      decidedBy: string | null | undefined,
      status: string | undefined,
      at: string | null | undefined,
      knownName?: string | null,
    ) => {
      const who = knownName || (decidedBy && names[decidedBy]) || "another approver";
      const verb =
        status === "publishing" || status === "posted"
          ? "Already approved"
          : status === "scrapped"
            ? "Already scrapped"
            : status === "generating"
              ? "Already rejected"
              : "Already decided";
      return `${verb} by ${who}${at ? ` ${timeAgo(at)}` : ""}.`;
    },
    [names],
  );

  const toastRef = useRef<(t: Toast) => void>(() => {});
  const hiddenRef = useRef<Map<string, number>>(new Map());

  const refetch = useCallback(async () => {
    try {
      const [next, rows] = await Promise.all([
        fetchPostLists(db, client.id),
        fetchPlatformRows(db, client.id),
      ]);
      setLoadError(false);
      // A post that left "pending" without us deciding it: someone else decided (§8.2).
      const nextIds = new Set(next.pending.map((p) => p.id));
      const gone = [...pendingIdsRef.current].filter((id) => !nextIds.has(id));
      pendingIdsRef.current = nextIds;
      // Prefer the post on screen (desktop selection), else the first one that vanished.
      const external = gone.filter((id) => !hiddenRef.current.has(id));
      const shown = selectedRef.current.pending;
      const watched = shown && external.includes(shown) ? shown : external[0];
      if (watched) {
        const { data } = await db
          .from("posts")
          .select("status, decided_by, decided_at")
          .eq("id", watched)
          .maybeSingle<{ status: string; decided_by: string | null; decided_at: string | null }>();
        if (data)
          toastRef.current({
            kind: "info",
            text: describe(data.decided_by, data.status, data.decided_at),
            id: Date.now(),
          });
      }
      setLists(next);
      setPlatforms(rows);
    } catch {
      setLoadError(true);
    }
  }, [db, client.id, describe]);

  const decisions = useDecisions({
    onSettled: () => void refetch(),
    describeIgnore: (r: DecisionResponse) =>
      describe(r.decided_by, r.status, r.decided_at, r.decided_by_name),
  });
  const { hidden: hiddenIds, setToast: setDecisionToast } = decisions;
  useEffect(() => {
    hiddenRef.current = hiddenIds;
    toastRef.current = setDecisionToast;
  }, [hiddenIds, setDecisionToast]);

  // Live updates: Supabase Realtime on this client's posts, with 20s polling as a fallback.
  // Subscribes once per client; the latest refetch is called through a ref so the channel
  // isn't torn down and recreated whenever state changes.
  const refetchRef = useRef(refetch);
  useEffect(() => {
    refetchRef.current = refetch;
  }, [refetch]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void refetchRef.current(), 250);
    };
    const filter = `client_id=eq.${client.id}`;
    const channel = db
      .channel(`approver:${client.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "posts", filter }, soon)
      .on("postgres_changes", { event: "*", schema: "public", table: "platform_status", filter }, soon)
      .subscribe((status) => setLive(status === "SUBSCRIBED" ? "live" : "polling"));
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") void refetchRef.current();
    }, 20_000);
    const onVisible = () => document.visibilityState === "visible" && void refetchRef.current();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      void db.removeChannel(channel);
    };
  }, [db, client.id]);

  useEffect(() => {
    void fetchMemberNames(db, client.id).then((n) => setNames((old) => ({ ...old, ...n })));
  }, [db, client.id]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      clearInterval(t);
    };
  }, []);

  const visible: PostLists = useMemo(
    () => ({
      pending: lists.pending.filter((p) => decisions.hidden.get(p.id) !== p.attempt),
      posted: lists.posted,
      scrapped: lists.scrapped,
      fixing: lists.fixing.filter((p) => !lists.pending.some((q) => q.id === p.id)),
    }),
    [lists, decisions.hidden],
  );
  const current = visible[tab];
  const selectedPost = current.find((p) => p.id === selected[tab]) ?? current[0] ?? null;
  const pendingCount = visible.pending.length;

  const changeTab = (t: Tab) => {
    setTab(t);
    const url = new URL(window.location.href);
    if (t === "pending") url.searchParams.delete("tab");
    else url.searchParams.set("tab", t);
    window.history.replaceState(null, "", url);
  };

  const approve = useCallback(
    (post: ApproverPost, caption: string | null = null) => decisions.schedule(post, "APPROVE", null, caption),
    [decisions],
  );
  const confirmReject = (note: string | null, target: RejectTarget) => {
    if (rejecting) decisions.schedule(rejecting, target === "tech" ? "FIX" : "REJECT", note);
    setRejecting(null);
  };

  // Desktop keyboard shortcuts (§8.2).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!window.matchMedia("(min-width: 1024px)").matches) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest("input, textarea, select, [contenteditable=true]") || rejecting) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const list = visible[tab];
      const idx = Math.max(
        0,
        list.findIndex((p) => p.id === selectedPost?.id),
      );
      const select = (i: number) => {
        const p = list[Math.min(list.length - 1, Math.max(0, i))];
        if (p) {
          setSelected((s) => ({ ...s, [tab]: p.id }));
          document.getElementById(`item-${p.id}`)?.scrollIntoView({ block: "nearest" });
        }
      };
      switch (e.key) {
        case "j":
        case "ArrowDown":
          e.preventDefault();
          select(idx + 1);
          break;
        case "k":
        case "ArrowUp":
          e.preventDefault();
          select(idx - 1);
          break;
        case "a":
          if (tab === "pending" && selectedPost) approve(selectedPost);
          break;
        case "r":
          if (tab === "pending" && selectedPost) {
            e.preventDefault();
            setRejecting(selectedPost);
          }
          break;
        case "u":
          decisions.undo();
          break;
        case "?":
          setHelp((h) => !h);
          break;
        case "Escape":
          setHelp(false);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, tab, selectedPost, rejecting, approve, decisions]);

  const tiles = useMemo(() => buildTiles(platforms, client, new Date(now)), [platforms, client, now]);

  // Tab title with the pending count (§10 desktop badge).
  // Installed-app icon badge with the pending count, where supported (§10).
  useEffect(() => {
    const nav = navigator as Navigator & {
      setAppBadge?: (n?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (pendingCount > 0) void nav.setAppBadge?.(pendingCount).catch(() => {});
    else void nav.clearAppBadge?.().catch(() => {});
  }, [pendingCount]);

  useDocumentTitle(
    pendingCount ? `(${pendingCount}) Pending · ${client.name}` : `${client.name} · ACERO Posting Tool`,
  );

  return (
    <div
      className="flex min-h-dvh flex-col bg-neutral-50"
      style={{ ["--brand" as string]: client.brand_primary }}
    >
      <ApproverHeader client={client} switcher={props.switcher} userEmail={props.userEmail} live={live} />

      <main className="mx-auto w-full max-w-7xl flex-1 space-y-5 px-4 py-5">
        {!online && (
          <p
            role="status"
            className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
          >
            You&apos;re offline. Decisions can&apos;t be sent until you reconnect.
          </p>
        )}
        {loadError && (
          <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
            Couldn&apos;t refresh the posts.{" "}
            <button className="font-semibold underline" onClick={() => void refetch()}>
              Try again
            </button>
          </p>
        )}

        <NotificationCard slug={client.slug} kind="approver" />

        {props.calendar &&
          (props.calendar.status === "pending_approval" ? (
            <Link
              href={`/c/${client.slug}/calendar`}
              className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950"
            >
              <span>
                <span className="block font-bold">{props.calendar.month} content calendar is ready</span>
                <span className="text-sm">Check the AI&apos;s planned posts and approve the calendar.</span>
              </span>
              <span className="shrink-0 font-semibold underline">Review</span>
            </Link>
          ) : (
            <Link
              href={`/c/${client.slug}/calendar`}
              className="inline-block text-sm font-semibold text-neutral-700 underline"
            >
              Content calendar ({props.calendar.month})
            </Link>
          ))}

        <PlatformTiles tiles={tiles} clientId={client.id} />

        <div className="flex items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Posts"
            className="inline-flex rounded-xl border border-neutral-300 bg-white p-1"
          >
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => changeTab(t.id)}
                className={`flex min-h-10 items-center gap-1.5 rounded-lg px-4 text-sm font-semibold ${
                  tab === t.id ? "bg-neutral-900 text-white" : "text-neutral-700 hover:bg-neutral-100"
                }`}
              >
                {t.label}
                {t.id === "pending" && pendingCount > 0 && (
                  <span
                    className={`rounded-full px-1.5 text-xs ${tab === t.id ? "bg-white text-neutral-900" : "bg-red-600 text-white"}`}
                  >
                    {pendingCount}
                  </span>
                )}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setHelp((h) => !h)}
            className="hidden h-9 w-9 items-center justify-center rounded-full border border-neutral-300 bg-white font-bold lg:flex"
            aria-label="Keyboard shortcuts"
            aria-expanded={help}
          >
            ?
          </button>
        </div>

        {help && <ShortcutHelp onClose={() => setHelp(false)} />}

        {tab === "pending" && visible.fixing.length > 0 && <WithTechnician posts={visible.fixing} />}

        {current.length === 0 ? (
          <EmptyState tab={tab} />
        ) : (
          <>
            {/* Phone: single column */}
            <div className="space-y-5 lg:hidden">
              {tab === "pending" ? (
                current.map((p) => (
                  <PostCard
                    key={p.id}
                    post={p}
                    client={client}
                    stickyActions
                    onApprove={(c) => approve(p, c)}
                    onReject={() => setRejecting(p)}
                  />
                ))
              ) : (
                <ThumbGrid posts={current} tab={tab} slug={client.slug} timezone={client.timezone} />
              )}
            </div>

            {/* Desktop: two-pane review */}
            <div className="hidden gap-5 lg:grid lg:grid-cols-[minmax(280px,380px)_minmax(0,1fr)]">
              <div
                className="max-h-[calc(100dvh-220px)] space-y-2 overflow-y-auto pr-1"
                role="listbox"
                aria-label={`${tab} posts`}
              >
                {tab === "pending" ? (
                  current.map((p) => (
                    <QueueItem
                      key={p.id}
                      post={p}
                      maxAttempts={client.max_attempts}
                      active={p.id === selectedPost?.id}
                      onSelect={() => setSelected((s) => ({ ...s, pending: p.id }))}
                    />
                  ))
                ) : (
                  <ThumbGrid
                    posts={current}
                    tab={tab}
                    slug={client.slug}
                    timezone={client.timezone}
                    selectedId={selectedPost?.id}
                    onSelect={(id) => setSelected((s) => ({ ...s, [tab]: id }))}
                  />
                )}
              </div>
              <div>
                {selectedPost && (
                  <PostCard
                    key={selectedPost.id}
                    post={selectedPost}
                    client={client}
                    large
                    showHistory
                    onApprove={tab === "pending" ? (c) => approve(selectedPost, c) : undefined}
                    onReject={tab === "pending" ? () => setRejecting(selectedPost) : undefined}
                  />
                )}
              </div>
            </div>
          </>
        )}
      </main>

      <RejectDialog
        open={!!rejecting}
        finalVersion={!!rejecting && rejecting.attempt >= client.max_attempts}
        techName={rejecting?.tech_name ?? null}
        ownDesign={rejecting?.source === "own"}
        onCancel={() => setRejecting(null)}
        onConfirm={confirmReject}
      />
      <ToastView
        toast={decisions.toast}
        onUndo={() => decisions.undo()}
        onClose={() => decisions.setToast(null)}
      />
    </div>
  );
}

function QueueItem({
  post,
  maxAttempts,
  active,
  onSelect,
}: {
  post: ApproverPost;
  maxAttempts: number;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      id={`item-${post.id}`}
      role="option"
      aria-selected={active}
      onClick={onSelect}
      className={`flex w-full items-center gap-3 rounded-xl border-2 bg-white p-2 text-left hover:border-neutral-400 ${
        active ? "border-[var(--brand)] shadow" : "border-transparent"
      }`}
    >
      <div className="h-20 w-16 shrink-0 overflow-hidden rounded-lg bg-neutral-100">
        {post.design_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={post.design_url} alt="" className="h-full w-full object-cover" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{post.service_label}</p>
        <p className="truncate text-sm text-neutral-600">{post.city}</p>
        <p className="text-xs text-neutral-500">
          {timeAgo(post.pending_since ?? post.created_at)} · v{post.attempt} of {maxAttempts}
        </p>
      </div>
    </button>
  );
}

function ThumbGrid({
  posts,
  tab,
  slug,
  timezone,
  selectedId,
  onSelect,
}: {
  posts: ApproverPost[];
  tab: "posted" | "scrapped" | "pending";
  slug: string;
  timezone: string;
  selectedId?: string;
  onSelect?: (id: string) => void;
}) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-2">
      {posts.map((p) => {
        const date = new Intl.DateTimeFormat("en-US", {
          timeZone: timezone,
          month: "short",
          day: "numeric",
        }).format(new Date(p.published_at ?? p.decided_at ?? p.created_at));
        const inner = (
          <>
            <div className="aspect-[4/5] overflow-hidden rounded-lg bg-neutral-100">
              {p.design_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={p.design_url}
                  alt={`${p.service_label} in ${p.city}`}
                  className="h-full w-full object-cover"
                  loading="lazy"
                />
              )}
            </div>
            <div className="mt-1.5 space-y-1 text-left">
              <p className="truncate text-sm font-semibold">{p.service_label}</p>
              <p className="text-xs text-neutral-600">
                {p.city} · {date}
              </p>
              {tab === "posted" && (
                <div className="flex flex-wrap gap-1">
                  {p.status === "publishing" &&
                    (isScheduled(p) ? (
                      <Chip tone="blue">Scheduled · {scheduledLabel(p.scheduled_for!, timezone)}</Chip>
                    ) : (
                      <Chip tone="blue">Publishing…</Chip>
                    ))}
                  {p.fb_permalink && <ChipLink href={p.fb_permalink}>Facebook</ChipLink>}
                  {p.ig_permalink && <ChipLink href={p.ig_permalink}>Instagram</ChipLink>}
                  {p.error && <Chip tone="amber">⚠ Partly failed</Chip>}
                </div>
              )}
              {tab === "scrapped" && (
                <p className="line-clamp-2 text-xs text-neutral-600">
                  {(p.history ?? [])
                    .filter((h) => h.kind === "rejected")
                    .map((h) => (h.kind === "rejected" ? (h.note ?? "No note") : ""))
                    .join(" · ") || "Scrapped automatically"}
                </p>
              )}
            </div>
          </>
        );
        return (
          <li key={p.id}>
            {onSelect ? (
              <button
                id={`item-${p.id}`}
                onClick={() => onSelect(p.id)}
                aria-pressed={selectedId === p.id}
                className={`block w-full rounded-xl border-2 bg-white p-2 ${selectedId === p.id ? "border-[var(--brand)]" : "border-transparent"}`}
              >
                {inner}
              </button>
            ) : (
              <Link href={`/c/${slug}/post/${p.id}`} className="block rounded-xl bg-white p-2">
                {inner}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Posts sent back to the technician, waiting for their fix. */
function WithTechnician({ posts }: { posts: ApproverPost[] }) {
  return (
    <section
      aria-labelledby="with-tech-h"
      className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3"
    >
      <h2 id="with-tech-h" className="text-sm font-bold text-amber-950">
        With the technician ({posts.length})
      </h2>
      <ul className="space-y-1.5">
        {posts.map((p) => (
          <li key={p.id} className="text-sm text-amber-950">
            <span className="font-semibold">
              {p.service_label} in {p.city}
            </span>
            {p.tech_name && <> · {p.tech_name}</>}
            {p.fix_requested_at && (
              <span className="text-amber-800"> · sent {timeAgo(p.fix_requested_at)}</span>
            )}
            {p.fix_note && <span className="block text-amber-900">“{p.fix_note}”</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Chip({ children, tone }: { children: React.ReactNode; tone: "blue" | "amber" }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone === "blue" ? "bg-blue-100 text-blue-900" : "bg-amber-100 text-amber-900"}`}
    >
      {children}
    </span>
  );
}

function ChipLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-900 hover:underline"
    >
      {children} ↗
    </a>
  );
}

function EmptyState({ tab }: { tab: Tab }) {
  const text = {
    pending: ["You're all caught up", "New posts appear here as soon as they're designed. We'll notify you."],
    posted: ["Nothing posted yet", "Approved posts show here with links to Facebook and Instagram."],
    scrapped: ["Nothing scrapped", "Posts rejected twice, or left too long, show here with their notes."],
  }[tab];
  return (
    <div className="rounded-2xl border border-dashed border-neutral-300 bg-white p-8 text-center">
      <p className="text-lg font-bold">{text[0]}</p>
      <p className="mt-1 text-neutral-600">{text[1]}</p>
    </div>
  );
}

function ShortcutHelp({ onClose }: { onClose: () => void }) {
  const rows = [
    ["J / ↓", "Next post"],
    ["K / ↑", "Previous post"],
    ["A", "Approve"],
    ["R", "Reject (opens the note box)"],
    ["Enter", "Confirm"],
    ["Esc", "Close"],
    ["U", "Undo (within 5 seconds)"],
    ["?", "Show or hide this help"],
  ];
  return (
    <div
      role="dialog"
      aria-label="Keyboard shortcuts"
      className="hidden rounded-xl border border-neutral-200 bg-white p-4 shadow lg:block"
    >
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-bold">Keyboard shortcuts</h2>
        <button onClick={onClose} className="min-h-9 px-2 text-sm underline">
          Close
        </button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt>
              <kbd className="rounded border border-neutral-300 bg-neutral-50 px-1.5 font-mono text-xs">
                {k}
              </kbd>
            </dt>
            <dd className="text-neutral-700">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function ToastView({
  toast,
  onUndo,
  onClose,
}: {
  toast: Toast | null;
  onUndo: () => void;
  onClose: () => void;
}) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!toast) return;
    if (toast.kind === "undo") {
      const tick = () => setLeft(Math.max(0, Math.ceil((toast.until - Date.now()) / 1000)));
      tick();
      const t = setInterval(tick, 250);
      return () => clearInterval(t);
    }
    const t = setTimeout(onClose, 5000);
    return () => clearTimeout(t);
  }, [toast, onClose]);
  if (!toast) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4 lg:bottom-6">
      <div
        role={toast.kind === "error" ? "alert" : "status"}
        className={`pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl px-4 py-3 text-white shadow-lg ${
          toast.kind === "error" ? "bg-red-800" : "bg-neutral-900"
        }`}
      >
        <span className="flex-1 text-sm">
          {toast.kind === "undo"
            ? `${toast.decision === "APPROVE" ? "Approved" : "Rejected"}. Sending in ${left}s.`
            : toast.text}
        </span>
        {toast.kind === "undo" ? (
          <button
            onClick={onUndo}
            className="min-h-10 rounded-lg bg-white px-3 text-sm font-bold text-neutral-900"
          >
            Undo <span className="hidden font-normal text-neutral-500 lg:inline">(U)</span>
          </button>
        ) : (
          <button onClick={onClose} className="min-h-10 px-2 text-sm underline" aria-label="Dismiss">
            OK
          </button>
        )}
      </div>
    </div>
  );
}

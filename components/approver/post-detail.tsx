"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { isScheduled, scheduledLabel } from "@/lib/approver/schedule";
import type { ApproverClient, ApproverPost } from "@/lib/approver/types";
import { POST_COLUMNS, namesFromHistory } from "@/lib/approver/types";
import { useDecisions } from "@/lib/approver/use-decisions";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { timeAgo } from "@/lib/time";
import { ToastView } from "./approver-app";
import { ApproverHeader, type SwitcherClient } from "./approver-header";
import { PostCard } from "./post-card";
import { RejectDialog } from "./reject-dialog";

const STATUS_TEXT: Record<string, string> = {
  queued: "Waiting in the queue to be designed.",
  generating: "A new version is being designed. We'll notify you when it's ready.",
  publishing: "Approved. Publishing to Facebook and Instagram now.",
  needs_fix: "Sent back to the technician to fix. It comes back here once they're done.",
  posted: "Posted.",
  scrapped: "Scrapped.",
  failed: "Publishing hit a problem. Our team has been notified.",
};

export function PostDetail({
  client,
  initialPost,
  names,
  switcher,
  userEmail,
}: {
  client: ApproverClient;
  initialPost: ApproverPost;
  names: Record<string, string>;
  switcher: SwitcherClient[];
  userEmail: string | null;
}) {
  const db = useMemo(() => createSupabaseBrowserClient(), []);
  const [post, setPost] = useState(initialPost);
  const [rejecting, setRejecting] = useState(false);
  const allNames = useMemo(() => ({ ...namesFromHistory([post]), ...names }), [post, names]);
  const [live, setLive] = useState<"connecting" | "live" | "polling">("connecting");

  const reload = useCallback(async () => {
    const { data } = await db
      .from("posts")
      .select(POST_COLUMNS)
      .eq("id", initialPost.id)
      .maybeSingle<ApproverPost>();
    if (data) setPost(data);
  }, [db, initialPost.id]);

  const decisions = useDecisions({
    onSettled: () => void reload(),
    describeIgnore: (r) =>
      `Already decided by ${r.decided_by_name || (r.decided_by && allNames[r.decided_by]) || "another approver"}${
        r.decided_at ? ` ${timeAgo(r.decided_at)}` : ""
      }.`,
  });

  useEffect(() => {
    const channel = db
      .channel(`post:${initialPost.id}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "posts", filter: `id=eq.${initialPost.id}` },
        () => void reload(),
      )
      .subscribe((s) => setLive(s === "SUBSCRIBED" ? "live" : "polling"));
    const poll = setInterval(() => document.visibilityState === "visible" && void reload(), 20_000);
    return () => {
      clearInterval(poll);
      void db.removeChannel(channel);
    };
  }, [db, initialPost.id, reload]);

  const decidedLocally = decisions.hidden.get(post.id) === post.attempt;
  const isPending = post.status === "pending_approval" && !decidedLocally;
  const decidedBy = post.decided_by ? (allNames[post.decided_by] ?? "another approver") : null;

  return (
    <div
      className="flex min-h-dvh flex-col bg-neutral-50"
      style={{ ["--brand" as string]: client.brand_primary }}
    >
      <ApproverHeader client={client} switcher={switcher} userEmail={userEmail} live={live} />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 py-5">
        <Link
          href={`/c/${client.slug}`}
          className="inline-flex min-h-10 items-center text-sm font-semibold underline underline-offset-4"
        >
          ← All posts
        </Link>
        {!isPending && (
          <p
            role="status"
            className="rounded-lg border border-neutral-200 bg-white p-3 text-sm text-neutral-800"
          >
            {decidedLocally
              ? "Decision recorded. You can undo for a few seconds."
              : isScheduled(post)
                ? `Approved. Scheduled to go out ${scheduledLabel(post.scheduled_for!, client.timezone)} (daily post limit).`
                : (STATUS_TEXT[post.status] ?? "")}
            {!decidedLocally && decidedBy && post.decided_at && post.status !== "queued" && (
              <>
                {" "}
                Decided by {decidedBy} {timeAgo(post.decided_at)}.
              </>
            )}
          </p>
        )}
        <PostCard
          post={post}
          client={client}
          large
          showHistory
          stickyActions
          onApprove={isPending ? (c) => decisions.schedule(post, "APPROVE", null, c) : undefined}
          onReject={isPending ? () => setRejecting(true) : undefined}
        />
        {post.status === "posted" && (
          <div className="flex flex-wrap gap-2 text-sm">
            {post.fb_permalink && (
              <a
                href={post.fb_permalink}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-10 rounded-lg border border-neutral-300 bg-white px-3 py-2 font-semibold"
              >
                View on Facebook ↗
              </a>
            )}
            {post.ig_permalink && (
              <a
                href={post.ig_permalink}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-10 rounded-lg border border-neutral-300 bg-white px-3 py-2 font-semibold"
              >
                View on Instagram ↗
              </a>
            )}
          </div>
        )}
      </main>
      <RejectDialog
        open={rejecting}
        finalVersion={post.attempt >= client.max_attempts}
        techName={post.tech_name}
        ownDesign={post.source === "own"}
        onCancel={() => setRejecting(false)}
        onConfirm={(note, target) => {
          setRejecting(false);
          decisions.schedule(post, target === "tech" ? "FIX" : "REJECT", note);
        }}
      />
      <ToastView
        toast={decisions.toast}
        onUndo={() => decisions.undo()}
        onClose={() => decisions.setToast(null)}
      />
    </div>
  );
}

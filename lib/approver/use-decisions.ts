"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DecisionResponse } from "@/lib/contracts/approver";
import type { ApproverPost } from "./types";

export const UNDO_MS = 5000;

export type Decision = "APPROVE" | "REJECT" | "FIX";
type Scheduled = {
  post: ApproverPost;
  decision: Decision;
  note: string | null;
  caption: string | null;
  timer: ReturnType<typeof setTimeout>;
  until: number;
};

export type Toast =
  | { kind: "undo"; postId: string; decision: Decision; until: number; label: string }
  | { kind: "info" | "error"; text: string; id: number };

function body(s: Pick<Scheduled, "decision" | "note" | "caption">) {
  return JSON.stringify({
    decision: s.decision,
    note: s.note || null,
    ...(s.decision === "APPROVE" && s.caption ? { caption: s.caption } : {}),
  });
}

/**
 * Optimistic decisions with a 5-second undo window (§8.2). The API is called only after the
 * window closes. If the page is closed during the window, the decision is still sent
 * (fetch keepalive on pagehide), so closing the app never silently drops an approval.
 */
export function useDecisions(opts: {
  onSettled: () => void;
  describeIgnore: (r: DecisionResponse) => string;
}) {
  const scheduled = useRef(new Map<string, Scheduled>());
  // post id → the attempt that was decided. Only that version is hidden, so a version 2 of the
  // same post (after a reject) shows up again as soon as it is ready.
  const [hidden, setHidden] = useState<Map<string, number>>(new Map());
  const [toast, setToast] = useState<Toast | null>(null);
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  });

  const send = useCallback(async (s: Scheduled) => {
    scheduled.current.delete(s.post.id);
    try {
      const res = await fetch(`/api/posts/${s.post.id}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body(s),
      });
      const json = (await res.json().catch(() => null)) as
        (DecisionResponse & { error?: { message: string } }) | null;
      if (!res.ok || !json) {
        setHidden((h) => {
          const n = new Map(h);
          n.delete(s.post.id);
          return n;
        });
        setToast({
          kind: "error",
          text: json?.error?.message ?? "Couldn't save your decision. Try again.",
          id: Date.now(),
        });
      } else if (json.action === "ignore") {
        setToast({ kind: "info", text: optsRef.current.describeIgnore(json), id: Date.now() });
      }
    } catch {
      setHidden((h) => {
        const n = new Map(h);
        n.delete(s.post.id);
        return n;
      });
      setToast({
        kind: "error",
        text: "No connection. Your decision wasn't saved; try again.",
        id: Date.now(),
      });
    } finally {
      setToast((t) => (t?.kind === "undo" && t.postId === s.post.id ? null : t));
      optsRef.current.onSettled();
    }
  }, []);

  const schedule = useCallback(
    (post: ApproverPost, decision: Decision, note: string | null = null, caption: string | null = null) => {
      if (scheduled.current.has(post.id)) return;
      const until = Date.now() + UNDO_MS;
      const s: Scheduled = {
        post,
        decision,
        note,
        caption,
        until,
        timer: setTimeout(() => void send(s), UNDO_MS),
      };
      scheduled.current.set(post.id, s);
      setHidden((h) => new Map(h).set(post.id, post.attempt));
      setToast({
        kind: "undo",
        postId: post.id,
        decision,
        until,
        label:
          decision === "APPROVE"
            ? "Approved. Publishing in 5 seconds."
            : decision === "FIX"
              ? `Sent to ${post.tech_name ?? "the technician"} to fix.`
              : "Rejected.",
      });
    },
    [send],
  );

  /** Undo the most recent decision still inside its window. */
  const undo = useCallback((postId?: string) => {
    const target =
      (postId && scheduled.current.get(postId)) ||
      [...scheduled.current.values()].sort((a, b) => b.until - a.until)[0];
    if (!target) return false;
    clearTimeout(target.timer);
    scheduled.current.delete(target.post.id);
    setHidden((h) => {
      const n = new Map(h);
      n.delete(target.post.id);
      return n;
    });
    setToast({ kind: "info", text: "Undone. Nothing was sent.", id: Date.now() });
    return true;
  }, []);

  useEffect(() => {
    const flush = () => {
      for (const s of scheduled.current.values()) {
        clearTimeout(s.timer);
        void fetch(`/api/posts/${s.post.id}/decision`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: body(s),
          keepalive: true,
        });
      }
      scheduled.current.clear();
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush(); // leaving the page within the app (client navigation) also sends
    };
  }, []);

  return { hidden, toast, setToast, schedule, undo };
}

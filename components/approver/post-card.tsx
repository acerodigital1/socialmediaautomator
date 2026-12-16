"use client";

import { useState } from "react";
import type { ApproverClient, ApproverPost } from "@/lib/approver/types";
import { timeAgo } from "@/lib/time";
import { VersionHistory } from "./version-history";

/**
 * One post for review (§8.2): design 4:5, caption, hashtags, details, version, original-photo
 * toggle and (when pending) Approve / Reject. Used in the phone feed, the desktop detail
 * pane and the post detail page.
 */
export function PostCard({
  post,
  client,
  onApprove,
  onReject,
  stickyActions = false,
  showHistory = false,
  large = false,
}: {
  post: ApproverPost;
  client: ApproverClient;
  onApprove?: (caption: string | null) => void;
  onReject?: () => void;
  stickyActions?: boolean;
  showHistory?: boolean;
  large?: boolean;
}) {
  const [showRaw, setShowRaw] = useState(false);
  const [rawUrl, setRawUrl] = useState<string | null>(null);
  const [rawError, setRawError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [caption, setCaption] = useState(post.caption ?? "");
  const pending = post.status === "pending_approval" && !!onApprove;
  const edited = caption.trim() !== (post.caption ?? "").trim() && caption.trim().length > 0;

  async function toggleRaw() {
    if (showRaw) return setShowRaw(false);
    setShowRaw(true);
    if (rawUrl) return;
    setRawError(null);
    try {
      const res = await fetch(`/api/posts/${post.id}/photo`);
      const body = (await res.json()) as { url?: string; error?: { message: string } };
      if (!res.ok || !body.url) throw new Error(body.error?.message ?? "Couldn't load the original photo.");
      setRawUrl(body.url);
    } catch (e) {
      setRawError((e as Error).message);
    }
  }

  const image = showRaw ? rawUrl : post.design_url;

  return (
    <article
      className="overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-sm"
      aria-label={`${post.service_label} in ${post.city}`}
    >
      <div className={`relative mx-auto aspect-[4/5] w-full bg-neutral-100 ${large ? "max-w-[600px]" : ""}`}>
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image}
            alt={
              showRaw
                ? `Original photo: ${post.service_label} in ${post.city}`
                : (post.alt_text ?? `Design for ${post.service_label} in ${post.city}`)
            }
            className="absolute inset-0 h-full w-full object-contain"
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-neutral-600">
            {showRaw ? (rawError ?? "Loading the original photo…") : "The design isn't ready yet."}
          </div>
        )}
        {showRaw && (
          <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2.5 py-1 text-xs font-semibold text-white">
            Original photo
          </span>
        )}
      </div>

      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-neutral-600">
          <span className="font-semibold text-neutral-900">{post.service_label}</span>
          <span aria-hidden>·</span>
          <span>{post.city}</span>
          {post.tech_name && (
            <>
              <span aria-hidden>·</span>
              <span>by {post.tech_name}</span>
            </>
          )}
          {post.source === "own" && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900">
              Technician&apos;s own design
            </span>
          )}
          {post.source === "calendar" && (
            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-900">
              AI calendar post
              {post.scheduled_for &&
                ` · goes out ${new Date(post.scheduled_for).toLocaleDateString("en-US", {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                })}`}
            </span>
          )}
          <span aria-hidden>·</span>
          <span>{timeAgo(post.created_at)}</span>
          {post.status === "pending_approval" && post.source !== "own" && (
            <span className="ml-auto rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-neutral-700">
              Version {post.attempt} of {client.max_attempts}
            </span>
          )}
        </div>

        {editing ? (
          <div className="space-y-1.5">
            <label htmlFor={`caption-${post.id}`} className="text-sm font-semibold">
              Caption
            </label>
            <textarea
              id={`caption-${post.id}`}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              rows={5}
              maxLength={2200}
              className="block w-full rounded-lg border border-neutral-300 p-3 text-base outline-none focus-visible:border-neutral-900"
            />
            <p className="text-xs text-neutral-500">
              Your edit is saved when you approve. The design stays the same.
            </p>
          </div>
        ) : (
          <p className="whitespace-pre-line text-[15px] leading-relaxed text-neutral-900">{post.caption}</p>
        )}
        {post.hashtags && <p className="text-sm text-blue-800">{post.hashtags}</p>}

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {client.show_raw_photo && (
            <button
              type="button"
              onClick={() => void toggleRaw()}
              className="min-h-10 font-medium underline underline-offset-4"
            >
              {showRaw ? "Show the design" : "View original photo"}
            </button>
          )}
          {pending && !editing && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="min-h-10 font-medium underline underline-offset-4"
            >
              Edit caption
            </button>
          )}
          {editing && (
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setCaption(post.caption ?? "");
              }}
              className="min-h-10 font-medium underline underline-offset-4"
            >
              Cancel edit
            </button>
          )}
        </div>

        {post.error && post.status === "posted" && (
          <p className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
            ⚠ {post.error}
          </p>
        )}

        {showHistory && <VersionHistory post={post} />}
      </div>

      {pending && (
        <div
          className={`flex gap-3 border-t border-neutral-200 bg-white p-3 ${
            stickyActions ? "sticky bottom-0 z-10 shadow-[0_-4px_12px_rgba(0,0,0,0.06)]" : ""
          }`}
        >
          <button
            type="button"
            onClick={onReject}
            className="h-12 flex-1 rounded-xl border-2 border-neutral-300 bg-white text-base font-bold text-neutral-900 hover:border-neutral-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
          >
            Reject
          </button>
          <button
            type="button"
            onClick={() => onApprove?.(edited ? caption.trim() : null)}
            className="h-12 flex-[2] rounded-xl text-base font-bold text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
            style={{ backgroundColor: "#15803d" }}
          >
            {edited ? "Approve with edit" : "Approve"}
          </button>
        </div>
      )}
    </article>
  );
}

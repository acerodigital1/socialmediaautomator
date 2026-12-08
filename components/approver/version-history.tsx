"use client";

import type { ApproverPost } from "@/lib/approver/types";
import { timeAgo } from "@/lib/time";

/** Earlier versions (rejected), fixes by the technician and caption edits, newest first (§8.2). */
export function VersionHistory({ post }: { post: ApproverPost }) {
  const entries = [...(post.history ?? [])].reverse();
  if (entries.length === 0) return null;
  return (
    <section aria-label="Version history" className="space-y-2 border-t border-neutral-100 pt-3">
      <h3 className="text-sm font-bold text-neutral-800">History</h3>
      <ol className="space-y-3">
        {entries.map((h, i) => {
          switch (h.kind) {
            case "rejected":
            case "fix_requested": {
              const rejected = h.kind === "rejected";
              return (
                <li key={i} className="flex gap-3">
                  <div className="h-20 w-16 shrink-0 overflow-hidden rounded bg-neutral-100">
                    {h.design_url && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={h.design_url}
                        alt={`Version ${h.attempt}`}
                        className="h-full w-full object-cover"
                        loading="lazy"
                      />
                    )}
                  </div>
                  <div className="min-w-0 text-sm">
                    <p className="font-semibold">
                      {rejected ? `Version ${h.attempt} rejected` : "Sent back to the technician"}
                      <span className="font-normal text-neutral-500">
                        {" "}
                        by {(rejected ? h.rejected_by_name : h.requested_by_name) ?? "an approver"} ·{" "}
                        {timeAgo(rejected ? h.rejected_at : h.requested_at)}
                      </span>
                    </p>
                    <p className="text-neutral-700">{h.note ? `“${h.note}”` : "No note."}</p>
                    {h.caption && <p className="mt-1 line-clamp-2 text-neutral-500">{h.caption}</p>}
                  </div>
                </li>
              );
            }
            case "fix_submitted": {
              const changes = [
                h.new_photo && "the photo",
                h.caption_after && "the caption",
                h.service_after && `service: ${h.service_before} → ${h.service_after}`,
                h.city_after && `city: ${h.city_before} → ${h.city_after}`,
              ].filter(Boolean);
              return (
                <li key={i} className="text-sm">
                  <p className="font-semibold">
                    Fixed by {h.tech_name ?? "the technician"}
                    <span className="font-normal text-neutral-500"> · {timeAgo(h.submitted_at)}</span>
                  </p>
                  <p className="text-neutral-700">
                    {changes.length > 0 ? `Changed ${changes.join(", ")}.` : "No changes, just a note."}
                  </p>
                  {h.note && <p className="text-neutral-700">“{h.note}”</p>}
                </li>
              );
            }
            case "caption_edit":
              return (
                <li key={i} className="text-sm">
                  <p className="font-semibold">
                    Caption edited
                    <span className="font-normal text-neutral-500">
                      {" "}
                      by {h.edited_by_name ?? "an approver"} · {timeAgo(h.edited_at)}
                    </span>
                  </p>
                  <p className="text-neutral-500 line-through">{h.before}</p>
                </li>
              );
          }
        })}
      </ol>
    </section>
  );
}

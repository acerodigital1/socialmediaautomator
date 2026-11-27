"use client";

import { useRouter } from "next/navigation";
import { StatusText, api, useAction } from "./ui";

/** Retry / Re-queue / Force scrap / Re-render (§8.3). Buttons follow what the RPCs allow. */
export function PostAdminActions({ postId, status }: { postId: string; status: string }) {
  const router = useRouter();
  const a = useAction();
  const act = (action: string, confirmText?: string, reason?: string) =>
    void a.run(async () => {
      if (confirmText && !confirm(confirmText)) return "Cancelled.";
      await api(`/api/admin/posts/${postId}/action`, {
        method: "POST",
        body: JSON.stringify({ action, ...(reason ? { reason } : {}) }),
      });
      router.refresh();
      return "Done.";
    });

  const buttons = [
    {
      action: "retry",
      label: "Retry",
      show: status === "failed",
      hint: "Republish, or redesign with the same version.",
    },
    {
      action: "requeue",
      label: "Re-queue",
      show: status === "failed" || status === "scrapped",
      hint: "Start over from the queue (version 1).",
    },
    {
      action: "rerender",
      label: "Re-render",
      show: status === "generating" || status === "pending_approval",
      hint: "Render again with the current template.",
    },
    {
      action: "force_scrap",
      label: "Force scrap",
      show: !["posted", "publishing", "scrapped"].includes(status),
      hint: "Scrap now; the next queued photo starts.",
      confirm: "Scrap this post? It can be re-queued later.",
    },
  ].filter((b) => b.show);

  return (
    <div className="space-y-2 rounded-xl border border-neutral-200 bg-white p-4">
      <h2 className="font-bold">Actions</h2>
      {buttons.length === 0 ? (
        <p className="text-sm text-neutral-500">No actions for a {status.replace("_", " ")} post.</p>
      ) : (
        <ul className="space-y-2">
          {buttons.map((b) => (
            <li key={b.action} className="flex items-center justify-between gap-3 text-sm">
              <span className="text-neutral-600">{b.hint}</span>
              <button
                onClick={() =>
                  act(b.action, b.confirm, b.action === "force_scrap" ? "Scrapped by an admin" : undefined)
                }
                disabled={a.status.kind === "busy"}
                className={`min-h-10 shrink-0 rounded-lg px-3 font-semibold ${
                  b.action === "force_scrap"
                    ? "border border-red-300 text-red-800"
                    : "bg-neutral-900 text-white"
                } disabled:opacity-50`}
              >
                {b.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      <StatusText status={a.status} />
    </div>
  );
}

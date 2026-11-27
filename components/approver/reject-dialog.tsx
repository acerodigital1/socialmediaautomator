"use client";

import { useEffect, useRef, useState } from "react";

const CHIPS = ["Different headline", "Wrong photo", "Too salesy", "Typo"];

/**
 * Reject with an optional note (§8.2): a bottom sheet on phones, a centred dialog on desktop.
 * Enter confirms (Shift+Enter for a new line), Esc closes.
 */
export function RejectDialog({
  open,
  finalVersion,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  finalVersion: boolean;
  onCancel: () => void;
  onConfirm: (note: string | null) => void;
}) {
  const [note, setNote] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setNote("");
      setTimeout(() => ref.current?.focus(), 30);
    }
  }, [open]);

  if (!open) return null;

  const confirm = () => onConfirm(note.trim() || null);
  const addChip = (chip: string) =>
    setNote((n) =>
      n.toLowerCase().includes(chip.toLowerCase()) ? n : n ? `${n.replace(/[.\s]+$/, "")}. ${chip}` : chip,
    );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 lg:items-center"
      onClick={onCancel}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reject-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg space-y-4 rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl lg:rounded-2xl"
      >
        <div>
          <h2 id="reject-title" className="text-lg font-bold">
            Reject this post?
          </h2>
          <p className="text-sm text-neutral-600">
            {finalVersion
              ? "This is the last version. Rejecting it scraps the post, and the next photo in the queue starts."
              : "We'll write new copy with a different layout and send it back to you."}
          </p>
        </div>
        <div className="space-y-2">
          <label htmlFor="reject-note" className="text-sm font-semibold">
            What should change? <span className="font-normal text-neutral-500">(optional)</span>
          </label>
          <textarea
            id="reject-note"
            ref={ref}
            value={note}
            maxLength={1000}
            rows={3}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                confirm();
              }
              if (e.key === "Escape") onCancel();
            }}
            className="block w-full rounded-lg border border-neutral-300 p-3 text-base outline-none focus-visible:border-neutral-900"
            placeholder="e.g. Mention it was same-day"
          />
          <div className="flex flex-wrap gap-2">
            {CHIPS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => addChip(c)}
                className="min-h-10 rounded-full border border-neutral-300 px-3 text-sm font-medium hover:bg-neutral-50"
              >
                {c}
              </button>
            ))}
          </div>
        </div>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="h-12 flex-1 rounded-xl border-2 border-neutral-300 font-bold hover:border-neutral-500"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={confirm}
            className="h-12 flex-[2] rounded-xl bg-red-700 font-bold text-white hover:bg-red-800"
          >
            {finalVersion ? "Reject and scrap" : "Reject"}
          </button>
        </div>
        <p className="hidden text-xs text-neutral-500 lg:block">
          Enter to confirm · Shift+Enter for a new line · Esc to close
        </p>
      </div>
    </div>
  );
}

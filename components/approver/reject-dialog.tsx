"use client";

import { useEffect, useRef, useState } from "react";

export type RejectTarget = "redesign" | "tech";

const CHIPS: Record<RejectTarget | "own", string[]> = {
  own: ["Typo in the caption", "Change the image", "Wrong phone number", "Wrong city"],
  redesign: ["Different headline", "Too salesy", "Typo"],
  tech: ["Retake the photo", "Photo is blurry", "Wrong service", "Wrong city"],
};

/**
 * Reject (§8.2): a bottom sheet on phones, a centred dialog on desktop. The approver says what's
 * wrong: the writing/design (AI redesign, as before) or the photo/job details (back to the
 * technician who took it, with a required note). Enter confirms, Esc closes.
 */
export function RejectDialog({
  open,
  finalVersion,
  techName,
  ownDesign = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  finalVersion: boolean;
  /** The technician who took the photo; null hides the "send back" choice. */
  techName?: string | null;
  /** The technician's own design (D88): it can only go back to them, never to an AI redesign. */
  ownDesign?: boolean;
  onCancel: () => void;
  onConfirm: (note: string | null, target: RejectTarget) => void;
}) {
  const [note, setNote] = useState("");
  const [target, setTarget] = useState<RejectTarget>("redesign");
  const [missingNote, setMissingNote] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setNote("");
      setTarget(ownDesign ? "tech" : "redesign");
      setMissingNote(false);
      setTimeout(() => ref.current?.focus(), 30);
    }
  }, [open, ownDesign]);

  if (!open) return null;

  const canSendBack = techName !== null && techName !== undefined;
  const who = techName?.trim() || "the technician";
  const confirm = () => {
    if (target === "tech" && !note.trim()) {
      setMissingNote(true);
      ref.current?.focus();
      return;
    }
    onConfirm(note.trim() || null, target);
  };
  const addChip = (chip: string) =>
    setNote((n) =>
      n.toLowerCase().includes(chip.toLowerCase()) ? n : n ? `${n.replace(/[.\s]+$/, "")}. ${chip}` : chip,
    );

  const option = (value: RejectTarget, title: string, detail: string) => (
    <label
      className={`flex cursor-pointer gap-3 rounded-xl border-2 p-3 ${
        target === value ? "border-neutral-900 bg-neutral-50" : "border-neutral-200"
      }`}
    >
      <input
        type="radio"
        name="reject-target"
        value={value}
        checked={target === value}
        onChange={() => {
          setTarget(value);
          setMissingNote(false);
        }}
        className="mt-1 h-5 w-5 accent-neutral-900"
      />
      <span>
        <span className="block font-semibold">{title}</span>
        <span className="block text-sm text-neutral-600">{detail}</span>
      </span>
    </label>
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
        className="max-h-[92dvh] w-full max-w-lg space-y-4 overflow-y-auto rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl lg:rounded-2xl"
      >
        <h2 id="reject-title" className="text-lg font-bold">
          What&apos;s wrong with this post?
        </h2>

        {ownDesign && (
          <p className="text-sm text-neutral-600">
            This is {who}&apos;s own design, so it goes back to {techName ? "them" : "the technician"} to fix.
            Tell them what to change.
          </p>
        )}
        {!ownDesign && canSendBack && (
          <div role="radiogroup" aria-label="What's wrong" className="space-y-2">
            {option(
              "redesign",
              "The writing or the design",
              finalVersion
                ? "This is the last version: rejecting scraps the post and the next photo starts."
                : "We'll write new copy with a different layout and send it back to you.",
            )}
            {option(
              "tech",
              "The photo or the job details",
              `Send it back to ${who} to retake the photo or correct the service or city. It comes back to you redesigned.`,
            )}
          </div>
        )}
        {!ownDesign && !canSendBack && (
          <p className="text-sm text-neutral-600">
            {finalVersion
              ? "This is the last version. Rejecting it scraps the post, and the next photo in the queue starts."
              : "We'll write new copy with a different layout and send it back to you."}
          </p>
        )}

        <div className="space-y-2">
          <label htmlFor="reject-note" className="text-sm font-semibold">
            {target === "tech" ? `What should ${who} fix?` : "What should change?"}{" "}
            <span className="font-normal text-neutral-500">
              {target === "tech" ? "(required)" : "(optional)"}
            </span>
          </label>
          <textarea
            id="reject-note"
            ref={ref}
            value={note}
            maxLength={1000}
            rows={3}
            aria-invalid={missingNote}
            onChange={(e) => {
              setNote(e.target.value);
              setMissingNote(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                confirm();
              }
              if (e.key === "Escape") onCancel();
            }}
            className={`block w-full rounded-lg border p-3 text-base outline-none focus-visible:border-neutral-900 ${
              missingNote ? "border-red-600" : "border-neutral-300"
            }`}
            placeholder={
              ownDesign
                ? "e.g. The phone number on the image is wrong"
                : target === "tech"
                  ? "e.g. Photo is dark, retake it in daylight"
                  : "e.g. Mention it was same-day"
            }
          />
          {missingNote && (
            <p role="alert" className="text-sm text-red-700">
              Tell {who} what to fix.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {CHIPS[ownDesign ? "own" : target].map((c) => (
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
            className={`h-12 flex-[2] rounded-xl font-bold text-white ${
              target === "tech" ? "bg-amber-700 hover:bg-amber-800" : "bg-red-700 hover:bg-red-800"
            }`}
          >
            {target === "tech" ? `Send to ${who}` : finalVersion ? "Reject and scrap" : "Reject"}
          </button>
        </div>
        <p className="hidden text-xs text-neutral-500 lg:block">
          Enter to confirm · Shift+Enter for a new line · Esc to close
        </p>
      </div>
    </div>
  );
}

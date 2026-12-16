/**
 * Pure parts of the upload queue (unit-tested without a browser).
 */

export type QueueStatus = "waiting" | "uploading" | "creating" | "failed";

export type QueueItem = {
  id: string;
  slug: string;
  createdAt: number;
  blob: Blob;
  contentType: "image/jpeg" | "image/png" | "image/webp";
  bytes: number;
  serviceLabel: string;
  city: string;
  /** Set for the technician's own design (D88): their caption and extra hashtags. */
  own?: { caption: string; hashtags: string };
  fileName: string;
  status: QueueStatus;
  attempts: number;
  nextAttemptAt: number;
  /** Set once the photo is in storage, so a retry only re-sends "create post". */
  photoPath?: string;
  error?: string;
};

export const MAX_BACKOFF_MS = 5 * 60 * 1000;

/** 2s, 4s, 8s … capped at 5 minutes. */
export function backoffMs(attempts: number): number {
  return Math.min(MAX_BACKOFF_MS, 2000 * 2 ** Math.max(0, attempts - 1));
}

export type StepError = { kind: "retry" | "permanent" | "reupload" | "auth"; message: string };

/** How to react to an HTTP failure from our API or Storage. */
export function classifyHttpError(status: number, message?: string): StepError {
  if (status === 401) return { kind: "auth", message: "Your login has expired. Log in again to send." };
  if (status === 422 && /photo_missing|didn't finish uploading/i.test(message ?? "")) {
    return { kind: "reupload", message: "Upload didn't finish. Retrying." };
  }
  if (status === 408 || status === 429 || status >= 500 || status === 0) {
    return {
      kind: "retry",
      message: status === 0 ? "No connection. Will retry." : "Server busy. Will retry.",
    };
  }
  return { kind: "permanent", message: message || `Couldn't send (error ${status}).` };
}

/** Items that may be processed now, oldest first. */
export function dueItems(items: QueueItem[], now: number): QueueItem[] {
  return items
    .filter((i) => i.status !== "failed" && i.nextAttemptAt <= now)
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** When the next retry is due (for scheduling a timer), or null. */
export function nextWake(items: QueueItem[]): number | null {
  const times = items.filter((i) => i.status !== "failed").map((i) => i.nextAttemptAt);
  return times.length ? Math.min(...times) : null;
}

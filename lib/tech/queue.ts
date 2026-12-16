"use client";

import {
  backoffMs,
  classifyHttpError,
  dueItems,
  nextWake,
  type QueueItem,
  type StepError,
} from "./queue-core";

/**
 * Offline-tolerant upload queue (§8.1). Items are stored in IndexedDB (photo blob included) so
 * nothing is lost if the signal drops or the tab closes. Each item:
 *   1. POST /api/tech/upload-url  → signed URL
 *   2. PUT the photo to Storage (XHR, for a progress bar)
 *   3. POST /api/tech/posts       → queued post (idempotent on photo_path)
 * Failures retry with backoff; "online", tab focus and a 30s timer also wake it.
 */

const DB_NAME = "acero-posts";
const STORE = "upload-queue";
const LOCK = "acero-posts-upload-queue";
const UPLOAD_CONCURRENCY = 3;

export type QueueSnapshot = {
  items: Omit<QueueItem, "blob">[];
  progress: Record<string, number>;
  online: boolean;
  authExpired: boolean;
  lastSent: number;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE))
        req.result.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => {
      db.close();
      resolve(req ? (req.result as T) : undefined);
    };
    t.onerror = () => {
      db.close();
      reject(t.error);
    };
  });
}

const allItems = async () => ((await tx<QueueItem[]>("readonly", (s) => s.getAll())) ?? []) as QueueItem[];
const putItem = (item: QueueItem) => tx("readwrite", (s) => s.put(item));
const deleteItem = (id: string) => tx("readwrite", (s) => s.delete(id));

class StepFailure extends Error {
  constructor(readonly step: StepError) {
    super(step.message);
  }
}

async function api<T>(url: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
  } catch {
    throw new StepFailure(classifyHttpError(0));
  }
  const json = (await res.json().catch(() => null)) as
    (T & { error?: { code?: string; message?: string } }) | null;
  if (!res.ok) {
    const code = json?.error?.code ?? "";
    throw new StepFailure(classifyHttpError(res.status, `${code} ${json?.error?.message ?? ""}`.trim()));
  }
  return json as T;
}

function putWithProgress(
  url: string,
  blob: Blob,
  contentType: string,
  onProgress: (p: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new StepFailure(classifyHttpError(xhr.status, `upload ${xhr.status}`)));
    xhr.onerror = () => reject(new StepFailure(classifyHttpError(0)));
    xhr.ontimeout = () => reject(new StepFailure(classifyHttpError(408)));
    xhr.timeout = 120_000;
    xhr.send(blob);
  });
}

type Listener = (s: QueueSnapshot) => void;

export class UploadQueue {
  private items: QueueItem[] = [];
  private progress: Record<string, number> = {};
  private listeners = new Set<Listener>();
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private authExpired = false;
  private lastSent = 0;
  private snapshot: QueueSnapshot;
  private started = false;

  constructor(private readonly slug: string) {
    this.snapshot = this.makeSnapshot();
  }

  /** Loads persisted items and starts listening for wake-up signals. Safe to call twice. */
  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.items = (await allItems()).filter((i) => i.slug === this.slug);
    // Anything interrupted mid-step goes back to waiting.
    for (const i of this.items) {
      if (i.status === "uploading" || i.status === "creating") {
        i.status = "waiting";
        await putItem(i);
      }
    }
    window.addEventListener("online", this.wake);
    window.addEventListener("offline", this.emit);
    document.addEventListener("visibilitychange", this.onVisible);
    setInterval(this.wake, 30_000);
    this.emit();
    this.wake();
  }

  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getSnapshot = () => this.snapshot;

  private makeSnapshot(): QueueSnapshot {
    return {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      items: this.items.map(({ blob, ...rest }) => rest),
      progress: { ...this.progress },
      online: typeof navigator === "undefined" ? true : navigator.onLine,
      authExpired: this.authExpired,
      lastSent: this.lastSent,
    };
  }

  private emit = () => {
    this.snapshot = this.makeSnapshot();
    for (const l of this.listeners) l(this.snapshot);
  };

  private onVisible = () => {
    if (document.visibilityState === "visible") this.wake();
  };

  async enqueue(
    entries: { blob: Blob; contentType: QueueItem["contentType"]; fileName: string }[],
    serviceLabel: string,
    city: string,
    own?: { caption: string; hashtags: string },
  ): Promise<void> {
    const now = Date.now();
    const created = entries.map((e, n) => ({
      id: crypto.randomUUID(),
      slug: this.slug,
      createdAt: now + n,
      blob: e.blob,
      contentType: e.contentType,
      bytes: e.blob.size,
      serviceLabel,
      city,
      own,
      fileName: e.fileName,
      status: "waiting" as const,
      attempts: 0,
      nextAttemptAt: now,
    }));
    for (const item of created) await putItem(item);
    this.items.push(...created);
    this.emit();
    this.wake();
  }

  async retryNow(id?: string): Promise<void> {
    this.authExpired = false;
    for (const i of this.items) {
      if (!id || i.id === id) {
        i.status = "waiting";
        i.nextAttemptAt = Date.now();
        i.error = undefined;
        await putItem(i);
      }
    }
    this.emit();
    this.wake();
  }

  async remove(id: string): Promise<void> {
    this.items = this.items.filter((i) => i.id !== id);
    delete this.progress[id];
    await deleteItem(id);
    this.emit();
  }

  wake = () => {
    if (this.running || this.authExpired) return;
    if (typeof navigator !== "undefined" && "locks" in navigator) {
      // One tab at a time processes the queue.
      void navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
        if (lock) await this.run();
      });
    } else {
      void this.run();
    }
  };

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    if (this.timer) clearTimeout(this.timer);
    try {
      // Re-read: another tab may have finished items.
      const stored = (await allItems()).filter((i) => i.slug === this.slug);
      this.items = stored;
      // Up to 3 uploads at once: faster on good connections, still gentle on poor ones.
      const due = dueItems(this.items, Date.now());
      let next = 0;
      const worker = async () => {
        while (next < due.length && !this.authExpired) await this.process(due[next++]);
      };
      await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, due.length) }, worker));
    } finally {
      this.running = false;
      this.emit();
      const wakeAt = nextWake(this.items);
      if (wakeAt !== null && !this.authExpired) {
        this.timer = setTimeout(this.wake, Math.max(500, wakeAt - Date.now()));
      }
    }
  }

  private async process(item: QueueItem): Promise<void> {
    try {
      if (!item.photoPath) {
        item.status = "uploading";
        this.progress[item.id] = 0;
        this.emit();
        const signed = await api<{ path: string; signedUrl: string }>("/api/tech/upload-url", {
          content_type: item.contentType,
          bytes: item.bytes,
        });
        await putWithProgress(signed.signedUrl, item.blob, item.contentType, (p) => {
          this.progress[item.id] = p;
          this.emit();
        });
        item.photoPath = signed.path;
        await putItem(item);
      }
      item.status = "creating";
      this.progress[item.id] = 1;
      this.emit();
      await api("/api/tech/posts", {
        photo_path: item.photoPath,
        service_label: item.serviceLabel,
        city: item.city,
        ...(item.own
          ? { mode: "own", caption: item.own.caption, hashtags: item.own.hashtags || undefined }
          : {}),
      });
      this.items = this.items.filter((i) => i.id !== item.id);
      delete this.progress[item.id];
      await deleteItem(item.id);
      this.lastSent = Date.now();
    } catch (err) {
      const step: StepError =
        err instanceof StepFailure
          ? err.step
          : { kind: "retry", message: "Something went wrong. Will retry." };
      delete this.progress[item.id];
      item.attempts += 1;
      item.error = step.message;
      if (step.kind === "auth") {
        this.authExpired = true;
        item.status = "waiting";
      } else if (step.kind === "permanent") {
        item.status = "failed";
      } else {
        if (step.kind === "reupload") item.photoPath = undefined;
        item.status = "waiting";
        item.nextAttemptAt = Date.now() + backoffMs(item.attempts);
      }
      await putItem(item);
    }
    this.emit();
  }
}

const queues = new Map<string, UploadQueue>();

/** One queue per client slug per page. */
export function getUploadQueue(slug: string): UploadQueue {
  let q = queues.get(slug);
  if (!q) {
    q = new UploadQueue(slug);
    queues.set(slug, q);
  }
  return q;
}

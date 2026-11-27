import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { hashPin, isValidPin, pinVersion, verifyPin } from "@/lib/auth/pin";
import { signTechToken, verifyTechToken } from "@/lib/auth/tech-session";
import { CreatePostRequest, PhotoPath, UploadUrlRequest, UploadUrlResponse } from "@/lib/contracts/tech";
import { N8nEvent } from "@/lib/n8n/events";
import { MAX_INPUT_BYTES, isHeic, targetSize, validatePhoto } from "@/lib/tech/image";
import { backoffMs, classifyHttpError, dueItems, nextWake, type QueueItem } from "@/lib/tech/queue-core";

const SECRET = "t".repeat(40);
const claims = { tid: crypto.randomUUID(), cid: crypto.randomUUID(), slug: "atp", pv: "abc123" };

describe("team PIN", () => {
  test("validates 4–8 digits", () => {
    expect(["1234", "12345678"].every(isValidPin)).toBe(true);
    expect(["123", "123456789", "12a4", ""].some(isValidPin)).toBe(false);
  });

  test("hashes with bcrypt and verifies", async () => {
    const hash = await hashPin("482913");
    expect(hash).toMatch(/^\$2[aby]\$10\$/);
    expect(await verifyPin("482913", hash)).toBe(true);
    expect(await verifyPin("482914", hash)).toBe(false);
    expect(await verifyPin("482913", null)).toBe(false);
  });

  test("pinVersion changes when the PIN is reset", async () => {
    const a = await hashPin("1111");
    const b = await hashPin("1111"); // same PIN, new salt = a reset
    expect(pinVersion(a)).toHaveLength(12);
    expect(pinVersion(a)).not.toBe(pinVersion(b));
    expect(pinVersion(a)).toBe(pinVersion(a));
  });
});

describe("tech session token (jose HS256)", () => {
  test("round-trips claims", async () => {
    const token = await signTechToken(claims, SECRET);
    expect(await verifyTechToken(token, SECRET)).toEqual(claims);
  });

  test("rejects a wrong secret, tampering, garbage and expiry", async () => {
    const token = await signTechToken(claims, SECRET);
    expect(await verifyTechToken(token, "x".repeat(40))).toBeNull();
    const [h, p, s] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...claims, cid: crypto.randomUUID() })).toString("base64url");
    expect(await verifyTechToken(`${h}.${forged}.${s}`, SECRET)).toBeNull();
    expect(await verifyTechToken(`${h}.${p}`, SECRET)).toBeNull();
    expect(await verifyTechToken(undefined, SECRET)).toBeNull();

    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 91 * 24 * 3600 * 1000);
    expect(await verifyTechToken(token, SECRET)).toBeNull();
    vi.useRealTimers();
  });
});

describe("upload contracts", () => {
  test("photo paths must be uploads/<slug>/<yyyy-mm>/<uuid>.<ext>", () => {
    const good = `uploads/atp/2026-11/${crypto.randomUUID()}.jpg`;
    expect(PhotoPath.safeParse(good).success).toBe(true);
    for (const bad of [
      "uploads/atp/2026-11/../../secrets.jpg",
      `brand/atp/2026-11/${crypto.randomUUID()}.jpg`,
      `uploads/atp/2026-11/${crypto.randomUUID()}.heic`,
      `uploads/ATP/2026-11/${crypto.randomUUID()}.jpg`,
    ]) {
      expect(PhotoPath.safeParse(bad).success, bad).toBe(false);
    }
  });

  test("upload-url accepts only converted image types up to 15 MB", () => {
    expect(UploadUrlRequest.safeParse({ content_type: "image/jpeg", bytes: 500_000 }).success).toBe(true);
    expect(UploadUrlRequest.safeParse({ content_type: "image/heic", bytes: 500_000 }).success).toBe(false);
    expect(UploadUrlRequest.safeParse({ content_type: "image/jpeg", bytes: 16 * 1024 * 1024 }).success).toBe(
      false,
    );
    expect(
      UploadUrlResponse.safeParse({
        path: `uploads/atp/2026-11/${crypto.randomUUID()}.jpg`,
        signedUrl: "https://x.supabase.co/storage/v1/object/upload/sign/uploads/a.jpg?token=t",
        token: "t",
      }).success,
    ).toBe(true);
  });

  test("create post body is strict", () => {
    const base = {
      photo_path: `uploads/atp/2026-11/${crypto.randomUUID()}.jpg`,
      service_label: "Leak Repair",
      city: "Plano",
    };
    expect(CreatePostRequest.safeParse(base).success).toBe(true);
    expect(CreatePostRequest.safeParse({ ...base, client_id: "x" }).success).toBe(false);
    expect(CreatePostRequest.safeParse({ ...base, city: " " }).success).toBe(false);
  });

  test("n8n events match §11.2", () => {
    const id = crypto.randomUUID();
    expect(N8nEvent.safeParse({ event: "post_queued", client_id: id, post_id: id }).success).toBe(true);
    expect(
      N8nEvent.safeParse({ event: "decision", client_id: id, post_id: id, action: "publish", note: null })
        .success,
    ).toBe(true);
    expect(N8nEvent.safeParse({ event: "sync_platforms", client_id: id }).success).toBe(true);
    expect(
      N8nEvent.safeParse({ event: "decision", client_id: id, post_id: id, action: "approve", note: null })
        .success,
    ).toBe(false);
  });
});

describe("photo preparation rules", () => {
  test("scales the longest side to 2048 and never enlarges", () => {
    expect(targetSize(4032, 3024)).toEqual({ width: 2048, height: 1536 });
    expect(targetSize(3024, 4032)).toEqual({ width: 1536, height: 2048 });
    expect(targetSize(1200, 900)).toEqual({ width: 1200, height: 900 });
    expect(targetSize(8000, 100)).toEqual({ width: 2048, height: 26 });
  });

  test("detects HEIC by type or extension (Windows reports an empty type)", () => {
    expect(isHeic({ name: "IMG_1234.HEIC", type: "" })).toBe(true);
    expect(isHeic({ name: "photo", type: "image/heif" })).toBe(true);
    expect(isHeic({ name: "photo.jpg", type: "image/jpeg" })).toBe(false);
  });

  test("per-file errors: not an image, too large, empty", () => {
    expect(validatePhoto({ name: "a.jpg", type: "image/jpeg", size: 1000 })).toBeNull();
    expect(validatePhoto({ name: "IMG.HEIC", type: "", size: 1000 })).toBeNull();
    expect(validatePhoto({ name: "notes.txt", type: "text/plain", size: 10 })).toMatch(/Not a photo/);
    expect(validatePhoto({ name: "big.jpg", type: "image/jpeg", size: MAX_INPUT_BYTES + 1 })).toMatch(
      /Too large/,
    );
    expect(validatePhoto({ name: "zero.png", type: "image/png", size: 0 })).toMatch(/empty/);
  });
});

describe("upload queue rules", () => {
  const item = (over: Partial<QueueItem>): QueueItem => ({
    id: crypto.randomUUID(),
    slug: "atp",
    createdAt: 0,
    blob: new Blob(),
    contentType: "image/jpeg",
    bytes: 1,
    serviceLabel: "Leak Repair",
    city: "Plano",
    fileName: "a.jpg",
    status: "waiting",
    attempts: 0,
    nextAttemptAt: 0,
    ...over,
  });

  test("backoff doubles from 2s and caps at 5 minutes", () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([2000, 4000, 8000, 16000]);
    expect(backoffMs(20)).toBe(300_000);
  });

  test("classifies failures", () => {
    expect(classifyHttpError(0).kind).toBe("retry");
    expect(classifyHttpError(503).kind).toBe("retry");
    expect(classifyHttpError(429).kind).toBe("retry");
    expect(classifyHttpError(401).kind).toBe("auth");
    expect(classifyHttpError(422, "photo_missing The photo didn't finish uploading").kind).toBe("reupload");
    expect(classifyHttpError(422, "unknown_city Pick one").kind).toBe("permanent");
    expect(classifyHttpError(403).kind).toBe("permanent");
  });

  test("due items are oldest first, skipping failed and not-yet-due ones", () => {
    const a = item({ createdAt: 2 });
    const b = item({ createdAt: 1 });
    const later = item({ createdAt: 0, nextAttemptAt: 5000 });
    const failed = item({ status: "failed" });
    expect(dueItems([a, b, later, failed], 1000).map((i) => i.createdAt)).toEqual([1, 2]);
    expect(nextWake([later, failed])).toBe(5000);
    expect(nextWake([failed])).toBeNull();
  });
});

describe("n8n client", () => {
  const event = {
    event: "post_queued" as const,
    client_id: crypto.randomUUID(),
    post_id: crypto.randomUUID(),
  };
  let env: NodeJS.ProcessEnv;
  beforeEach(() => {
    env = { ...process.env };
    process.env.N8N_MOCK = "false";
    process.env.N8N_WEBHOOK_URL = "https://n8n.test/webhook/sa";
    process.env.N8N_WEBHOOK_SECRET = "s".repeat(40);
  });
  afterEach(() => {
    process.env = env;
    vi.resetModules();
  });

  test("sends the secret header and JSON body; retries 5xx then succeeds", async () => {
    const { sendEvent } = await import("@/lib/n8n/client");
    const calls: RequestInit[] = [];
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      calls.push(init!);
      return new Response(null, { status: calls.length < 2 ? 502 : 200 });
    });
    const r = await sendEvent(event, { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r).toEqual({ delivered: true, attempts: 2 });
    expect((calls[0].headers as Record<string, string>)["x-sa-secret"]).toBe("s".repeat(40));
    expect(JSON.parse(calls[0].body as string)).toEqual(event);
  });

  test("does not retry a 400", async () => {
    vi.doMock("@/lib/supabase/service", () => ({
      createSupabaseServiceClient: () => ({ from: () => ({ insert: async () => ({ error: null }) }) }),
    }));
    const { sendEvent } = await import("@/lib/n8n/client");
    const fetchImpl = vi.fn(async () => new Response(null, { status: 400 }));
    const r = await sendEvent(event, { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r.delivered).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

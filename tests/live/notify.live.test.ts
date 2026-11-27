/**
 * LIVE test of POST /api/internal/notify against the real Supabase project in .env.local.
 * Run on demand (not part of `npm test`):  npm run test:live
 *
 * A local HTTPS stand-in plays the push service. Its throwaway certificate is trusted via
 * NODE_EXTRA_CA_CERTS (set by the npm script). TLS verification stays on. The test adds a
 * temporary approver membership and subscriptions, and removes them in `finally`.
 */
import { createECDH, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import https from "node:https";
// @ts-expect-error untyped helper shipped with web-push
import ece from "http_ece";
import { expect, test } from "vitest";

const CERT = "tests/live/.certs/push-cert.pem";
const KEY = "tests/live/.certs/push-key.pem";
const PORT = 4546;

type Device = { ecdh: ReturnType<typeof createECDH>; auth: string; p256dh: string };
const device = (): Device => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { ecdh, auth: randomBytes(16).toString("base64url"), p256dh: ecdh.getPublicKey("base64url") };
};
const decrypt = (d: Device, body: Buffer) =>
  JSON.parse(ece.decrypt(body, { version: "aes128gcm", privateKey: d.ecdh, authSecret: d.auth }).toString());

test("notify: every device of every recipient, 410 pruning, email fallback, tech nudges", async () => {
  expect(existsSync(CERT), "run `npm run test:live` (it creates the certificate)").toBe(true);
  process.loadEnvFile(".env.local");
  const { POST } = await import("@/app/api/internal/notify/route");
  const U = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const S = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const h = { apikey: S, Authorization: `Bearer ${S}`, "Content-Type": "application/json" };
  const rest = async (p: string, init: RequestInit = {}) => {
    const r = await fetch(`${U}/rest/v1/${p}`, {
      ...init,
      headers: { ...h, ...((init.headers as object) ?? {}) },
    });
    const t = await r.text();
    return t ? JSON.parse(t) : null;
  };

  const received: { id: string; ttl?: string; urgency?: string; auth: string; body: Buffer }[] = [];
  let mode: Record<string, number> = {};
  const server = https.createServer({ key: readFileSync(KEY), cert: readFileSync(CERT) }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const id = req.url!.split("/").pop()!;
      received.push({
        id,
        ttl: req.headers.ttl as string,
        urgency: req.headers.urgency as string,
        auth: String(req.headers.authorization).slice(0, 6),
        body: Buffer.concat(chunks),
      });
      res.writeHead(mode[id] ?? (req.url!.startsWith("/gone") ? 410 : 201)).end();
    });
  });
  await new Promise<void>((r) => server.listen(PORT, r));
  const notify = (body: unknown, secret = process.env.INTERNAL_API_SECRET!) =>
    POST(
      new Request("http://app/api/internal/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-sa-secret": secret },
        body: JSON.stringify(body),
      }),
    ).then(async (r) => ({ status: r.status, body: await r.json() }));

  const [client] = await rest("clients?select=id,slug&slug=eq.atp");
  const [admin] = await rest("members?select=user_id&client_id=is.null&role=eq.admin&limit=1");
  const [tech] = await rest(`techs?select=id&client_id=eq.${client.id}&name=eq.Test%20Tech`);
  const [post] = await rest(`posts?select=id,service_label,city&client_id=eq.${client.id}&limit=1`);
  expect(post, "needs at least one post (scripts/seed-test-posts.ts)").toBeTruthy();
  const phone = device();
  const laptop = device();
  const techPhone = device();
  const old = device();
  const base = `https://localhost:${PORT}`;

  try {
    await rest("members", {
      method: "POST",
      body: JSON.stringify({
        user_id: admin.user_id,
        client_id: client.id,
        role: "approver",
        display_name: "Notify Test",
        email: "notify-test@example.invalid",
        notify_email_fallback: true,
      }),
    });
    const row = (endpoint: string, d: Device, owner: object) => ({
      client_id: client.id,
      user_id: null,
      tech_id: null,
      endpoint,
      p256dh: d.p256dh,
      auth: d.auth,
      ...owner,
    });
    const ins = await rest("push_subscriptions", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify([
        row(`${base}/ok/phone`, phone, { user_id: admin.user_id }),
        row(`${base}/ok/laptop`, laptop, { user_id: admin.user_id }),
        row(`${base}/gone/old`, old, { user_id: admin.user_id }),
        row(`${base}/ok/tech`, techPhone, { tech_id: tech.id }),
      ]),
    });
    expect(Array.isArray(ins), JSON.stringify(ins)).toBe(true);

    expect((await notify({ client_id: client.id, audience: "both", type: "reminder" }, "wrong")).status).toBe(
      401,
    );
    expect(
      (await notify({ client_id: client.id, audience: "approvers", type: "post_ready" })).body.error.code,
    ).toBe("post_id_required");

    const r1 = await notify({ client_id: client.id, audience: "both", type: "post_ready", post_id: post.id });
    expect(r1.body).toEqual({ ok: true, delivered: 3, failed: 1, email_fallback: [] });
    const by = Object.fromEntries(received.map((x) => [x.id, x]));
    expect(decrypt(phone, by.phone.body)).toEqual({
      title: "New post ready",
      body: `${post.service_label} in ${post.city}. Tap to review.`,
      url: `/c/atp/post/${post.id}`,
      tag: `post-${post.id}`,
    });
    expect(decrypt(laptop, by.laptop.body).title).toBe("New post ready"); // phone AND laptop
    expect(by.phone.urgency).toBe("high");
    expect(by.phone.ttl).toBe("86400");
    expect(by.phone.auth).toBe("vapid ");
    expect(await rest(`push_subscriptions?select=id&endpoint=eq.${base}/gone/old`)).toEqual([]);

    // Every approver device fails → email fallback, failures counted.
    mode = { phone: 500, laptop: 500 };
    const r2 = await notify({
      client_id: client.id,
      audience: "approvers",
      type: "reminder",
      vars: { hours: 24 },
    });
    expect(r2.body).toEqual({
      ok: true,
      delivered: 0,
      failed: 2,
      email_fallback: [{ email: "notify-test@example.invalid", name: "Notify Test" }],
    });
    const counts = await rest(`push_subscriptions?select=failed_count&user_id=eq.${admin.user_id}`);
    expect(counts.map((c: { failed_count: number }) => c.failed_count)).toEqual([1, 1]);

    // Tech nudges open the upload screen.
    mode = {};
    received.length = 0;
    await notify({
      client_id: client.id,
      audience: "techs",
      type: "nudge_gap",
      vars: { platform: "Instagram", days: 7 },
    });
    expect(decrypt(techPhone, received.find((x) => x.id === "tech")!.body)).toMatchObject({
      title: "No Instagram post in 7 days",
      url: "/t/atp",
    });
  } finally {
    await rest(`push_subscriptions?endpoint=like.${base}*`, { method: "DELETE" });
    await rest(`members?user_id=eq.${admin.user_id}&client_id=eq.${client.id}`, { method: "DELETE" });
    server.close();
  }
}, 60_000);

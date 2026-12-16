import { describe, expect, test, vi } from "vitest";
import { verifyMetaPage } from "@/lib/admin/meta";
import {
  ClientCreate,
  ClientUpdate,
  MemberInvite,
  MetaConnect,
  PinRequest,
  TechCreate,
  PostAction,
} from "@/lib/contracts/admin-clients";

const reply = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("verifyMetaPage (§8.3 Verify)", () => {
  test("ok: page name and linked Instagram account; token only in the header", async () => {
    const f = reply(200, {
      name: "Anytime Plumbing",
      instagram_business_account: { id: "1784", username: "atp" },
    });
    const r = await verifyMetaPage("123456789", "EAAB-secret-token", { version: "v26.0", fetchImpl: f });
    expect(r).toEqual({ ok: true, page_name: "Anytime Plumbing", ig_user_id: "1784", ig_username: "atp" });
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toMatch(/^https:\/\/graph\.facebook\.com\/v26\.0\/123456789\?fields=/);
    expect(String(url)).not.toContain("EAAB");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer EAAB-secret-token");
  });

  test("ok without Instagram", async () => {
    const r = await verifyMetaPage("1", "t", { fetchImpl: reply(200, { name: "P" }) });
    expect(r).toEqual({ ok: true, page_name: "P", ig_user_id: null, ig_username: null });
  });

  test("invalid token (code 190) gets a hint", async () => {
    const r = await verifyMetaPage("1", "t", {
      fetchImpl: reply(400, { error: { message: "Invalid OAuth access token.", code: 190 } }),
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/invalid or expired/);
  });

  test("wrong page (code 100) gets a hint", async () => {
    const r = await verifyMetaPage("1", "t", {
      fetchImpl: reply(400, { error: { message: "Unsupported get request.", code: 100 } }),
    });
    if (!r.ok) expect(r.message).toMatch(/Check the Page ID/);
    else throw new Error("expected failure");
  });

  test("network failure", async () => {
    const f = vi.fn(async () => {
      throw new Error("ECONNRESET");
    }) as unknown as typeof fetch;
    expect(await verifyMetaPage("1", "t", { fetchImpl: f })).toEqual({
      ok: false,
      message: "Couldn't reach Facebook. Try again in a moment.",
    });
  });

  test("non-JSON error body", async () => {
    const f = vi.fn(async () => new Response("<html>", { status: 502 })) as unknown as typeof fetch;
    const r = await verifyMetaPage("1", "t", { fetchImpl: f });
    if (!r.ok) expect(r.message).toBe("Facebook answered 502.");
    else throw new Error("expected failure");
  });
});

describe("admin contracts", () => {
  test("ClientCreate lowercases the slug and rejects bad ones", () => {
    expect(
      ClientCreate.parse({ name: "Acme", slug: "Acme-Plumbing", timezone: "America/Chicago" }).slug,
    ).toBe("acme-plumbing");
    expect(ClientCreate.safeParse({ name: "Acme", slug: "-acme", timezone: "UTC" }).success).toBe(false);
    expect(ClientCreate.safeParse({ name: "Acme", slug: "a b", timezone: "UTC" }).success).toBe(false);
    expect(ClientCreate.safeParse({ name: "Acme", slug: "acme", timezone: "UTC", x: 1 }).success).toBe(false);
  });

  test("ClientUpdate: partial, strict, colours, badge length, amber ≤ red", () => {
    expect(ClientUpdate.safeParse({ post_to_fb: false }).success).toBe(true);
    expect(ClientUpdate.safeParse({ brand_primary: "blue" }).success).toBe(false);
    expect(ClientUpdate.safeParse({ unknown: true }).success).toBe(false);
    expect(
      ClientUpdate.safeParse({ services: [{ label: "Drain Cleaning", short: "Drain Cleaning" }] }).success,
    ).toBe(true);
    expect(ClientUpdate.safeParse({ services: [{ label: "X", short: "One two three four" }] }).success).toBe(
      false,
    );
    expect(ClientUpdate.safeParse({ amber_days: 5, red_days: 3 }).success).toBe(false);
    expect(ClientUpdate.safeParse({ amber_days: 3, red_days: 5 }).success).toBe(true);
    expect(ClientUpdate.safeParse({ logo_path: "brand/atp/logo.png" }).success).toBe(true);
    expect(ClientUpdate.safeParse({ logo_path: "../secret" }).success).toBe(false);
    expect(
      ClientUpdate.safeParse({
        caption_instructions: "Say 24/7",
        caption_examples: ["One", "Two"],
        learn_from_approved: false,
      }).success,
    ).toBe(true);
    expect(ClientUpdate.safeParse({ caption_examples: ["1", "2", "3", "4", "5", "6"] }).success).toBe(false);
  });

  test("PIN, invite, Meta, post action", () => {
    expect(PinRequest.safeParse({ pin: "1234" }).success).toBe(true);
    expect(PinRequest.safeParse({ pin: "12a4" }).success).toBe(false);
    expect(PinRequest.safeParse({ pin: "123" }).success).toBe(false);
    expect(TechCreate.safeParse({ name: "Jose", pin: "4321" }).success).toBe(true);
    expect(TechCreate.safeParse({ name: "Jose" }).success).toBe(false);
    expect(TechCreate.safeParse({ name: "Jose", pin: "12" }).success).toBe(false);
    const inv = MemberInvite.parse({ email: " Pat@Example.COM ", display_name: "Pat" });
    expect(inv).toEqual({ email: "pat@example.com", display_name: "Pat", role: "approver" });
    expect(MemberInvite.safeParse({ email: "nope", display_name: "Pat" }).success).toBe(false);
    expect(MetaConnect.safeParse({ fb_page_id: "abc", token: "x".repeat(30) }).success).toBe(false);
    expect(MetaConnect.safeParse({ fb_page_id: "123456789", token: "short" }).success).toBe(false);
    expect(PostAction.safeParse({ action: "delete" }).success).toBe(false);
    expect(PostAction.safeParse({ action: "force_scrap", reason: "dup" }).success).toBe(true);
  });
});

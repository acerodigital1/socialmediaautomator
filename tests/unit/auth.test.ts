import { describe, expect, test } from "vitest";
import { isAdminEmail, parseAdminEmails } from "@/lib/auth/admin-emails";
import { safeNext } from "@/lib/auth/safe-next";
import { isInternalRequest, secretsMatch } from "@/lib/api/internal-auth";

describe("ADMIN_EMAILS parsing", () => {
  test("splits on commas, semicolons and spaces, lowercases, drops junk", () => {
    expect([...parseAdminEmails(" A@x.com, b@Y.com;c@z.com  nope ")]).toEqual([
      "a@x.com",
      "b@y.com",
      "c@z.com",
    ]);
  });

  test("matches case-insensitively and never matches empty input", () => {
    expect(isAdminEmail("Deepak@Example.com", "deepak@example.com")).toBe(true);
    expect(isAdminEmail("other@example.com", "deepak@example.com")).toBe(false);
    expect(isAdminEmail("", "")).toBe(false);
    expect(isAdminEmail(null, "a@b.com")).toBe(false);
    expect(isAdminEmail("a@b.com", undefined)).toBe(false);
  });
});

describe("safeNext", () => {
  test.each([
    ["/admin", "/admin"],
    ["/c/atp?tab=posted", "/c/atp?tab=posted"],
    ["//evil.com", "/"],
    ["/\\evil.com", "/"],
    ["https://evil.com", "/"],
    ["javascript:alert(1)", "/"],
    ["/ok\n", "/"],
    ["", "/"],
    [null, "/"],
  ])("%s -> %s", (input, expected) => {
    expect(safeNext(input)).toBe(expected);
  });
});

describe("internal secret", () => {
  const secret = "s".repeat(40);

  test("accepts only the exact secret", () => {
    expect(secretsMatch(secret, secret)).toBe(true);
    expect(secretsMatch(`${secret}x`, secret)).toBe(false);
    expect(secretsMatch("", secret)).toBe(false);
    expect(secretsMatch(null, secret)).toBe(false);
    expect(secretsMatch(secret, "")).toBe(false);
  });

  test("reads the x-sa-secret header", () => {
    const ok = new Request("http://x/api/internal/health", { headers: { "x-sa-secret": secret } });
    const bad = new Request("http://x/api/internal/health", { headers: { "x-sa-secret": "nope" } });
    const none = new Request("http://x/api/internal/health");
    expect(isInternalRequest(ok, secret)).toBe(true);
    expect(isInternalRequest(bad, secret)).toBe(false);
    expect(isInternalRequest(none, secret)).toBe(false);
  });
});

import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { GET } from "@/app/api/internal/health/route";
import { ErrorBody, HealthResponse } from "@/lib/contracts/common";

const SECRET = "x".repeat(48);

describe("GET /api/internal/health", () => {
  let previous: string | undefined;
  beforeEach(() => {
    previous = process.env.INTERNAL_API_SECRET;
    process.env.INTERNAL_API_SECRET = SECRET;
  });
  afterEach(() => {
    process.env.INTERNAL_API_SECRET = previous;
  });

  test("401 with the standard error shape when the secret is missing", async () => {
    const res = await GET(new Request("http://app/api/internal/health"));
    expect(res.status).toBe(401);
    const body = ErrorBody.parse(await res.json());
    expect(body.error.code).toBe("unauthorized");
  });

  test("200 with { ok, version, time } for the right secret", async () => {
    const res = await GET(
      new Request("http://app/api/internal/health", { headers: { "x-sa-secret": SECRET } }),
    );
    expect(res.status).toBe(200);
    const body = HealthResponse.parse(await res.json());
    expect(body.ok).toBe(true);
  });
});

import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

/** Constant-time comparison of two secrets (hashes first so lengths always match). */
export function secretsMatch(given: string | null | undefined, expected: string): boolean {
  if (!given || !expected) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** n8n -> app: header `x-sa-secret` must equal INTERNAL_API_SECRET (§11). */
export function isInternalRequest(request: Request, expected: string): boolean {
  return secretsMatch(request.headers.get("x-sa-secret"), expected);
}

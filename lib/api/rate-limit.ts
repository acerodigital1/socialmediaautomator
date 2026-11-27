import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * Fixed-window rate limit backed by Postgres (rate_limit_hit), so it holds across serverless
 * instances (DECISIONS D16). Returns true while the caller is within the limit.
 *
 * failClosed: for security limits (PIN guessing) a database error blocks the request;
 * for convenience limits it lets the request through.
 */
export async function rateLimit(
  key: string,
  max: number,
  windowSeconds: number,
  { failClosed = false }: { failClosed?: boolean } = {},
): Promise<boolean> {
  const { data, error } = await createSupabaseServiceClient().rpc("rate_limit_hit", {
    p_key: key,
    p_max: max,
    p_window_seconds: windowSeconds,
  });
  if (error) {
    console.error("[rate-limit]", key.split(":")[0], error.message);
    return !failClosed;
  }
  return data === true;
}

/** Best-effort client IP (Vercel sets x-forwarded-for; the first entry is the client). */
export function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return request.headers.get("x-real-ip") ?? "unknown";
}

/**
 * Returns `next` only if it's a same-origin path ("/admin", "/c/atp?tab=posted").
 * Blocks open redirects such as "//evil.com", "/\evil.com" and "https://evil.com".
 */
export function safeNext(next: string | null | undefined, fallback = "/"): string {
  if (!next || typeof next !== "string") return fallback;
  if (!next.startsWith("/")) return fallback;
  if (next.startsWith("//") || next.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f]/.test(next)) return fallback;
  return next;
}

/**
 * Posts held back by the client's daily post limit (migration 000007) stay "publishing" with
 * scheduled_for set. These helpers turn that into words in the client's time zone.
 */

export function isScheduled(p: { status: string; scheduled_for?: string | null }): boolean {
  return p.status === "publishing" && !!p.scheduled_for;
}

/** "Thu, Dec 3, 9:00 AM" (or "Today, 9:00 AM" / "Tomorrow, 9:00 AM"), in the given time zone. */
export function scheduledLabel(iso: string, timezone: string, now: Date = new Date()): string {
  const when = new Date(iso);
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(d);
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
  }).format(when);
  const tomorrow = new Date(now.getTime() + 24 * 3600_000);
  if (day(when) === day(now)) return `Today, ${time}`;
  if (day(when) === day(tomorrow)) return `Tomorrow, ${time}`;
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(when);
  return `${date}, ${time}`;
}

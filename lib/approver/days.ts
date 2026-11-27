/**
 * "Days without a post" (§12): calendar days since last_post_at, counted in the client's
 * time zone. Pure, so it's unit-tested and identical on server and browser.
 */

export type TileColor = "green" | "amber" | "red" | "muted";

/** YYYY-MM-DD of an instant in an IANA time zone. */
export function localDate(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Whole calendar days between two local dates (DST-proof: compares dates, not hours). */
export function calendarDaysSince(
  lastPostAt: string | Date,
  timeZone: string,
  now: Date = new Date(),
): number {
  const a = Date.parse(`${localDate(new Date(lastPostAt), timeZone)}T00:00:00Z`);
  const b = Date.parse(`${localDate(now, timeZone)}T00:00:00Z`);
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

export function tileColor(days: number | null, amberDays: number, redDays: number): TileColor {
  if (days === null) return "muted";
  if (days >= redDays) return "red";
  if (days >= amberDays) return "amber";
  return "green";
}

/** n8n syncs daily; older than 36 hours means the number may be wrong (§12). */
export function isStale(checkedAt: string | null, now: Date = new Date()): boolean {
  if (!checkedAt) return true;
  return now.getTime() - new Date(checkedAt).getTime() > 36 * 3600 * 1000;
}

export type PlatformRow = {
  platform: "facebook" | "instagram" | "gbp";
  last_post_at: string | null;
  last_post_url: string | null;
  checked_at: string | null;
  error: string | null;
};

export type Tile = {
  platform: PlatformRow["platform"];
  label: string;
  state: "ok" | "no_posts" | "not_connected" | "off";
  days: number | null;
  color: TileColor;
  lastPostDate: string | null;
  url: string | null;
  checkedAt: string | null;
  stale: boolean;
};

const LABEL = { facebook: "Facebook", instagram: "Instagram", gbp: "Google" } as const;

export function buildTiles(
  rows: PlatformRow[],
  client: {
    timezone: string;
    amber_days: number;
    red_days: number;
    post_to_fb: boolean;
    post_to_ig: boolean;
    gbp_enabled: boolean;
  },
  now: Date = new Date(),
): Tile[] {
  return (["facebook", "instagram", "gbp"] as const).map((platform) => {
    const row = rows.find((r) => r.platform === platform);
    const enabled =
      platform === "facebook"
        ? client.post_to_fb
        : platform === "instagram"
          ? client.post_to_ig
          : client.gbp_enabled;
    const base = {
      platform,
      label: LABEL[platform],
      url: row?.last_post_url ?? null,
      checkedAt: row?.checked_at ?? null,
      stale: isStale(row?.checked_at ?? null, now),
    };
    if (!enabled) {
      return {
        ...base,
        state: platform === "gbp" ? ("not_connected" as const) : ("off" as const),
        days: null,
        color: "muted" as const,
        lastPostDate: null,
        url: null,
        stale: false,
      };
    }
    if (!row?.last_post_at) {
      return { ...base, state: "no_posts" as const, days: null, color: "muted" as const, lastPostDate: null };
    }
    const days = calendarDaysSince(row.last_post_at, client.timezone, now);
    return {
      ...base,
      state: "ok" as const,
      days,
      color: tileColor(days, client.amber_days, client.red_days),
      lastPostDate: new Intl.DateTimeFormat("en-US", {
        timeZone: client.timezone,
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(new Date(row.last_post_at)),
    };
  });
}

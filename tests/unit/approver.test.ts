import { describe, expect, test } from "vitest";
import { buildTiles, calendarDaysSince, isStale, localDate, tileColor } from "@/lib/approver/days";
import { namesFromHistory, type ApproverPost } from "@/lib/approver/types";
import { DecisionRequest, DecisionResponse, HistoryEntry } from "@/lib/contracts/approver";
import { fakeCopy } from "@/lib/n8n/fake-copy";

const TZ = "America/Chicago";

describe("days without a post (§12)", () => {
  test("counts calendar days in the client's time zone, not 24-hour blocks", () => {
    // 11pm Chicago on the 1st vs 1am Chicago on the 2nd: only 2 hours apart, but 1 calendar day.
    const last = "2026-03-02T05:00:00Z"; // 23:00 CST, Mar 1
    const now = new Date("2026-03-02T07:00:00Z"); // 01:00 CST, Mar 2
    expect(calendarDaysSince(last, TZ, now)).toBe(1);
    // The same instants are the same day in UTC terms would be 0; the tz matters.
    expect(calendarDaysSince(last, "UTC", now)).toBe(0);
  });

  test("is DST-proof across the spring-forward weekend", () => {
    expect(calendarDaysSince("2026-03-07T18:00:00Z", TZ, new Date("2026-03-09T18:00:00Z"))).toBe(2);
    expect(localDate(new Date("2026-03-08T08:30:00Z"), TZ)).toBe("2026-03-08");
  });

  test("never negative", () => {
    expect(calendarDaysSince("2026-05-02T00:00:00Z", TZ, new Date("2026-05-01T00:00:00Z"))).toBe(0);
  });

  test("colours: green below amber, amber from amber_days, red from red_days", () => {
    expect([0, 2, 3, 6, 7, 30].map((d) => tileColor(d, 3, 7))).toEqual([
      "green",
      "green",
      "amber",
      "amber",
      "red",
      "red",
    ]);
    expect(tileColor(null, 3, 7)).toBe("muted");
  });

  test("stale after 36 hours", () => {
    const now = new Date("2026-06-10T12:00:00Z");
    expect(isStale("2026-06-09T01:00:00Z", now)).toBe(false);
    expect(isStale("2026-06-08T23:00:00Z", now)).toBe(true);
    expect(isStale(null, now)).toBe(true);
  });

  test("tiles: GBP off says Not connected; no posts; disabled platform says Off", () => {
    const now = new Date("2026-06-10T17:00:00Z");
    const rows = [
      {
        platform: "facebook" as const,
        last_post_at: "2026-06-05T15:00:00Z",
        last_post_url: "https://fb.test/p",
        checked_at: "2026-06-10T12:00:00Z",
        error: null,
      },
      {
        platform: "instagram" as const,
        last_post_at: null,
        last_post_url: null,
        checked_at: "2026-06-10T12:00:00Z",
        error: null,
      },
    ];
    const tiles = buildTiles(
      rows,
      { timezone: TZ, amber_days: 3, red_days: 7, post_to_fb: true, post_to_ig: true, gbp_enabled: false },
      now,
    );
    expect(tiles.map((t) => [t.label, t.state, t.days, t.color])).toEqual([
      ["Facebook", "ok", 5, "amber"],
      ["Instagram", "no_posts", null, "muted"],
      ["Google", "not_connected", null, "muted"],
    ]);
    expect(tiles[0].url).toBe("https://fb.test/p");
    expect(tiles[0].lastPostDate).toBe("Jun 5, 2026");

    const off = buildTiles(
      rows,
      { timezone: TZ, amber_days: 3, red_days: 7, post_to_fb: false, post_to_ig: true, gbp_enabled: false },
      now,
    );
    expect(off[0].state).toBe("off");
  });
});

describe("decision contract", () => {
  test("accepts APPROVE/REJECT with optional note and caption; rejects anything else", () => {
    expect(DecisionRequest.safeParse({ decision: "APPROVE" }).success).toBe(true);
    expect(DecisionRequest.safeParse({ decision: "REJECT", note: "Typo" }).success).toBe(true);
    expect(DecisionRequest.safeParse({ decision: "APPROVE", caption: "New" }).success).toBe(true);
    expect(DecisionRequest.safeParse({ decision: "approve" }).success).toBe(false);
    expect(DecisionRequest.safeParse({ decision: "REJECT", note: "x".repeat(1001) }).success).toBe(false);
    expect(DecisionRequest.safeParse({ decision: "APPROVE", extra: 1 }).success).toBe(false);
  });

  test("decide_post's ignore reply parses", () => {
    const r = DecisionResponse.parse({
      action: "ignore",
      reason: "not_pending",
      status: "publishing",
      decided_by: "d488ab32-da7f-4e13-bc84-681b7cdcb8c5",
      decided_by_name: "Mike",
      decided_at: "2026-11-27T09:05:45.146159+00:00",
    });
    expect(r.decided_by_name).toBe("Mike");
  });

  test("history entries parse (rejected and caption_edit)", () => {
    expect(
      HistoryEntry.safeParse({
        kind: "rejected",
        attempt: 1,
        layout: "A",
        headline: "H",
        caption: "C",
        hashtags: "#a",
        design_url: null,
        rejected_by: null,
        rejected_by_name: null,
        note: null,
        rejected_at: "2026-01-01T00:00:00Z",
      }).success,
    ).toBe(true);
    expect(
      HistoryEntry.safeParse({
        kind: "caption_edit",
        attempt: 1,
        layout: "A",
        before: "a",
        after: "b",
        edited_by: null,
        edited_by_name: null,
        edited_at: "2026-01-01T00:00:00Z",
      }).success,
    ).toBe(true);
  });

  test("names come from history for deciders who aren't client members", () => {
    const post = {
      history: [
        { kind: "rejected", rejected_by: "u1", rejected_by_name: "Mike" },
        { kind: "caption_edit", edited_by: "u2", edited_by_name: "Ana" },
      ],
    } as unknown as ApproverPost;
    expect(namesFromHistory([post])).toEqual({ u1: "Mike", u2: "Ana" });
  });
});

describe("fake copy (mock n8n)", () => {
  const base = {
    serviceLabel: "Drain Cleaning",
    serviceShort: "Drain Cleaning",
    city: "Plano",
    clientName: "Anytime Plumbing 365",
    baseHashtags: ["#plumbing", "plumber"],
    attempt: 1,
  };

  test("is deterministic and version 2 differs", () => {
    expect(fakeCopy(base)).toEqual(fakeCopy(base));
    expect(fakeCopy({ ...base, attempt: 2 }).headline).not.toBe(fakeCopy(base).headline);
  });

  test("badge is the service short name; hashtags deduplicated and prefixed", () => {
    const c = fakeCopy({ ...base, baseHashtags: ["#plumbing", "plumbing", "#Plano"] });
    expect(c.badge).toBe("Drain Cleaning");
    expect(c.hashtags).toBe("#plumbing #Plano #DrainCleaning");
  });
});

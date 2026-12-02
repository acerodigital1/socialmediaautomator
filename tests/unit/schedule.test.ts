import { describe, expect, test } from "vitest";
import { isScheduled, scheduledLabel } from "@/lib/approver/schedule";

const TZ = "America/Chicago";
const now = new Date("2026-12-02T20:00:00Z"); // Wed Dec 2, 2:00 PM in Chicago

describe("scheduled posts (daily post limit)", () => {
  test("isScheduled only for held publishing posts", () => {
    expect(isScheduled({ status: "publishing", scheduled_for: "2026-12-03T15:00:00Z" })).toBe(true);
    expect(isScheduled({ status: "publishing", scheduled_for: null })).toBe(false);
    expect(isScheduled({ status: "posted", scheduled_for: "2026-12-03T15:00:00Z" })).toBe(false);
  });

  test("labels in the client's time zone", () => {
    expect(scheduledLabel("2026-12-02T23:00:00Z", TZ, now)).toBe("Today, 5:00 PM");
    expect(scheduledLabel("2026-12-03T15:00:00Z", TZ, now)).toBe("Tomorrow, 9:00 AM");
    expect(scheduledLabel("2026-12-04T15:00:00Z", TZ, now)).toBe("Fri, Dec 4, 9:00 AM");
  });
});

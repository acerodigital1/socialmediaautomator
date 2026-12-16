import { describe, expect, test } from "vitest";
import {
  buildCalendarPrompt,
  buildImagePrompt,
  calendarSlots,
  localMonth,
  monthLabel,
  parseCalendar,
  zonedToUtc,
} from "@/lib/calendar/plan";
import { buildCopyPrompt } from "@/lib/n8n/copy-prompt";

const TZ = "America/Chicago";

describe("calendar slots (D90)", () => {
  test("wall clock in a time zone, across DST", () => {
    expect(zonedToUtc(2027, 1, 5, 10, TZ).toISOString()).toBe("2027-01-05T16:00:00.000Z");
    expect(zonedToUtc(2027, 7, 6, 10, TZ).toISOString()).toBe("2027-07-06T15:00:00.000Z");
  });

  test("Tuesdays and Fridays at 10 am, after the notice period", () => {
    const all = calendarSlots("2027-01-01", [2, 5], 10, TZ, new Date("2026-12-31T00:00:00Z"));
    expect(all).toHaveLength(9); // Jan 2027: Fri 1, 8, 15, 22, 29 + Tue 5, 12, 19, 26
    expect(all[0].toISOString()).toBe("2027-01-01T16:00:00.000Z");
    const later = calendarSlots("2027-01-01", [2, 5], 10, TZ, new Date("2027-01-03T00:00:00Z"));
    expect(later[0].toISOString()).toBe("2027-01-05T16:00:00.000Z");
    expect(later).toHaveLength(8);
  });

  test("month helpers", () => {
    expect(localMonth(new Date("2027-01-01T03:00:00Z"), TZ).first).toBe("2026-12-01");
    expect(monthLabel("2027-01-01")).toBe("January 2027");
  });
});

const slots = calendarSlots("2027-01-01", [2, 5], 10, TZ, new Date("2027-01-03T00:00:00Z"));

describe("calendar prompt and answer", () => {
  test("prompt has the research steps, slots, competitors and the approver's note", () => {
    const { system, prompt } = buildCalendarPrompt({
      clientName: "Anytime Plumbing",
      website: "https://atp.example",
      phone: "(555) 010-0000",
      brandVoice: null,
      instructions: "Mention 24/7 service",
      services: ["Drain cleaning", "Water heaters"],
      cities: ["Plano", "Frisco"],
      competitors: ["https://rival.example"],
      seoKeywords: [],
      approvedCaptions: ["Nice caption"],
      previousTopics: ["Frozen pipes"],
      feedback: "More drains please",
      month: "January 2027",
      timeZone: TZ,
      slots: slots.map((s, i) => ({ slot: i + 1, label: s.toISOString() })),
    });
    expect(system).toContain("exactly 8 posts");
    expect(system).toContain("https://atp.example");
    expect(system).toMatch(/never plan a post that claims to show a job/i);
    expect(prompt).toContain("Competitors: https://rival.example");
    expect(prompt).toContain("don't repeat): Frozen pipes");
    expect(prompt).toContain('"More drains please"');
    expect(prompt).toContain("8. 2027-01-29");
  });

  test("parses the Responses API shape, keeps known slots, fixes cities and kinds", () => {
    const answer = {
      research_summary: "Winter is coming.",
      posts: [
        {
          slot: 1,
          kind: "seasonal",
          topic: "Frozen pipes",
          headline: "Keep pipes warm",
          badge: "Winter Safety Tip Now",
          city: "frisco",
          image_brief: "Pipe",
        },
        { slot: 1, topic: "Duplicate" },
        { slot: 2, kind: "weird", topic: "Water heater flush", city: "Dallas" },
        { slot: 99, topic: "No such slot" },
        { slot: 3 },
      ],
    };
    const raw = {
      output: [
        { type: "web_search_call" },
        {
          type: "message",
          content: [{ type: "output_text", text: "```json\n" + JSON.stringify(answer) + "\n```" }],
        },
      ],
    };
    const r = parseCalendar(raw, slots, ["Plano", "Frisco"]);
    if (!r.ok) throw new Error(r.message);
    expect(r.summary).toBe("Winter is coming.");
    expect(r.items).toHaveLength(2);
    expect(r.items[0]).toMatchObject({
      topic: "Frozen pipes",
      city: "Frisco",
      badge: "Winter Safety Tip",
      kind: "seasonal",
    });
    expect(r.items[0].scheduled_for).toBe(slots[0].toISOString());
    expect(r.items[1]).toMatchObject({ kind: "tip", city: "Plano", scheduled_for: slots[1].toISOString() });
  });

  test("bad answers fail clearly", () => {
    expect(parseCalendar("not json", slots, [])).toMatchObject({ ok: false });
    expect(parseCalendar({ posts: [{ slot: 50, topic: "x y" }] }, slots, [])).toMatchObject({ ok: false });
  });

  test("image prompt forbids text and carries the reject note", () => {
    const p = buildImagePrompt({
      clientName: "ATP",
      services: ["Drains"],
      imageBrief: "A sink",
      topic: "Clogs",
      city: "Plano",
      rejectNote: "Brighter",
    });
    expect(p).toMatch(/No text, letters/);
    expect(p).toContain("Scene: A sink");
    expect(p).toContain('"Brighter"');
  });

  test("calendar caption prompt is about the topic, not a finished job", () => {
    const { system, user } = buildCopyPrompt({
      clientName: "ATP",
      phone: null,
      website: null,
      brandVoice: null,
      seoKeywords: [],
      baseHashtags: [],
      serviceLabel: "Frozen pipes",
      serviceShort: "Tip",
      city: "Plano",
      attempt: 1,
      rejectNote: null,
      rejected: [],
      calendar: {
        topic: "Frozen pipes",
        kind: "seasonal",
        notes: "Insulate, drip taps",
        headline: "Keep pipes warm",
      },
    });
    expect(system).toContain("monthly content calendar");
    expect(system).not.toContain("technician just finished");
    expect(user).toContain("Post topic: Frozen pipes (seasonal)");
    expect(user).toContain("Key points to make: Insulate, drip taps");
    expect(user).not.toContain("Job:");
  });
});

import { describe, expect, test } from "vitest";
import {
  DEFAULT_CAPTION_RULES,
  buildCopyPrompt,
  parseAiCopy,
  type CopyContext,
} from "@/lib/n8n/copy-prompt";

const ctx: CopyContext = {
  clientName: "Anytime Plumbing 365",
  phone: "(469) 555-0100",
  website: "anytimeplumbing365.com",
  brandVoice: "Friendly and local.",
  seoKeywords: ["plumber", "drain cleaning"],
  baseHashtags: ["#plumbing", "anytimeplumbing365"],
  serviceLabel: "Drain Cleaning",
  serviceShort: "Drain Cleaning",
  city: "Frisco",
  attempt: 1,
  rejectNote: null,
  rejected: [],
};

describe("buildCopyPrompt", () => {
  test("v1 has the job, voice, keywords and the JSON shape", () => {
    const p = buildCopyPrompt(ctx);
    expect(p.system).toContain('{"headline"');
    expect(p.system).toContain("(469) 555-0100");
    expect(p.user).toContain("Job: Drain Cleaning in Frisco");
    expect(p.user).toContain("SEO keywords: plumber, drain cleaning");
    expect(p.user).not.toContain("NEW VERSION");
  });

  test("v2 carries the rejected copy and the latest note", () => {
    const p = buildCopyPrompt({
      ...ctx,
      attempt: 2,
      rejectNote: "Mention same-day service",
      rejected: [{ headline: "Old headline", caption: "Old caption", note: "Mention same-day service" }],
    });
    expect(p.user).toContain("NEW VERSION");
    expect(p.user).toContain("Old headline");
    expect(p.user).toContain('follow the approver\'s latest note: "Mention same-day service"');
  });
});

describe("caption training (D89)", () => {
  test("default rules when none are saved; saved rules replace them, the format stays", () => {
    expect(buildCopyPrompt(ctx).system).toContain(DEFAULT_CAPTION_RULES);
    const p = buildCopyPrompt({ ...ctx, rules: "- Always sound calm.\n- Use short words." });
    expect(p.system).toContain("- Always sound calm.");
    expect(p.system).not.toContain("Never invent prices");
    expect(p.system).toContain('{"headline"');
    expect(p.system).toContain("at most 700 characters");
  });

  test("client instructions come after the rules and win over them", () => {
    const p = buildCopyPrompt({ ...ctx, instructions: "Always mention we're open 24/7." });
    const s = p.system;
    expect(s).toContain("Instructions from Anytime Plumbing 365 (follow these; they win");
    expect(s.indexOf("open 24/7")).toBeGreaterThan(s.indexOf("Writing rules:"));
    expect(s.indexOf("open 24/7")).toBeLessThan(s.indexOf("Output format"));
    expect(buildCopyPrompt(ctx).system).not.toContain("Instructions from");
  });

  test("liked examples and approved captions are style examples (deduped, at most 5 approved)", () => {
    const p = buildCopyPrompt({
      ...ctx,
      examples: ["Liked one.\nTwo lines."],
      approved: ["Liked one.\nTwo lines.", "A1", "A2", "A3", "A4", "A5", "A6"],
    });
    expect(p.user).toContain("Style examples");
    expect(p.user).toContain("- Example the business likes: Liked one. Two lines.");
    expect(p.user.match(/Recently approved:/g)).toHaveLength(5);
    expect(p.user).not.toContain("A6");
    expect(buildCopyPrompt(ctx).user).not.toContain("Style examples");
  });
});

describe("parseAiCopy", () => {
  test("object answer: base hashtags first, deduped, city and service added, badge = service short", () => {
    const r = parseAiCopy(
      {
        headline: "Clear Drains in Frisco",
        caption: "We cleared a stubborn kitchen drain in Frisco today. #plumbing Call us any time.",
        hashtags: ["#Plumbing", "#FriscoTX", "drain cleaning"],
        alt_text: "Technician with a drain snake under a kitchen sink.",
      },
      ctx,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.copy.badge).toBe("Drain Cleaning");
    // "#DrainCleaning" (from the service) duplicates "#draincleaning" from the AI, ignoring case.
    expect(r.copy.hashtags).toBe("#plumbing #anytimeplumbing365 #FriscoTX #draincleaning #Frisco");
    expect(r.copy.caption).not.toContain("#");
  });

  test("JSON text inside a code fence", () => {
    const r = parseAiCopy(
      '```json\n{"headline":"H1 headline","caption":"A caption long enough.","hashtags":"#a #b","alt_text":""}\n```',
      ctx,
    );
    expect(r.ok).toBe(true);
    if (r.ok)
      expect(r.copy.alt_text).toBe("Completed drain cleaning work by Anytime Plumbing 365 in Frisco.");
  });

  test("OpenAI Responses API shape (reasoning entry first, text in a fence)", () => {
    const answer = {
      output: [
        { type: "reasoning", summary: [] },
        {
          type: "message",
          content: [
            {
              type: "output_text",
              text: '```json\n{"headline":"Clear Drains in Frisco","caption":"We cleared a drain in Frisco.","hashtags":["#Frisco"],"alt_text":"A sink."}\n```',
            },
          ],
        },
      ],
    };
    const r = parseAiCopy(answer, ctx);
    expect(r.ok && r.copy.headline).toBe("Clear Drains in Frisco");
    const bare = parseAiCopy(answer.output, ctx);
    expect(bare.ok && bare.copy.headline).toBe("Clear Drains in Frisco");
  });

  test("a model refusal is reported", () => {
    const r = parseAiCopy([{ type: "message", content: [{ type: "refusal", refusal: "No." }] }], ctx);
    expect(r).toEqual({ ok: false, message: "The AI refused: No." });
  });

  test("long headline is clipped to 60 characters", () => {
    const r = parseAiCopy(
      { headline: "word ".repeat(30), caption: "A caption long enough.", hashtags: [] },
      ctx,
    );
    expect(r.ok && r.copy.headline.length).toBeLessThanOrEqual(60);
  });

  test("not JSON / missing fields are refused with a message", () => {
    expect(parseAiCopy("Sorry, I can't help with that.", ctx)).toEqual({
      ok: false,
      message: "The AI answer wasn't valid JSON.",
    });
    const r = parseAiCopy({ headline: "Only a headline" }, ctx);
    expect(r.ok).toBe(false);
  });
});

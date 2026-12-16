import { describe, expect, test } from "vitest";
import { buildImagePrompt, buildStylePrompt, colorName, parseStyle } from "@/lib/calendar/plan";

describe("AI picture style (D91)", () => {
  test("brand colours get plain names", () => {
    expect(colorName("#011189")).toBe("royal blue");
    expect(colorName("#E31B23")).toBe("red");
    expect(colorName("nope")).toBe("nope");
  });

  test("picture prompt carries colours, style, instructions and lessons, never a logo", () => {
    const p = buildImagePrompt({
      clientName: "ATP",
      services: ["Drains"],
      imageBrief: "A sink",
      topic: "Clogs",
      city: "Plano",
      brandColors: ["#011189", "#E31B23", "bad"],
      style: "Bright kitchens, eye-level shots.",
      instructions: "Brick homes only.",
      lessons: ["Too dark", "Too dark", "Looks fake"],
    });
    expect(p).toContain("royal blue (#011189) and red (#E31B23)");
    expect(p).toContain("House style (learned");
    expect(p).toContain("Bright kitchens");
    expect(p).toContain("(follow these first): Brick homes only.");
    expect(p).toContain('"Too dark"; "Looks fake"');
    expect(p).toMatch(/real logo is added afterwards/);
  });

  test("style prompt lists the sources and parse reads Chat Completions output", () => {
    const prompt = buildStylePrompt({
      clientName: "ATP",
      services: ["Drains"],
      sources: [
        { url: "https://x/1.jpg", label: "Instagram post, 40 likes" },
        { url: "https://x/2.jpg", label: "Approved post photo (Drains)" },
      ],
    });
    expect(prompt).toContain("1. Instagram post, 40 likes");
    expect(prompt).toContain("ignore that design");
    const raw = {
      choices: [
        {
          message: {
            content:
              '```json\n{"style": "Eye-level photos of tidy, bright homes with warm light.", "notes": "Clean before/after shots."}\n```',
          },
        },
      ],
    };
    expect(parseStyle(raw)).toEqual({
      ok: true,
      style: "Eye-level photos of tidy, bright homes with warm light.",
      notes: "Clean before/after shots.",
    });
    expect(parseStyle({ choices: [{ message: { content: "no" } }] })).toMatchObject({ ok: false });
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { LoadedFont } from "@/lib/render/fonts";
import {
  ELLIPSIS,
  applyTransform,
  candidateSizes,
  fitText,
  stripEmoji,
  truncateWithEllipsis,
  wrapWords,
  type Measure,
} from "@/lib/render/textfit";

/** Monospace stand-in: every character is 0.5 × size wide. Makes expectations exact. */
const mono: Measure = (text, size) => Array.from(text).length * size * 0.5;

describe("candidateSizes", () => {
  test("steps down by 2 and always ends at minSize", () => {
    expect(candidateSizes(76, 70)).toEqual([76, 74, 72, 70]);
    expect(candidateSizes(76, 71)).toEqual([76, 74, 72, 71]);
    expect(candidateSizes(30, 30)).toEqual([30]);
  });
});

describe("wrapWords", () => {
  test("greedy wrap to width", () => {
    // size 10 -> 5px per char; w = 50 -> 10 chars per line
    expect(wrapWords(["aaaa", "bbbb", "cc", "dddddd"], 10, 50, mono)).toEqual(["aaaa bbbb", "cc dddddd"]);
  });
  test("returns null when one word is wider than the line", () => {
    expect(wrapWords(["aaaaaaaaaaaa"], 10, 50, mono)).toBeNull();
  });
});

describe("fitText (§9.2)", () => {
  const base = { lineHeight: 1, measure: mono };

  test("fits at the starting size when possible", () => {
    const r = fitText({ ...base, text: "Hello there", size: 20, minSize: 10, maxLines: 2, w: 200, h: 100 });
    expect(r).toEqual({ size: 20, lines: ["Hello there"], truncated: false });
  });

  test("shrinks by 2px steps until it fits within maxLines", () => {
    // 'aaaa bbbb cccc' = 14 chars. w=100: at size 20 -> 10 chars/line -> 2 lines (maxLines 1 fails).
    // size 14 -> 14.28 chars/line -> fits on 1 line.
    const r = fitText({
      ...base,
      text: "aaaa bbbb cccc",
      size: 20,
      minSize: 10,
      maxLines: 1,
      w: 100,
      h: 100,
    });
    expect(r.size).toBe(14);
    expect(r.lines).toEqual(["aaaa bbbb cccc"]);
    expect(r.truncated).toBe(false);
  });

  test("respects the box height as well as maxLines", () => {
    // Two lines at 20px are 40px tall (> h 30). At 14px they're 28px tall, which fits.
    const r = fitText({ ...base, text: "aaaa bbbb", size: 20, minSize: 10, maxLines: 3, w: 50, h: 30 });
    expect(r).toEqual({ size: 14, lines: ["aaaa", "bbbb"], truncated: false });
  });

  test("truncates on a word boundary with … when it can't fit at minSize", () => {
    const r = fitText({
      ...base,
      text: "one two three four five six seven eight",
      size: 20,
      minSize: 20,
      maxLines: 2,
      w: 100, // 10 chars per line at 20px
      h: 100,
    });
    expect(r.truncated).toBe(true);
    expect(r.size).toBe(20);
    expect(r.lines).toHaveLength(2);
    expect(r.lines[0]).toBe("one two");
    expect(r.lines[1].endsWith(ELLIPSIS)).toBe(true);
    expect(r.lines[1]).toBe("three…"); // "three four…" is 11 chars, too wide
    for (const line of r.lines) expect(mono(line, 20)).toBeLessThanOrEqual(100);
  });

  test("cuts a single over-long word by characters", () => {
    const r = fitText({
      ...base,
      text: "Llanfairpwllgwyngyll",
      size: 20,
      minSize: 20,
      maxLines: 1,
      w: 100,
      h: 40,
    });
    expect(r.truncated).toBe(true);
    expect(r.lines).toEqual(["Llanfairp…"]);
  });

  test("empty text fits trivially", () => {
    expect(fitText({ ...base, text: "   ", size: 20, w: 100, h: 100 })).toEqual({
      size: 20,
      lines: [],
      truncated: false,
    });
  });

  test("is deterministic", () => {
    const input = {
      ...base,
      text: "Brand-new water heater installed today",
      size: 40,
      minSize: 20,
      maxLines: 2,
      w: 300,
      h: 90,
    };
    expect(fitText(input)).toEqual(fitText(input));
  });
});

describe("truncateWithEllipsis", () => {
  test("keeps as many whole words as fit", () => {
    expect(truncateWithEllipsis("aa bb cc dd", 10, 40, mono)).toBe("aa bb…"); // 6 chars = 30px... 'aa bb cc…' = 9 = 45px
  });
});

describe("transform and emoji", () => {
  test("uppercase / lowercase / none", () => {
    expect(applyTransform("Drain Cleaning", "uppercase")).toBe("DRAIN CLEANING");
    expect(applyTransform("Drain Cleaning", "lowercase")).toBe("drain cleaning");
    expect(applyTransform("Drain Cleaning", "none")).toBe("Drain Cleaning");
  });
  test("strips emoji and pictographs", () => {
    expect(stripEmoji("Leak fixed 💧🔧 fast! 🇺🇸")).toBe("Leak fixed fast!");
    expect(stripEmoji("Plano, TX")).toBe("Plano, TX");
  });
});

describe("real font measurement (Poppins ExtraBold)", () => {
  const font = LoadedFont.fromBuffer(
    readFileSync("node_modules/@expo-google-fonts/poppins/800ExtraBold/Poppins_800ExtraBold.ttf"),
  );
  const measure: Measure = (t, s) => font.measure(t, s, -0.5);

  test("width scales linearly with size and grows with text", () => {
    const a = font.measure("Drain Cleaning", 40);
    expect(font.measure("Drain Cleaning", 80)).toBeCloseTo(a * 2, 0);
    expect(font.measure("Drain Cleaning!", 40)).toBeGreaterThan(a);
  });

  test("glyphs are drawn upright: a capital sits above its baseline", () => {
    const d = font.pathData("T", 0, 200, 100);
    const ys = [...d.matchAll(/[-\d.]+ ([-\d.]+)/g)].map((m) => Number(m[1]));
    expect(Math.max(...ys)).toBeCloseTo(200, 0); // bottom of the T on the baseline
    expect(Math.min(...ys)).toBeLessThan(140); // top of the T ~70px above it
  });

  test("letter spacing applies between glyphs only", () => {
    const plain = font.measure("ABCD", 40, 0);
    expect(font.measure("ABCD", 40, 2)).toBeCloseTo(plain + 6, 1);
  });

  test("a medium headline shrinks below 76px and fits in two lines", () => {
    const r = fitText({
      text: "Brand-new water heater installed and running the same afternoon",
      size: 76,
      minSize: 46,
      maxLines: 2,
      lineHeight: 1.05,
      w: 960,
      h: 170,
      measure,
    });
    expect(r.truncated).toBe(false);
    expect(r.lines).toHaveLength(2);
    for (const line of r.lines) expect(measure(line, r.size)).toBeLessThanOrEqual(960.01);
    expect(r.size).toBeLessThan(76);
    expect(r.lines.join(" ")).toBe("Brand-new water heater installed and running the same afternoon");
  });

  test("the long sample headline truncates at 46px with … and stays inside the box", () => {
    const r = fitText({
      text: "Brand-new 50-gallon water heater installed and running the same afternoon",
      size: 76,
      minSize: 46,
      maxLines: 2,
      lineHeight: 1.05,
      w: 960,
      h: 170,
      measure,
    });
    expect(r.truncated).toBe(true);
    expect(r.size).toBe(46);
    expect(r.lines).toHaveLength(2);
    expect(r.lines[1].endsWith(ELLIPSIS)).toBe(true);
    for (const line of r.lines) expect(measure(line, r.size)).toBeLessThanOrEqual(960.01);
  });
});

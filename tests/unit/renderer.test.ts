import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { describe, expect, test } from "vitest";
import { fsAssetSource } from "@/lib/render/assets";
import { RenderError, buildSvg, renderTemplate } from "@/lib/render/renderer";
import { SAMPLE_TEXT } from "@/lib/render/samples";
import { Template, type TemplateInput } from "@/lib/render/schema";

const POPPINS = "node_modules/@expo-google-fonts/poppins";
const assets = fsAssetSource("assets/brand", {
  "brand/test/fonts/Poppins-ExtraBold.ttf": `${POPPINS}/800ExtraBold/Poppins_800ExtraBold.ttf`,
  "brand/test/fonts/Poppins-Medium.ttf": `${POPPINS}/500Medium/Poppins_500Medium.ttf`,
  "brand/test/logo.png": "assets/template/atp/ATP Logo-02.png",
});
const landscape = readFileSync("assets/samples/atp-layout-a-photo.jpg");
const portrait = readFileSync("assets/samples/atp-layout-b-photo.jpg");
const atp = (l: "a" | "b") =>
  Template.parse(JSON.parse(readFileSync(`assets/brand/atp/template-${l}.json`, "utf8")));
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** The §9.1 example template, using Poppins as the "Brand" font. */
const textTemplate: TemplateInput = {
  version: 1,
  width: 1080,
  height: 1350,
  fonts: [
    { family: "Brand", path: "brand/test/fonts/Poppins-ExtraBold.ttf", weight: 800 },
    { family: "Brand", path: "brand/test/fonts/Poppins-Medium.ttf", weight: 500 },
  ],
  layers: [
    { type: "image", source: "photo", x: 0, y: 0, w: 1080, h: 1000 },
    { type: "rect", x: 0, y: 1000, w: 1080, h: 350, fill: "#0B4F9C" },
    { type: "gradient", x: 0, y: 700, w: 1080, h: 300, from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.55)" },
    {
      type: "image",
      source: "asset",
      path: "brand/test/logo.png",
      x: 48,
      y: 48,
      w: 240,
      h: 96,
      fit: "contain",
    },
    {
      type: "text",
      source: "headline",
      x: 60,
      y: 1030,
      w: 960,
      h: 170,
      font: "Brand",
      weight: 800,
      size: 76,
      minSize: 46,
      maxLines: 2,
      lineHeight: 1.05,
      letterSpacing: -0.5,
      color: "#FFFFFF",
    },
    {
      type: "text",
      source: "badge",
      x: 760,
      y: 60,
      w: 280,
      h: 64,
      font: "Brand",
      weight: 800,
      size: 30,
      minSize: 22,
      maxLines: 1,
      color: "#121212",
      bg: "#F2A900",
      padding: [12, 20],
      radius: 10,
      autoWidth: true,
      anchor: "right",
      transform: "uppercase",
      valign: "middle",
    },
    {
      type: "text",
      source: "phone",
      x: 60,
      y: 1240,
      w: 640,
      h: 70,
      font: "Brand",
      weight: 800,
      size: 48,
      minSize: 36,
      maxLines: 1,
      color: "#F2A900",
    },
    {
      type: "text",
      source: "static",
      text: "Licensed & Insured",
      x: 60,
      y: 1210,
      w: 400,
      h: 30,
      font: "Brand",
      weight: 500,
      size: 22,
      color: "#FFFFFF",
    },
  ],
};

async function expectValidJpeg(jpeg: Buffer) {
  const meta = await sharp(jpeg).metadata();
  expect(meta.format).toBe("jpeg");
  expect([meta.width, meta.height]).toEqual([1080, 1350]);
  expect(jpeg.byteLength).toBeLessThan(1.5 * 1024 * 1024);
}

describe("ATP layouts (Canva SVG + photo slot)", () => {
  test.each([
    ["a", landscape],
    ["b", portrait],
    ["a", portrait],
    ["b", landscape],
  ] as const)("layout %s renders a valid 1080×1350 JPEG under 1.5 MB in < 8 s", async (l, photo) => {
    const started = performance.now();
    const r = await renderTemplate({ template: atp(l), data: {}, photo }, assets);
    expect(performance.now() - started).toBeLessThan(8000);
    await expectValidJpeg(r.jpeg);
    expect(r.warnings).toEqual([]);
  });

  test("output is byte-for-byte deterministic", async () => {
    const a = await renderTemplate({ template: atp("a"), data: {}, photo: landscape }, assets);
    const b = await renderTemplate({ template: atp("a"), data: {}, photo: landscape }, assets);
    expect(sha(a.jpeg)).toBe(sha(b.jpeg));
  });

  test("the photo actually changes the output (the slot is swapped)", async () => {
    const a = await renderTemplate({ template: atp("a"), data: {}, photo: landscape }, assets);
    const b = await renderTemplate({ template: atp("a"), data: {}, photo: portrait }, assets);
    expect(sha(a.jpeg)).not.toBe(sha(b.jpeg));
  });

  test("fails with photo_missing when no photo is given", async () => {
    await expect(renderTemplate({ template: atp("a"), data: {} }, assets)).rejects.toMatchObject({
      code: "photo_missing",
    });
  });

  test("EXIF orientation is applied (a rotated photo renders like the upright one)", async () => {
    const upright = await sharp(landscape).resize(400, 288).jpeg().toBuffer();
    // Pixels stored rotated 90°, with EXIF orientation 6 telling viewers to rotate back.
    const rotatedPixels = await sharp(upright).rotate(-90).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const a = await renderTemplate({ template: atp("a"), data: {}, photo: upright }, assets);
    const b = await renderTemplate({ template: atp("a"), data: {}, photo: rotatedPixels }, assets);
    const [ra, rb] = await Promise.all(
      [a.jpeg, b.jpeg].map((j) =>
        sharp(j).extract({ left: 0, top: 330, width: 1080, height: 650 }).resize(108, 65).raw().toBuffer(),
      ),
    );
    let diff = 0;
    for (let i = 0; i < ra.length; i++) diff += Math.abs(ra[i] - rb[i]);
    expect(diff / ra.length).toBeLessThan(6);
  });
});

describe("text templates (§9.1 layers with Poppins)", () => {
  const template = Template.parse(textTemplate);

  test("short sample text renders without truncation", async () => {
    const r = await renderTemplate({ template, data: SAMPLE_TEXT.short, photo: landscape }, assets);
    await expectValidJpeg(r.jpeg);
    expect(r.warnings).toEqual([]);
  });

  test("long sample text shrinks to minSize, then truncates with warnings (never overflows)", async () => {
    const r = await renderTemplate({ template, data: SAMPLE_TEXT.long, photo: landscape }, assets);
    await expectValidJpeg(r.jpeg);
    expect(r.warnings).toEqual([
      'render_warning: "headline" text didn\'t fit at 46px and was truncated',
      'render_warning: "badge" text didn\'t fit at 22px and was truncated',
    ]);
  });

  test("extreme sample text truncates and reports render warnings", async () => {
    const r = await renderTemplate({ template, data: SAMPLE_TEXT.extreme, photo: portrait }, assets);
    await expectValidJpeg(r.jpeg);
    expect(r.warnings.join("\n")).toMatch(/"headline" text didn't fit/);
  });

  test("text is drawn as glyph paths (no font needed by the rasteriser)", async () => {
    const svg = await buildSvg({ template, data: SAMPLE_TEXT.short, photo: landscape }, assets);
    expect(svg).not.toContain("<text");
    expect(svg).toMatch(/<path d="M[\d.\s-]+/);
  });

  test("copy_missing when the headline is empty", async () => {
    const err = await renderTemplate(
      { template, data: { ...SAMPLE_TEXT.short, headline: " " }, photo: landscape },
      assets,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RenderError);
    expect((err as RenderError).code).toBe("copy_missing");
  });

  test("an autoWidth badge anchored right ends at the box's right edge", async () => {
    const svg = await buildSvg({ template, data: SAMPLE_TEXT.short, photo: landscape }, assets);
    const rects = [...svg.matchAll(/<rect x="([\d.]+)" y="60" width="([\d.]+)" height="64"/g)];
    expect(rects).toHaveLength(1);
    const [, x, w] = rects[0];
    expect(Number(x) + Number(w)).toBeCloseTo(1040, 1);
    expect(Number(w)).toBeLessThan(280);
  });
});

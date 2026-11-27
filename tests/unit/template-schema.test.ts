import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { Template, formatTemplateErrors, textSources, usesPhoto } from "@/lib/render/schema";

const briefExample = {
  version: 1,
  width: 1080,
  height: 1350,
  background: "#FFFFFF",
  fonts: [
    { family: "Brand", path: "brand/atp/fonts/Brand-ExtraBold.ttf", weight: 800, style: "normal" },
    { family: "Brand", path: "brand/atp/fonts/Brand-Medium.ttf", weight: 500, style: "normal" },
  ],
  layers: [
    {
      type: "image",
      source: "photo",
      x: 0,
      y: 0,
      w: 1080,
      h: 1000,
      fit: "cover",
      focus: "center",
      radius: 0,
    },
    { type: "rect", x: 0, y: 1000, w: 1080, h: 350, fill: "#0B4F9C" },
    {
      type: "gradient",
      x: 0,
      y: 700,
      w: 1080,
      h: 300,
      from: "rgba(0,0,0,0)",
      to: "rgba(0,0,0,0.55)",
      angle: 180,
    },
    {
      type: "image",
      source: "asset",
      path: "brand/atp/logo.png",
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
      align: "left",
      valign: "top",
      transform: "none",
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

function errorsOf(input: unknown): string[] {
  const r = Template.safeParse(input);
  return r.success ? [] : formatTemplateErrors(r.error);
}

describe("Template schema", () => {
  test("accepts the §9.1 example and fills defaults", () => {
    const t = Template.parse(briefExample);
    const badge = t.layers[5];
    expect(badge.type === "text" && badge.padding).toEqual([12, 20]);
    expect(usesPhoto(t)).toBe(true);
    expect(textSources(t).sort()).toEqual(["badge", "headline", "static"]);
  });

  test.each(["a", "b"])("accepts the ATP layout %s template", (l) => {
    const t = Template.parse(JSON.parse(readFileSync(`assets/brand/atp/template-${l}.json`, "utf8")));
    expect(t.layers[0].type).toBe("svg");
    expect(usesPhoto(t)).toBe(true);
    expect(textSources(t)).toEqual([]);
  });

  test("requires the 1080×1350 canvas", () => {
    expect(errorsOf({ ...briefExample, width: 1200 }).join()).toMatch(/width/);
  });

  test("a text layer must reference a declared font weight", () => {
    const bad = structuredClone(briefExample);
    (bad.layers[4] as { weight: number }).weight = 900;
    expect(errorsOf(bad).join()).toMatch(/layers\.4\.font: No font "Brand" 900/);
  });

  test("static text needs text; asset images need a path", () => {
    const bad = structuredClone(briefExample);
    delete (bad.layers[6] as { text?: string }).text;
    delete (bad.layers[3] as { path?: string }).path;
    const errs = errorsOf(bad).join("\n");
    expect(errs).toMatch(/layers\.6\.text/);
    expect(errs).toMatch(/layers\.3\.path/);
  });

  test("rejects path traversal, other buckets and web fonts", () => {
    const bad = structuredClone(briefExample);
    (bad.layers[3] as { path: string }).path = "brand/atp/../other/logo.png";
    bad.fonts[0].path = "brand/atp/fonts/Brand.woff2";
    const errs = errorsOf(bad).join("\n");
    expect(errs).toMatch(/layers\.3\.path/);
    expect(errs).toMatch(/fonts\.0\.path: Fonts must be \.ttf or \.otf/);
    expect(errorsOf({ ...briefExample, reference: "uploads/atp/x.png" }).join()).toMatch(/reference/);
  });

  test("rejects unknown keys, bad colours, minSize > size and two svg layers", () => {
    expect(errorsOf({ ...briefExample, extra: 1 }).join()).toMatch(/Unrecognized key/);
    const bad = structuredClone(briefExample);
    (bad.layers[1] as { fill: string }).fill = "blue";
    (bad.layers[4] as { minSize: number }).minSize = 90;
    const errs = errorsOf(bad).join("\n");
    expect(errs).toMatch(/layers\.1\.fill/);
    expect(errs).toMatch(/minSize must be/);
    const svg = { type: "svg", path: "brand/atp/a.svg", x: 0, y: 0, w: 1080, h: 1350 };
    expect(errorsOf({ ...briefExample, layers: [svg, svg] }).join()).toMatch(/Only one svg layer/);
  });

  test("needs at least one layer", () => {
    expect(errorsOf({ ...briefExample, layers: [] }).join()).toMatch(/layers/);
  });
});

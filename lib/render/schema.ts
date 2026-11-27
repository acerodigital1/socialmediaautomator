import { z } from "zod";

/**
 * Template JSON (brief §9.1), stored in clients.template_a / template_b and validated here.
 * Coordinates are output pixels on a 1080×1350 canvas.
 *
 * Extension over §9.1 (see docs/DECISIONS.md D28): an `svg` layer draws a Canva SVG export
 * as-is, with one embedded image marked as the photo slot. That's how a designer's Canva
 * file is reproduced exactly, with no fonts needed (Canva exports text as outlines).
 */

export const OUTPUT_WIDTH = 1080;
export const OUTPUT_HEIGHT = 1350;

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGBA = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\)$/;

export const Color = z
  .string()
  .refine((v) => HEX.test(v) || RGBA.test(v), { message: "Use #RRGGBB, #RGB, #RRGGBBAA or rgba(r,g,b,a)." });

/** A path inside the private `brand` bucket, e.g. "brand/atp/logo.png". */
export const BrandPath = z
  .string()
  .regex(/^brand\/[a-z0-9][a-z0-9-]*\/[A-Za-z0-9._\-/]+$/, {
    message: 'Must look like "brand/<client-slug>/<file>".',
  })
  .refine((p) => !p.split("/").includes(".."), { message: 'Paths can\'t contain "..".' });

export const Focus = z.union([
  z.enum(["center", "top", "bottom"]),
  z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100) }).strict(),
]);
export type Focus = z.infer<typeof Focus>;

const box = {
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive(),
};

export const ImageLayer = z
  .object({
    type: z.literal("image"),
    source: z.enum(["photo", "asset"]),
    path: BrandPath.optional(),
    ...box,
    fit: z.enum(["cover", "contain"]).default("cover"),
    focus: Focus.default("center"),
    radius: z.number().min(0).default(0),
    opacity: z.number().min(0).max(1).default(1),
    /** Mild auto-levels on the photo. Off by default (§9.3: never alter the photo unless asked). */
    autoLevel: z.boolean().default(false),
  })
  .strict()
  .refine((l) => l.source !== "asset" || !!l.path, {
    message: "An asset image needs a path.",
    path: ["path"],
  });

export const RectLayer = z
  .object({
    type: z.literal("rect"),
    ...box,
    fill: Color,
    radius: z.number().min(0).default(0),
    stroke: z.object({ color: Color, width: z.number().positive() }).strict().optional(),
    opacity: z.number().min(0).max(1).default(1),
  })
  .strict();

export const GradientLayer = z
  .object({
    type: z.literal("gradient"),
    ...box,
    from: Color,
    to: Color,
    /** CSS angle: 180 = top to bottom, 90 = left to right. */
    angle: z.number().default(180),
  })
  .strict();

export const TEXT_SOURCES = [
  "headline",
  "badge",
  "city",
  "service",
  "phone",
  "website",
  "client_name",
  "static",
] as const;
export type TextSource = (typeof TEXT_SOURCES)[number];

const Padding = z
  .union([z.number().min(0), z.tuple([z.number().min(0), z.number().min(0)])])
  .transform((p): [number, number] => (typeof p === "number" ? [p, p] : p));

export const TextLayer = z
  .object({
    type: z.literal("text"),
    source: z.enum(TEXT_SOURCES),
    text: z.string().optional(),
    ...box,
    font: z.string().min(1),
    weight: z.number().int().min(100).max(900).default(400),
    style: z.enum(["normal", "italic"]).default("normal"),
    size: z.number().positive(),
    minSize: z.number().positive().optional(),
    maxLines: z.number().int().positive().optional(),
    lineHeight: z.number().positive().default(1.2),
    letterSpacing: z.number().default(0),
    color: Color,
    align: z.enum(["left", "center", "right"]).default("left"),
    valign: z.enum(["top", "middle", "bottom"]).default("top"),
    transform: z.enum(["none", "uppercase", "lowercase"]).default("none"),
    bg: Color.optional(),
    /** [vertical, horizontal] or one number for both. */
    padding: Padding.default([0, 0]),
    radius: z.number().min(0).default(0),
    autoWidth: z.boolean().default(false),
    anchor: z.enum(["left", "right"]).default("left"),
  })
  .strict()
  .refine((l) => l.source !== "static" || (l.text ?? "").trim().length > 0, {
    message: 'A "static" text layer needs "text".',
    path: ["text"],
  })
  .refine((l) => l.minSize === undefined || l.minSize <= l.size, {
    message: "minSize must be less than or equal to size.",
    path: ["minSize"],
  });

export const SvgLayer = z
  .object({
    type: z.literal("svg"),
    /** A Canva SVG prepared by lib/render/canva.ts (photo slot marked). */
    path: BrandPath,
    ...box,
    photo: z
      .object({
        width: z.number().positive(),
        height: z.number().positive(),
        focus: Focus.default("center"),
      })
      .strict()
      .optional(),
  })
  .strict();

export const Layer = z.union([ImageLayer, RectLayer, GradientLayer, TextLayer, SvgLayer]);

export const FontRef = z
  .object({
    family: z.string().min(1),
    path: BrandPath.refine((p) => /\.(ttf|otf)$/i.test(p), {
      message: "Fonts must be .ttf or .otf (woff/woff2 aren't supported).",
    }),
    weight: z.number().int().min(100).max(900).default(400),
    style: z.enum(["normal", "italic"]).default("normal"),
  })
  .strict();

export const Template = z
  .object({
    version: z.literal(1),
    width: z.literal(OUTPUT_WIDTH),
    height: z.literal(OUTPUT_HEIGHT),
    background: Color.default("#FFFFFF"),
    fonts: z.array(FontRef).default([]),
    layers: z.array(Layer).min(1),
    /** Optional Canva export used by the editor's reference overlay. Not drawn. */
    reference: BrandPath.optional(),
  })
  .strict()
  .superRefine((t, ctx) => {
    t.layers.forEach((layer, i) => {
      if (layer.type !== "text") return;
      const ok = t.fonts.some(
        (f) => f.family === layer.font && f.weight === layer.weight && f.style === layer.style,
      );
      if (!ok) {
        ctx.addIssue({
          code: "custom",
          path: ["layers", i, "font"],
          message: `No font "${layer.font}" ${layer.weight} ${layer.style} in "fonts".`,
        });
      }
    });
    const svgCount = t.layers.filter((l) => l.type === "svg").length;
    if (svgCount > 1) {
      ctx.addIssue({
        code: "custom",
        path: ["layers"],
        message: "Only one svg layer is allowed per template.",
      });
    }
  });

export type Template = z.infer<typeof Template>;
export type TemplateInput = z.input<typeof Template>;
export type Layer = z.infer<typeof Layer>;
export type TextLayer = z.infer<typeof TextLayer>;
export type ImageLayer = z.infer<typeof ImageLayer>;
export type SvgLayer = z.infer<typeof SvgLayer>;

/** Does this template draw the job photo anywhere? */
export function usesPhoto(t: Template): boolean {
  return t.layers.some(
    (l) => (l.type === "image" && l.source === "photo") || (l.type === "svg" && l.photo !== undefined),
  );
}

/** Text sources the template reads (the render endpoint needs these filled in). */
export function textSources(t: Template): TextSource[] {
  return [...new Set(t.layers.flatMap((l) => (l.type === "text" ? [l.source] : [])))];
}

/** Human-readable zod errors, for the editor and API responses. */
export function formatTemplateErrors(error: z.ZodError): string[] {
  return error.issues.map((i) => `${i.path.length ? i.path.join(".") : "template"}: ${i.message}`);
}

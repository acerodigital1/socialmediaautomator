import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";
import type { AssetSource } from "./assets";
import { PHOTO_PLACEHOLDER, splitSvgRoot } from "./canva";
import { parseColor } from "./color";
import { LoadedFont } from "./fonts";
import { containFit, coverCrop } from "./photo";
import {
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
  textSources,
  usesPhoto,
  type ImageLayer,
  type Layer,
  type SvgLayer,
  type Template,
  type TextLayer,
  type TextSource,
} from "./schema";
import { applyTransform, fitText, stripEmoji } from "./textfit";

/** Slot values. Only the sources a template uses are required. */
export type RenderData = Partial<Record<Exclude<TextSource, "static">, string | null>>;

export type RenderInput = {
  template: Template;
  data: RenderData;
  /** Raw job photo bytes (any format sharp reads). Required if the template draws the photo. */
  photo?: Buffer | null;
};

export type RenderResult = {
  jpeg: Buffer;
  width: number;
  height: number;
  bytes: number;
  warnings: string[];
};

export class RenderError extends Error {
  constructor(
    readonly code: "photo_missing" | "copy_missing" | "asset_not_found" | "render_failed",
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

export const MAX_JPEG_BYTES = 1.5 * 1024 * 1024;
const JPEG_QUALITIES = [88, 82, 76, 70];

const fontCache = new Map<string, LoadedFont>();

async function loadFont(path: string, assets: AssetSource): Promise<LoadedFont> {
  let font = fontCache.get(path);
  if (!font) {
    font = LoadedFont.fromBuffer(await assets.read(path));
    fontCache.set(path, font);
  }
  return font;
}

const n = (v: number) => (Math.round(v * 100) / 100).toString();
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

function fillAttrs(color: string, prefix: "fill" | "stroke" | "stop" = "fill"): string {
  const { color: c, opacity } = parseColor(color);
  const name = prefix === "stop" ? "stop-color" : prefix;
  const op = prefix === "stop" ? "stop-opacity" : `${prefix}-opacity`;
  return opacity < 1 ? `${name}="${c}" ${op}="${opacity}"` : `${name}="${c}"`;
}

function dataUri(buf: Buffer, mime: string): string {
  return `data:${mime};base64,${buf.toString("base64")}`;
}

/** Text for a text layer: the slot value (or static text), emoji removed, transform applied. */
export function textForLayer(layer: TextLayer, data: RenderData): string {
  const raw = layer.source === "static" ? (layer.text ?? "") : (data[layer.source] ?? "");
  return applyTransform(stripEmoji(raw), layer.transform);
}

type Ctx = { assets: AssetSource; photo: Buffer | null; data: RenderData; warnings: string[]; id: number };

async function imageLayer(l: ImageLayer, ctx: Ctx): Promise<string> {
  let src: Buffer;
  if (l.source === "photo") {
    if (!ctx.photo) throw new RenderError("photo_missing", "this template needs a photo");
    src = ctx.photo;
  } else {
    src = await ctx.assets.read(l.path!);
  }
  const buf =
    l.fit === "cover"
      ? await coverCrop(src, l.w, l.h, l.focus, {
          autoLevel: l.source === "photo" && l.autoLevel,
          format: l.source === "photo" ? "jpeg" : "png",
        })
      : await containFit(src, l.w, l.h);
  const mime = l.fit === "cover" && l.source === "photo" ? "image/jpeg" : "image/png";
  let clip = "";
  let defs = "";
  if (l.radius > 0) {
    const id = `sa-clip-${ctx.id++}`;
    defs = `<defs><clipPath id="${id}"><rect x="${n(l.x)}" y="${n(l.y)}" width="${n(l.w)}" height="${n(l.h)}" rx="${n(l.radius)}"/></clipPath></defs>`;
    clip = ` clip-path="url(#${id})"`;
  }
  const opacity = l.opacity < 1 ? ` opacity="${l.opacity}"` : "";
  return `${defs}<image x="${n(l.x)}" y="${n(l.y)}" width="${Math.round(l.w)}" height="${Math.round(l.h)}" preserveAspectRatio="none"${clip}${opacity} xlink:href="${dataUri(buf, mime)}"/>`;
}

function rectLayer(l: Extract<Layer, { type: "rect" }>): string {
  const stroke = l.stroke
    ? ` ${fillAttrs(l.stroke.color, "stroke")} stroke-width="${n(l.stroke.width)}"`
    : "";
  const opacity = l.opacity < 1 ? ` opacity="${l.opacity}"` : "";
  return `<rect x="${n(l.x)}" y="${n(l.y)}" width="${n(l.w)}" height="${n(l.h)}" rx="${n(l.radius)}" ${fillAttrs(l.fill)}${stroke}${opacity}/>`;
}

function gradientLayer(l: Extract<Layer, { type: "gradient" }>, ctx: Ctx): string {
  const id = `sa-grad-${ctx.id++}`;
  const a = (l.angle * Math.PI) / 180;
  const dx = Math.sin(a) / 2;
  const dy = -Math.cos(a) / 2;
  const f = (v: number) => (Math.round(v * 10000) / 10000).toString();
  return (
    `<defs><linearGradient id="${id}" x1="${f(0.5 - dx)}" y1="${f(0.5 - dy)}" x2="${f(0.5 + dx)}" y2="${f(0.5 + dy)}">` +
    `<stop offset="0" ${fillAttrs(l.from, "stop")}/><stop offset="1" ${fillAttrs(l.to, "stop")}/></linearGradient></defs>` +
    `<rect x="${n(l.x)}" y="${n(l.y)}" width="${n(l.w)}" height="${n(l.h)}" fill="url(#${id})"/>`
  );
}

async function textLayer(l: TextLayer, template: Template, ctx: Ctx): Promise<string> {
  const text = textForLayer(l, ctx.data);
  if (!text) return "";
  const ref = template.fonts.find(
    (f) => f.family === l.font && f.weight === l.weight && f.style === l.style,
  )!;
  const font = await loadFont(ref.path, ctx.assets);
  const [pv, ph] = l.padding;
  const innerW = Math.max(1, l.w - 2 * ph);
  const innerH = Math.max(1, l.h - 2 * pv);
  const measure = (s: string, size: number) => font.measure(s, size, l.letterSpacing);

  const fit = fitText({
    text,
    size: l.size,
    minSize: l.minSize,
    maxLines: l.maxLines,
    lineHeight: l.lineHeight,
    w: innerW,
    h: innerH,
    measure,
  });
  if (fit.truncated) {
    ctx.warnings.push(`render_warning: "${l.source}" text didn't fit at ${fit.size}px and was truncated`);
  }

  const widths = fit.lines.map((line) => measure(line, fit.size));
  const lineBox = fit.size * l.lineHeight;
  const blockH = fit.lines.length * lineBox;

  let boxX = l.x;
  let boxW = l.w;
  if (l.autoWidth) {
    boxW = Math.min(l.w, Math.max(0, ...widths) + 2 * ph);
    boxX = l.anchor === "right" ? l.x + l.w - boxW : l.x;
  }

  let out = "";
  if (l.bg) {
    out += `<rect x="${n(boxX)}" y="${n(l.y)}" width="${n(boxW)}" height="${n(l.h)}" rx="${n(l.radius)}" ${fillAttrs(l.bg)}/>`;
  }

  const contentTop =
    l.valign === "top"
      ? l.y + pv
      : l.valign === "middle"
        ? l.y + pv + (innerH - blockH) / 2
        : l.y + l.h - pv - blockH;
  const baseline = font.baselineInLineBox(fit.size, l.lineHeight);
  const left = boxX + ph;
  const right = boxX + boxW - ph;

  const d = fit.lines
    .map((line, i) => {
      const x =
        l.align === "left"
          ? left
          : l.align === "right"
            ? right - widths[i]
            : left + (right - left - widths[i]) / 2;
      return font.pathData(line, x, contentTop + i * lineBox + baseline, fit.size, l.letterSpacing);
    })
    .join("");
  if (d) out += `<path d="${d}" ${fillAttrs(l.color)}/>`;
  return out;
}

async function svgLayer(l: SvgLayer, ctx: Ctx): Promise<string> {
  const raw = (await ctx.assets.read(l.path)).toString("utf8");
  const { viewBox, preserveAspectRatio, inner } = splitSvgRoot(raw);
  let body = inner;
  if (l.photo) {
    if (!ctx.photo) throw new RenderError("photo_missing", "this template needs a photo");
    if (!body.includes(`"${PHOTO_PLACEHOLDER}"`)) {
      throw new RenderError(
        "render_failed",
        `${l.path} has no photo slot (re-import it in the template editor)`,
      );
    }
    // The Canva image element has these intrinsic dimensions; crop the photo to the same aspect.
    const scale = Math.min(2, Math.max(1, OUTPUT_WIDTH / l.photo.width));
    const crop = await coverCrop(ctx.photo, l.photo.width * scale, l.photo.height * scale, l.photo.focus);
    body = body.replace(`"${PHOTO_PLACEHOLDER}"`, `"${dataUri(crop, "image/jpeg")}"`);
  }
  return `<svg x="${n(l.x)}" y="${n(l.y)}" width="${n(l.w)}" height="${n(l.h)}" viewBox="${esc(viewBox)}" preserveAspectRatio="${esc(preserveAspectRatio)}">${body}</svg>`;
}

/** Builds the SVG document for a template (exported for tests and debugging). */
export async function buildSvg(
  input: RenderInput,
  assets: AssetSource,
  warnings: string[] = [],
): Promise<string> {
  const { template, data } = input;
  if (usesPhoto(template) && !input.photo)
    throw new RenderError("photo_missing", "this template needs a photo");
  for (const source of textSources(template)) {
    if (source === "static") continue;
    if (!(data[source] ?? "").trim() && (source === "headline" || source === "badge")) {
      throw new RenderError("copy_missing", `"${source}" is empty`);
    }
  }

  const ctx: Ctx = { assets, photo: input.photo ?? null, data, warnings, id: 0 };
  const parts: string[] = [];
  for (const layer of template.layers) {
    switch (layer.type) {
      case "image":
        parts.push(await imageLayer(layer, ctx));
        break;
      case "rect":
        parts.push(rectLayer(layer));
        break;
      case "gradient":
        parts.push(gradientLayer(layer, ctx));
        break;
      case "text":
        parts.push(await textLayer(layer, template, ctx));
        break;
      case "svg":
        parts.push(await svgLayer(layer, ctx));
        break;
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
    `width="${template.width}" height="${template.height}" viewBox="0 0 ${template.width} ${template.height}">` +
    `<rect width="${template.width}" height="${template.height}" ${fillAttrs(template.background)}/>` +
    parts.join("") +
    `</svg>`
  );
}

/** Renders a template to the final 1080×1350 sRGB JPEG (< 1.5 MB). Deterministic for equal inputs. */
export async function renderTemplate(input: RenderInput, assets: AssetSource): Promise<RenderResult> {
  const warnings: string[] = [];
  const svg = await buildSvg(input, assets, warnings);

  let png: Buffer;
  try {
    png = Buffer.from(
      new Resvg(svg, {
        fitTo: { mode: "original" },
        background: input.template.background,
        font: { loadSystemFonts: false },
        shapeRendering: 2,
        imageRendering: 0,
      })
        .render()
        .asPng(),
    );
  } catch (err) {
    throw new RenderError("render_failed", (err as Error).message);
  }

  let jpeg: Buffer | null = null;
  for (const quality of JPEG_QUALITIES) {
    jpeg = await sharp(png)
      .flatten({ background: input.template.background })
      .toColourspace("srgb")
      .jpeg({ quality, mozjpeg: true, chromaSubsampling: "4:2:0" })
      .toBuffer();
    if (jpeg.byteLength <= MAX_JPEG_BYTES) break;
    warnings.push(`render_warning: JPEG over 1.5 MB at quality ${quality}, retrying lower`);
  }
  const meta = await sharp(jpeg!).metadata();
  if (meta.width !== OUTPUT_WIDTH || meta.height !== OUTPUT_HEIGHT) {
    throw new RenderError("render_failed", `unexpected output size ${meta.width}x${meta.height}`);
  }
  return { jpeg: jpeg!, width: meta.width, height: meta.height, bytes: jpeg!.byteLength, warnings };
}

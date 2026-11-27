import sharp, { type Sharp } from "sharp";
import type { Focus } from "./schema";

export function focusPercent(focus: Focus): { x: number; y: number } {
  if (focus === "center") return { x: 50, y: 50 };
  if (focus === "top") return { x: 50, y: 0 };
  if (focus === "bottom") return { x: 50, y: 100 };
  return focus;
}

/**
 * Reads any supported image, applies its EXIF orientation, and returns raw-ish pixels
 * ready for cropping. Never applies filters (§9.3) unless autoLevel is explicitly on.
 */
async function oriented(input: Buffer, autoLevel: boolean): Promise<Sharp> {
  const img = sharp(input, { failOn: "error" }).rotate();
  return autoLevel ? img.normalise({ lower: 1, upper: 99 }) : img;
}

/**
 * Cover-crop to exactly width×height around a focus point (percentages of the overflow).
 * Deterministic: integer resize, then an integer extract.
 */
export async function coverCrop(
  input: Buffer,
  width: number,
  height: number,
  focus: Focus = "center",
  opts: { autoLevel?: boolean; format?: "jpeg" | "png" } = {},
): Promise<Buffer> {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const base = await oriented(input, opts.autoLevel ?? false);
  const { data, info } = await base.toBuffer({ resolveWithObject: true });
  const scale = Math.max(w / info.width, h / info.height);
  const rw = Math.max(w, Math.ceil(info.width * scale));
  const rh = Math.max(h, Math.ceil(info.height * scale));
  const f = focusPercent(focus);
  const left = Math.round(((rw - w) * f.x) / 100);
  const top = Math.round(((rh - h) * f.y) / 100);
  const out = sharp(data)
    .resize(rw, rh, { fit: "fill", kernel: "lanczos3" })
    .extract({ left, top, width: w, height: h });
  return opts.format === "png"
    ? out.png().toBuffer()
    : out.jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
}

/** Contain-fit inside width×height, centred, transparent padding (for logos). */
export async function containFit(input: Buffer, width: number, height: number): Promise<Buffer> {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  return sharp(input)
    .rotate()
    .resize(w, h, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 }, kernel: "lanczos3" })
    .png()
    .toBuffer();
}

/** Validates that a buffer is a decodable image and returns its format and size. */
export async function inspectImage(
  input: Buffer,
): Promise<{ format: string; width: number; height: number }> {
  const meta = await sharp(input).metadata();
  if (!meta.format || !meta.width || !meta.height) throw new Error("not_an_image");
  return { format: meta.format, width: meta.width, height: meta.height };
}

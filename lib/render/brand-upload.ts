import "server-only";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { prepareCanvaSvg, type PreparedCanvaSvg } from "./canva";
import { LoadedFont } from "./fonts";

export const BRAND_KINDS = ["reference", "logo", "asset", "font"] as const;
export type BrandKind = (typeof BRAND_KINDS)[number];

const hash = (b: Buffer | string) => createHash("sha256").update(b).digest("hex").slice(0, 10);

function safeStem(name: string): string {
  return (
    name
      .replace(/\.[^.]+$/, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "file"
  );
}

async function put(slug: string, file: string, body: Buffer, contentType: string): Promise<string> {
  const { error } = await createSupabaseServiceClient()
    .storage.from("brand")
    .upload(`${slug}/${file}`, body, { contentType, upsert: true });
  if (error) throw new Error(`upload_failed: ${error.message}`);
  return `brand/${slug}/${file}`;
}

/**
 * Validates and stores a brand file under a content-hashed name (so caches never go stale).
 * Images are re-encoded with sharp; fonts must parse as TTF/OTF (Satori-style woff isn't used).
 */
export async function uploadBrandFile(
  slug: string,
  kind: BrandKind,
  name: string,
  bytes: Buffer,
): Promise<string> {
  if (bytes.byteLength > 10 * 1024 * 1024) throw new Error("too_large: brand files must be 10 MB or smaller");
  const stem = safeStem(name);

  if (kind === "font") {
    if (!/\.(ttf|otf)$/i.test(name)) throw new Error("invalid_font: upload a .ttf or .otf file");
    try {
      LoadedFont.fromBuffer(bytes);
    } catch {
      throw new Error("invalid_font: this file isn't a readable TrueType/OpenType font");
    }
    const ext = name.toLowerCase().endsWith(".otf") ? "otf" : "ttf";
    return put(slug, `fonts/${stem}-${hash(bytes)}.${ext}`, bytes, ext === "otf" ? "font/otf" : "font/ttf");
  }

  let png: Buffer;
  try {
    const img = sharp(bytes, { failOn: "error" }).rotate();
    png =
      kind === "reference"
        ? await img.resize(1080, 1350, { fit: "fill" }).png().toBuffer()
        : await img
            .resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true })
            .png()
            .toBuffer();
  } catch {
    throw new Error("not_an_image: upload a PNG, JPEG or WebP image");
  }
  return put(slug, `${kind}-${stem}-${hash(png)}.png`, png, "image/png");
}

/** Stores a Canva SVG with its photo slot marked. */
export async function uploadCanvaSvg(
  slug: string,
  layout: "A" | "B",
  svgText: string,
  photoIndex?: number,
): Promise<PreparedCanvaSvg & { path: string }> {
  const prepared = prepareCanvaSvg(svgText, photoIndex);
  const file = `layout-${layout.toLowerCase()}-${hash(prepared.svg)}.svg`;
  const path = await put(slug, file, Buffer.from(prepared.svg, "utf8"), "image/svg+xml");
  return { ...prepared, path };
}

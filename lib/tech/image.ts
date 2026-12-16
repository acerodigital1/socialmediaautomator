/**
 * Browser-side photo preparation (§8.1): longest side 2048px, JPEG quality 0.85, EXIF
 * orientation applied. HEIC/HEIF (iPhone) is decoded natively where the browser can
 * (Safari), otherwise with heic2any (WASM, loaded only when needed). The server's sharp build
 * can't decode HEIC, so HEIC is never uploaded as-is (DECISIONS D38).
 */

export const MAX_FILES = 10;
export const MAX_INPUT_BYTES = 15 * 1024 * 1024;
export const MAX_EDGE = 2048;
export const JPEG_QUALITY = 0.85;
/** Finished designs (D88) have text on them, so they're kept sharper. */
export const DESIGN_JPEG_QUALITY = 0.95;

const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
const ACCEPTED_EXT = /\.(jpe?g|png|webp|heic|heif)$/i;

/** HEIC detection by type OR extension (Windows browsers often report "" for .heic). */
export function isHeic(file: { name: string; type: string }): boolean {
  return /image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
}

/** A user-facing reason the file can't be used, or null if it's fine. */
export function validatePhoto(file: { name: string; type: string; size: number }): string | null {
  const typeOk =
    ACCEPTED_TYPES.includes(file.type.toLowerCase()) || (!file.type && ACCEPTED_EXT.test(file.name));
  if (!typeOk && !isHeic(file)) return "Not a photo. Use JPEG, PNG, HEIC or WebP.";
  if (file.size > MAX_INPUT_BYTES) return "Too large. Photos must be 15 MB or smaller.";
  if (file.size === 0) return "This file is empty.";
  return null;
}

/** Scales (w, h) so the longest side is at most `max`, keeping the aspect ratio. Never enlarges. */
export function targetSize(width: number, height: number, max = MAX_EDGE): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= max) return { width, height };
  const scale = max / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function decode(blob: Blob): Promise<ImageBitmap> {
  // "from-image" applies the EXIF orientation, so portrait phone photos stay upright.
  return createImageBitmap(blob, { imageOrientation: "from-image" });
}

async function heicToJpeg(file: Blob): Promise<Blob> {
  const { default: heic2any } = await import("heic2any");
  const out = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.92 });
  return Array.isArray(out) ? out[0] : out;
}

function canvasToJpeg(bitmap: ImageBitmap, width: number, height: number, quality: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas isn't available in this browser.");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, width, height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Couldn't encode the photo."))),
      "image/jpeg",
      quality,
    ),
  );
}

export type PreparedPhoto = {
  blob: Blob;
  contentType: "image/jpeg" | "image/png" | "image/webp";
  width: number;
  height: number;
};

/**
 * Returns an upload-ready photo. If the browser can't decode a JPEG/PNG/WebP (very rare), the
 * original goes up unchanged; the server re-encodes it during render.
 */
export async function preparePhoto(file: File, opts: { quality?: number } = {}): Promise<PreparedPhoto> {
  let source: Blob = file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await decode(source);
  } catch {
    if (isHeic(file)) {
      try {
        source = await heicToJpeg(file);
        bitmap = await decode(source);
      } catch {
        throw new Error("Couldn't read this HEIC photo. Export it as JPEG and try again.");
      }
    } else {
      const type = file.type as PreparedPhoto["contentType"];
      if (!["image/jpeg", "image/png", "image/webp"].includes(type)) {
        throw new Error("Couldn't read this photo. Try a JPEG instead.");
      }
      return { blob: file, contentType: type, width: 0, height: 0 };
    }
  }
  try {
    const { width, height } = targetSize(bitmap.width, bitmap.height);
    const blob = await canvasToJpeg(bitmap, width, height, opts.quality ?? JPEG_QUALITY);
    return { blob, contentType: "image/jpeg", width, height };
  } finally {
    bitmap.close();
  }
}

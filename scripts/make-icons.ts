/**
 * Generates the "ACERO Posting Tool" app icons and in-app logo from the Acero Digital artwork
 * (run once; output is committed):
 *   npx tsx scripts/make-icons.ts "Acero Logo.png" "Acero Logo White.png"
 * - Square logo (blue background, yellow "A" mark centred) -> home-screen icons, favicon, notification badge.
 * - Wide logo on white -> public/brand/acero-logo.png for the login page and admin header.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const [square = "Acero Logo.png", wide = "Acero Logo White.png"] = process.argv.slice(2);

/** Centre crop of the square artwork; `fraction` of its width is kept (smaller = bigger mark). */
async function centred(fraction: number, size: number): Promise<Buffer> {
  const meta = await sharp(square).metadata();
  const w = meta.width!;
  const side = Math.round(w * fraction);
  const off = Math.round((w - side) / 2);
  return sharp(square)
    .extract({ left: off, top: off, width: side, height: side })
    .resize(size, size)
    .png()
    .toBuffer();
}

/** PNG wrapped in a one-image .ico container (Windows/browsers accept PNG-in-ICO). */
function ico(png: Buffer, size: number): Buffer {
  const head = Buffer.alloc(22);
  head.writeUInt16LE(0, 0); // reserved
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(1, 4); // count
  head.writeUInt8(size >= 256 ? 0 : size, 6);
  head.writeUInt8(size >= 256 ? 0 : size, 7);
  head.writeUInt8(0, 8); // palette
  head.writeUInt8(0, 9); // reserved
  head.writeUInt16LE(1, 10); // planes
  head.writeUInt16LE(32, 12); // bpp
  head.writeUInt32LE(png.length, 14);
  head.writeUInt32LE(22, 18); // offset
  return Buffer.concat([head, png]);
}

/** Monochrome badge for Android notifications: the yellow mark as white, everything else transparent. */
async function badge(size: number): Promise<Buffer> {
  const crop = await centred(0.5, size * 4);
  const { data, info } = await sharp(crop).raw().toBuffer({ resolveWithObject: true });
  const out = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0, j = 0; i < data.length; i += info.channels, j += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const yellow = r > 180 && g > 120 && b < 140;
    out[j] = out[j + 1] = out[j + 2] = 255;
    out[j + 3] = yellow ? 255 : 0;
  }
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } })
    .resize(size, size)
    .png()
    .toBuffer();
}

async function write(file: string, buf: Buffer | Promise<Buffer>) {
  writeFileSync(file, await buf);
  console.log("wrote", file);
}

async function main() {
  mkdirSync("public/icons", { recursive: true });
  mkdirSync("public/brand", { recursive: true });
  // Regular icons: crop in so the mark fills ~60% of the tile.
  await write("public/icons/icon-192.png", centred(0.72, 192));
  await write("public/icons/icon-512.png", centred(0.72, 512));
  await write("public/icons/apple-touch-icon.png", centred(0.72, 180));
  // Maskable: the mark must sit inside the central 80% circle, so keep more margin.
  await write("public/icons/maskable-512.png", centred(0.9, 512));
  await write("public/icons/badge-96.png", badge(96));
  // The .ico decoder used by Next needs RGBA.
  await write("app/favicon.ico", ico(await sharp(await centred(0.72, 48)).ensureAlpha().png().toBuffer(), 48));
  // In-app logo: trim the white margins, 600px wide.
  await write(
    "public/brand/acero-logo.png",
    sharp(await sharp(wide).trim({ threshold: 20 }).toBuffer())
      .resize({ width: 600 })
      .png()
      .toBuffer(),
  );
}

main();

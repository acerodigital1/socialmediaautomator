/**
 * Generates the generic "Acero Posts" app icons into public/icons (run once; output is committed).
 *   npx tsx scripts/make-icons.ts
 * Shapes only (no text), so no fonts are involved.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const mark = (size: number, pad: number) => {
  const s = size;
  const inner = s - pad * 2;
  const u = inner / 100; // design units
  const x = (v: number) => pad + v * u;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">
  <rect width="${s}" height="${s}" fill="#111111"/>
  <rect x="${x(14)}" y="${x(8)}" width="${72 * u}" height="${84 * u}" rx="${8 * u}" fill="#ffffff"/>
  <rect x="${x(22)}" y="${x(16)}" width="${56 * u}" height="${44 * u}" rx="${4 * u}" fill="#e00018"/>
  <path d="M ${x(30)} ${x(74)} L ${x(42)} ${x(85)} L ${x(70)} ${x(66)}" stroke="#16a34a" stroke-width="${8 * u}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
};

async function png(size: number, pad: number, file: string) {
  writeFileSync(file, await sharp(Buffer.from(mark(size, pad))).png().toBuffer());
  console.log("wrote", file);
}

async function main() {
  mkdirSync("public/icons", { recursive: true });
  await png(192, 20, "public/icons/icon-192.png");
  await png(512, 52, "public/icons/icon-512.png");
  // Maskable: content inside the central 80% safe zone.
  await png(512, 110, "public/icons/maskable-512.png");
  await png(180, 18, "public/icons/apple-touch-icon.png");
  // badge-96.png (monochrome white tick for Android notifications) is drawn separately.
}

main();

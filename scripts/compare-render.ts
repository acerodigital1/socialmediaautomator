/**
 * Acceptance check (§9.6): render a template with the Canva sample photo and compare it with
 * the Canva PNG export. Writes docs/render-comparison/<client>-layout-<x>.png (Canva | ours |
 * 50% blend | difference ×4) and prints/saves the metrics.
 *
 *   npx tsx scripts/compare-render.ts --client atp --layout A
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { fsAssetSource } from "../lib/render/assets";
import { renderTemplate } from "../lib/render/renderer";
import { Template } from "../lib/render/schema";

const W = 1080;
const H = 1350;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function rgb(buf: Buffer): Promise<Buffer> {
  return sharp(buf)
    .resize(W, H, { fit: "fill" })
    .flatten({ background: "#fff" })
    .removeAlpha()
    .raw()
    .toBuffer();
}

function meanAbsDiff(a: Buffer, b: Buffer, dx = 0, dy = 0, margin = 8): number {
  let sum = 0;
  let count = 0;
  for (let y = margin; y < H - margin; y += 2) {
    for (let x = margin; x < W - margin; x += 2) {
      const i = (y * W + x) * 3;
      const j = ((y + dy) * W + (x + dx)) * 3;
      sum += Math.abs(a[i] - b[j]) + Math.abs(a[i + 1] - b[j + 1]) + Math.abs(a[i + 2] - b[j + 2]);
      count += 3;
    }
  }
  return sum / count;
}

/** Grayscale gradient magnitude (edges), so alignment ignores colour/compression differences. */
function edges(img: Buffer): Float32Array {
  const g = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) g[i] = 0.299 * img[i * 3] + 0.587 * img[i * 3 + 1] + 0.114 * img[i * 3 + 2];
  const e = new Float32Array(W * H);
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      e[i] = Math.abs(g[i + 1] - g[i - 1]) + Math.abs(g[i + W] - g[i - W]);
    }
  }
  return e;
}

/** The (dx, dy) shift in −5..5 that best aligns our edges with Canva's edges. */
function bestShift(ref: Float32Array, ours: Float32Array): { dx: number; dy: number; score: number } {
  let best = { dx: 0, dy: 0, score: Infinity };
  for (let dy = -5; dy <= 5; dy++) {
    for (let dx = -5; dx <= 5; dx++) {
      let sum = 0;
      for (let y = 10; y < H - 10; y += 3) {
        for (let x = 10; x < W - 10; x += 3) sum += Math.abs(ref[y * W + x] - ours[(y + dy) * W + (x + dx)]);
      }
      if (sum < best.score) best = { dx, dy, score: sum };
    }
  }
  return best;
}

async function main() {
  const client = arg("client") ?? "atp";
  const layout = (arg("layout") ?? "A").toLowerCase();
  const brandRoot = join("assets", "brand");
  const template = Template.parse(
    JSON.parse(readFileSync(join(brandRoot, client, `template-${layout}.json`), "utf8")),
  );
  const photo = readFileSync(join("assets", "samples", `${client}-layout-${layout}-photo.jpg`));

  const started = performance.now();
  const result = await renderTemplate({ template, data: {}, photo }, fsAssetSource(brandRoot));
  const ms = Math.round(performance.now() - started);

  const refFile = template.reference!.replace(/^brand\//, "");
  const ref = await rgb(readFileSync(join(brandRoot, refFile)));
  const ours = await rgb(result.jpeg);

  const mad = meanAbsDiff(ref, ours);
  const shift = bestShift(edges(ref), edges(ours));

  // Difference ×4 heatmap and 50% blend.
  const diff = Buffer.alloc(W * H * 3);
  const blend = Buffer.alloc(W * H * 3);
  let over = 0;
  for (let i = 0; i < W * H * 3; i += 3) {
    const d =
      (Math.abs(ref[i] - ours[i]) + Math.abs(ref[i + 1] - ours[i + 1]) + Math.abs(ref[i + 2] - ours[i + 2])) /
      3;
    if (d > 48) over++;
    const v = Math.min(255, d * 4);
    diff[i] = v;
    diff[i + 1] = v * 0.3;
    diff[i + 2] = 0;
    for (let c = 0; c < 3; c++) blend[i + c] = (ref[i + c] + ours[i + c]) >> 1;
  }
  const tile = (raw: Buffer) =>
    sharp(raw, { raw: { width: W, height: H, channels: 3 } })
      .png()
      .toBuffer();
  const gap = 20;
  const sheet = await sharp({
    create: { width: W * 4 + gap * 3, height: H, channels: 3, background: "#ffffff" },
  })
    .composite([
      { input: await tile(ref), left: 0, top: 0 },
      { input: await tile(ours), left: W + gap, top: 0 },
      { input: await tile(blend), left: (W + gap) * 2, top: 0 },
      { input: await tile(diff), left: (W + gap) * 3, top: 0 },
    ])
    .png()
    .toBuffer()
    .then((full) => sharp(full).resize({ width: 2160 }).png().toBuffer());

  mkdirSync(join("docs", "render-comparison"), { recursive: true });
  const out = join("docs", "render-comparison", `${client}-layout-${layout}.png`);
  writeFileSync(out, sheet);

  const metrics = {
    client,
    layout: layout.toUpperCase(),
    renderMs: ms,
    jpegBytes: result.bytes,
    size: `${result.width}x${result.height}`,
    meanAbsDiff: Number(mad.toFixed(2)),
    pctPixelsDiffOver48: Number(((over / (W * H)) * 100).toFixed(2)),
    bestAlignmentShiftPx: { dx: shift.dx, dy: shift.dy },
    warnings: result.warnings,
  };
  writeFileSync(
    join("docs", "render-comparison", `${client}-layout-${layout}.json`),
    JSON.stringify(metrics, null, 2) + "\n",
  );
  console.log(JSON.stringify(metrics));
  console.log(`Wrote ${out}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

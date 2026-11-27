/**
 * Turns a Canva export into a stored template.
 *
 *   npx tsx scripts/import-canva-template.ts --client atp --layout A \
 *     --svg "assets/template/atp/ATP Template Layout A.svg" \
 *     --reference "assets/template/atp/ATP Template Layout A.png" \
 *     [--photo-index 12] [--focus center] [--upload]
 *
 * Writes, under assets/brand/<client>/ (mirrors the `brand` bucket):
 *   layout-<a|b>-<hash>.svg        the Canva SVG with its photo slot marked
 *   layout-<a|b>-ref-<hash>.png    the Canva PNG at 1080×1350, for the editor overlay
 *   template-<a|b>.json            the template JSON
 * and the original photo to assets/samples/<client>-layout-<a|b>-photo.jpg (the Canva sample).
 *
 * --upload also uploads the files to the `brand` bucket and saves the template on the client
 * (the previous template goes to template_history). Uses only .env.local.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { prepareCanvaSvg } from "../lib/render/canva";
import { Template, type TemplateInput } from "../lib/render/schema";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);
const hash = (b: Buffer | string) => createHash("sha256").update(b).digest("hex").slice(0, 10);

async function main() {
  const client = arg("client");
  const layout = arg("layout")?.toUpperCase();
  const svgPath = arg("svg");
  const refPath = arg("reference");
  const photoIndex = arg("photo-index") !== undefined ? Number(arg("photo-index")) : undefined;
  const focus = (arg("focus") ?? "center") as "center" | "top" | "bottom";
  if (!client || !/^[a-z0-9-]+$/.test(client) || (layout !== "A" && layout !== "B") || !svgPath) {
    throw new Error(
      "Usage: --client <slug> --layout A|B --svg <file> [--reference <png>] [--photo-index n] [--upload]",
    );
  }
  const l = layout.toLowerCase();
  const outDir = join("assets", "brand", client);
  mkdirSync(outDir, { recursive: true });
  mkdirSync(join("assets", "samples"), { recursive: true });

  const original = readFileSync(svgPath, "utf8");
  const prepared = prepareCanvaSvg(original, photoIndex);
  console.log(
    `Photo slot: image #${prepared.photoIndex} (${prepared.photo.width}×${prepared.photo.height}) of ${prepared.images.length} embedded images`,
  );

  // Keep the Canva sample photo: it's what the overlay comparison renders.
  const photoHref = original
    .match(/<image\b[^>]*>/g)!
    [prepared.photoIndex].match(/href="data:[^;]+;base64,([^"]*)"/)![1];
  const samplePhoto = await sharp(Buffer.from(photoHref, "base64")).jpeg({ quality: 95 }).toBuffer();
  const samplePath = join("assets", "samples", `${client}-layout-${l}-photo.jpg`);
  writeFileSync(samplePath, samplePhoto);

  const svgFile = `layout-${l}-${hash(prepared.svg)}.svg`;
  writeFileSync(join(outDir, svgFile), prepared.svg);
  const files: Record<string, string> = { [svgFile]: "image/svg+xml" };

  let reference: string | undefined;
  if (refPath) {
    const ref = await sharp(readFileSync(refPath)).resize(1080, 1350, { fit: "fill" }).png().toBuffer();
    const refFile = `layout-${l}-ref-${hash(ref)}.png`;
    writeFileSync(join(outDir, refFile), ref);
    files[refFile] = "image/png";
    reference = `brand/${client}/${refFile}`;
  }

  const input: TemplateInput = {
    version: 1,
    width: 1080,
    height: 1350,
    background: "#FFFFFF",
    fonts: [],
    layers: [
      {
        type: "svg",
        path: `brand/${client}/${svgFile}`,
        x: 0,
        y: 0,
        w: 1080,
        h: 1350,
        photo: { ...prepared.photo, focus },
      },
    ],
    ...(reference ? { reference } : {}),
  };
  const template = Template.parse(input);
  writeFileSync(join(outDir, `template-${l}.json`), JSON.stringify(input, null, 2) + "\n");
  console.log(
    `Wrote ${outDir}/template-${l}.json, ${svgFile}${reference ? `, ${reference}` : ""}, ${samplePath}`,
  );

  if (!flag("upload")) return;

  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key)
    throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local");
  const db = createClient(url, key, { auth: { persistSession: false } });

  for (const [file, contentType] of Object.entries(files)) {
    const { error } = await db.storage
      .from("brand")
      .upload(`${client}/${file}`, readFileSync(join(outDir, file)), { contentType, upsert: true });
    if (error) throw new Error(`Upload of ${file} failed: ${error.message}`);
    console.log(`Uploaded brand/${client}/${file}`);
  }

  const column = layout === "A" ? "template_a" : "template_b";
  const { data: row, error: readErr } = await db
    .from("clients")
    .select(`id, ${column}`)
    .eq("slug", client)
    .single();
  if (readErr || !row) throw new Error(`Client "${client}" not found: ${readErr?.message}`);
  const current = (row as Record<string, unknown>)[column];
  if (current) {
    const { error } = await db
      .from("template_history")
      .insert({ client_id: (row as { id: string }).id, layout, template: current });
    if (error) throw new Error(`template_history insert failed: ${error.message}`);
  }
  const { error: updErr } = await db
    .from("clients")
    .update({ [column]: template })
    .eq("slug", client);
  if (updErr) throw new Error(`Saving ${column} failed: ${updErr.message}`);
  console.log(`Saved clients.${column} for ${client}`);
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});

/**
 * Sets a client's brand details (until the Phase 7 client wizard exists).
 *
 *   npx tsx scripts/set-client-brand.ts --client atp --logo "assets/template/atp/ATP Logo-02.png" \
 *     --primary "#0B1F4F" --secondary "#E3101C" --phone "(214) 308-2287" --website "www.anytimeplumbing365.com"
 *
 * The logo is resized (max 1200px wide), stored as brand/<client>/logo-<hash>.png, and saved
 * in clients.logo_path. Uses only .env.local.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const client = arg("client");
  if (!client)
    throw new Error(
      "Usage: --client <slug> [--logo file] [--primary #hex] [--secondary #hex] [--phone ...] [--website ...]",
    );
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });

  const update: Record<string, string> = {};
  for (const [flag, column] of [
    ["primary", "brand_primary"],
    ["secondary", "brand_secondary"],
    ["phone", "phone_display"],
    ["website", "website"],
  ] as const) {
    const v = arg(flag);
    if (v !== undefined) update[column] = v;
  }

  const logo = arg("logo");
  if (logo) {
    const png = await sharp(readFileSync(logo))
      .resize({ width: 1200, withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer();
    const file = `logo-${createHash("sha256").update(png).digest("hex").slice(0, 10)}.png`;
    const { error } = await db.storage
      .from("brand")
      .upload(`${client}/${file}`, png, { contentType: "image/png", upsert: true });
    if (error) throw new Error(`Logo upload failed: ${error.message}`);
    update.logo_path = `brand/${client}/${file}`;
    console.log(`Uploaded ${update.logo_path} (${(png.length / 1024).toFixed(0)} KB)`);
  }

  if (Object.keys(update).length === 0) throw new Error("Nothing to update.");
  const { error } = await db.from("clients").update(update).eq("slug", client);
  if (error) throw new Error(`Update failed: ${error.message}`);
  console.log(`Updated ${client}: ${Object.keys(update).join(", ")}`);
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});

/**
 * Sets (or resets) one technician's personal PIN (D87), adding the technician if they don't exist.
 * The Admin → client → Team section does the same; this is for scripts and tests.
 * Resetting a PIN logs only that technician out.
 *
 *   npx tsx scripts/set-tech-pin.ts --client atp --tech "Jose Ramirez" [--pin <4-8 digits>]
 *
 * The PIN is read from --pin or, if omitted, from the TECH_PIN environment variable
 * (set it in .env.local so it never appears in shell history). Uses only .env.local.
 */
import { existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { hashPin, isValidPin } from "../lib/auth/pin";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const client = arg("client");
  const name = arg("tech")?.trim();
  const pin = arg("pin") ?? process.env.TECH_PIN;
  if (!client || !name) throw new Error('Usage: --client <slug> --tech "<name>" [--pin <4-8 digits>]');
  if (!pin || !isValidPin(pin)) throw new Error("The PIN must be 4 to 8 digits.");
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });

  const { data: c, error } = await db.from("clients").select("id").eq("slug", client).single();
  if (error || !c) throw new Error(`Client "${client}" not found.`);

  let { data: tech } = await db
    .from("techs")
    .select("id")
    .eq("client_id", c.id)
    .ilike("name", name)
    .maybeSingle();
  if (!tech) {
    const added = await db.from("techs").insert({ client_id: c.id, name }).select("id").single();
    if (added.error) throw new Error(`Adding ${name} failed: ${added.error.message}`);
    tech = added.data;
    console.log(`Added technician ${name}.`);
  }

  const { error: pinErr } = await db
    .from("tech_secrets")
    .upsert({ tech_id: tech.id, pin_hash: await hashPin(pin), from_team_pin: false }, { onConflict: "tech_id" });
  if (pinErr) throw new Error(`Saving the PIN failed: ${pinErr.message}`);
  console.log(`PIN set for ${name} (${client}). Their existing sessions are now logged out.`);
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});

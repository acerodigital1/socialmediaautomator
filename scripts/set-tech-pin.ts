/**
 * Sets (or resets) a client's team PIN, and optionally adds technicians (until Phase 7's admin UI).
 * Resetting the PIN logs out every technician of that client.
 *
 *   npx tsx scripts/set-tech-pin.ts --client atp --pin <4-8 digits> [--add-tech "Jose Ramirez"]...
 *
 * The PIN is read from --pin or, if omitted, from the TECH_PIN environment variable
 * (set it in .env.local so it never appears in shell history). Uses only .env.local.
 */
import { existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { hashPin, isValidPin } from "../lib/auth/pin";

function args(name: string): string[] {
  const out: string[] = [];
  process.argv.forEach((a, i) => {
    if (a === `--${name}` && process.argv[i + 1]) out.push(process.argv[i + 1]);
  });
  return out;
}

async function main() {
  const [client] = args("client");
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const pin = args("pin")[0] ?? process.env.TECH_PIN;
  if (!client) throw new Error("Usage: --client <slug> --pin <4-8 digits> [--add-tech <name>]...");
  if (!pin || !isValidPin(pin)) throw new Error("The PIN must be 4 to 8 digits.");
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });

  const { data: c, error } = await db.from("clients").select("id").eq("slug", client).single();
  if (error || !c) throw new Error(`Client "${client}" not found.`);

  const { error: pinErr } = await db
    .from("client_secrets")
    .upsert({ client_id: c.id, tech_pin_hash: await hashPin(pin) }, { onConflict: "client_id" });
  if (pinErr) throw new Error(`Saving the PIN failed: ${pinErr.message}`);
  console.log(`Team PIN set for ${client}. Existing technician sessions are now logged out.`);

  for (const name of args("add-tech")) {
    const { error: techErr } = await db.from("techs").insert({ client_id: c.id, name: name.trim() });
    if (techErr && techErr.code !== "23505") throw new Error(`Adding ${name} failed: ${techErr.message}`);
    console.log(techErr ? `${name} already exists.` : `Added technician ${name}.`);
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});

// Applies supabase/migrations (and the seed) to the database in SUPABASE_DB_URL.
// Reads .env.local only, so it never depends on a `supabase login` or any global CLI state.
//
//   npm run db:push                 # shows the plan and asks before applying
//   npm run db:push -- --dry-run    # shows what would run
//   npm run db:push -- --yes        # applies without asking
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const url = process.env.SUPABASE_DB_URL;
if (!url || !/^postgres(ql)?:\/\//.test(url)) {
  console.error("SUPABASE_DB_URL is missing from .env.local. See README.md → First-time setup.");
  process.exit(1);
}

const extra = process.argv.slice(2);
const args = ["supabase", "db", "push", `--remote=${url}`, "--include-seed", "--skip-vault", ...extra];
const result = spawnSync("npx", args, { stdio: "inherit", shell: process.platform === "win32" });
process.exit(result.status ?? 1);

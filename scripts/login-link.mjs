// DEV ONLY: prints a one-time login link for an existing user, without sending any email.
// Useful while Supabase's built-in email is rate-limited (before custom SMTP is set up).
//
//   npm run login-link -- you@company.com [/admin]
//
// Refuses to run unless NEXT_PUBLIC_APP_URL points at localhost.
import { existsSync } from "node:fs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const [email, next = "/"] = process.argv.slice(2);
const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!email) {
  console.error("Usage: npm run login-link -- you@company.com [/admin]");
  process.exit(1);
}
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(appUrl)) {
  console.error("login-link only works when NEXT_PUBLIC_APP_URL is a localhost URL.");
  process.exit(1);
}
if (!url || !key) {
  console.error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local.");
  process.exit(1);
}

const res = await fetch(`${url}/auth/v1/admin/generate_link`, {
  method: "POST",
  headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
  body: JSON.stringify({ type: "magiclink", email }),
});
const body = await res.json();
const token = body.hashed_token ?? body.properties?.hashed_token;
if (!res.ok || !token) {
  console.error(`Couldn't create a link (${res.status}): ${body.msg ?? body.message ?? "unknown error"}`);
  console.error("The user must already exist. Admins in ADMIN_EMAILS are created on their first login request.");
  process.exit(1);
}
console.log(`${appUrl}/auth/confirm?token_hash=${token}&type=magiclink&next=${encodeURIComponent(next)}`);
console.log("Open it within 1 hour, in any browser. It works once.");

import { NextResponse } from "next/server";
import { clientIp, rateLimit } from "@/lib/api/rate-limit";
import { jsonError, jsonOk } from "@/lib/api/respond";
import { pinVersion, verifyPin } from "@/lib/auth/pin";
import { TECH_COOKIE, signTechToken, techCookieOptions } from "@/lib/auth/tech-session";
import { TechLoginRequest, TechLoginResponse } from "@/lib/contracts/tech";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

// bcrypt hash of a random value: compared against when the tech or their PIN doesn't exist.
const DUMMY_HASH = "$2b$10$pOhwLptxMP1bv/ZfpgnduOi4Z4LL5Xz0Dsc3SgBBlIlb1oprlTUDW";

/** Tech login: pick your name + your own PIN (D87). 5 attempts per 15 minutes per IP and client. */
export async function POST(request: Request) {
  const body = TechLoginRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return jsonError(
      400,
      "invalid_request",
      body.error.issues[0]?.message ?? "Pick your name and enter the PIN.",
    );
  }
  const { slug, tech_id, pin } = body.data;

  const allowed = await rateLimit(`pin:${clientIp(request)}:${slug}`, 5, 15 * 60, { failClosed: true });
  if (!allowed) {
    return jsonError(429, "too_many_attempts", "Too many tries. Wait 15 minutes, then try again.");
  }

  const db = createSupabaseServiceClient();
  const { data: client } = await db
    .from("clients")
    .select("id, slug, active")
    .eq("slug", slug)
    .maybeSingle<{ id: string; slug: string; active: boolean }>();
  if (!client?.active) return jsonError(404, "not_found", "This team link isn't active.");

  const [tech, secret] = await Promise.all([
    db
      .from("techs")
      .select("id, name, active")
      .eq("id", tech_id)
      .eq("client_id", client.id)
      .maybeSingle<{ id: string; name: string; active: boolean }>(),
    db.from("tech_secrets").select("pin_hash").eq("tech_id", tech_id).maybeSingle<{ pin_hash: string }>(),
  ]);
  const hash = tech.data ? (secret.data?.pin_hash ?? null) : null;
  if (tech.data?.active && !hash)
    return jsonError(409, "pin_not_set", "Your office hasn't set your PIN yet. Ask them to set one.");

  // Always run bcrypt, even for an unknown tech, so timing doesn't reveal valid names.
  const pinOk = await verifyPin(pin, hash ?? DUMMY_HASH);
  if (!tech.data?.active || !hash || !pinOk) {
    return jsonError(401, "wrong_pin", "That PIN isn't right. Check with your office if you're unsure.");
  }

  const token = await signTechToken({
    tid: tech.data.id,
    cid: client.id,
    slug: client.slug,
    pv: pinVersion(hash),
  });
  const res = jsonOk(TechLoginResponse, { ok: true, tech: { id: tech.data.id, name: tech.data.name } });
  res.cookies.set(TECH_COOKIE, token, techCookieOptions);
  return res;
}

export function GET() {
  return NextResponse.json(
    { ok: false, error: { code: "method_not_allowed", message: "Use POST." } },
    { status: 405 },
  );
}

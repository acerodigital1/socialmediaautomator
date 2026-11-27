import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { ensureBootstrapAdmin } from "@/lib/auth/bootstrap";
import { safeNext } from "@/lib/auth/safe-next";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const ALLOWED: readonly EmailOtpType[] = [
  "email",
  "magiclink",
  "invite",
  "signup",
  "recovery",
  "email_change",
];

function isAllowedType(value: string | null): value is EmailOtpType {
  return value !== null && (ALLOWED as readonly string[]).includes(value);
}

/**
 * Token-hash magic-link confirmation, used by the custom email templates (see README). It
 * works when a link requested on a desktop is opened on a phone or in the Gmail app's browser.
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const next = safeNext(url.searchParams.get("next"));
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type");
  const failed = new URL(`/login?error=link_invalid&next=${encodeURIComponent(next)}`, url.origin);

  const supabase = await createSupabaseServerClient();
  let user: { id: string; email?: string } | null = null;

  const code = url.searchParams.get("code");
  if (tokenHash && isAllowedType(type)) {
    const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) user = data.user;
  } else if (code) {
    // Supabase's default templates (PKCE) land here too: same-browser links only.
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) user = data.user;
  }
  if (!user) return NextResponse.redirect(failed);
  const data = { user };

  await ensureBootstrapAdmin({ id: data.user.id, email: data.user.email ?? null });
  return NextResponse.redirect(new URL(next, url.origin));
}

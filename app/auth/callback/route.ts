import { NextResponse, type NextRequest } from "next/server";
import { ensureBootstrapAdmin } from "@/lib/auth/bootstrap";
import { safeNext } from "@/lib/auth/safe-next";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * PKCE magic-link callback (Supabase's default email template). Only works when the link is
 * opened in the same browser that asked for it. /auth/confirm handles links opened elsewhere.
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const next = safeNext(url.searchParams.get("next"));
  const code = url.searchParams.get("code");
  const failed = new URL(`/login?error=link_invalid&next=${encodeURIComponent(next)}`, url.origin);
  if (!code) return NextResponse.redirect(failed);

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) return NextResponse.redirect(failed);

  await ensureBootstrapAdmin({ id: data.user.id, email: data.user.email ?? null });
  return NextResponse.redirect(new URL(next, url.origin));
}

import "server-only";
import type { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/respond";
import type { ErrorBody } from "@/lib/contracts/common";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/** Route-handler guard for any logged-in Supabase user (approvers and admins). */
export async function requireUserApi(): Promise<
  | { ok: true; user: { id: string; email: string | null }; supabase: Supabase }
  | { ok: false; response: NextResponse<ErrorBody> }
> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return { ok: false, response: jsonError(401, "unauthorized", "Log in first.") };
  return { ok: true, user: { id: data.user.id, email: data.user.email ?? null }, supabase };
}

/** True if the user may act for this client (approver/admin member, or platform admin). */
export async function canAccessClient(supabase: Supabase, clientId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("can_access_client", { p_client: clientId });
  return !error && data === true;
}

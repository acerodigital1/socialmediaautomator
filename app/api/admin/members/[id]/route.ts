import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api/respond";
import { dbError, parseBody } from "@/lib/api/validate";
import { requireAdminApi } from "@/lib/auth/api";
import { MemberUpdate } from "@/lib/contracts/admin-clients";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

const COLS = "id, user_id, client_id, role, display_name, email, notify_email_fallback, created_at";

/** Edits an approver's name, role or email-fallback setting. */
export async function PATCH(request: Request, { params }: RouteContext<"/api/admin/members/[id]">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "not_found", "Unknown member.");
  const body = await parseBody(request, MemberUpdate);
  if (!body.ok) return body.response;
  const { data, error } = await createSupabaseServiceClient()
    .from("members")
    .update(body.data)
    .eq("id", id.data)
    .not("client_id", "is", null) // platform-admin rows aren't edited here
    .select(COLS)
    .maybeSingle();
  if (error) return dbError(error);
  if (!data) return jsonError(404, "not_found", "Unknown member.");
  return NextResponse.json({ ok: true, member: data });
}

/** Removes someone's access to this client (their login stays; other clients are unaffected). */
export async function DELETE(_request: Request, { params }: RouteContext<"/api/admin/members/[id]">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "not_found", "Unknown member.");
  const db = createSupabaseServiceClient();
  const { data: member } = await db
    .from("members")
    .select("user_id, client_id")
    .eq("id", id.data)
    .not("client_id", "is", null)
    .maybeSingle<{ user_id: string; client_id: string }>();
  if (!member) return jsonError(404, "not_found", "Unknown member.");
  const { error } = await db.from("members").delete().eq("id", id.data);
  if (error) return dbError(error);
  // Their devices stop getting this client's notifications.
  await db
    .from("push_subscriptions")
    .delete()
    .eq("user_id", member.user_id)
    .eq("client_id", member.client_id);
  return NextResponse.json({ ok: true });
}

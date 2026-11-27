import { NextResponse } from "next/server";
import { z } from "zod";
import { loadClientAdmin } from "@/lib/admin/client-admin";
import { verifyMetaPage } from "@/lib/admin/meta";
import { rateLimit } from "@/lib/api/rate-limit";
import { jsonError } from "@/lib/api/respond";
import { dbError, parseBody } from "@/lib/api/validate";
import { requireAdminApi } from "@/lib/auth/api";
import { MetaConnect } from "@/lib/contracts/admin-clients";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/**
 * Verifies a Page ID + system-user token with the Graph API and, only if it checks out, saves
 * the Page, the linked Instagram account and the token to client_secrets. The token is never
 * returned (the response shows the last 4 characters).
 */
export async function PUT(request: Request, { params }: RouteContext<"/api/admin/clients/[id]/meta">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "not_found", "Unknown client.");
  const body = await parseBody(request, MetaConnect);
  if (!body.ok) return body.response;
  if (!(await rateLimit(`meta:${id.data}`, 10, 600))) {
    return jsonError(429, "rate_limited", "Too many checks. Wait a few minutes.");
  }

  const check = await verifyMetaPage(body.data.fb_page_id, body.data.token);
  if (!check.ok) return jsonError(422, "meta_verify_failed", check.message);

  const { error } = await createSupabaseServiceClient().from("client_secrets").upsert(
    {
      client_id: id.data,
      fb_page_id: body.data.fb_page_id,
      meta_page_token: body.data.token,
      meta_page_name: check.page_name,
      ig_user_id: check.ig_user_id,
      ig_username: check.ig_username,
      meta_verified_at: new Date().toISOString(),
    },
    { onConflict: "client_id" },
  );
  if (error) return dbError(error);
  const data = await loadClientAdmin(id.data);
  return NextResponse.json({
    ok: true,
    meta: data?.meta,
    warning: check.ig_user_id
      ? null
      : "No Instagram business account is linked to this Page, so Instagram publishing won't work until one is.",
  });
}

/** Disconnects Meta (clears the Page, Instagram account and token). */
export async function DELETE(_request: Request, { params }: RouteContext<"/api/admin/clients/[id]/meta">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "not_found", "Unknown client.");
  const { error } = await createSupabaseServiceClient()
    .from("client_secrets")
    .update({
      fb_page_id: null,
      meta_page_token: null,
      meta_page_name: null,
      ig_user_id: null,
      ig_username: null,
      meta_verified_at: null,
    })
    .eq("client_id", id.data);
  if (error) return dbError(error);
  return NextResponse.json({ ok: true });
}

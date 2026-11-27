import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api/respond";
import { dbError, parseBody } from "@/lib/api/validate";
import { requireAdminApi } from "@/lib/auth/api";
import { TechUpdate } from "@/lib/contracts/admin-clients";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/**
 * Renames or (de)activates a technician. Deactivating ends their session on the next request
 * (sessions are re-checked every time, D36). Techs are never deleted, so their posts keep a name.
 */
export async function PATCH(request: Request, { params }: RouteContext<"/api/admin/techs/[id]">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "not_found", "Unknown technician.");
  const body = await parseBody(request, TechUpdate);
  if (!body.ok) return body.response;
  const { data, error } = await createSupabaseServiceClient()
    .from("techs")
    .update(body.data)
    .eq("id", id.data)
    .select("id, name, active, created_at")
    .maybeSingle();
  if (error) {
    if (error.code === "23505")
      return jsonError(409, "already_exists", "A technician with that name already exists.");
    return dbError(error);
  }
  if (!data) return jsonError(404, "not_found", "Unknown technician.");
  return NextResponse.json({ ok: true, tech: data });
}

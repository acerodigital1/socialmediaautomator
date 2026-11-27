import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api/respond";
import { dbError, parseBody } from "@/lib/api/validate";
import { requireAdminApi } from "@/lib/auth/api";
import { TechCreate } from "@/lib/contracts/admin-clients";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/** Adds a technician to a client's team. */
export async function POST(request: Request, { params }: RouteContext<"/api/admin/clients/[id]/techs">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "not_found", "Unknown client.");
  const body = await parseBody(request, TechCreate);
  if (!body.ok) return body.response;
  const { data, error } = await createSupabaseServiceClient()
    .from("techs")
    .insert({ client_id: id.data, name: body.data.name })
    .select("id, name, active, created_at")
    .single();
  if (error) {
    if (error.code === "23505")
      return jsonError(409, "already_exists", "A technician with that name already exists.");
    return dbError(error);
  }
  return NextResponse.json({ ok: true, tech: data }, { status: 201 });
}

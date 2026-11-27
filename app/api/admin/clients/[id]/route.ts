import { NextResponse } from "next/server";
import { z } from "zod";
import { loadClientAdmin } from "@/lib/admin/client-admin";
import { jsonError } from "@/lib/api/respond";
import { dbError, parseBody } from "@/lib/api/validate";
import { requireAdminApi } from "@/lib/auth/api";
import { ClientUpdate } from "@/lib/contracts/admin-clients";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/** Everything the admin client page needs (secrets only as status; the token is masked). */
export async function GET(_request: Request, { params }: RouteContext<"/api/admin/clients/[id]">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "not_found", "Unknown client.");
  const data = await loadClientAdmin(id.data);
  if (!data) return jsonError(404, "not_found", "Unknown client.");
  return NextResponse.json({ ok: true, ...data });
}

/** Updates any subset of the client's settings. */
export async function PATCH(request: Request, { params }: RouteContext<"/api/admin/clients/[id]">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "not_found", "Unknown client.");
  const body = await parseBody(request, ClientUpdate);
  if (!body.ok) return body.response;
  if (Object.keys(body.data).length === 0) return jsonError(400, "invalid_request", "Nothing to update.");

  const db = createSupabaseServiceClient();
  if (body.data.amber_days !== undefined || body.data.red_days !== undefined) {
    const { data: cur } = await db.from("clients").select("amber_days, red_days").eq("id", id.data).single();
    const amber = body.data.amber_days ?? (cur?.amber_days as number);
    const red = body.data.red_days ?? (cur?.red_days as number);
    if (amber > red)
      return jsonError(422, "invalid_value", "Amber must come before red (amber days ≤ red days).");
  }
  const { error } = await db.from("clients").update(body.data).eq("id", id.data);
  if (error) return dbError(error);
  const data = await loadClientAdmin(id.data);
  return NextResponse.json({ ok: true, ...data });
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api/respond";
import { dbError, parseBody } from "@/lib/api/validate";
import { requireAdminApi } from "@/lib/auth/api";
import { hashPin } from "@/lib/auth/pin";
import { PinRequest } from "@/lib/contracts/admin-clients";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/** Sets or resets the team PIN (bcrypt). Resetting logs out every tech of this client (D36). */
export async function POST(request: Request, { params }: RouteContext<"/api/admin/clients/[id]/pin">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "not_found", "Unknown client.");
  const body = await parseBody(request, PinRequest);
  if (!body.ok) return body.response;
  const { error } = await createSupabaseServiceClient()
    .from("client_secrets")
    .upsert({ client_id: id.data, tech_pin_hash: await hashPin(body.data.pin) }, { onConflict: "client_id" });
  if (error) return dbError(error);
  return NextResponse.json({ ok: true });
}

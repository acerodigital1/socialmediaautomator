import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api/respond";
import { dbError, parseBody } from "@/lib/api/validate";
import { requireAdminApi } from "@/lib/auth/api";
import { hashPin } from "@/lib/auth/pin";
import { PinRequest } from "@/lib/contracts/admin-clients";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/** Sets or changes one technician's personal PIN (bcrypt, D87). Changing it logs only that tech out. */
export async function POST(request: Request, { params }: RouteContext<"/api/admin/techs/[id]/pin">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "not_found", "Unknown technician.");
  const body = await parseBody(request, PinRequest);
  if (!body.ok) return body.response;
  const db = createSupabaseServiceClient();
  const { data: tech } = await db.from("techs").select("id").eq("id", id.data).maybeSingle();
  if (!tech) return jsonError(404, "not_found", "Unknown technician.");
  const { error } = await db
    .from("tech_secrets")
    .upsert(
      { tech_id: id.data, pin_hash: await hashPin(body.data.pin), from_team_pin: false },
      { onConflict: "tech_id" },
    );
  if (error) return dbError(error);
  return NextResponse.json({ ok: true });
}

import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/respond";
import { dbError, parseBody } from "@/lib/api/validate";
import { requireAdminApi } from "@/lib/auth/api";
import { ClientCreate } from "@/lib/contracts/admin-clients";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/** Creates a client (wizard step 1) with the §13 defaults, an empty secrets row and platform rows. */
export async function POST(request: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const body = await parseBody(request, ClientCreate);
  if (!body.ok) return body.response;

  const db = createSupabaseServiceClient();
  const { data, error } = await db
    .from("clients")
    .insert({ name: body.data.name, slug: body.data.slug, timezone: body.data.timezone, active: true })
    .select("id, slug")
    .single<{ id: string; slug: string }>();
  if (error) {
    if (error.code === "23505") {
      return jsonError(409, "slug_taken", "That web address is already used by another client.");
    }
    return dbError(error);
  }
  await db.from("client_secrets").insert({ client_id: data.id });
  await db
    .from("platform_status")
    .insert(["facebook", "instagram", "gbp"].map((platform) => ({ client_id: data.id, platform })));
  return NextResponse.json({ ok: true, id: data.id, slug: data.slug }, { status: 201 });
}

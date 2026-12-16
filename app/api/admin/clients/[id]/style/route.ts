import { after, NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api/respond";
import { requireAdminApi } from "@/lib/auth/api";
import { sendEvent } from "@/lib/n8n/client";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/** "Learn the picture style now" (D91): n8n looks at the client's recent posts again. */
export async function POST(_request: Request, { params }: RouteContext<"/api/admin/clients/[id]/style">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "not_found", "Unknown client.");
  const { data } = await createSupabaseServiceClient()
    .from("clients")
    .select("id")
    .eq("id", id.data)
    .maybeSingle();
  if (!data) return jsonError(404, "not_found", "Unknown client.");
  after(() => sendEvent({ event: "style", client_id: id.data }));
  return NextResponse.json({ ok: true });
}

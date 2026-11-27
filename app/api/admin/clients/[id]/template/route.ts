import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api/respond";
import { requireAdminApi } from "@/lib/auth/api";
import { SaveTemplateRequest } from "@/lib/contracts/admin";
import { Template, formatTemplateErrors } from "@/lib/render/schema";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

const Id = z.uuid();
const column = (layout: "A" | "B") => (layout === "A" ? "template_a" : "template_b");

/** Current templates plus the last 30 saved versions. */
export async function GET(_request: Request, { params }: RouteContext<"/api/admin/clients/[id]/template">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = Id.safeParse((await params).id);
  if (!id.success) return jsonError(400, "invalid_id", "Unknown client.");

  const db = createSupabaseServiceClient();
  const [client, history] = await Promise.all([
    db.from("clients").select("id, slug, name, template_a, template_b").eq("id", id.data).maybeSingle(),
    db
      .from("template_history")
      .select("id, layout, created_at, saved_by, template")
      .eq("client_id", id.data)
      .order("created_at", { ascending: false })
      .limit(30),
  ]);
  if (client.error || history.error) return jsonError(500, "db_error", "Couldn't load templates.");
  if (!client.data) return jsonError(404, "not_found", "Unknown client.");
  return NextResponse.json({ ok: true, client: client.data, history: history.data });
}

/** Saves a template; the previous version goes to template_history. */
export async function POST(request: Request, { params }: RouteContext<"/api/admin/clients/[id]/template">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = Id.safeParse((await params).id);
  if (!id.success) return jsonError(400, "invalid_id", "Unknown client.");

  const body = SaveTemplateRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) return jsonError(400, "invalid_request", "Send { layout: 'A' | 'B', template }.");
  const template = Template.safeParse(body.data.template);
  if (!template.success) {
    const issues = formatTemplateErrors(template.error);
    return NextResponse.json(
      { ok: false, error: { code: "invalid_template", message: issues[0] ?? "Invalid template", issues } },
      { status: 422 },
    );
  }

  const db = createSupabaseServiceClient();
  const col = column(body.data.layout);
  const current = await db.from("clients").select(`id, ${col}`).eq("id", id.data).maybeSingle();
  if (current.error) return jsonError(500, "db_error", "Couldn't load the client.");
  if (!current.data) return jsonError(404, "not_found", "Unknown client.");

  const previous = (current.data as Record<string, unknown>)[col];
  if (previous) {
    const { error } = await db.from("template_history").insert({
      client_id: id.data,
      layout: body.data.layout,
      template: previous,
      saved_by: auth.user.id,
    });
    if (error) return jsonError(500, "db_error", "Couldn't save the previous version to history.");
  }
  // Store the parsed template (defaults filled in) so the renderer always gets complete JSON.
  const { error } = await db
    .from("clients")
    .update({ [col]: template.data })
    .eq("id", id.data);
  if (error) return jsonError(500, "db_error", "Couldn't save the template.");
  return NextResponse.json({ ok: true, template: template.data });
}

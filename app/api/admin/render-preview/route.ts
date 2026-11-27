import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/respond";
import { requireAdminApi } from "@/lib/auth/api";
import { RenderPreviewRequest } from "@/lib/contracts/admin";
import { AssetNotFoundError } from "@/lib/render/assets";
import { RenderError, renderTemplate, type RenderData } from "@/lib/render/renderer";
import { SAMPLE_TEXT } from "@/lib/render/samples";
import { Template, formatTemplateErrors } from "@/lib/render/schema";
import { brandAssets, samplePhoto } from "@/lib/render/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Admin-only live preview for the template editor (§9.4). Renders without saving anything.
 * POST, not GET (as §9.4 says), because the template JSON doesn't fit in a URL.
 */
export async function POST(request: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const body = RenderPreviewRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) return jsonError(400, "invalid_request", formatTemplateErrors(body.error).join("; "));

  const template = Template.safeParse(body.data.template);
  if (!template.success) {
    const issues = formatTemplateErrors(template.error);
    return NextResponse.json(
      { ok: false, error: { code: "invalid_template", message: issues[0] ?? "Invalid template", issues } },
      { status: 422 },
    );
  }

  const data: RenderData = { ...SAMPLE_TEXT[body.data.sample] };
  if (body.data.clientId) {
    const { data: client } = await createSupabaseServiceClient()
      .from("clients")
      .select("name, phone_display, website")
      .eq("id", body.data.clientId)
      .maybeSingle<{ name: string; phone_display: string | null; website: string | null }>();
    if (client && body.data.sample !== "extreme") {
      data.client_name = client.name;
      if (client.phone_display) data.phone = client.phone_display;
      if (client.website) data.website = client.website;
    }
  }

  const photo = body.data.photoDataUrl
    ? Buffer.from(body.data.photoDataUrl.split(",")[1], "base64")
    : await samplePhoto(body.data.photo);

  const started = performance.now();
  try {
    const result = await renderTemplate({ template: template.data, data, photo }, brandAssets());
    return new NextResponse(new Uint8Array(result.jpeg), {
      status: 200,
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "no-store",
        "X-Render-Ms": String(Math.round(performance.now() - started)),
        "X-Render-Bytes": String(result.bytes),
        "X-Render-Warnings": encodeURIComponent(JSON.stringify(result.warnings)),
      },
    });
  } catch (err) {
    if (err instanceof AssetNotFoundError) {
      return jsonError(422, "asset_not_found", `Can't find ${err.path} in the brand bucket.`);
    }
    if (err instanceof RenderError) return jsonError(422, err.code, err.message);
    console.error("[render-preview]", err);
    return jsonError(
      500,
      "render_failed",
      "The preview couldn't be rendered. Check the template and try again.",
    );
  }
}

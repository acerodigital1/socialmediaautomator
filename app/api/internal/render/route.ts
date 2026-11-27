import { isInternalRequest } from "@/lib/api/internal-auth";
import { jsonError, jsonOk } from "@/lib/api/respond";
import { InternalRenderRequest, InternalRenderResponse } from "@/lib/contracts/internal";
import { env } from "@/lib/env";
import { PipelineError, renderPost } from "@/lib/pipeline/render-post";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * n8n → app: render a post's design (§9.4, §11.1). Needs headline + badge (else 422
 * copy_missing). Records it with mark_rendered; does NOT change the status (call mark_pending).
 */
export async function POST(request: Request) {
  if (!isInternalRequest(request, env.internalApiSecret())) {
    return jsonError(401, "unauthorized", "Missing or invalid x-sa-secret header.");
  }
  const body = InternalRenderRequest.safeParse(await request.json().catch(() => null));
  if (!body.success)
    return jsonError(400, "invalid_request", 'Send { "post_id": "<uuid>", "layout"?: "A" | "B" }.');
  try {
    const result = await renderPost(body.data.post_id, { layout: body.data.layout, actor: "n8n" });
    return jsonOk(InternalRenderResponse, { ok: true, ...result });
  } catch (err) {
    if (err instanceof PipelineError) return jsonError(err.status, err.code, err.message);
    console.error("[internal/render]", err);
    return jsonError(500, "render_failed", "Rendering failed unexpectedly. Retry, or check the template.");
  }
}

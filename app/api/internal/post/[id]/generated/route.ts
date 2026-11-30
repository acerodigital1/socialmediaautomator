import { NextResponse } from "next/server";
import { z } from "zod";
import { isInternalRequest } from "@/lib/api/internal-auth";
import { jsonError } from "@/lib/api/respond";
import { GeneratedRequest } from "@/lib/contracts/n8n-jobs";
import { env } from "@/lib/env";
import { recordGenerated } from "@/lib/n8n/jobs";
import { PipelineError } from "@/lib/pipeline/render-post";

export const runtime = "nodejs";
export const maxDuration = 60;

/** n8n → app: the AI copy for a generate job. Checks it, then copy → render → pending → notify. */
export async function POST(request: Request, { params }: RouteContext<"/api/internal/post/[id]/generated">) {
  if (!isInternalRequest(request, env.internalApiSecret())) {
    return jsonError(401, "unauthorized", "Missing or invalid x-sa-secret header.");
  }
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "post_not_found", "No post with that id.");
  const body = GeneratedRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) return jsonError(400, "invalid_request", 'Send {"copy": ...} or {"error": "..."}.');
  try {
    return NextResponse.json({ ok: true, ...(await recordGenerated(id.data, body.data)) });
  } catch (err) {
    if (err instanceof PipelineError) return jsonError(err.status, err.code, err.message);
    console.error("[internal/generated]", err);
    return jsonError(500, "generated_failed", (err as Error).message);
  }
}

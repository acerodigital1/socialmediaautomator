import { NextResponse } from "next/server";
import { z } from "zod";
import { isInternalRequest } from "@/lib/api/internal-auth";
import { jsonError } from "@/lib/api/respond";
import { recordStyle } from "@/lib/calendar/jobs";
import { StyleResultRequest } from "@/lib/contracts/n8n-jobs";
import { env } from "@/lib/env";

export const runtime = "nodejs";

/** n8n → app: the picture style guide learned from the client's posts (D91). */
export async function POST(request: Request, { params }: RouteContext<"/api/internal/client/[id]/style">) {
  if (!isInternalRequest(request, env.internalApiSecret())) {
    return jsonError(401, "unauthorized", "Missing or invalid x-sa-secret header.");
  }
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "client_not_found", "No client with that id.");
  const body = StyleResultRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) return jsonError(400, "invalid_request", 'Send {"result": ...} or {"error": "..."}.');
  try {
    return NextResponse.json({ ok: true, ...(await recordStyle(id.data, body.data)) });
  } catch (err) {
    console.error("[internal/style]", err);
    return jsonError(500, "style_failed", (err as Error).message);
  }
}

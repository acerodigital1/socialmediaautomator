import { isInternalRequest } from "@/lib/api/internal-auth";
import { jsonError, jsonOk } from "@/lib/api/respond";
import { NotifyRequest, NotifyResponse } from "@/lib/contracts/push";
import { env } from "@/lib/env";
import { PipelineError } from "@/lib/pipeline/render-post";
import { notifyClient } from "@/lib/push/notify";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * n8n → app: send a push to a client's approvers and/or techs (§10, §11.1).
 * Every device of every recipient gets it. Returns the approvers who opted into email fallback
 * and had no successful delivery in this call, so n8n can email them instead.
 */
export async function POST(request: Request) {
  if (!isInternalRequest(request, env.internalApiSecret())) {
    return jsonError(401, "unauthorized", "Missing or invalid x-sa-secret header.");
  }
  const parsed = NotifyRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonError(
      400,
      "invalid_request",
      parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
    );
  }
  try {
    return jsonOk(NotifyResponse, await notifyClient(parsed.data, "n8n"));
  } catch (err) {
    if (err instanceof PipelineError) return jsonError(err.status, err.code, err.message);
    throw err;
  }
}

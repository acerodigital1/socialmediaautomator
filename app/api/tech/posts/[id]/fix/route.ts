import { after, NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/api/rate-limit";
import { jsonError } from "@/lib/api/respond";
import { getTechSession } from "@/lib/auth/tech-session";
import { FixRequest } from "@/lib/contracts/tech";
import { sendEvent } from "@/lib/n8n/client";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/**
 * The technician sends back a post the approver asked them to fix: a new photo and/or the right
 * service or city, plus an optional note. The post goes back in the queue (submit_fix), and n8n
 * designs it again (post_queued), so the approver reviews the fixed version.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/tech/posts/[id]/fix">) {
  const session = await getTechSession();
  if (!session) return jsonError(401, "unauthorized", "Your login has expired. Log in again.");
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "post_not_found", "That post doesn't exist.");

  const body = FixRequest.safeParse(await request.json().catch(() => null));
  if (!body.success)
    return jsonError(400, "invalid_request", body.error.issues[0]?.message ?? "Invalid request.");
  if (!(await rateLimit(`fix:${session.tech.id}`, 60, 60 * 60))) {
    return jsonError(429, "rate_limited", "Too many fixes in an hour. Try again later.");
  }
  const { photo_path, service_label, city, note } = body.data;

  const service = service_label ? session.client.services.find((s) => s.label === service_label) : null;
  if (service_label && !service) return jsonError(422, "unknown_service", "Pick one of the services shown.");
  if (city && !session.client.cities.includes(city))
    return jsonError(422, "unknown_city", "Pick one of the cities shown.");

  const db = createSupabaseServiceClient();
  if (photo_path) {
    if (!photo_path.startsWith(`uploads/${session.client.slug}/`))
      return jsonError(403, "forbidden", "That photo isn't yours.");
    const key = photo_path.slice("uploads/".length);
    const dir = key.slice(0, key.lastIndexOf("/"));
    const file = key.slice(key.lastIndexOf("/") + 1);
    const listing = await db.storage.from("uploads").list(dir, { search: file, limit: 1 });
    if (listing.error) return jsonError(503, "storage_unavailable", "Couldn't check the photo. Try again.");
    if (!listing.data?.some((o) => o.name === file))
      return jsonError(422, "photo_missing", "The new photo didn't finish uploading. Try again.");
  }

  const { data, error } = await db
    .rpc("submit_fix", {
      p_post: id.data,
      p_tech: session.tech.id,
      p_photo_path: photo_path ?? null,
      p_service_label: service?.label ?? null,
      p_service_short: service?.short ?? null,
      p_city: city ?? null,
      p_note: note ?? null,
    })
    .single<{ id: string; client_id: string; status: string }>();
  if (error || !data) {
    const code = error?.message.split(":")[0];
    if (code === "forbidden") return jsonError(403, "forbidden", "That post isn't yours.");
    if (code === "post_not_found") return jsonError(404, "post_not_found", "That post doesn't exist.");
    if (code === "invalid_state")
      return jsonError(409, "invalid_state", "This post doesn't need a fix any more. Refresh the list.");
    if (code === "invalid_input") return jsonError(422, "invalid_input", error!.message.slice(14).trim());
    console.error("[tech/fix]", error?.message);
    return jsonError(500, "fix_failed", "Couldn't send the fix. Try again.");
  }

  after(() => sendEvent({ event: "post_queued", client_id: data.client_id, post_id: data.id }));
  return NextResponse.json({ ok: true, status: data.status });
}

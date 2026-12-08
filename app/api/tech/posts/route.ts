import { after } from "next/server";
import { rateLimit } from "@/lib/api/rate-limit";
import { jsonError, jsonOk } from "@/lib/api/respond";
import { getTechSession } from "@/lib/auth/tech-session";
import {
  CreatePostRequest,
  CreatePostResponse,
  TechPostsResponse,
  type TechPost,
} from "@/lib/contracts/tech";
import { sendEvent } from "@/lib/n8n/client";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

const POST_COLUMNS =
  "id, status, service_label, city, created_at, design_url, attempt, scheduled_for, fix_note, headline, caption, hashtags";

/** Creates a queued post from an uploaded photo (§11.3), then sends post_queued to n8n. */
export async function POST(request: Request) {
  const session = await getTechSession();
  if (!session) return jsonError(401, "unauthorized", "Your login has expired. Log in again.");

  const body = CreatePostRequest.safeParse(await request.json().catch(() => null));
  if (!body.success)
    return jsonError(400, "invalid_request", body.error.issues[0]?.message ?? "Invalid request.");
  const { photo_path, service_label, city } = body.data;

  if (!(await rateLimit(`post:${session.tech.id}`, 120, 60 * 60))) {
    return jsonError(429, "rate_limited", "That's a lot of posts in one hour. Try again later.");
  }

  // The photo must be in this tech's client folder, and must exist.
  const prefix = `uploads/${session.client.slug}/`;
  if (!photo_path.startsWith(prefix)) return jsonError(403, "forbidden", "That photo isn't yours.");
  const service = session.client.services.find((s) => s.label === service_label);
  if (!service) return jsonError(422, "unknown_service", "Pick one of the services shown.");
  if (!session.client.cities.includes(city))
    return jsonError(422, "unknown_city", "Pick one of the cities shown.");

  const db = createSupabaseServiceClient();
  const key = photo_path.slice("uploads/".length);
  const dir = key.slice(0, key.lastIndexOf("/"));
  const file = key.slice(key.lastIndexOf("/") + 1);
  const listing = await db.storage.from("uploads").list(dir, { search: file, limit: 1 });
  const object = listing.data?.find((o) => o.name === file);
  if (listing.error) return jsonError(503, "storage_unavailable", "Couldn't check the photo. It will retry.");
  if (!object) return jsonError(422, "photo_missing", "The photo didn't finish uploading. It will retry.");

  const { data, error } = await db
    .rpc("create_post", {
      p_client: session.client.id,
      p_tech: session.tech.id,
      p_service_label: service.label,
      p_service_short: service.short,
      p_city: city,
      p_photo_path: photo_path,
    })
    .single<TechPost & { client_id: string }>();
  if (error || !data) {
    console.error("[tech/posts] create_post", error?.message);
    return jsonError(500, "create_failed", "Couldn't create the post. It will retry automatically.");
  }

  // Tell n8n after responding; the sweeper covers it if this is lost (§11.4).
  after(() => sendEvent({ event: "post_queued", client_id: session.client.id, post_id: data.id }));

  return jsonOk(
    CreatePostResponse,
    {
      ok: true,
      post: {
        id: data.id,
        status: data.status,
        service_label: data.service_label,
        city: data.city,
        created_at: data.created_at,
        design_url: data.design_url,
        attempt: data.attempt,
      },
    },
    201,
  );
}

/** The tech's last 20 uploads (§8.1 "My uploads"). */
export async function GET() {
  const session = await getTechSession();
  if (!session) return jsonError(401, "unauthorized", "Your login has expired. Log in again.");

  const { data, error } = await createSupabaseServiceClient()
    .from("posts")
    .select(POST_COLUMNS)
    .eq("client_id", session.client.id)
    .eq("tech_id", session.tech.id)
    .order("created_at", { ascending: false })
    .limit(20)
    .returns<TechPost[]>();
  if (error) return jsonError(500, "db_error", "Couldn't load your uploads.");
  return jsonOk(TechPostsResponse, { ok: true, posts: data ?? [] });
}

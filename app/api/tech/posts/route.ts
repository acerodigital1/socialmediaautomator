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
import { mergeHashtags, storeOwnDesign } from "@/lib/pipeline/own-design";
import { PipelineError } from "@/lib/pipeline/render-post";
import { notifyClient } from "@/lib/push/notify";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const maxDuration = 60;

const POST_COLUMNS =
  "id, status, service_label, city, created_at, design_url, attempt, scheduled_for, fix_note, headline, caption, hashtags, source";

/**
 * Creates a post from an upload (§11.3):
 *  - mode "ai": a queued post, then post_queued to n8n (AI copy + template).
 *  - mode "own": the technician's finished design and caption go straight to the approver (D88).
 */
export async function POST(request: Request) {
  const session = await getTechSession();
  if (!session) return jsonError(401, "unauthorized", "Your login has expired. Log in again.");

  const body = CreatePostRequest.safeParse(await request.json().catch(() => null));
  if (!body.success)
    return jsonError(400, "invalid_request", body.error.issues[0]?.message ?? "Invalid request.");
  const { photo_path, service_label, city, mode } = body.data;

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

  if (mode === "own") return createOwnPost(session, body.data, service.short);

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

type Session = NonNullable<Awaited<ReturnType<typeof getTechSession>>>;

/** mode "own": create in generating with the tech's copy, store the fitted design, then pending. */
async function createOwnPost(
  session: Session,
  input: { photo_path: string; service_label: string; city: string; caption?: string; hashtags?: string },
  serviceShort: string,
) {
  const db = createSupabaseServiceClient();
  const actor = `tech:${session.tech.id}`;
  const { data: client } = await db
    .from("clients")
    .select("base_hashtags")
    .eq("id", session.client.id)
    .single<{ base_hashtags: string[] | null }>();
  const { data: post, error } = await db
    .rpc("create_own_post", {
      p_client: session.client.id,
      p_tech: session.tech.id,
      p_service_label: input.service_label,
      p_service_short: serviceShort,
      p_city: input.city,
      p_photo_path: input.photo_path,
      p_caption: input.caption ?? "",
      p_hashtags: mergeHashtags(client?.base_hashtags ?? [], input.hashtags ?? "") || null,
    })
    .single<TechPost & { client_id: string }>();
  if (error || !post) {
    if (error?.message.startsWith("invalid_input"))
      return jsonError(422, "invalid_input", error.message.slice(14).trim());
    console.error("[tech/posts] create_own_post", error?.message);
    return jsonError(500, "create_failed", "Couldn't create the post. It will retry automatically.");
  }

  let status = post.status;
  if (status === "generating") {
    try {
      await storeOwnDesign(post.id, actor);
      const pending = await db.rpc("mark_pending", { p_post: post.id, p_actor: actor });
      if (pending.error) throw new Error(pending.error.message);
      status = "pending_approval";
    } catch (err) {
      const message = err instanceof PipelineError ? `${err.code}: ${err.message}` : (err as Error).message;
      console.error("[tech/posts] own design", post.id, message);
      await db.rpc("mark_failed", {
        p_post: post.id,
        p_error: `Your design couldn't be prepared: ${message}`.slice(0, 500),
        p_actor: actor,
      });
      status = "failed";
    }
    if (status === "pending_approval") {
      after(() =>
        notifyClient(
          { client_id: session.client.id, audience: "approvers", type: "post_ready", post_id: post.id },
          actor,
        ).catch((e) => console.error("[tech/posts] notify", (e as Error).message)),
      );
    }
  }

  return jsonOk(
    CreatePostResponse,
    {
      ok: true,
      post: {
        id: post.id,
        status,
        service_label: post.service_label,
        city: post.city,
        created_at: post.created_at,
        design_url: post.design_url,
        attempt: post.attempt,
        source: "own",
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

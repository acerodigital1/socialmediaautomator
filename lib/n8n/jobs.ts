import "server-only";
import { buildTiles, type PlatformRow } from "@/lib/approver/days";
import {
  calendarDaily,
  calendarJob,
  calendarPostJob,
  calendarSweep,
  type CalendarJob,
  styleJob,
  type ImageJob,
  type StyleJob,
} from "@/lib/calendar/jobs";
import { getPageToken, lastFacebookPost, lastInstagramPost } from "@/lib/meta/graph";
import { postToFacebook, postToInstagram } from "@/lib/meta/publish";
import { PipelineError, renderPost } from "@/lib/pipeline/render-post";
import { notifyClient } from "@/lib/push/notify";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { buildCopyPrompt, parseAiCopy, type CopyContext } from "./copy-prompt";
import { loadCopyTraining } from "./copy-training";
import type { N8nEvent } from "./events";

/**
 * The app side of the real n8n flow. n8n runs the schedule and the AI copy; everything that
 * touches the database or Meta is here, through the same RPCs (actor "n8n"). The n8n workflow
 * just runs the jobs this returns:
 *
 *   POST /api/internal/jobs {event} | {sweep: true} | {daily: true}  →  { jobs: Job[] }
 *   generate job → AI → POST /api/internal/post/:id/generated (copy → render → pending → notify)
 *   publish job  →      POST /api/internal/post/:id/publish   (lock → Facebook/Instagram → posted/failed
 *                                                              → notify → returns the next jobs)
 */

const ACTOR = "n8n";
const PHOTO_URL_SECONDS = 3600;
/** A generating post younger than this is assumed to be in flight in another n8n run. */
const IN_FLIGHT_MS = 5 * 60_000;

const db = () => createSupabaseServiceClient();

async function rpc<T>(fn: string, params: Record<string, unknown>): Promise<T> {
  const { data, error } = await db().rpc(fn, { ...params, p_actor: ACTOR });
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

export type GenerateJob = {
  type: "generate";
  post_id: string;
  client_id: string;
  attempt: number;
  photo_url: string;
  system: string;
  prompt: string;
};
export type PublishJob = { type: "publish"; post_id: string; client_id: string };
export type Job = GenerateJob | PublishJob | ImageJob | CalendarJob | StyleJob;

type PostRow = {
  id: string;
  client_id: string;
  status: string;
  attempt: number;
  photo_path: string;
  service_label: string;
  service_short: string;
  city: string;
  reject_note: string | null;
  history:
    { kind?: string; headline?: string | null; caption?: string | null; note?: string | null }[] | null;
  caption: string | null;
  hashtags: string | null;
  alt_text: string | null;
  design_url: string | null;
  publish_started_at: string | null;
  scheduled_for: string | null;
  source?: "ai" | "own" | "calendar";
};
type ClientRow = {
  id: string;
  business_type: string | null;
  name: string;
  active: boolean;
  timezone: string;
  phone_display: string | null;
  website: string | null;
  brand_voice: string | null;
  seo_keywords: string[] | null;
  base_hashtags: string[] | null;
  caption_instructions: string | null;
  caption_examples: string[] | null;
  learn_from_approved: boolean | null;
  post_to_fb: boolean;
  post_to_ig: boolean;
  gbp_enabled: boolean;
  reminder_hours: number;
  amber_days: number;
  red_days: number;
  nudge_audience: "approvers" | "techs" | "both";
};
const CLIENT_COLS =
  "id, name, active, timezone, phone_display, website, brand_voice, seo_keywords, base_hashtags, post_to_fb, post_to_ig, gbp_enabled, reminder_hours, amber_days, red_days, nudge_audience, caption_instructions, caption_examples, learn_from_approved, business_type";
const POST_COLS =
  "id, client_id, status, attempt, photo_path, service_label, service_short, city, reject_note, history, caption, hashtags, alt_text, design_url, publish_started_at, scheduled_for, source";

async function loadPost(id: string): Promise<PostRow | null> {
  const { data } = await db().from("posts").select(POST_COLS).eq("id", id).maybeSingle<PostRow>();
  return data;
}
async function loadClient(id: string): Promise<ClientRow> {
  const { data } = await db().from("clients").select(CLIENT_COLS).eq("id", id).single<ClientRow>();
  return data!;
}
async function loadSecrets(clientId: string) {
  const { data } = await db()
    .from("client_secrets")
    .select("fb_page_id, ig_user_id, meta_page_token")
    .eq("client_id", clientId)
    .maybeSingle<{ fb_page_id: string | null; ig_user_id: string | null; meta_page_token: string | null }>();
  return data;
}

function copyContext(post: PostRow, client: ClientRow): CopyContext {
  return {
    clientName: client.name,
    businessType: client.business_type,
    phone: client.phone_display,
    website: client.website,
    brandVoice: client.brand_voice,
    seoKeywords: client.seo_keywords ?? [],
    baseHashtags: client.base_hashtags ?? [],
    serviceLabel: post.service_label,
    serviceShort: post.service_short,
    city: post.city,
    attempt: post.attempt,
    rejectNote: post.reject_note,
    rejected: (post.history ?? [])
      .filter((h) => h.kind === "rejected")
      .map((h) => ({ headline: h.headline ?? null, caption: h.caption ?? null, note: h.note ?? null })),
  };
}

/** A generate job for a post in "generating" (null if it isn't, or its photo is gone). */
export async function generateJob(postId: string): Promise<GenerateJob | ImageJob | null> {
  const post = await loadPost(postId);
  // Monthly calendar posts (D90): the AI makes the picture first, then the caption.
  if (post?.source === "calendar") return calendarPostJob(post.id);
  // The technician's own design never goes to the AI (D88).
  if (!post || post.status !== "generating" || post.source === "own") return null;
  const client = await loadClient(post.client_id);
  const signed = await db()
    .storage.from("uploads")
    .createSignedUrl(post.photo_path.replace(/^uploads\//, ""), PHOTO_URL_SECONDS);
  if (!signed.data?.signedUrl) {
    await db().rpc("mark_failed", { p_post: post.id, p_error: "The job photo is missing.", p_actor: ACTOR });
    return null;
  }
  const training = await loadCopyTraining(client, post.id);
  const { system, user } = buildCopyPrompt({ ...copyContext(post, client), ...training });
  return {
    type: "generate",
    post_id: post.id,
    client_id: post.client_id,
    attempt: post.attempt,
    photo_url: signed.data.signedUrl,
    system,
    prompt: user,
  };
}

/** Claims queued photos for a client and returns a generate job for each. */
async function claimJobs(clientId: string): Promise<Job[]> {
  const claimed = await rpc<{ id: string }[]>("claim_next_posts", { p_client: clientId });
  const jobs = await Promise.all((claimed ?? []).map((p) => generateJob(p.id)));
  return jobs.filter((j): j is GenerateJob | ImageJob => j !== null);
}

/** A publish job for an approved post nobody has started publishing yet (null otherwise). */
export async function publishJob(postId: string): Promise<PublishJob | null> {
  const post = await loadPost(postId);
  if (!post || post.status !== "publishing" || post.publish_started_at) return null;
  // Held back by the daily limit: not yet.
  if (post.scheduled_for && new Date(post.scheduled_for).getTime() > Date.now()) return null;
  return { type: "publish", post_id: post.id, client_id: post.client_id };
}

/**
 * Publishes one post: takes the lock (mark_publishing, so a post is never posted twice), posts
 * to the client's platforms, records the result and returns the next jobs.
 */
export async function performPublish(
  postId: string,
): Promise<{ status: string; jobs: Job[]; scheduled_for?: string }> {
  // publish_slot = mark_publishing plus the client's daily post limit (migration 000007).
  const slot = await rpc<{ state: "go" | "wait" | "skip"; scheduled_for?: string }>("publish_slot", {
    p_post: postId,
  });
  if (slot.state === "skip") return { status: "skipped", jobs: [] };
  if (slot.state === "wait") return { status: "scheduled", scheduled_for: slot.scheduled_for, jobs: [] };
  const post = (await loadPost(postId))!;
  const client = await loadClient(post.client_id);
  const secrets = await loadSecrets(post.client_id);
  const token = secrets?.meta_page_token;
  const caption = [post.caption, post.hashtags].filter(Boolean).join("\n\n");
  const image = post.design_url ?? "";

  const result: Parameters<typeof recordPublished>[1] = {};
  if (!client.post_to_fb && !client.post_to_ig) {
    result.error = "No platform is switched on for this client.";
  }
  if (client.post_to_fb) {
    const fb =
      token && secrets?.fb_page_id
        ? await postToFacebook(secrets.fb_page_id, token, image, caption)
        : { error: "Facebook isn't connected for this client." };
    if ("error" in fb) result.facebook_error = fb.error;
    else result.facebook = fb;
  }
  if (client.post_to_ig) {
    const ig =
      token && secrets?.ig_user_id
        ? await postToInstagram(secrets.ig_user_id, token, image, caption)
        : { error: "Instagram isn't connected for this client." };
    if ("error" in ig) result.instagram_error = ig.error;
    else result.instagram = ig;
  }
  return recordPublished(post.id, result);
}

/** Plans the work for one app event (the webhook). */
export async function jobsForEvent(event: N8nEvent): Promise<Job[]> {
  switch (event.event) {
    case "post_queued":
      return claimJobs(event.client_id);
    case "decision":
      if (event.action === "publish") {
        const j = await publishJob(event.post_id);
        return j ? [j] : [];
      }
      if (event.action === "regenerate") {
        const j = await generateJob(event.post_id);
        return j ? [j] : [];
      }
      return claimJobs(event.client_id);
    case "retry": {
      const post = await loadPost(event.post_id);
      if (post?.status === "generating") {
        const j = await generateJob(post.id);
        return j ? [j] : [];
      }
      if (post?.status === "publishing") {
        const j = await publishJob(post.id);
        return j ? [j] : [];
      }
      return [];
    }
    case "sync_platforms":
      await syncPlatforms(event.client_id);
      return [];
    case "calendar": {
      const j = await calendarJob(event.calendar_id);
      return j ? [j] : [];
    }
    case "style": {
      const j = await styleJob(event.client_id);
      return j ? [j] : [];
    }
  }
}

/** §11.4 sweeper, for every active client. Returns the jobs and what it did. */
export async function sweep(): Promise<{ jobs: Job[]; summary: Record<string, number> }> {
  const summary = {
    clients: 0,
    auto_scrapped: 0,
    claimed: 0,
    regenerate: 0,
    republish: 0,
    reminded: 0,
    calendar_posts: 0,
    calendar_reminders: 0,
  };
  const jobs: Job[] = [];
  const { data: clients } = await db().from("clients").select("id").eq("active", true);
  for (const { id } of clients ?? []) {
    summary.clients++;
    try {
      const scrapped = await rpc<unknown[]>("auto_scrap_stale", { p_client: id });
      summary.auto_scrapped += scrapped?.length ?? 0;

      const claimed = await claimJobs(id);
      summary.claimed += claimed.length;
      jobs.push(...claimed);

      // Generating without copy and not just started: a missed webhook, or a v2 waiting.
      const cutoff = new Date(Date.now() - IN_FLIGHT_MS).toISOString();
      const { data: noCopy } = await db()
        .from("posts")
        .select("id")
        .eq("client_id", id)
        .eq("status", "generating")
        .is("headline", null)
        .lt("gen_started_at", cutoff);
      for (const p of noCopy ?? []) {
        if (jobs.some((j) => "post_id" in j && j.post_id === p.id)) continue;
        const j = await generateJob(p.id as string);
        if (j) {
          jobs.push(j);
          summary.regenerate++;
        }
      }

      const { data: toPublish } = await db()
        .from("posts")
        .select("id")
        .eq("client_id", id)
        .eq("status", "publishing")
        .is("publish_started_at", null)
        .or(`scheduled_for.is.null,scheduled_for.lte.${new Date().toISOString()}`);
      for (const p of toPublish ?? []) {
        const j = await publishJob(p.id as string);
        if (j) {
          jobs.push(j);
          summary.republish++;
        }
      }

      summary.reminded += await sendReminders(id);

      const cal = await calendarSweep(id);
      for (const j of cal.jobs)
        if (!jobs.some((x) => "post_id" in x && x.post_id === j.post_id)) jobs.push(j);
      summary.calendar_posts += cal.created;
      summary.calendar_reminders += cal.reminded;
    } catch (err) {
      console.error("[n8n sweep]", id, (err as Error).message);
    }
  }
  return { jobs, summary };
}

async function sendReminders(clientId: string): Promise<number> {
  const client = await loadClient(clientId);
  const cutoff = new Date(Date.now() - client.reminder_hours * 3600_000).toISOString();
  const { data: due } = await db()
    .from("posts")
    .select("id, pending_since")
    .eq("client_id", clientId)
    .eq("status", "pending_approval")
    .is("reminded_at", null)
    .lt("pending_since", cutoff);
  let sent = 0;
  for (const p of due ?? []) {
    const took = await rpc<unknown[]>("mark_reminded", { p_post: p.id });
    if (!took?.length) continue;
    const hours = Math.round((Date.now() - new Date(p.pending_since as string).getTime()) / 3600_000);
    await notifyClient(
      {
        client_id: clientId,
        audience: "approvers",
        type: "reminder",
        post_id: p.id as string,
        vars: { hours },
      },
      ACTOR,
    );
    sent++;
  }
  return sent;
}

/** Reads each platform's latest post from the Graph API into platform_status (source "api"). */
export async function syncPlatforms(clientId: string): Promise<void> {
  const client = await loadClient(clientId);
  const secrets = await loadSecrets(clientId);
  const token = secrets?.meta_page_token;
  if (!token) return;
  const now = new Date().toISOString();
  const rows: Record<string, unknown>[] = [];

  if (client.post_to_fb && secrets?.fb_page_id) {
    const pt = await getPageToken(secrets.fb_page_id, token);
    const last = pt.ok ? await lastFacebookPost(secrets.fb_page_id, pt.data) : pt;
    rows.push(
      last.ok
        ? {
            platform: "facebook",
            checked_at: now,
            error: null,
            ...(last.data.at ? { last_post_at: last.data.at, last_post_url: last.data.url } : {}),
          }
        : { platform: "facebook", checked_at: now, error: last.message },
    );
  }
  if (client.post_to_ig && secrets?.ig_user_id) {
    const last = await lastInstagramPost(secrets.ig_user_id, token);
    rows.push(
      last.ok
        ? {
            platform: "instagram",
            checked_at: now,
            error: null,
            ...(last.data.at ? { last_post_at: last.data.at, last_post_url: last.data.url } : {}),
          }
        : { platform: "instagram", checked_at: now, error: last.message },
    );
  }
  // PostgREST bulk upserts need the same keys on every row, so write them one by one.
  for (const r of rows) {
    await db()
      .from("platform_status")
      .upsert({ ...r, client_id: clientId, source: "api" }, { onConflict: "client_id,platform" });
  }
}

/** Daily (about 7 am): sync every client's platforms, then nudge when a platform has gone quiet. */
export async function daily(): Promise<{ synced: number; nudged: number; jobs: Job[] }> {
  let synced = 0;
  let nudged = 0;
  const { data: clients } = await db().from("clients").select(CLIENT_COLS).eq("active", true);
  for (const client of (clients ?? []) as ClientRow[]) {
    try {
      await syncPlatforms(client.id);
      synced++;
      const { data: rows } = await db()
        .from("platform_status")
        .select("platform, last_post_at, last_post_url, checked_at")
        .eq("client_id", client.id);
      const quiet = buildTiles((rows ?? []) as PlatformRow[], client)
        .filter((t) => t.platform !== "gbp" && t.state === "ok" && (t.days ?? 0) >= client.amber_days)
        .sort((a, b) => (b.days ?? 0) - (a.days ?? 0))[0];
      if (quiet) {
        await notifyClient(
          {
            client_id: client.id,
            audience: client.nudge_audience,
            type: "nudge_gap",
            vars: { platform: quiet.label, days: quiet.days ?? 0 },
          },
          ACTOR,
        );
        nudged++;
      }
    } catch (err) {
      console.error("[n8n daily]", client.id, (err as Error).message);
    }
  }
  // Monthly content calendar (D90): this month's plan, for clients that don't have one yet.
  const jobs = await calendarDaily().catch((err) => {
    console.error("[n8n daily] calendar", (err as Error).message);
    return [] as Job[];
  });
  return { synced, nudged, jobs };
}

/** n8n reports the AI answer (or an error) for a generate job. */
export async function recordGenerated(
  postId: string,
  input: { copy?: unknown; error?: string | null },
): Promise<{ status: string; message?: string }> {
  const post = await loadPost(postId);
  if (!post) throw new PipelineError(404, "post_not_found", "No post with that id.");
  if (post.status !== "generating") return { status: post.status, message: "Already handled." };
  if (post.source === "own") return { status: post.status, message: "The technician's own design: no AI." };
  const client = await loadClient(post.client_id);

  const fail = async (message: string) => {
    await db().rpc("mark_failed", { p_post: post.id, p_error: message, p_actor: ACTOR });
    return { status: "failed", message };
  };
  if (input.error) return fail(`AI copy failed: ${input.error}`.slice(0, 500));
  const parsed = parseAiCopy(input.copy, copyContext(post, client));
  if (!parsed.ok) return fail(parsed.message);

  try {
    await rpc("set_copy", {
      p_post: post.id,
      p_headline: parsed.copy.headline,
      p_badge: parsed.copy.badge,
      p_caption: parsed.copy.caption,
      p_hashtags: parsed.copy.hashtags,
      p_alt_text: parsed.copy.alt_text,
    });
    await renderPost(post.id, { actor: ACTOR });
    await rpc("mark_pending", { p_post: post.id });
  } catch (err) {
    const message = err instanceof PipelineError ? `${err.code}: ${err.message}` : (err as Error).message;
    if (/invalid_state/.test(message)) return { status: "unchanged", message: "Another run handled it." };
    return fail(`Design failed: ${message}`);
  }
  await notifyClient(
    {
      client_id: post.client_id,
      audience: "approvers",
      type: post.attempt >= 2 ? "post_v2_ready" : "post_ready",
      post_id: post.id,
    },
    ACTOR,
  );
  return { status: "pending_approval" };
}

export type PlatformResult = { id: string; permalink?: string | null } | null;

/** Records what happened on each platform, notifies, and returns the next jobs. */
export async function recordPublished(
  postId: string,
  input: {
    facebook?: PlatformResult;
    instagram?: PlatformResult;
    facebook_error?: string | null;
    instagram_error?: string | null;
    /** A problem that isn't about one platform. */
    error?: string | null;
  },
): Promise<{ status: string; jobs: Job[] }> {
  const post = await loadPost(postId);
  if (!post) throw new PipelineError(404, "post_not_found", "No post with that id.");
  if (post.status !== "publishing") return { status: post.status, jobs: [] };
  const fb = input.facebook ?? null;
  const ig = input.instagram ?? null;
  const errors = [
    input.facebook_error && `Facebook: ${input.facebook_error}`,
    input.instagram_error && `Instagram: ${input.instagram_error}`,
    input.error,
  ].filter(Boolean) as string[];

  if (!fb && !ig) {
    await rpc("mark_failed", {
      p_post: post.id,
      p_error: (errors.join(" ") || "Nothing was published.").slice(0, 1000),
    });
    await notifyClient(
      {
        client_id: post.client_id,
        audience: "approvers",
        type: "publish_failed",
        post_id: post.id,
        vars: {
          platform: input.error
            ? "Publishing"
            : input.facebook_error && input.instagram_error
              ? "Facebook and Instagram"
              : input.facebook_error
                ? "Facebook"
                : "Instagram",
        },
      },
      ACTOR,
    );
    return { status: "failed", jobs: await claimJobs(post.client_id) };
  }

  await rpc("mark_posted", {
    p_post: post.id,
    p_fb_post_id: fb?.id ?? null,
    p_ig_media_id: ig?.id ?? null,
    p_fb_permalink: fb?.permalink ?? null,
    p_ig_permalink: ig?.permalink ?? null,
    p_error: errors.length ? errors.join(" ").slice(0, 1000) : null,
  });
  const now = new Date().toISOString();
  for (const [platform, r] of [
    ["facebook", fb],
    ["instagram", ig],
  ] as const) {
    if (!r) continue;
    await db()
      .from("platform_status")
      .upsert(
        {
          client_id: post.client_id,
          platform,
          last_post_at: now,
          last_post_url: r.permalink ?? null,
          checked_at: now,
          source: "app",
          error: null,
        },
        { onConflict: "client_id,platform" },
      );
  }
  await notifyClient(
    {
      client_id: post.client_id,
      audience: "approvers",
      type: "posted",
      post_id: post.id,
      ...(fb && ig ? {} : { vars: { platform: fb ? "Facebook" : "Instagram" } }),
    },
    ACTOR,
  );
  return { status: "posted", jobs: await claimJobs(post.client_id) };
}

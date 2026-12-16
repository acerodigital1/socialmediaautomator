import "server-only";
import { PipelineError, renderPost } from "@/lib/pipeline/render-post";
import { notifyClient } from "@/lib/push/notify";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import type { N8nEvent } from "./events";
import { fakeCopy } from "./fake-copy";

/**
 * In-process n8n simulator (§14), used when N8N_MOCK=true. It follows the real flow through
 * the same RPCs and endpoints n8n will use, with actor "mock" in post_events:
 *
 *   post_queued → claim_next_posts → fake copy → set_copy → render → mark_pending → notify post_ready
 *   decision publish    → publish_slot (daily limit) → (2 s) → mark_posted (fake ids) → platform_status → notify posted → claim next
 *   decision regenerate → fake copy v2 → set_copy → render (layout B) → mark_pending → notify post_v2_ready
 *   decision scrap      → claim next
 *   sync_platforms      → fake dates (from the latest posted post)
 *   retry               → regenerate or republish
 *
 * mockSweep() is the §11.4 sweeper (the admin "Simulate n8n" panel runs it on demand).
 */

const ACTOR = "mock";
const db = () => createSupabaseServiceClient();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function rpc<T>(fn: string, params: Record<string, unknown>): Promise<T> {
  const { data, error } = await db().rpc(fn, params);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

type MockPost = {
  id: string;
  client_id: string;
  status: string;
  attempt: number;
  layout: "A" | "B";
  headline: string | null;
  service_label: string;
  service_short: string;
  city: string;
  reject_note: string | null;
  publish_started_at: string | null;
};
type MockClient = {
  id: string;
  name: string;
  base_hashtags: string[];
  post_to_fb: boolean;
  post_to_ig: boolean;
  reminder_hours: number;
};

const POST_COLS =
  "id, client_id, status, attempt, layout, headline, service_label, service_short, city, reject_note, publish_started_at";

async function loadPost(id: string): Promise<MockPost | null> {
  const { data } = await db().from("posts").select(POST_COLS).eq("id", id).maybeSingle<MockPost>();
  return data;
}

async function loadClient(id: string): Promise<MockClient> {
  const { data } = await db()
    .from("clients")
    .select("id, name, base_hashtags, post_to_fb, post_to_ig, reminder_hours")
    .eq("id", id)
    .single<MockClient>();
  return data!;
}

/** Copy → render → pending → notify, for a post in "generating". */
export async function mockGenerate(postId: string): Promise<void> {
  const post = await loadPost(postId);
  if (!post || post.status !== "generating") return;
  const client = await loadClient(post.client_id);
  const copy = fakeCopy({
    serviceLabel: post.service_label,
    serviceShort: post.service_short,
    city: post.city,
    clientName: client.name,
    baseHashtags: client.base_hashtags ?? [],
    attempt: post.attempt,
    rejectNote: post.reject_note,
  });
  try {
    await rpc("set_copy", {
      p_post: post.id,
      p_headline: copy.headline,
      p_badge: copy.badge,
      p_caption: copy.caption,
      p_hashtags: copy.hashtags,
      p_alt_text: copy.alt_text,
      p_actor: ACTOR,
    });
    await renderPost(post.id, { actor: ACTOR });
    await rpc("mark_pending", { p_post: post.id, p_actor: ACTOR });
  } catch (err) {
    const message = err instanceof PipelineError ? `${err.code}: ${err.message}` : (err as Error).message;
    if (/invalid_state/.test(message)) return; // another run already moved it on
    console.error("[n8n mock] generate failed", post.id, message);
    await db().rpc("mark_failed", {
      p_post: post.id,
      p_error: `Mock design failed: ${message}`,
      p_actor: ACTOR,
    });
    return;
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
}

/** Claim queued posts (up to max_pending) and design each one. */
export async function mockProcessQueue(clientId: string): Promise<number> {
  const claimed = await rpc<{ id: string }[]>("claim_next_posts", { p_client: clientId, p_actor: ACTOR });
  for (const p of claimed ?? []) await mockGenerate(p.id);
  return claimed?.length ?? 0;
}

/** Publish an approved post with fake platform ids (§14: wait 2 seconds first). */
export async function mockPublish(postId: string, { delayMs = 2000 } = {}): Promise<void> {
  // Same lock as the real flow, including the daily post limit (held posts wait their turn).
  const slot = await rpc<{ state: string }>("publish_slot", { p_post: postId, p_actor: ACTOR });
  if (slot.state !== "go") return;
  const post = (await loadPost(postId))!;
  const client = await loadClient(post.client_id);
  if (delayMs) await sleep(delayMs);

  if (!client.post_to_fb && !client.post_to_ig) {
    await rpc("mark_failed", {
      p_post: postId,
      p_error: "No platform is switched on for this client.",
      p_actor: ACTOR,
    });
    await notifyClient(
      {
        client_id: post.client_id,
        audience: "approvers",
        type: "publish_failed",
        post_id: postId,
        vars: { platform: "Publishing" },
      },
      ACTOR,
    );
    return;
  }
  const short = postId.slice(0, 8);
  const fb = client.post_to_fb
    ? { id: `mock_fb_${short}`, url: `https://www.facebook.com/mock-post-${short}` }
    : null;
  const ig = client.post_to_ig
    ? { id: `mock_ig_${short}`, url: `https://www.instagram.com/p/mock${short}/` }
    : null;
  await rpc("mark_posted", {
    p_post: postId,
    p_fb_post_id: fb?.id ?? null,
    p_ig_media_id: ig?.id ?? null,
    p_fb_permalink: fb?.url ?? null,
    p_ig_permalink: ig?.url ?? null,
    p_actor: ACTOR,
  });

  const now = new Date().toISOString();
  const rows = [
    ...(fb ? [{ platform: "facebook", last_post_url: fb.url }] : []),
    ...(ig ? [{ platform: "instagram", last_post_url: ig.url }] : []),
  ].map((r) => ({
    ...r,
    client_id: post.client_id,
    last_post_at: now,
    checked_at: now,
    source: "app",
    error: null,
  }));
  await db().from("platform_status").upsert(rows, { onConflict: "client_id,platform" });

  await notifyClient(
    {
      client_id: post.client_id,
      audience: "approvers",
      type: "posted",
      post_id: postId,
      ...(fb && ig ? {} : { vars: { platform: fb ? "Facebook" : "Instagram" } }),
    },
    ACTOR,
  );
  await mockProcessQueue(post.client_id);
}

/** Fake platform sync: last post = latest posted post (or keeps what's there). */
export async function mockSyncPlatforms(clientId: string): Promise<void> {
  const client = await loadClient(clientId);
  const { data: latest } = await db()
    .from("posts")
    .select("published_at, fb_permalink, ig_permalink")
    .eq("client_id", clientId)
    .eq("status", "posted")
    .order("published_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ published_at: string; fb_permalink: string | null; ig_permalink: string | null }>();
  const now = new Date().toISOString();
  const rows = [
    client.post_to_fb && {
      platform: "facebook",
      last_post_at: latest?.published_at,
      last_post_url: latest?.fb_permalink,
    },
    client.post_to_ig && {
      platform: "instagram",
      last_post_at: latest?.published_at,
      last_post_url: latest?.ig_permalink,
    },
  ]
    .filter(Boolean)
    .map((r) => {
      const row = r as { platform: string; last_post_at?: string; last_post_url?: string | null };
      return {
        client_id: clientId,
        platform: row.platform,
        checked_at: now,
        source: "api",
        error: null,
        ...(row.last_post_at ? { last_post_at: row.last_post_at, last_post_url: row.last_post_url } : {}),
      };
    });
  if (rows.length) await db().from("platform_status").upsert(rows, { onConflict: "client_id,platform" });
}

/** Reminders for posts pending longer than reminder_hours (each post once). */
export async function mockReminders(clientId: string): Promise<number> {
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
    const took = await rpc<{ id: string }[]>("mark_reminded", { p_post: p.id, p_actor: ACTOR });
    if (!took?.length) continue;
    const hours = Math.round((Date.now() - new Date(p.pending_since as string).getTime()) / 3600_000);
    await notifyClient(
      { client_id: clientId, audience: "approvers", type: "reminder", post_id: p.id, vars: { hours } },
      ACTOR,
    );
    sent++;
  }
  return sent;
}

/** The §11.4 sweeper: what n8n runs every 5 minutes. Returns a summary. */
export async function mockSweep(clientId: string): Promise<Record<string, number>> {
  const summary = { claimed: 0, designed: 0, published: 0, reminded: 0, auto_scrapped: 0 };

  const scrapped = await rpc<{ id: string }[]>("auto_scrap_stale", { p_client: clientId, p_actor: ACTOR });
  summary.auto_scrapped = scrapped?.length ?? 0;

  summary.claimed = await mockProcessQueue(clientId);

  const { data: noCopy } = await db()
    .from("posts")
    .select("id")
    .eq("client_id", clientId)
    .eq("status", "generating")
    .is("headline", null);
  for (const p of noCopy ?? []) {
    await mockGenerate(p.id as string);
    summary.designed++;
  }

  const { data: toPublish } = await db()
    .from("posts")
    .select("id")
    .eq("client_id", clientId)
    .eq("status", "publishing")
    .is("publish_started_at", null)
    .or(`scheduled_for.is.null,scheduled_for.lte.${new Date().toISOString()}`);
  for (const p of toPublish ?? []) {
    await mockPublish(p.id as string, { delayMs: 0 });
    summary.published++;
  }

  summary.reminded = await mockReminders(clientId);
  return summary;
}

export async function handleMockEvent(event: N8nEvent): Promise<void> {
  try {
    switch (event.event) {
      case "post_queued":
        await mockProcessQueue(event.client_id);
        break;
      case "decision":
        if (event.action === "publish") await mockPublish(event.post_id);
        else if (event.action === "regenerate") await mockGenerate(event.post_id);
        else await mockProcessQueue(event.client_id);
        break;
      case "sync_platforms":
        await mockSyncPlatforms(event.client_id);
        break;
      case "style":
      case "calendar":
        // The mock can't research or draw: the calendar stays "generating" until it times out.
        console.info("[n8n mock] calendar planning and style learning need the real n8n flow", event.event);
        break;
      case "retry": {
        const post = await loadPost(event.post_id);
        if (post?.status === "generating") await mockGenerate(post.id);
        else if (post?.status === "publishing") await mockPublish(post.id, { delayMs: 0 });
        break;
      }
    }
  } catch (err) {
    console.error("[n8n mock]", event.event, (err as Error).message);
  }
}

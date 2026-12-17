import "server-only";
import { buildCopyPrompt, type CopyContext } from "@/lib/n8n/copy-prompt";
import { loadCopyTraining } from "@/lib/n8n/copy-training";
import { PipelineError } from "@/lib/pipeline/render-post";
import {
  getPageToken,
  recentFacebookImages,
  recentInstagramImages,
  type SocialImage,
} from "@/lib/meta/graph";
import { notifyClient } from "@/lib/push/notify";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import {
  CALENDAR_LEAD_DAYS,
  CALENDAR_MIN_NOTICE_DAYS,
  buildCalendarPrompt,
  buildImagePrompt,
  buildStylePrompt,
  parseStyle,
  STYLE_IMAGES,
  type StyleSource,
  calendarSlots,
  localMonth,
  monthLabel,
  parseCalendar,
} from "./plan";

/**
 * The monthly AI content calendar (D90), app side. n8n only calls OpenAI:
 *
 *   calendar job → model + web search → POST /api/internal/calendar/:id  (plan → approver)
 *   image job    → gpt-image → PUT upload_url → POST /api/internal/post/:id/image → copy job
 *   copy job     → the normal "generate" job, with the AI picture as the photo
 */

const ACTOR = "n8n";
const URL_SECONDS = 3600;
/** A calendar still "generating" after this long has failed (n8n gave up or was never reached). */
const CALENDAR_TIMEOUT_MS = 45 * 60_000;
/** Planned items whose date passed more than this long ago are skipped, not posted late. */
const LATE_LIMIT_MS = 24 * 3600_000;

export type CalendarJob = {
  type: "calendar";
  calendar_id: string;
  client_id: string;
  system: string;
  prompt: string;
};
export type ImageJob = {
  type: "image";
  post_id: string;
  client_id: string;
  attempt: number;
  prompt: string;
  /** Signed Supabase Storage URL: PUT the image bytes here (Content-Type image/png). */
  upload_url: string;
};
export type CalendarCopyJob = {
  type: "generate";
  post_id: string;
  client_id: string;
  attempt: number;
  photo_url: string;
  system: string;
  prompt: string;
};

const db = () => createSupabaseServiceClient();

type CalClient = {
  id: string;
  business_type: string | null;
  slug: string;
  name: string;
  active: boolean;
  timezone: string;
  phone_display: string | null;
  website: string | null;
  brand_voice: string | null;
  seo_keywords: string[] | null;
  base_hashtags: string[] | null;
  services: { label: string; short: string }[] | null;
  cities: string[] | null;
  caption_instructions: string | null;
  caption_examples: string[] | null;
  learn_from_approved: boolean | null;
  calendar_enabled: boolean;
  calendar_days: number[];
  calendar_hour: number;
  calendar_reminder_hours: number;
  competitors: string[] | null;
  brand_primary: string;
  brand_secondary: string;
  image_instructions: string | null;
  visual_style: string | null;
};
const CLIENT_COLS =
  "id, slug, name, active, timezone, phone_display, website, brand_voice, seo_keywords, base_hashtags, services, cities, caption_instructions, caption_examples, learn_from_approved, calendar_enabled, calendar_days, calendar_hour, calendar_reminder_hours, competitors, brand_primary, brand_secondary, image_instructions, visual_style, business_type";

type CalendarRow = {
  id: string;
  client_id: string;
  month: string;
  status: "generating" | "pending_approval" | "approved" | "failed";
  attempt: number;
  feedback_note: string | null;
  gen_started_at: string | null;
  pending_since: string | null;
  reminded_at: string | null;
};

type CalPost = {
  id: string;
  client_id: string;
  status: string;
  source: string;
  attempt: number;
  image_attempt: number | null;
  image_prompt: string | null;
  photo_path: string;
  service_label: string;
  service_short: string;
  city: string;
  reject_note: string | null;
  history:
    { kind?: string; headline?: string | null; caption?: string | null; note?: string | null }[] | null;
  calendar_item_id: string | null;
};

async function loadClient(id: string): Promise<CalClient> {
  const { data } = await db().from("clients").select(CLIENT_COLS).eq("id", id).single<CalClient>();
  if (!data) throw new PipelineError(404, "client_not_found", "Unknown client.");
  return data;
}
async function loadCalendar(id: string): Promise<CalendarRow | null> {
  const { data } = await db().from("content_calendars").select("*").eq("id", id).maybeSingle<CalendarRow>();
  return data;
}

/** The slots a calendar plans for: its month, from a couple of days after planning started. */
function slotsFor(cal: CalendarRow, client: CalClient): Date[] {
  const started = new Date(cal.gen_started_at ?? Date.now()).getTime();
  return calendarSlots(
    cal.month.slice(0, 10),
    client.calendar_days,
    client.calendar_hour,
    client.timezone,
    new Date(started + CALENDAR_MIN_NOTICE_DAYS * 86400_000),
  );
}

/** The month a "this"/"next" choice means, in the client's time zone (YYYY-MM-01). */
export function targetMonth(timezone: string, which: "this" | "next", now = new Date()): string {
  const m = localMonth(now, timezone);
  if (which === "this") return m.first;
  const y = m.month === 12 ? m.year + 1 : m.year;
  const n = m.month === 12 ? 1 : m.month + 1;
  return `${y}-${String(n).padStart(2, "0")}-01`;
}

/**
 * Starts (or restarts, if it failed) the calendar for a client and month. Returns the calendar,
 * and a job when the AI should plan it now.
 */
export async function startCalendar(
  clientId: string,
  month: string,
  opts: { force?: boolean } = {},
): Promise<{ calendar: CalendarRow; job: CalendarJob | null }> {
  const { data, error } = await db().rpc("start_calendar", {
    p_client: clientId,
    p_month: month,
    p_force: opts.force ?? false,
  });
  if (error) throw new Error(`start_calendar: ${error.message}`);
  const calendar = data as CalendarRow;
  const job = calendar.status === "generating" ? await calendarJob(calendar.id) : null;
  return { calendar, job };
}

/** The planning job for a calendar in "generating" (null otherwise, or with no slots left). */
export async function calendarJob(calendarId: string): Promise<CalendarJob | null> {
  const cal = await loadCalendar(calendarId);
  if (!cal || cal.status !== "generating") return null;
  const client = await loadClient(cal.client_id);
  const slots = slotsFor(cal, client);
  if (slots.length === 0) {
    await db().rpc("fail_calendar", {
      p_calendar: cal.id,
      p_error: "No posting days are left in this month. Plan next month instead.",
    });
    return null;
  }
  const [training, previous] = await Promise.all([
    loadCopyTraining(client),
    db()
      .from("calendar_items")
      .select("topic")
      .eq("client_id", client.id)
      .neq("calendar_id", cal.id)
      .neq("status", "removed")
      .order("scheduled_for", { ascending: false })
      .limit(24),
  ]);
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: client.timezone,
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const { system, prompt } = buildCalendarPrompt({
    clientName: client.name,
    businessType: client.business_type,
    website: client.website,
    phone: client.phone_display,
    brandVoice: client.brand_voice,
    instructions: client.caption_instructions,
    services: (client.services ?? []).map((s) => s.label),
    cities: client.cities ?? [],
    competitors: client.competitors ?? [],
    seoKeywords: client.seo_keywords ?? [],
    approvedCaptions: [...(training.examples ?? []), ...(training.approved ?? [])].slice(0, 6),
    previousTopics: (previous.data ?? []).map((r) => r.topic as string),
    feedback: cal.feedback_note,
    month: monthLabel(cal.month.slice(0, 10)),
    timeZone: client.timezone,
    slots: slots.map((s, i) => ({ slot: i + 1, label: fmt.format(s) })),
  });
  return { type: "calendar", calendar_id: cal.id, client_id: cal.client_id, system, prompt };
}

/** n8n reports the plan (or an error): save it and tell the approvers. */
export async function recordCalendar(
  calendarId: string,
  input: { result?: unknown; error?: string | null },
): Promise<{ status: string; message?: string; posts?: number }> {
  const cal = await loadCalendar(calendarId);
  if (!cal) throw new PipelineError(404, "calendar_not_found", "No calendar with that id.");
  if (cal.status !== "generating") return { status: cal.status, message: "Already handled." };
  const client = await loadClient(cal.client_id);
  const fail = async (message: string) => {
    await db().rpc("fail_calendar", { p_calendar: cal.id, p_error: message });
    return { status: "failed", message };
  };
  if (input.error) return fail(`AI planning failed: ${input.error}`.slice(0, 1000));
  const parsed = parseCalendar(input.result, slotsFor(cal, client), client.cities ?? []);
  if (!parsed.ok) return fail(parsed.message);

  const { error } = await db().rpc("save_calendar", {
    p_calendar: cal.id,
    p_summary: parsed.summary,
    p_items: parsed.items,
  });
  if (error) {
    if (/invalid_state/.test(error.message))
      return { status: "unchanged", message: "Another run handled it." };
    return fail(`Couldn't save the calendar: ${error.message}`);
  }
  await notifyClient(
    {
      client_id: cal.client_id,
      audience: "approvers",
      type: "calendar_ready",
      vars: { month: monthLabel(cal.month.slice(0, 10)) },
    },
    ACTOR,
  );
  return { status: "pending_approval", posts: parsed.items.length };
}

const imageKey = (slug: string, postId: string, attempt: number) =>
  `${slug}/calendar/${postId}-v${attempt}.png`;

async function loadCalPost(id: string): Promise<CalPost | null> {
  const { data } = await db()
    .from("posts")
    .select(
      "id, client_id, status, source, attempt, image_attempt, image_prompt, photo_path, service_label, service_short, city, reject_note, history, calendar_item_id",
    )
    .eq("id", id)
    .maybeSingle<CalPost>();
  return data;
}

/**
 * The next job for a calendar post in "generating": a picture for this version first, then the
 * caption (the normal generate job, with the AI picture as the photo).
 */
export async function calendarPostJob(postId: string): Promise<ImageJob | CalendarCopyJob | null> {
  const post = await loadCalPost(postId);
  if (!post || post.source !== "calendar" || post.status !== "generating") return null;
  const client = await loadClient(post.client_id);
  const { data: item } = post.calendar_item_id
    ? await db()
        .from("calendar_items")
        .select("topic, kind, headline, image_brief, caption_notes")
        .eq("id", post.calendar_item_id)
        .maybeSingle<{
          topic: string;
          kind: string;
          headline: string | null;
          image_brief: string | null;
          caption_notes: string | null;
        }>()
    : { data: null };

  if (post.image_attempt !== post.attempt) {
    const prompt = buildImagePrompt({
      clientName: client.name,
      businessType: client.business_type,
      services: (client.services ?? []).map((s) => s.label),
      imageBrief: item?.image_brief ?? null,
      topic: item?.topic ?? post.service_label,
      city: post.city,
      rejectNote: post.attempt >= 2 ? post.reject_note : null,
      brandColors: [client.brand_primary, client.brand_secondary],
      instructions: client.image_instructions,
      style: client.visual_style,
      lessons: await pictureLessons(client.id, post.id),
    });
    const upload = await db()
      .storage.from("uploads")
      .createSignedUploadUrl(imageKey(client.slug, post.id, post.attempt), { upsert: true });
    if (!upload.data?.signedUrl) {
      await db().rpc("mark_failed", {
        p_post: post.id,
        p_error: `Couldn't prepare the picture upload: ${upload.error?.message ?? "unknown"}`,
        p_actor: ACTOR,
      });
      return null;
    }
    // Remember what was asked for, for the approver's "how this was made" and for support.
    await db().from("posts").update({ image_prompt: prompt }).eq("id", post.id);
    return {
      type: "image",
      post_id: post.id,
      client_id: post.client_id,
      attempt: post.attempt,
      prompt,
      upload_url: upload.data.signedUrl,
    };
  }

  const signed = await db()
    .storage.from("uploads")
    .createSignedUrl(post.photo_path.replace(/^uploads\//, ""), URL_SECONDS);
  if (!signed.data?.signedUrl) {
    await db().rpc("mark_failed", { p_post: post.id, p_error: "The AI picture is missing.", p_actor: ACTOR });
    return null;
  }
  const training = await loadCopyTraining(client, post.id);
  const ctx: CopyContext = {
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
    ...training,
    calendar: {
      topic: item?.topic ?? post.service_label,
      kind: item?.kind ?? "tip",
      notes: item?.caption_notes ?? null,
      headline: item?.headline ?? null,
    },
  };
  const { system, user } = buildCopyPrompt(ctx);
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

/** n8n uploaded the picture (or failed): record it and return the caption job. */
export async function recordImage(
  postId: string,
  input: { attempt: number; error?: string | null },
): Promise<{ status: string; message?: string; jobs: (ImageJob | CalendarCopyJob)[] }> {
  const post = await loadCalPost(postId);
  if (!post || post.source !== "calendar")
    throw new PipelineError(404, "post_not_found", "No calendar post with that id.");
  if (post.status !== "generating" || post.attempt !== input.attempt) {
    return { status: post.status, message: "Already handled.", jobs: [] };
  }
  const fail = async (message: string) => {
    await db().rpc("mark_failed", { p_post: post.id, p_error: message.slice(0, 1000), p_actor: ACTOR });
    return { status: "failed", message, jobs: [] };
  };
  if (input.error) return fail(`AI picture failed: ${input.error}`);
  const client = await loadClient(post.client_id);
  const key = imageKey(client.slug, post.id, post.attempt);
  const folder = key.slice(0, key.lastIndexOf("/"));
  const { data: files } = await db()
    .storage.from("uploads")
    .list(folder, { search: key.slice(folder.length + 1), limit: 1 });
  if (!files?.length) return fail("The AI picture was not uploaded.");

  const { error } = await db().rpc("set_post_image", { p_post: post.id, p_photo_path: `uploads/${key}` });
  if (error) {
    if (/invalid_state/.test(error.message))
      return { status: "unchanged", message: "Another run handled it.", jobs: [] };
    return fail(`Couldn't save the picture: ${error.message}`);
  }
  const next = await calendarPostJob(post.id);
  return { status: "image_saved", jobs: next ? [next] : [] };
}

/**
 * Every 30 minutes: fail stuck plans, remind approvers about calendars waiting for them, and turn
 * planned items that are coming up into posts (picture + caption jobs).
 */
export async function calendarSweep(clientId: string): Promise<{
  jobs: (ImageJob | CalendarCopyJob)[];
  reminded: number;
  created: number;
}> {
  const client = await loadClient(clientId);
  const now = Date.now();
  let reminded = 0;
  let created = 0;
  const jobs: (ImageJob | CalendarCopyJob)[] = [];

  const { data: calendars } = await db()
    .from("content_calendars")
    .select("*")
    .eq("client_id", clientId)
    .in("status", ["generating", "pending_approval"]);
  for (const cal of (calendars ?? []) as CalendarRow[]) {
    if (cal.status === "generating") {
      if (cal.gen_started_at && now - new Date(cal.gen_started_at).getTime() > CALENDAR_TIMEOUT_MS) {
        await db().rpc("fail_calendar", {
          p_calendar: cal.id,
          p_error: "The AI didn't finish the plan in time.",
        });
      }
      continue;
    }
    const every = client.calendar_reminder_hours * 3600_000;
    const last = new Date(cal.reminded_at ?? cal.pending_since ?? now).getTime();
    if (now - last < every) continue;
    // Take the reminder atomically, so two sweeps can't both send it.
    const { data: took } = await db()
      .from("content_calendars")
      .update({ reminded_at: new Date(now).toISOString() })
      .eq("id", cal.id)
      .eq("status", "pending_approval")
      .or(cal.reminded_at ? `reminded_at.eq.${cal.reminded_at}` : "reminded_at.is.null")
      .select("id");
    if (!took?.length) continue;
    await notifyClient(
      {
        client_id: clientId,
        audience: "approvers",
        type: "calendar_reminder",
        vars: {
          month: monthLabel(cal.month.slice(0, 10)),
          hours: Math.round((now - new Date(cal.pending_since ?? now).getTime()) / 3600_000),
        },
      },
      ACTOR,
    );
    reminded++;
  }

  if (!client.calendar_enabled || !client.active) return { jobs, reminded, created };

  const { data: due } = await db()
    .from("calendar_items")
    .select("id, scheduled_for")
    .eq("client_id", clientId)
    .eq("status", "planned")
    .lte("scheduled_for", new Date(now + CALENDAR_LEAD_DAYS * 86400_000).toISOString())
    .order("scheduled_for")
    .limit(4);
  for (const item of due ?? []) {
    if (new Date(item.scheduled_for as string).getTime() < now - LATE_LIMIT_MS) {
      await db()
        .from("calendar_items")
        .update({ status: "skipped" })
        .eq("id", item.id)
        .eq("status", "planned");
      continue;
    }
    const { data: post, error } = await db().rpc("create_calendar_post", {
      p_item: item.id,
      // A placeholder until the picture is made (set_post_image replaces it).
      p_photo_path: `uploads/${client.slug}/calendar/${item.id}-pending.png`,
      p_image_prompt: null,
    });
    if (error) {
      console.error("[calendar sweep] create", item.id, error.message);
      continue;
    }
    created++;
    const job = await calendarPostJob((post as { id: string }).id);
    if (job) jobs.push(job);
  }
  return { jobs, reminded, created };
}

/** What approvers asked to change on earlier AI calendar posts (last 120 days): avoid it (D91). */
async function pictureLessons(clientId: string, excludePostId: string): Promise<string[]> {
  const { data } = await db()
    .from("posts")
    .select("id, history, reject_note")
    .eq("client_id", clientId)
    .eq("source", "calendar")
    .gte("created_at", new Date(Date.now() - 120 * 86400_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(30);
  const notes: string[] = [];
  for (const p of data ?? []) {
    if (p.id === excludePostId) continue;
    for (const h of (p.history ?? []) as { kind?: string; note?: string | null }[]) {
      if (h.kind === "rejected" && h.note?.trim()) notes.push(h.note.trim().slice(0, 200));
    }
  }
  return notes.slice(0, 6);
}

export type StyleJob = {
  type: "style";
  client_id: string;
  prompt: string;
  /** Comma-separated picture URLs for the vision model, in the order the prompt lists them. */
  image_urls: string;
  sources: { instagram: number; facebook: number; approved: number };
};

/** Learn again after this long (the daily run refreshes it monthly). */
const STYLE_MAX_AGE_MS = 28 * 86400_000;

/**
 * The style-learning job (D91): the client's most-liked and latest Instagram/Facebook pictures,
 * plus the job photos of recently approved posts, for the vision model to turn into a style guide.
 */
export async function styleJob(clientId: string): Promise<StyleJob | null> {
  const client = await loadClient(clientId);
  const { data: secrets } = await db()
    .from("client_secrets")
    .select("fb_page_id, ig_user_id, meta_page_token")
    .eq("client_id", clientId)
    .maybeSingle<{ fb_page_id: string | null; ig_user_id: string | null; meta_page_token: string | null }>();

  let social: SocialImage[] = [];
  const token = secrets?.meta_page_token;
  if (token && secrets?.ig_user_id) {
    const ig = await recentInstagramImages(secrets.ig_user_id, token);
    if (ig.ok) social = ig.data;
  }
  if (token && secrets?.fb_page_id && social.length < 4) {
    const pt = await getPageToken(secrets.fb_page_id, token);
    const fb = pt.ok ? await recentFacebookImages(secrets.fb_page_id, pt.data) : pt;
    if (fb.ok) social = [...social, ...fb.data];
  }
  // The most liked first, then the latest, without repeats.
  const byLikes = [...social].filter((s) => s.likes !== null).sort((a, b) => (b.likes ?? 0) - (a.likes ?? 0));
  const picked: SocialImage[] = [];
  for (const s of [...byLikes.slice(0, 3), ...social]) {
    if (picked.length >= STYLE_IMAGES - 3) break;
    if (!picked.some((p) => p.image_url === s.image_url)) picked.push(s);
  }

  // Job photos of the latest approved posts (the real photos, before the template).
  const { data: approved } = await db()
    .from("posts")
    .select("photo_path, service_label")
    .eq("client_id", clientId)
    .in("source", ["ai", "calendar"])
    .in("status", ["publishing", "posted"])
    .order("decided_at", { ascending: false, nullsFirst: false })
    .limit(STYLE_IMAGES - picked.length);
  const approvedUrls: StyleSource[] = [];
  for (const p of approved ?? []) {
    const signed = await db()
      .storage.from("uploads")
      .createSignedUrl((p.photo_path as string).replace(/^uploads\//, ""), 3600);
    if (signed.data?.signedUrl) {
      approvedUrls.push({
        url: signed.data.signedUrl,
        label: `Approved post photo (${p.service_label as string})`,
      });
    }
  }

  const sources: StyleSource[] = [
    ...picked.map((s) => ({
      url: s.image_url,
      label: `${s.platform === "instagram" ? "Instagram" : "Facebook"} post${s.at ? ` from ${s.at.slice(0, 10)}` : ""}${s.likes !== null ? `, ${s.likes} likes` : ""}${s.caption ? `: "${s.caption.replace(/\s+/g, " ").slice(0, 80)}"` : ""}`,
    })),
    ...approvedUrls,
  ].filter((s) => !s.url.includes(","));
  if (sources.length === 0) return null;
  return {
    type: "style",
    client_id: clientId,
    prompt: buildStylePrompt({
      clientName: client.name,
      businessType: client.business_type,
      services: (client.services ?? []).map((s) => s.label),
      sources,
      instructions: client.image_instructions,
    }),
    image_urls: sources.map((s) => s.url).join(","),
    sources: {
      instagram: picked.filter((p) => p.platform === "instagram").length,
      facebook: picked.filter((p) => p.platform === "facebook").length,
      approved: approvedUrls.length,
    },
  };
}

/** n8n reports the learned style guide (or an error). */
export async function recordStyle(
  clientId: string,
  input: { result?: unknown; error?: string | null; sources?: Record<string, number> },
): Promise<{ status: string; message?: string; style?: string }> {
  if (input.error) {
    console.error("[style]", clientId, input.error);
    return { status: "failed", message: input.error.slice(0, 500) };
  }
  const parsed = parseStyle(input.result);
  if (!parsed.ok) return { status: "failed", message: parsed.message };
  const { error } = await db()
    .from("clients")
    .update({
      visual_style: parsed.style,
      visual_style_at: new Date().toISOString(),
      visual_style_sources: { ...(input.sources ?? {}), notes: parsed.notes },
    })
    .eq("id", clientId);
  if (error) throw new Error(`Couldn't save the style: ${error.message}`);
  return { status: "saved", style: parsed.style };
}

/** Daily: every client with the calendar on gets this month's calendar if it has none yet. */
export async function calendarDaily(now = new Date()): Promise<(CalendarJob | StyleJob)[]> {
  const { data: clients } = await db()
    .from("clients")
    .select("id, timezone, visual_style_at")
    .eq("active", true)
    .eq("calendar_enabled", true);
  const jobs: (CalendarJob | StyleJob)[] = [];
  for (const c of clients ?? []) {
    try {
      // Refresh the learned picture style about once a month (D91).
      const learnedAt = c.visual_style_at ? new Date(c.visual_style_at as string).getTime() : 0;
      if (now.getTime() - learnedAt > STYLE_MAX_AGE_MS) {
        const sj = await styleJob(c.id as string).catch(() => null);
        if (sj) jobs.push(sj);
      }
      const month = targetMonth(c.timezone as string, "this", now);
      const { data: existing } = await db()
        .from("content_calendars")
        .select("id")
        .eq("client_id", c.id)
        .eq("month", month)
        .maybeSingle();
      if (existing) continue;
      const { job } = await startCalendar(c.id as string, month);
      if (job) jobs.push(job);
    } catch (err) {
      console.error("[calendar daily]", c.id, (err as Error).message);
    }
  }
  return jobs;
}

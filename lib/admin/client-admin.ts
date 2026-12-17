import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

const CLIENT_COLUMNS =
  "id, slug, name, active, timezone, brand_primary, brand_secondary, phone_display, website, logo_path, business_type, brand_voice, caption_instructions, caption_examples, learn_from_approved, seo_keywords, base_hashtags, services, cities, post_to_fb, post_to_ig, gbp_enabled, max_pending, max_attempts, reminder_hours, auto_scrap_hours, amber_days, red_days, nudge_audience, show_raw_photo, max_posts_per_day, publish_from_hour, calendar_enabled, calendar_days, calendar_hour, calendar_reminder_hours, competitors, image_instructions, visual_style, visual_style_at, visual_style_sources, template_a, template_b, created_at";

export type AdminClientSettings = {
  id: string;
  slug: string;
  name: string;
  active: boolean;
  timezone: string;
  brand_primary: string;
  brand_secondary: string;
  phone_display: string | null;
  website: string | null;
  logo_path: string | null;
  business_type: string | null;
  brand_voice: string | null;
  caption_instructions: string | null;
  caption_examples: string[];
  learn_from_approved: boolean;
  seo_keywords: string[];
  base_hashtags: string[];
  services: { label: string; short: string }[];
  cities: string[];
  post_to_fb: boolean;
  post_to_ig: boolean;
  gbp_enabled: boolean;
  max_pending: number;
  max_attempts: number;
  reminder_hours: number;
  auto_scrap_hours: number;
  amber_days: number;
  red_days: number;
  nudge_audience: "approvers" | "techs" | "both";
  show_raw_photo: boolean;
  /** Daily post limit (null = no limit) and the local hour held posts go out. */
  max_posts_per_day: number | null;
  publish_from_hour: number;
  /** Monthly AI content calendar (D90). */
  calendar_enabled: boolean;
  calendar_days: number[];
  calendar_hour: number;
  calendar_reminder_hours: number;
  competitors: string[];
  /** AI pictures (D91). */
  image_instructions: string | null;
  visual_style: string | null;
  visual_style_at: string | null;
  visual_style_sources: { instagram?: number; facebook?: number; approved?: number; notes?: string | null };
  created_at: string;
  has_template_a: boolean;
  has_template_b: boolean;
};

export type AdminClientData = {
  client: AdminClientSettings;
  meta: {
    connected: boolean;
    fb_page_id: string | null;
    ig_user_id: string | null;
    page_name: string | null;
    ig_username: string | null;
    verified_at: string | null;
    token_hint: string | null;
  };
  /** pin: "personal" = own PIN, "team" = still the old shared team PIN, "none" = can't log in yet. */
  techs: {
    id: string;
    name: string;
    active: boolean;
    created_at: string;
    pin: "personal" | "team" | "none";
  }[];
  members: {
    id: string;
    user_id: string;
    role: "admin" | "approver";
    display_name: string | null;
    email: string | null;
    notify_email_fallback: boolean;
    created_at: string;
  }[];
  checklist: { key: string; label: string; done: boolean }[];
  /** The latest content calendars (D90), newest first. */
  calendars: { id: string; month: string; status: string; error: string | null; posts: number }[];
};

/**
 * The admin view of a client: settings, team, Meta connection status (token masked, never
 * returned) and a setup checklist. Service role: call only after an admin check.
 */
export async function loadClientAdmin(id: string): Promise<AdminClientData | null> {
  const db = createSupabaseServiceClient();
  const [client, secrets, techs, members, calendars] = await Promise.all([
    db.from("clients").select(CLIENT_COLUMNS).eq("id", id).maybeSingle(),
    db
      .from("client_secrets")
      .select("fb_page_id, ig_user_id, meta_page_token, meta_verified_at, meta_page_name, ig_username")
      .eq("client_id", id)
      .maybeSingle(),
    db.from("techs").select("id, name, active, created_at").eq("client_id", id).order("name"),
    db
      .from("members")
      .select("id, user_id, role, display_name, email, notify_email_fallback, created_at")
      .eq("client_id", id)
      .order("created_at"),
    db
      .from("content_calendars")
      .select("id, month, status, error, calendar_items(count)")
      .eq("client_id", id)
      .order("month", { ascending: false })
      .limit(3),
  ]);
  if (!client.data) return null;
  const { template_a, template_b, ...rest } = client.data as Record<string, unknown>;
  const settings = {
    ...rest,
    has_template_a: Boolean(template_a),
    has_template_b: Boolean(template_b),
  } as AdminClientSettings;

  const s = (secrets.data ?? {}) as Record<string, string | null>;
  const token = s.meta_page_token ?? null;
  const meta = {
    connected: Boolean(s.fb_page_id && token && s.meta_verified_at),
    fb_page_id: s.fb_page_id ?? null,
    ig_user_id: s.ig_user_id ?? null,
    page_name: s.meta_page_name ?? null,
    ig_username: s.ig_username ?? null,
    verified_at: s.meta_verified_at ?? null,
    token_hint: token ? `••••${token.slice(-4)}` : null,
  };
  const techBase = (techs.data ?? []) as Omit<AdminClientData["techs"][number], "pin">[];
  const { data: pins } = techBase.length
    ? await db
        .from("tech_secrets")
        .select("tech_id, from_team_pin")
        .in(
          "tech_id",
          techBase.map((t) => t.id),
        )
    : { data: [] };
  const pinOf = new Map((pins ?? []).map((p) => [p.tech_id as string, p.from_team_pin as boolean]));
  const techRows: AdminClientData["techs"] = techBase.map((t) => ({
    ...t,
    pin: !pinOf.has(t.id) ? "none" : pinOf.get(t.id) ? "team" : "personal",
  }));
  const activeTechs = techRows.filter((t) => t.active);
  const memberRows = (members.data ?? []) as AdminClientData["members"];
  const checklist = [
    { key: "logo", label: "Logo uploaded", done: Boolean(settings.logo_path) },
    { key: "services", label: "At least one service", done: (settings.services ?? []).length > 0 },
    { key: "cities", label: "At least one city", done: (settings.cities ?? []).length > 0 },
    { key: "template_a", label: "Layout A template", done: settings.has_template_a },
    { key: "template_b", label: "Layout B template (used after a rejection)", done: settings.has_template_b },
    { key: "techs", label: "At least one technician", done: activeTechs.length > 0 },
    {
      key: "pin",
      label: "Every technician has their own PIN",
      done: activeTechs.length > 0 && activeTechs.every((t) => t.pin === "personal"),
    },
    { key: "approvers", label: "At least one approver", done: memberRows.length > 0 },
    { key: "meta", label: "Facebook/Instagram connected (needed to publish)", done: meta.connected },
  ];
  return {
    client: settings,
    meta,
    techs: techRows,
    members: memberRows,
    checklist,
    calendars: (calendars.data ?? []).map((c) => ({
      id: c.id as string,
      month: c.month as string,
      status: c.status as string,
      error: (c.error as string | null) ?? null,
      posts: ((c.calendar_items as { count: number }[] | null)?.[0]?.count as number) ?? 0,
    })),
  };
}

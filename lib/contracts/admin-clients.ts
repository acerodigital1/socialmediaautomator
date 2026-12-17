import { z } from "zod";

const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/, { message: "Use a colour like #0B4F9C." });
const trimmed = (max: number) => z.string().trim().max(max);

export const Slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,39}$/, {
    message: "2–40 characters: lowercase letters, numbers and dashes (e.g. anytime-plumbing).",
  });

export const ServiceItem = z
  .object({
    label: trimmed(80).min(1, "Every service needs a name."),
    short: trimmed(40)
      .min(1, "Every service needs a short badge name.")
      .refine((s) => s.split(/\s+/).length <= 3, "The badge name must be 3 words or fewer."),
  })
  .strict();

/** POST /api/admin/clients: step 1 of the wizard. */
export const ClientCreate = z
  .object({
    name: trimmed(80).min(2, "Enter the business name."),
    slug: Slug,
    timezone: z.string().min(3),
  })
  .strict();

/** PATCH /api/admin/clients/:id: any subset of the client's settings (§5.1, §13). */
export const ClientUpdate = z
  .object({
    name: trimmed(80).min(2),
    active: z.boolean(),
    timezone: z.string().min(3),
    brand_primary: hex,
    brand_secondary: hex,
    phone_display: trimmed(40).nullable(),
    website: trimmed(120).nullable(),
    logo_path: z
      .string()
      .regex(/^brand\/[a-z0-9-]+\/[A-Za-z0-9._\-/]+$/)
      .nullable(),
    brand_voice: trimmed(2000).nullable(),
    business_type: trimmed(120).min(3).nullable(),
    /** AI caption training (D89). */
    caption_instructions: trimmed(2000).nullable(),
    caption_examples: z.array(trimmed(700).min(1)).max(5, "Up to 5 example captions."),
    learn_from_approved: z.boolean(),
    seo_keywords: z.array(trimmed(60).min(1)).max(40),
    base_hashtags: z.array(trimmed(60).min(2)).max(30),
    services: z.array(ServiceItem).max(50),
    cities: z.array(trimmed(80).min(1)).max(500),
    post_to_fb: z.boolean(),
    post_to_ig: z.boolean(),
    gbp_enabled: z.boolean(),
    max_pending: z.number().int().min(1).max(50),
    max_attempts: z.number().int().min(1).max(5),
    reminder_hours: z.number().int().min(1).max(720),
    auto_scrap_hours: z.number().int().min(1).max(2160),
    amber_days: z.number().int().min(1).max(365),
    red_days: z.number().int().min(1).max(365),
    nudge_audience: z.enum(["approvers", "techs", "both"]),
    show_raw_photo: z.boolean(),
    max_posts_per_day: z.number().int().min(1).max(20).nullable(),
    publish_from_hour: z.number().int().min(0).max(23),
    /** Monthly AI content calendar (D90). */
    calendar_enabled: z.boolean(),
    calendar_days: z
      .array(z.number().int().min(1).max(7))
      .min(1, "Pick at least one posting day.")
      .max(7)
      .transform((d) => [...new Set(d)].sort()),
    calendar_hour: z.number().int().min(0).max(23),
    calendar_reminder_hours: z.number().int().min(1).max(72),
    competitors: z.array(trimmed(200).min(3)).max(10, "Up to 10 competitors."),
    /** AI pictures (D91): the admin's instructions and the learned style (editable). */
    image_instructions: trimmed(1500).nullable(),
    visual_style: trimmed(2000).nullable(),
  })
  .partial()
  .strict()
  .refine((v) => v.amber_days === undefined || v.red_days === undefined || v.amber_days <= v.red_days, {
    message: "Amber must come before red (amber days ≤ red days).",
    path: ["amber_days"],
  });
export type ClientUpdate = z.infer<typeof ClientUpdate>;

const Pin = z.string().regex(/^\d{4,8}$/, { message: "The PIN must be 4 to 8 digits." });

/** A technician's personal PIN (D87). */
/** PUT /api/admin/settings: the master caption-writing rules (empty = back to the default). */
/** POST /api/admin/clients/:id/calendar: plan this month or next month now. */
export const CalendarGenerateRequest = z.object({ month: z.enum(["this", "next"]) }).strict();

export const SettingsUpdate = z.object({ caption_rules: trimmed(8000) }).strict();

export const PinRequest = z.object({ pin: Pin }).strict();

export const TechCreate = z
  .object({ name: trimmed(80).min(1, "Enter the technician's name."), pin: Pin })
  .strict();
export const TechUpdate = z
  .object({ name: trimmed(80).min(1), active: z.boolean() })
  .partial()
  .strict();

export const MemberInvite = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email({ message: "Enter a valid email address." })),
    display_name: trimmed(80).min(1, "Enter their name."),
    role: z.enum(["approver", "admin"]).default("approver"),
  })
  .strict();
export const MemberUpdate = z
  .object({
    display_name: trimmed(80).min(1),
    notify_email_fallback: z.boolean(),
    role: z.enum(["approver", "admin"]),
  })
  .partial()
  .strict();

/** PUT /api/admin/clients/:id/meta: page id + system-user token, verified against the Graph API. */
export const MetaConnect = z
  .object({
    fb_page_id: z
      .string()
      .trim()
      .regex(/^\d{5,25}$/, { message: "The Page ID is a number (Page → About → Page transparency)." }),
    token: z.string().trim().min(20, "Paste the full system-user access token."),
  })
  .strict();

export const PostAction = z
  .object({
    action: z.enum(["retry", "requeue", "force_scrap", "rerender"]),
    reason: trimmed(300).optional(),
  })
  .strict();

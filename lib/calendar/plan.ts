import { z } from "zod";

/**
 * The monthly content calendar (D90): when the posts go out, what the AI is asked to plan, and
 * how its answer is read. Pure functions, unit-tested.
 */

/** Calendar posts are made (image + caption) this long before their date, for review. */
export const CALENDAR_LEAD_DAYS = 3;
/** The first slot is at least this far from when the calendar is planned (time to approve). */
export const CALENDAR_MIN_NOTICE_DAYS = 2;

const pad = (n: number) => String(n).padStart(2, "0");

/** The offset (ms) of a time zone from UTC at a given instant. */
function tzOffset(at: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(new Date(at))
      .filter((p) => p.type !== "literal")
      .map((p) => [p.type, Number(p.value)]),
  );
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(at / 1000) * 1000;
}

/** A wall-clock time in a time zone → the UTC instant. */
export function zonedToUtc(y: number, m: number, d: number, hour: number, timeZone: string): Date {
  const guess = Date.UTC(y, m - 1, d, hour);
  let t = guess - tzOffset(guess, timeZone);
  t = guess - tzOffset(t, timeZone); // second pass across a DST change
  return new Date(t);
}

/** "2027-01" style month of an instant in a time zone, and its first day as YYYY-MM-01. */
export function localMonth(at: Date, timeZone: string): { year: number; month: number; first: string } {
  const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" })
    .format(at)
    .split("-")
    .map(Number);
  return { year: y, month: m, first: `${y}-${pad(m)}-01` };
}

export function monthLabel(first: string): string {
  const [y, m] = first.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * The posting slots of a month: every day whose ISO weekday (1 = Monday … 7 = Sunday) is in
 * `days`, at `hour` local time, and not before `notBefore`.
 */
export function calendarSlots(
  first: string,
  days: number[],
  hour: number,
  timeZone: string,
  notBefore: Date,
): Date[] {
  const [y, m] = first.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const out: Date[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
    if (!days.includes(iso)) continue;
    const at = zonedToUtc(y, m, d, hour, timeZone);
    if (at >= notBefore) out.push(at);
  }
  return out;
}

/** "a local home-services business", or the client's own business type (D92). */
export function businessPhrase(type?: string | null): string {
  const t = type?.trim().replace(/^(an?|the)\s+/i, "").replace(/^local\s+/i, "");
  return t ? `a local ${t}` : "a local home-services business";
}

/** Who the posts are for: homeowners for home services, else the client's customers. */
export function audience(type?: string | null): string {
  return type?.trim() ? "local customers" : "homeowners";
}

export type CalendarContext = {
  clientName: string;
  businessType?: string | null;
  website: string | null;
  phone: string | null;
  brandVoice: string | null;
  instructions: string | null;
  services: string[];
  cities: string[];
  competitors: string[];
  seoKeywords: string[];
  approvedCaptions: string[];
  previousTopics: string[];
  feedback: string | null;
  month: string; // "January 2027"
  timeZone: string;
  slots: { slot: number; label: string }[];
};

export const KINDS = ["seasonal", "tip", "service", "faq", "trust", "local"] as const;

export function buildCalendarPrompt(c: CalendarContext): { system: string; prompt: string } {
  const n = c.slots.length;
  const system = [
    `You are the social media planner for ${c.clientName}, ${businessPhrase(c.businessType)}. Plan their Facebook and Instagram posts for ${c.month}.`,
    "",
    "First research with web search:",
    `1. The business's own website${c.website ? ` (${c.website})` : ""}: its services, strengths, service area and anything it promises.`,
    c.competitors.length
      ? "2. The competitors listed below: what they post about, and which topics get people's attention."
      : `2. Similar local businesses (${c.businessType?.trim() || "home services"}): what they post about, and which topics get people's attention.`,
    `3. Seasonal and local issues for ${c.month} in the service area (weather, holidays, events) that matter to ${audience(c.businessType)}.`,
    "",
    `Then plan exactly ${n} posts, one for each numbered slot.`,
    `- Mix the kinds: seasonal (timely warnings or advice), tip (${c.businessType?.trim() ? "a practical how-to" : "maintenance how-to"}), service (spotlight one of the services), faq (a common question or myth), trust (why choose this business, only using facts from its website), local (the service area).`,
    `- Each post must be useful to ${c.businessType?.trim() ? "a local customer" : "a homeowner"} on its own. No two posts on the same topic, and don't repeat the previous months' topics listed.`,
    "- Never invent prices, discounts, offers, awards, reviews, customer names or guarantees the website doesn't state.",
    "- Each post gets an AI-made picture, not a photo of a real job: never plan a post that claims to show a job the business did.",
    "",
    "For each post give:",
    "- slot: the slot number",
    `- kind: one of ${KINDS.join(", ")}`,
    "- topic: what the post is about (at most 100 characters)",
    "- headline: a short headline for the image (at most 50 characters)",
    "- badge: a 1–3 word label, e.g. Winter Tip",
    "- city: one city from the service area (rotate them)",
    "- image_brief: what the picture shows, in at most 400 characters: a realistic scene that fits the topic, with no text, logos, signs or close-up faces in it",
    "- caption_notes: the key points the caption should make (at most 300 characters)",
    "",
    'Reply with JSON only: {"research_summary": "3–6 sentences on what you found and why you chose these topics", "posts": [{"slot": 1, "kind": "...", "topic": "...", "headline": "...", "badge": "...", "city": "...", "image_brief": "...", "caption_notes": "..."}]}',
  ].join("\n");

  const lines: (string | null)[] = [
    `Business: ${c.clientName}`,
    c.website ? `Website: ${c.website}` : null,
    c.phone ? `Phone: ${c.phone}` : null,
    `Brand voice: ${c.brandVoice?.trim() || "Friendly, local and straightforward."}`,
    c.instructions?.trim() ? `Instructions from the business: ${c.instructions.trim()}` : null,
    `Services: ${c.services.join(", ") || "home services"}`,
    `Service area: ${c.cities.slice(0, 40).join(", ") || "local area"}`,
    c.seoKeywords.length ? `SEO keywords: ${c.seoKeywords.join(", ")}` : null,
    c.competitors.length ? `Competitors: ${c.competitors.join(", ")}` : null,
    "",
    `Slots for ${c.month} (${c.timeZone}):`,
    ...c.slots.map((s) => `${s.slot}. ${s.label}`),
  ];
  if (c.approvedCaptions.length) {
    lines.push(
      "",
      "Captions the business approved recently (their style and the topics they already covered):",
    );
    for (const cap of c.approvedCaptions) lines.push(`- ${cap.replace(/\s+/g, " ").slice(0, 300)}`);
  }
  if (c.previousTopics.length) {
    lines.push("", `Topics already planned in earlier months (don't repeat): ${c.previousTopics.join("; ")}`);
  }
  if (c.feedback?.trim()) {
    lines.push("", `The approver asked for a new plan. Follow their note: "${c.feedback.trim()}"`);
  }
  return { system, prompt: lines.filter((l) => l !== null).join("\n") };
}

const PlannedPost = z.object({
  slot: z.coerce.number().int(),
  kind: z.string().optional(),
  topic: z.string().trim().min(2),
  headline: z.string().trim().optional(),
  badge: z.string().trim().optional(),
  city: z.string().trim().optional(),
  image_brief: z.string().trim().optional(),
  caption_notes: z.string().trim().optional(),
});
const PlannedCalendar = z.object({
  research_summary: z.string().optional().default(""),
  posts: z.array(z.unknown()),
});

export type CalendarItemInput = {
  scheduled_for: string;
  kind: string;
  topic: string;
  headline: string | null;
  badge: string | null;
  city: string | null;
  image_brief: string | null;
  caption_notes: string | null;
};

/** Finds the model's text (or object) in whatever shape n8n hands over (Responses API etc.). */
export function findModelText(raw: unknown, marker = "posts", depth = 0): unknown {
  if (depth > 8 || raw === null || raw === undefined) return raw;
  if (typeof raw === "string") return raw;
  const hit = (v: unknown) => typeof v === "string" || (!!v && typeof v === "object" && marker in v);
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const found = findModelText(entry, marker, depth + 1);
      if (hit(found)) return found;
    }
    return raw;
  }
  if (typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    if (marker in o) return o;
    if (o.type === "output_text" && typeof o.text === "string") return o.text;
    for (const key of ["output", "choices", "message", "content", "text", "result"]) {
      if (key in o) {
        const found = findModelText(o[key], marker, depth + 1);
        if (hit(found)) return found;
      }
    }
  }
  return raw;
}

const clip = (s: string | undefined, max: number) => {
  const t = s?.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

/** Reads the plan; one item per known slot (first answer wins), dates from our slots. */
export function parseCalendar(
  raw: unknown,
  slots: Date[],
  cities: string[],
): { ok: true; summary: string; items: CalendarItemInput[] } | { ok: false; message: string } {
  let value = findModelText(raw);
  if (typeof value === "string") {
    const text = value.trim();
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    try {
      value = JSON.parse(start >= 0 && end > start ? text.slice(start, end + 1) : text);
    } catch {
      return { ok: false, message: "The AI's calendar wasn't valid JSON." };
    }
  }
  const cal = PlannedCalendar.safeParse(value);
  if (!cal.success) return { ok: false, message: "The AI's answer has no list of posts." };

  const bySlot = new Map<number, CalendarItemInput>();
  for (const p of cal.data.posts) {
    const post = PlannedPost.safeParse(p);
    if (!post.success) continue;
    const at = slots[post.data.slot - 1];
    if (!at || bySlot.has(post.data.slot)) continue;
    const city =
      post.data.city && cities.some((c) => c.toLowerCase() === post.data.city!.toLowerCase())
        ? cities.find((c) => c.toLowerCase() === post.data.city!.toLowerCase())!
        : (cities[0] ?? null);
    const kind = (KINDS as readonly string[]).includes(post.data.kind ?? "") ? post.data.kind! : "tip";
    bySlot.set(post.data.slot, {
      scheduled_for: at.toISOString(),
      kind,
      topic: clip(post.data.topic, 160)!,
      headline: clip(post.data.headline, 60),
      badge: clip(post.data.badge?.split(/\s+/).slice(0, 3).join(" "), 40),
      city,
      image_brief: clip(post.data.image_brief, 800),
      caption_notes: clip(post.data.caption_notes, 800),
    });
  }
  const items = [...bySlot.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  if (items.length === 0) return { ok: false, message: "The AI's calendar had no usable posts." };
  return { ok: true, summary: cal.data.research_summary.trim().slice(0, 4000), items };
}

const NAMED: [string, number, number, number][] = [
  ["black", 0, 0, 0],
  ["white", 255, 255, 255],
  ["grey", 128, 128, 128],
  ["light grey", 200, 200, 200],
  ["red", 200, 30, 40],
  ["dark red", 130, 20, 30],
  ["orange", 240, 130, 30],
  ["yellow", 250, 210, 40],
  ["gold", 200, 160, 50],
  ["green", 40, 150, 60],
  ["dark green", 20, 80, 40],
  ["teal", 20, 130, 130],
  ["light blue", 120, 180, 230],
  ["blue", 30, 90, 200],
  ["navy blue", 15, 30, 90],
  ["royal blue", 20, 20, 140],
  ["purple", 110, 50, 150],
  ["pink", 230, 120, 170],
  ["brown", 120, 75, 40],
  ["beige", 220, 200, 160],
];

/** "#011189" → "royal blue": a plain colour name the picture model understands. */
export function colorName(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  let best = NAMED[0];
  let dist = Infinity;
  for (const c of NAMED) {
    const d = (c[1] - r) ** 2 + (c[2] - g) ** 2 + (c[3] - b) ** 2;
    if (d < dist) [best, dist] = [c, d];
  }
  return best[0];
}

export type ImagePromptInput = {
  clientName: string;
  businessType?: string | null;
  services: string[];
  imageBrief: string | null;
  topic: string;
  city: string | null;
  rejectNote?: string | null;
  /** The client's brand colours as saved in Admin (D91). */
  brandColors?: string[];
  /** What the admin wants in or out of the pictures (wins over the learned style). */
  instructions?: string | null;
  /** The style guide learned from the client's social posts and approvals. */
  style?: string | null;
  /** What approvers asked to change on earlier AI pictures: avoid it. */
  lessons?: string[];
};

/** The picture prompt for a calendar post (gpt-image). No text or logo: the template adds them. */
export function buildImagePrompt(p: ImagePromptInput): string {
  const colors = (p.brandColors ?? []).filter((c) => /^#?[0-9a-f]{6}$/i.test(c.trim()));
  const lessons = [...new Set((p.lessons ?? []).map((l) => l.trim()).filter(Boolean))].slice(0, 6);
  return [
    `A realistic, professional photograph for a social media post by ${p.clientName}, ${businessPhrase(p.businessType)} (${p.services.slice(0, 4).join(", ") || "home services"}).`,
    `It illustrates: ${p.topic}.`,
    p.imageBrief ? `Scene: ${p.imageBrief}` : null,
    p.city
      ? p.businessType?.trim()
        ? `Setting: in or around ${p.city}, USA.`
        : `Setting: an ordinary home in or around ${p.city}, USA.`
      : null,
    colors.length
      ? `Brand colours: ${colors.map((c) => `${colorName(c)} (${c.startsWith("#") ? c : "#" + c})`).join(" and ")}. Work them into the scene as natural accents (for example a towel, a toolbox, a door, cushions or a work shirt), so the picture matches the business's branding without looking staged.`
      : null,
    p.style?.trim()
      ? `House style (learned from the business's own posts that people liked and the approver accepted): ${p.style.trim()}`
      : null,
    p.instructions?.trim()
      ? `The business's instructions for pictures (follow these first): ${p.instructions.trim()}`
      : null,
    lessons.length
      ? `The approver rejected earlier AI pictures for these reasons; avoid them: ${lessons.map((l) => `"${l}"`).join("; ")}`
      : null,
    "Natural light, clean and tidy, true-to-life colours, shot on a good camera. Portrait format.",
    "Keep the top third of the picture simple (a headline is placed there later).",
    "No text, letters, numbers, logos, brand names, watermarks or signs anywhere in the image (the business's real logo is added afterwards). No close-up or recognisable faces.",
    p.rejectNote?.trim()
      ? `The reviewer rejected the previous picture and asked: "${p.rejectNote.trim()}"`
      : null,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 3800);
}

/** How many recent social pictures (and approved posts) the style job looks at. */
export const STYLE_IMAGES = 8;

export type StyleSource = { url: string; label: string };

/** The prompt that learns a client's picture style from its own posts (D91). */
export function buildStylePrompt(p: {
  clientName: string;
  businessType?: string | null;
  services: string[];
  sources: StyleSource[];
  instructions?: string | null;
}): string {
  return [
    `You help ${p.clientName}, ${businessPhrase(p.businessType)} (${p.services.slice(0, 6).join(", ") || "home services"}), make AI pictures for its social media posts that look like its own best posts.`,
    "",
    `You are shown ${p.sources.length} of its recent posts, in this order:`,
    ...p.sources.map((s, i) => `${i + 1}. ${s.label}`),
    "",
    "Many of them have a design (logo, text, frames) around a photo: ignore that design, it is added separately. Look at the photographs themselves, and give more weight to the posts with the most likes and to the ones the approver approved.",
    "Write a short style guide for an image generator: subjects and settings that work, camera angle and framing, light and time of day, colours and mood, how tidy or busy the scenes are, whether people appear (never faces close up), and anything to avoid. Concrete and visual, no marketing words, no text or logos in the pictures.",
    p.instructions?.trim()
      ? `The business's own picture instructions (the guide must not contradict them): ${p.instructions.trim()}`
      : null,
    "",
    'Reply with JSON only: {"style": "the guide, at most 900 characters", "notes": "one sentence on what the most-liked posts have in common"}',
  ]
    .filter((l) => l !== null)
    .join("\n");
}

/** Reads the style guide from the model's answer (object or JSON text). */
export function parseStyle(
  raw: unknown,
): { ok: true; style: string; notes: string | null } | { ok: false; message: string } {
  let value = findModelText(raw, "style");
  if (typeof value === "string") {
    const start = value.indexOf("{");
    const end = value.lastIndexOf("}");
    try {
      value = JSON.parse(start >= 0 && end > start ? value.slice(start, end + 1) : value);
    } catch {
      return { ok: false, message: "The style answer wasn't valid JSON." };
    }
  }
  const style = (value as { style?: unknown } | null)?.style;
  if (typeof style !== "string" || style.trim().length < 20)
    return { ok: false, message: "The style answer had no guide." };
  const notes = (value as { notes?: unknown }).notes;
  return {
    ok: true,
    style: style.replace(/\s+/g, " ").trim().slice(0, 2000),
    notes: typeof notes === "string" ? notes.trim().slice(0, 300) : null,
  };
}

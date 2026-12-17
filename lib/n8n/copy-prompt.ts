import { z } from "zod";
import { audience, businessPhrase } from "@/lib/calendar/plan";

/**
 * The AI copy step (§11.3). The app writes the prompt and checks the answer, so n8n only
 * passes them to the model: the writing rules live here, versioned and tested.
 */

export type CopyContext = {
  clientName: string;
  /** What kind of business this is (D92); null = home services. */
  businessType?: string | null;
  phone: string | null;
  website: string | null;
  brandVoice: string | null;
  seoKeywords: string[];
  baseHashtags: string[];
  serviceLabel: string;
  serviceShort: string;
  city: string;
  attempt: number;
  rejectNote: string | null;
  rejected: { headline: string | null; caption: string | null; note: string | null }[];
  /** Master writing rules from Admin → Settings (D89); DEFAULT_CAPTION_RULES if not set. */
  rules?: string | null;
  /** This client's extra instructions, liked example captions and recently approved captions. */
  instructions?: string | null;
  examples?: string[];
  approved?: string[];
  /** A post from the monthly content calendar (D90): advice on a topic, with an AI-made picture. */
  calendar?: { topic: string; kind: string; notes: string | null; headline: string | null } | null;
};

/**
 * The editable part of the writing rules (Admin → Settings, D89). The output format below them
 * (lengths, JSON shape) is fixed in code, because the app parses the answer.
 */
export const DEFAULT_CAPTION_RULES = [
  "- Describe only what is visible in the photo and the job details given. Never invent prices, discounts, guarantees, timeframes, customer names or quotes.",
  "- Sound like a real local business, not an ad agency. No emojis overload (at most 2), no ALL CAPS, no exclamation spam.",
  "- Use the SEO keywords naturally where they fit; never stuff them.",
].join("\n");

/** How many recently approved captions are shown to the AI as style examples. */
export const APPROVED_EXAMPLES = 5;

export const LIMITS = { headline: 60, caption: 700, alt: 220, hashtags: 15 } as const;

export function buildCopyPrompt(c: CopyContext): { system: string; user: string } {
  const system = [
    `You write social media posts for ${c.clientName}, ${businessPhrase(c.businessType)}.`,
    c.calendar
      ? `This post is from their monthly content calendar: useful advice for ${audience(c.businessType)} on the topic given, not a job report. You are shown the picture made for it (an illustration, not a photo of their work). Write a post for Facebook and Instagram.`
      : c.businessType?.trim()
        ? "You are shown a photo their team just took at the business. Write a post for Facebook and Instagram."
        : "You are shown a photo of a job their technician just finished. Write a post for Facebook and Instagram.",
    "",
    "Writing rules:",
    c.rules?.trim() || DEFAULT_CAPTION_RULES,
    ...(c.calendar
      ? [
          "- Calendar posts: never say or suggest the picture shows a job the business did, and never invent customer stories.",
        ]
      : []),
    ...(c.instructions?.trim()
      ? [
          "",
          `Instructions from ${c.clientName} (follow these; they win over the writing rules above):`,
          c.instructions.trim(),
        ]
      : []),
    "",
    "Output format (always follow exactly):",
    `- headline: at most ${LIMITS.headline} characters, plain text, mentions the service or the city.`,
    `- caption: 2 to 4 short sentences, at most ${LIMITS.caption} characters. Mention the city. End with a simple call to action${c.phone ? ` that includes the phone number ${c.phone}` : ""}. No hashtags in the caption.`,
    `- hashtags: 6 to ${LIMITS.hashtags} relevant hashtags as an array of strings, each starting with #, no spaces inside a tag. Include the city and the service.`,
    `- alt_text: one sentence, at most ${LIMITS.alt} characters, describing the photo for people using screen readers.`,
    "",
    'Reply with JSON only, exactly: {"headline": "...", "caption": "...", "hashtags": ["#...", "..."], "alt_text": "..."}',
  ].join("\n");

  const lines = [
    `Business: ${c.clientName}`,
    c.website ? `Website: ${c.website}` : null,
    c.phone ? `Phone: ${c.phone}` : null,
    `Brand voice: ${c.brandVoice?.trim() || "Friendly, local and straightforward."}`,
    c.seoKeywords.length ? `SEO keywords: ${c.seoKeywords.join(", ")}` : null,
    c.baseHashtags.length ? `Always-used hashtags (added automatically): ${c.baseHashtags.join(" ")}` : null,
    "",
    c.calendar
      ? `Post topic: ${c.calendar.topic} (${c.calendar.kind})`
      : `Job: ${c.serviceLabel} in ${c.city}`,
    c.calendar ? `City to mention: ${c.city}` : null,
    c.calendar?.notes ? `Key points to make: ${c.calendar.notes}` : null,
    c.calendar?.headline ? `Planned headline (use it or improve it): ${c.calendar.headline}` : null,
  ];
  const liked = (c.examples ?? []).map((e) => e.trim()).filter(Boolean);
  const approved = (c.approved ?? [])
    .map((e) => e.trim())
    .filter((e) => e && !liked.includes(e))
    .slice(0, APPROVED_EXAMPLES);
  if (liked.length || approved.length) {
    lines.push(
      "",
      "Style examples: match their tone, length and structure, but write new words for this post. Never copy them.",
    );
    for (const e of liked) lines.push(`- Example the business likes: ${e.replace(/\s+/g, " ")}`);
    for (const e of approved) lines.push(`- Recently approved: ${e.replace(/\s+/g, " ")}`);
  }
  if (c.attempt >= 2) {
    lines.push("", "This is a NEW VERSION. The approver rejected the earlier version(s):");
    for (const r of c.rejected) {
      lines.push(
        `- Headline: ${r.headline ?? "(none)"} | Caption: ${r.caption ?? "(none)"} | Their note: ${r.note ?? "(no note)"}`,
      );
    }
    if (c.rejectNote) lines.push(`Most important: follow the approver's latest note: "${c.rejectNote}"`);
    lines.push("Write something clearly different from the rejected version(s).");
  }
  return { system, user: lines.filter((l) => l !== null).join("\n") };
}

const AiCopy = z.object({
  headline: z.string().trim().min(3),
  caption: z.string().trim().min(10),
  hashtags: z.union([z.array(z.string()), z.string()]),
  alt_text: z.string().trim().optional().default(""),
});

export type FinalCopy = {
  headline: string;
  badge: string;
  caption: string;
  hashtags: string;
  alt_text: string;
};

const tag = (s: string) => {
  const t = s
    .trim()
    .replace(/^#+/, "")
    .replace(/[^\p{L}\p{N}_]/gu, "");
  return t ? `#${t}` : "";
};

function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20)).trimEnd()}…`;
}

/**
 * Accepts what an n8n AI node hands over: our JSON object, its text, or an OpenAI Responses
 * API shape (`output: [{type: "message", content: [{type: "output_text", text}]}]`, with an
 * optional reasoning entry first). Returns the object, the text, or `{refusal}`.
 */
export function unwrapModelOutput(raw: unknown, depth = 0): unknown {
  if (depth > 6 || raw === null || raw === undefined) return raw;
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const found = unwrapModelOutput(entry, depth + 1);
      if (
        typeof found === "string" ||
        (found && typeof found === "object" && ("headline" in found || "refusal" in found))
      ) {
        return found;
      }
    }
    return raw;
  }
  if (typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    if ("headline" in o) return o;
    if (o.type === "output_text" && typeof o.text === "string") return o.text;
    if (o.type === "refusal" && typeof o.refusal === "string") return { refusal: o.refusal };
    for (const key of ["output", "content", "message", "choices", "text"]) {
      if (key in o) {
        const found = unwrapModelOutput(o[key], depth + 1);
        if (found !== o[key] || typeof found === "string") return found;
      }
    }
  }
  return raw;
}

/** Parses the model's answer (object or JSON text, possibly in a ```json fence) into final copy. */
export function parseAiCopy(
  raw: unknown,
  c: Pick<CopyContext, "baseHashtags" | "serviceShort" | "serviceLabel" | "city" | "clientName">,
): { ok: true; copy: FinalCopy } | { ok: false; message: string } {
  let value = unwrapModelOutput(raw);
  if (value && typeof value === "object" && "refusal" in value) {
    return { ok: false, message: `The AI refused: ${String((value as { refusal: unknown }).refusal)}` };
  }
  if (typeof value === "string") {
    const text = value
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/```$/, "")
      .trim();
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    try {
      value = JSON.parse(start >= 0 && end > start ? text.slice(start, end + 1) : text);
    } catch {
      return { ok: false, message: "The AI answer wasn't valid JSON." };
    }
  }
  const parsed = AiCopy.safeParse(value);
  if (!parsed.success)
    return {
      ok: false,
      message: `The AI answer is missing fields: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}.`,
    };
  const a = parsed.data;

  const fromAi = (Array.isArray(a.hashtags) ? a.hashtags : a.hashtags.split(/[\s,]+/)).map(tag);
  const all = [...c.baseHashtags.map(tag), ...fromAi, tag(c.city), tag(c.serviceShort)].filter(Boolean);
  const seen = new Set<string>();
  const hashtags = all.filter((h) => {
    const k = h.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const caption = a.caption
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return {
    ok: true,
    copy: {
      headline: clip(a.headline.replace(/\s+/g, " "), LIMITS.headline),
      badge: c.serviceShort,
      caption: clip(caption, LIMITS.caption),
      hashtags: hashtags.slice(0, Math.max(LIMITS.hashtags, c.baseHashtags.length + 2)).join(" "),
      alt_text: clip(
        a.alt_text || `Completed ${c.serviceLabel.toLowerCase()} work by ${c.clientName} in ${c.city}.`,
        LIMITS.alt,
      ),
    },
  };
}

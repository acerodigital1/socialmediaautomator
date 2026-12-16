import type { HistoryEntry } from "@/lib/contracts/approver";

export type PostStatus =
  | "queued"
  | "generating"
  | "pending_approval"
  | "needs_fix"
  | "publishing"
  | "posted"
  | "scrapped"
  | "failed";

export type ApproverPost = {
  id: string;
  status: PostStatus;
  service_label: string;
  city: string;
  tech_name: string | null;
  created_at: string;
  attempt: number;
  layout: "A" | "B";
  headline: string | null;
  caption: string | null;
  hashtags: string | null;
  alt_text: string | null;
  design_url: string | null;
  history: HistoryEntry[];
  pending_since: string | null;
  published_at: string | null;
  fb_permalink: string | null;
  ig_permalink: string | null;
  fb_post_id: string | null;
  ig_media_id: string | null;
  error: string | null;
  decided_by: string | null;
  decided_at: string | null;
  /** Set while the post waits for the daily post limit. */
  scheduled_for: string | null;
  /** While status = needs_fix: what the technician was asked to fix, and when. */
  fix_note: string | null;
  fix_requested_at: string | null;
  /** "own" = the technician's own design and caption, no AI or template (D88). */
  source: "ai" | "own" | "calendar";
};

export const POST_COLUMNS =
  "id, status, service_label, city, tech_name, created_at, attempt, layout, headline, caption, hashtags, alt_text, design_url, history, pending_since, published_at, fb_permalink, ig_permalink, fb_post_id, ig_media_id, error, decided_by, decided_at, scheduled_for, fix_note, fix_requested_at, source";

export type ApproverClient = {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  brand_primary: string;
  brand_secondary: string;
  logo_path: string | null;
  amber_days: number;
  red_days: number;
  post_to_fb: boolean;
  post_to_ig: boolean;
  gbp_enabled: boolean;
  show_raw_photo: boolean;
  max_attempts: number;
};

export const CLIENT_COLUMNS =
  "id, slug, name, timezone, brand_primary, brand_secondary, logo_path, amber_days, red_days, post_to_fb, post_to_ig, gbp_enabled, show_raw_photo, max_attempts";

export type PostLists = {
  pending: ApproverPost[];
  posted: ApproverPost[];
  scrapped: ApproverPost[];
  /** Sent back to the technician (needs_fix), oldest first. */
  fixing: ApproverPost[];
};

/** user_id → name, taken from history entries (covers platform admins who aren't client members). */
export function namesFromHistory(posts: ApproverPost[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of posts) {
    for (const h of p.history ?? []) {
      if (h.kind === "rejected" && h.rejected_by && h.rejected_by_name)
        out[h.rejected_by] = h.rejected_by_name;
      if (h.kind === "caption_edit" && h.edited_by && h.edited_by_name) out[h.edited_by] = h.edited_by_name;
    }
  }
  return out;
}

/**
 * Notification copy (§10 table). Pure, so it's unit-tested. One function builds the title,
 * body, deep link and tag for a recipient.
 */
export const NOTIFY_TYPES = [
  "post_ready",
  "post_v2_ready",
  "posted",
  "reminder",
  "nudge_gap",
  "publish_failed",
  "fix_requested",
  "post_fixed",
] as const;
export type NotifyType = (typeof NOTIFY_TYPES)[number];

export type NotifyVars = { platform?: string; days?: number; hours?: number; note?: string };

export type NotificationPayload = { title: string; body: string; url: string; tag: string };

export const POST_TYPES: ReadonlySet<NotifyType> = new Set([
  "post_ready",
  "post_v2_ready",
  "publish_failed",
  "fix_requested",
  "post_fixed",
]);

export function buildNotification(input: {
  type: NotifyType;
  slug: string;
  recipient: "approver" | "tech";
  postId?: string | null;
  service?: string | null;
  city?: string | null;
  vars?: NotifyVars;
}): NotificationPayload {
  const { type, slug, postId, vars = {} } = input;
  const service = input.service || "A job";
  const city = input.city || "your area";
  const postUrl = postId ? `/c/${slug}/post/${postId}` : `/c/${slug}`;
  switch (type) {
    case "post_ready":
      return {
        title: "New post ready",
        body: `${service} in ${city}. Tap to review.`,
        url: postUrl,
        tag: `post-${postId}`,
      };
    case "post_v2_ready":
      return {
        title: "Version 2 ready",
        body: `Updated design for ${service} in ${city}.`,
        url: postUrl,
        tag: `post-${postId}`,
      };
    case "posted":
      return {
        title: "Posted",
        body: vars.platform ? `Live on ${vars.platform}.` : "Live on Facebook and Instagram.",
        url: `/c/${slug}?tab=posted`,
        tag: `posted-${postId ?? slug}`,
      };
    case "reminder":
      return {
        title: "Waiting for you",
        body: `A post has waited ${vars.hours ?? 24}h for approval.`,
        url: `/c/${slug}`,
        tag: `reminder-${slug}`,
      };
    case "nudge_gap":
      return {
        title: `No ${vars.platform ?? "social"} post in ${vars.days ?? "a few"} days`,
        body: "Upload a job photo to keep it fresh.",
        url: input.recipient === "tech" ? `/t/${slug}` : `/c/${slug}`,
        tag: `nudge-${slug}`,
      };
    case "post_fixed":
      return {
        title: "Fixed post ready",
        body: `${service} in ${city} was fixed by the technician. Tap to review.`,
        url: postUrl,
        tag: `post-${postId}`,
      };
    case "fix_requested":
      return {
        title: `Fix needed: ${service} in ${city}`,
        body: vars.note
          ? vars.note.length > 140
            ? `${vars.note.slice(0, 139)}…`
            : vars.note
          : "Tap to see what to change.",
        url: `/t/${slug}`,
        tag: `fix-${postId}`,
      };
    case "publish_failed":
      return {
        title: "Couldn't publish",
        body: `${vars.platform ?? "Publishing"} failed. Our team is on it.`,
        url: postUrl,
        tag: `failed-${postId}`,
      };
  }
}

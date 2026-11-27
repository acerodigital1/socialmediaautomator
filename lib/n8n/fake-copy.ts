/**
 * Deterministic stand-in for n8n's OpenAI copy (§14 mock, and test data). The same inputs
 * always give the same copy; `attempt` 2 gives a visibly different version.
 */

export type FakeCopyInput = {
  serviceLabel: string;
  serviceShort: string;
  city: string;
  clientName: string;
  baseHashtags: string[];
  attempt: number;
  rejectNote?: string | null;
};

export type FakeCopy = {
  headline: string;
  badge: string;
  caption: string;
  hashtags: string;
  alt_text: string;
};

const tag = (s: string) => `#${s.replace(/[^A-Za-z0-9]/g, "")}`;

export function fakeCopy(i: FakeCopyInput): FakeCopy {
  const v2 = i.attempt >= 2;
  const headline = v2 ? `${i.city} ${i.serviceShort}, Done Right` : `Fresh ${i.serviceShort} in ${i.city}`;
  const caption = v2
    ? `Another happy customer in ${i.city}! Our team just wrapped up a ${i.serviceLabel.toLowerCase()} job and left everything spotless. Need a hand? ${i.clientName} is ready 24/7.`
    : `Just finished a ${i.serviceLabel.toLowerCase()} job in ${i.city}. Clean work, fair price and no surprises. Call ${i.clientName} any time, day or night.`;
  const hashtags = [...i.baseHashtags, tag(i.city), tag(i.serviceShort)]
    .map((h) => (h.startsWith("#") ? h : `#${h}`))
    .filter((h, n, all) => all.indexOf(h) === n)
    .join(" ");
  return {
    headline,
    badge: i.serviceShort,
    caption,
    hashtags,
    alt_text: `Completed ${i.serviceLabel.toLowerCase()} work by ${i.clientName} in ${i.city}.`,
  };
}

import type { Metadata } from "next";
import { CalendarView, type CalendarData } from "@/components/approver/calendar-view";
import { loadApproverContext } from "@/lib/approver/load";
import { clientName } from "@/lib/pwa/client-name";
import { clientAppMetadata } from "@/lib/pwa/metadata";

export async function generateMetadata({ params }: PageProps<"/c/[slug]/calendar">): Promise<Metadata> {
  const { slug } = await params;
  return { title: `Content calendar · ${await clientName(slug)}`, ...clientAppMetadata(slug, "approver") };
}

/** The monthly AI content calendar (D90): approve the plan, edit or remove posts, or ask for a new one. */
export default async function CalendarPage({ params }: PageProps<"/c/[slug]/calendar">) {
  const { slug } = await params;
  const { user, client, supabase, switcher } = await loadApproverContext(slug);

  const { data: calendars } = await supabase
    .from("content_calendars")
    .select("id, month, status, attempt, research_summary, feedback_note, error, pending_since, decided_at")
    .eq("client_id", client.id)
    .order("month", { ascending: false })
    .limit(3);
  const ids = (calendars ?? []).map((c) => c.id as string);
  const { data: items } = ids.length
    ? await supabase
        .from("calendar_items")
        .select(
          "id, calendar_id, position, scheduled_for, kind, topic, headline, badge, city, image_brief, caption_notes, status, post_id",
        )
        .in("calendar_id", ids)
        .order("position")
    : { data: [] };
  const postIds = (items ?? []).map((i) => i.post_id as string | null).filter((x): x is string => !!x);
  const { data: posts } = postIds.length
    ? await supabase.from("posts").select("id, status, design_url").in("id", postIds)
    : { data: [] };
  const postById = new Map((posts ?? []).map((p) => [p.id as string, p]));

  const data: CalendarData[] = (calendars ?? []).map((c) => ({
    ...(c as Omit<CalendarData, "items">),
    items: (items ?? [])
      .filter((i) => i.calendar_id === c.id)
      .map((i) => {
        const p = i.post_id ? postById.get(i.post_id as string) : undefined;
        return {
          ...(i as Omit<CalendarData["items"][number], "post">),
          post: p
            ? { id: p.id as string, status: p.status as string, design_url: (p.design_url as string) ?? null }
            : null,
        };
      }),
  }));

  return <CalendarView client={client} switcher={switcher} userEmail={user.email} calendars={data} />;
}

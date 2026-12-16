import type { Metadata } from "next";
import { ApproverApp } from "@/components/approver/approver-app";
import { loadApproverContext } from "@/lib/approver/load";
import { fetchMemberNames, fetchPlatformRows, fetchPostLists } from "@/lib/approver/queries";
import { monthLabel } from "@/lib/calendar/plan";
import { clientName } from "@/lib/pwa/client-name";
import { clientAppMetadata } from "@/lib/pwa/metadata";

export async function generateMetadata({ params }: PageProps<"/c/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  return { title: await clientName(slug), ...clientAppMetadata(slug, "approver") };
}

/** Approver home (§8.2): tiles, Pending / Posted / Scrapped, phone feed and desktop two-pane. */
export default async function ApproverHome({ params, searchParams }: PageProps<"/c/[slug]">) {
  const { slug } = await params;
  const { tab } = await searchParams;
  const { user, client, supabase, switcher } = await loadApproverContext(slug);

  const [lists, platforms, names, calendar] = await Promise.all([
    fetchPostLists(supabase, client.id),
    fetchPlatformRows(supabase, client.id),
    fetchMemberNames(supabase, client.id),
    supabase
      .from("content_calendars")
      .select("status, month")
      .eq("client_id", client.id)
      .order("month", { ascending: false })
      .limit(1)
      .maybeSingle<{ status: string; month: string }>(),
  ]);

  return (
    <ApproverApp
      client={client}
      initialLists={lists}
      initialPlatforms={platforms}
      initialNames={names}
      switcher={switcher}
      userEmail={user.email}
      calendar={
        calendar.data ? { status: calendar.data.status, month: monthLabel(calendar.data.month) } : null
      }
      initialTab={tab === "posted" || tab === "scrapped" ? tab : "pending"}
    />
  );
}

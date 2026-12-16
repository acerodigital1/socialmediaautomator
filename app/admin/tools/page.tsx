import type { Metadata } from "next";
import { AdminTools } from "@/components/admin/admin-tools";
import { env } from "@/lib/env";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const metadata: Metadata = { title: "Test tools · ACERO Posting Tool admin" };

/** Admin test tools (§8.3): test push, test post, link to the n8n simulator. */
export default async function ToolsPage() {
  const db = createSupabaseServiceClient();
  const [{ data: clients }, { data: members }, { data: subs }] = await Promise.all([
    db.from("clients").select("id, name, slug").order("name"),
    db.from("members").select("user_id, display_name, email, client:clients(name, slug)"),
    db.from("push_subscriptions").select("user_id").not("user_id", "is", null),
  ]);
  const counts = new Map<string, number>();
  for (const s of subs ?? []) counts.set(s.user_id as string, (counts.get(s.user_id as string) ?? 0) + 1);
  const people = new Map<string, { user_id: string; label: string; devices: number; slug: string | null }>();
  for (const m of (members ?? []) as unknown as {
    user_id: string;
    display_name: string | null;
    email: string | null;
    client: { name: string; slug: string } | null;
  }[]) {
    if (people.has(m.user_id)) continue;
    people.set(m.user_id, {
      user_id: m.user_id,
      label: `${m.display_name ?? m.email ?? "Unknown"}${m.client ? ` (${m.client.name})` : " (Acero Digital)"}`,
      devices: counts.get(m.user_id) ?? 0,
      slug: m.client?.slug ?? null,
    });
  }
  return (
    <AdminTools
      clients={(clients ?? []) as { id: string; name: string; slug: string }[]}
      people={[...people.values()]}
      mockOn={env.n8nMock()}
    />
  );
}

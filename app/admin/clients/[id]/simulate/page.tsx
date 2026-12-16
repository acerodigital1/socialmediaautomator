import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { SimulatePanel } from "@/components/admin/simulate-panel";
import { env } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Simulate n8n · ACERO Posting Tool admin" };

export default async function SimulatePage({ params }: PageProps<"/admin/clients/[id]/simulate">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const supabase = await createSupabaseServerClient();
  const { data: client } = await supabase
    .from("clients")
    .select("id, slug, name")
    .eq("id", id)
    .maybeSingle<{ id: string; slug: string; name: string }>();
  if (!client) notFound();

  return (
    <div className="space-y-4">
      <nav className="text-sm text-neutral-500">
        <Link href="/admin" className="hover:underline">
          Clients
        </Link>{" "}
        / <span className="text-neutral-800">{client.name}</span> / Simulate n8n
      </nav>
      <SimulatePanel clientId={client.id} clientSlug={client.slug} mockOn={env.n8nMock()} />
    </div>
  );
}

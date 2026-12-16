import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { TemplateEditor } from "@/components/admin/template-editor";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Template editor · ACERO Posting Tool admin" };

export default async function TemplatePage({
  params,
  searchParams,
}: PageProps<"/admin/clients/[id]/template">) {
  const { id } = await params;
  const { layout } = await searchParams;
  if (!z.uuid().safeParse(id).success) notFound();

  // The admin layout already checked platform-admin access; RLS lets admins read every client.
  const supabase = await createSupabaseServerClient();
  const { data: client } = await supabase
    .from("clients")
    .select("id, slug, name, template_a, template_b")
    .eq("id", id)
    .maybeSingle<{ id: string; slug: string; name: string; template_a: unknown; template_b: unknown }>();
  if (!client) notFound();

  return (
    <div className="space-y-4">
      <nav className="text-sm text-neutral-500">
        <Link href="/admin" className="hover:underline">
          Clients
        </Link>{" "}
        / <span className="text-neutral-800">{client.name}</span> / Template
      </nav>
      <TemplateEditor
        clientId={client.id}
        clientSlug={client.slug}
        initialLayout={layout === "B" ? "B" : "A"}
        initial={{ A: client.template_a ?? null, B: client.template_b ?? null }}
      />
    </div>
  );
}

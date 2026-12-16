import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ClientEditor } from "@/components/admin/client-editor";
import { loadClientAdmin } from "@/lib/admin/client-admin";

export const metadata: Metadata = { title: "Client · ACERO Posting Tool admin" };

/** Client setup / edit (§8.3). The admin layout has already checked platform-admin access. */
export default async function ClientPage({ params, searchParams }: PageProps<"/admin/clients/[id]">) {
  const { id } = await params;
  const { setup } = await searchParams;
  if (!z.uuid().safeParse(id).success) notFound();
  const data = await loadClientAdmin(id);
  if (!data) notFound();
  return (
    <div className="space-y-4">
      <nav className="text-sm text-neutral-500">
        <Link href="/admin" className="hover:underline">
          Clients
        </Link>{" "}
        / <span className="text-neutral-800">{data.client.name}</span>
      </nav>
      <ClientEditor initial={data} setup={setup === "1"} />
    </div>
  );
}

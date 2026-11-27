import type { Metadata } from "next";
import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Clients · Acero Posts admin" };

type ClientRow = { id: string; slug: string; name: string; active: boolean };
type PostCountRow = { client_id: string; status: string };

const TRACKED = ["queued", "pending_approval", "failed"] as const;

export default async function AdminHome() {
  // The admin layout has already checked platform-admin access; RLS lets admins read all clients.
  const supabase = await createSupabaseServerClient();
  const [clients, posts] = await Promise.all([
    supabase.from("clients").select("id, slug, name, active").order("name").returns<ClientRow[]>(),
    supabase
      .from("posts")
      .select("client_id, status")
      .in("status", [...TRACKED])
      .returns<PostCountRow[]>(),
  ]);

  if (clients.error || posts.error) {
    return (
      <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-red-900">
        We couldn&apos;t load clients: {(clients.error ?? posts.error)?.message}. Refresh to try again.
      </p>
    );
  }

  const counts = new Map<string, Record<(typeof TRACKED)[number], number>>();
  for (const p of posts.data ?? []) {
    const c = counts.get(p.client_id) ?? { queued: 0, pending_approval: 0, failed: 0 };
    if (p.status in c) c[p.status as (typeof TRACKED)[number]] += 1;
    counts.set(p.client_id, c);
  }

  const rows = clients.data ?? [];

  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Clients</h1>
          <p className="text-neutral-600">Every business using Acero Posts.</p>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-neutral-600">
          No clients yet. Run the seed (see README) or add one in the client wizard (coming in Phase 7).
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-neutral-600">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  Client
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Status
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium">
                  Queued
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium">
                  Pending
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium">
                  Failed
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {rows.map((c) => {
                const n = counts.get(c.id) ?? { queued: 0, pending_approval: 0, failed: 0 };
                return (
                  <tr key={c.id}>
                    <td className="px-4 py-3">
                      <div className="font-medium">{c.name}</div>
                      <div className="font-mono text-xs text-neutral-500">{c.slug}</div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                          c.active ? "bg-green-100 text-green-800" : "bg-neutral-200 text-neutral-700"
                        }`}
                      >
                        {c.active ? "Active" : "Paused"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{n.queued}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{n.pending_approval}</td>
                    <td
                      className={`px-4 py-3 text-right tabular-nums ${n.failed ? "font-semibold text-red-700" : ""}`}
                    >
                      {n.failed}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/admin/clients/${c.id}/template`}
                        className="inline-flex min-h-9 items-center rounded-md border border-neutral-300 px-3 text-sm font-medium hover:bg-neutral-50"
                      >
                        Template
                      </Link>
                      <Link
                        href={`/admin/clients/${c.id}/simulate`}
                        className="ml-2 inline-flex min-h-9 items-center rounded-md border border-neutral-300 px-3 text-sm font-medium hover:bg-neutral-50"
                      >
                        Simulate n8n
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

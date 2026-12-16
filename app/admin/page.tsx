import type { Metadata } from "next";
import Link from "next/link";
import { buildTiles, type PlatformRow } from "@/lib/approver/days";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Clients · ACERO Posting Tool admin" };

type ClientRow = {
  id: string;
  slug: string;
  name: string;
  active: boolean;
  timezone: string;
  amber_days: number;
  red_days: number;
  post_to_fb: boolean;
  post_to_ig: boolean;
  gbp_enabled: boolean;
};
type PostCountRow = { client_id: string; status: string };

const TRACKED = ["queued", "pending_approval", "failed"] as const;
const DOT = {
  green: "bg-green-500",
  amber: "bg-amber-500",
  red: "bg-red-600",
  muted: "bg-neutral-300",
} as const;

/** Clients at a glance (§8.3): status, queue counts and days without a post. */
export default async function AdminHome() {
  // The admin layout has already checked platform-admin access; RLS lets admins read all clients.
  const supabase = await createSupabaseServerClient();
  const [clients, posts, platforms] = await Promise.all([
    supabase
      .from("clients")
      .select("id, slug, name, active, timezone, amber_days, red_days, post_to_fb, post_to_ig, gbp_enabled")
      .order("name")
      .returns<ClientRow[]>(),
    supabase
      .from("posts")
      .select("client_id, status")
      .in("status", [...TRACKED])
      .returns<PostCountRow[]>(),
    supabase
      .from("platform_status")
      .select("client_id, platform, last_post_at, last_post_url, checked_at, error")
      .returns<(PlatformRow & { client_id: string })[]>(),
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
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Clients</h1>
          <p className="text-neutral-600">Every business using ACERO Posting Tool.</p>
        </div>
        <Link
          href="/admin/clients/new"
          className="inline-flex min-h-11 items-center rounded-lg bg-neutral-900 px-4 font-semibold text-white"
        >
          + New client
        </Link>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-neutral-600">
          No clients yet. Add the first one with “New client”.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-neutral-600">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  Client
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Days without a post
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
                const tiles = buildTiles(
                  (platforms.data ?? []).filter((p) => p.client_id === c.id),
                  c,
                );
                return (
                  <tr key={c.id}>
                    <td className="px-4 py-3">
                      <Link
                        href={`/admin/clients/${c.id}`}
                        className="font-medium underline-offset-2 hover:underline"
                      >
                        {c.name}
                      </Link>
                      <div className="flex items-center gap-2 text-xs text-neutral-500">
                        <span className="font-mono">{c.slug}</span>
                        {!c.active && (
                          <span className="rounded bg-neutral-200 px-1.5 text-neutral-700">Paused</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <ul className="flex flex-wrap gap-x-3 gap-y-1">
                        {tiles
                          .filter((t) => t.state !== "not_connected" && t.state !== "off")
                          .map((t) => (
                            <li key={t.platform} className="flex items-center gap-1.5">
                              <span className={`h-2 w-2 rounded-full ${DOT[t.color]}`} aria-hidden />
                              {t.label}: {t.days === null ? "none yet" : `${t.days}d`}
                            </li>
                          ))}
                      </ul>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{n.queued}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{n.pending_approval}</td>
                    <td
                      className={`px-4 py-3 text-right tabular-nums ${n.failed ? "font-semibold text-red-700" : ""}`}
                    >
                      {n.failed ? (
                        <Link href={`/admin/posts?client=${c.id}&status=failed`} className="underline">
                          {n.failed}
                        </Link>
                      ) : (
                        0
                      )}
                    </td>
                    <td className="space-x-2 whitespace-nowrap px-4 py-3 text-right">
                      <Link
                        href={`/admin/clients/${c.id}`}
                        className="inline-flex min-h-9 items-center rounded-md border border-neutral-300 px-3 font-medium hover:bg-neutral-50"
                      >
                        Edit
                      </Link>
                      <Link
                        href={`/admin/clients/${c.id}/template`}
                        className="inline-flex min-h-9 items-center rounded-md border border-neutral-300 px-3 font-medium hover:bg-neutral-50"
                      >
                        Template
                      </Link>
                      <Link
                        href={`/admin/clients/${c.id}/simulate`}
                        className="inline-flex min-h-9 items-center rounded-md border border-neutral-300 px-3 font-medium hover:bg-neutral-50"
                      >
                        Simulate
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

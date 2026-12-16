import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { timeAgo } from "@/lib/time";

export const metadata: Metadata = { title: "All posts · ACERO Posting Tool admin" };

const STATUSES = [
  "queued",
  "generating",
  "pending_approval",
  "needs_fix",
  "publishing",
  "posted",
  "scrapped",
  "failed",
] as const;
const CHIP: Record<string, string> = {
  queued: "bg-neutral-200 text-neutral-800",
  generating: "bg-blue-100 text-blue-900",
  pending_approval: "bg-amber-100 text-amber-900",
  needs_fix: "bg-orange-100 text-orange-900",
  publishing: "bg-blue-100 text-blue-900",
  posted: "bg-green-100 text-green-900",
  scrapped: "bg-neutral-200 text-neutral-600",
  failed: "bg-red-100 text-red-900",
};

type Row = {
  id: string;
  status: string;
  attempt: number;
  service_label: string;
  city: string;
  tech_name: string | null;
  design_url: string | null;
  error: string | null;
  created_at: string;
  client: { name: string; slug: string } | null;
};

/** All posts across clients (§8.3), filterable by client and status. Admin layout checks access. */
export default async function AllPosts({ searchParams }: PageProps<"/admin/posts">) {
  const sp = await searchParams;
  const clientId = typeof sp.client === "string" && z.uuid().safeParse(sp.client).success ? sp.client : "";
  const status =
    typeof sp.status === "string" && (STATUSES as readonly string[]).includes(sp.status) ? sp.status : "";

  const db = createSupabaseServiceClient();
  let q = db
    .from("posts")
    .select(
      "id, status, attempt, service_label, city, tech_name, design_url, error, created_at, client:clients(name, slug)",
    )
    .order("created_at", { ascending: false })
    .limit(100);
  if (clientId) q = q.eq("client_id", clientId);
  if (status) q = q.eq("status", status);
  const [{ data: posts, error }, { data: clients }] = await Promise.all([
    q.returns<Row[]>(),
    db.from("clients").select("id, name").order("name"),
  ]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">All posts</h1>
        <p className="text-neutral-600">
          The latest 100 matching posts. Open one for its timeline and actions.
        </p>
      </div>
      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="space-y-1 text-sm">
          <span className="block font-semibold">Client</span>
          <select
            name="client"
            defaultValue={clientId}
            className="min-h-10 rounded-lg border border-neutral-300 bg-white px-2"
          >
            <option value="">All clients</option>
            {(clients ?? []).map((c) => (
              <option key={c.id as string} value={c.id as string}>
                {c.name as string}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="block font-semibold">Status</span>
          <select
            name="status"
            defaultValue={status}
            className="min-h-10 rounded-lg border border-neutral-300 bg-white px-2"
          >
            <option value="">Any status</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.replace("_", " ")}
              </option>
            ))}
          </select>
        </label>
        <button className="min-h-10 rounded-lg bg-neutral-900 px-4 text-sm font-semibold text-white">
          Filter
        </button>
      </form>

      {error ? (
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">
          Couldn&apos;t load posts: {error.message}
        </p>
      ) : (posts ?? []).length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-neutral-600">
          No posts match.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-neutral-600">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Design
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Post
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Client
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Created
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {(posts ?? []).map((p) => (
                <tr key={p.id} className="hover:bg-neutral-50">
                  <td className="px-3 py-2">
                    <div className="h-14 w-11 overflow-hidden rounded bg-neutral-100">
                      {p.design_url && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={p.design_url}
                          alt=""
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <Link
                      href={`/admin/posts/${p.id}`}
                      className="font-semibold underline-offset-2 hover:underline"
                    >
                      {p.service_label}
                    </Link>
                    <div className="text-neutral-500">
                      {p.city}
                      {p.tech_name ? ` · ${p.tech_name}` : ""}
                    </div>
                  </td>
                  <td className="px-3 py-2">{p.client?.name}</td>
                  <td className="px-3 py-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${CHIP[p.status] ?? ""}`}
                    >
                      {p.status.replace("_", " ")}
                    </span>
                    {p.attempt > 1 && <span className="ml-1 text-xs text-neutral-500">v{p.attempt}</span>}
                    {p.error && (
                      <div className="mt-0.5 max-w-56 truncate text-xs text-red-700">{p.error}</div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-neutral-600">{timeAgo(p.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { PostAdminActions } from "@/components/admin/post-admin-actions";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const metadata: Metadata = { title: "Post · ACERO Posting Tool admin" };

type Post = {
  id: string;
  status: string;
  attempt: number;
  layout: string;
  service_label: string;
  city: string;
  tech_name: string | null;
  headline: string | null;
  caption: string | null;
  hashtags: string | null;
  design_url: string | null;
  error: string | null;
  fb_permalink: string | null;
  ig_permalink: string | null;
  created_at: string;
  client: { id: string; name: string; slug: string } | null;
};
type Event = { seq: number; type: string; actor: string; data: Record<string, unknown>; created_at: string };

/** One post for admins: design, copy, the full post_events timeline and the admin actions. */
export default async function AdminPost({ params }: PageProps<"/admin/posts/[id]">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const db = createSupabaseServiceClient();
  const [{ data: post }, { data: events }] = await Promise.all([
    db
      .from("posts")
      .select(
        "id, status, attempt, layout, service_label, city, tech_name, headline, caption, hashtags, design_url, error, fb_permalink, ig_permalink, created_at, client:clients(id, name, slug)",
      )
      .eq("id", id)
      .maybeSingle<Post>(),
    db
      .from("post_events")
      .select("seq, type, actor, data, created_at")
      .eq("post_id", id)
      .order("seq")
      .returns<Event[]>(),
  ]);
  if (!post) notFound();

  return (
    <div className="space-y-4">
      <nav className="text-sm text-neutral-500">
        <Link href="/admin/posts" className="hover:underline">
          All posts
        </Link>{" "}
        / <span className="text-neutral-800">{post.service_label}</span>
      </nav>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        <div className="space-y-3">
          <div className="aspect-[4/5] overflow-hidden rounded-2xl border border-neutral-200 bg-neutral-100">
            {post.design_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={post.design_url} alt="Design" className="h-full w-full object-contain" />
            ) : (
              <div className="flex h-full items-center justify-center text-neutral-500">No design yet</div>
            )}
          </div>
          <div className="space-y-1 rounded-xl border border-neutral-200 bg-white p-4 text-sm">
            <p>
              <strong>{post.client?.name}</strong> · {post.city} · {post.tech_name ?? "no tech"}
            </p>
            <p>
              Status <strong>{post.status.replace("_", " ")}</strong> · version {post.attempt} · layout{" "}
              {post.layout}
            </p>
            {post.headline && <p className="text-neutral-700">Headline: {post.headline}</p>}
            {post.caption && <p className="whitespace-pre-line text-neutral-700">{post.caption}</p>}
            {post.hashtags && <p className="text-blue-800">{post.hashtags}</p>}
            {post.error && <p className="text-red-700">Error: {post.error}</p>}
            <p className="flex gap-3 pt-1">
              {post.fb_permalink && (
                <a className="underline" href={post.fb_permalink} target="_blank" rel="noopener noreferrer">
                  Facebook ↗
                </a>
              )}
              {post.ig_permalink && (
                <a className="underline" href={post.ig_permalink} target="_blank" rel="noopener noreferrer">
                  Instagram ↗
                </a>
              )}
              {post.client && (
                <Link className="underline" href={`/c/${post.client.slug}/post/${post.id}`}>
                  Approver view
                </Link>
              )}
            </p>
          </div>
          <PostAdminActions postId={post.id} status={post.status} />
        </div>

        <section aria-labelledby="tl-h" className="space-y-2">
          <h2 id="tl-h" className="text-lg font-bold">
            Timeline
          </h2>
          <ol className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white text-sm">
            {(events ?? []).map((e) => (
              <li key={e.seq} className="grid grid-cols-[150px_150px_1fr] gap-3 px-3 py-2">
                <span className="text-neutral-500">{new Date(e.created_at).toLocaleString()}</span>
                <span className="font-mono text-xs">{e.type}</span>
                <span className="min-w-0">
                  <span className="text-neutral-600">{e.actor.split(":")[0]}</span>
                  {Object.keys(e.data ?? {}).length > 0 && (
                    <code className="ml-2 break-all text-xs text-neutral-500">{JSON.stringify(e.data)}</code>
                  )}
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}

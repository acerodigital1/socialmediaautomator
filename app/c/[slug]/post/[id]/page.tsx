import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { PostDetail } from "@/components/approver/post-detail";
import { loadApproverContext } from "@/lib/approver/load";
import { fetchMemberNames } from "@/lib/approver/queries";
import { POST_COLUMNS, type ApproverPost } from "@/lib/approver/types";
import { clientName } from "@/lib/pwa/client-name";
import { clientAppMetadata } from "@/lib/pwa/metadata";

export async function generateMetadata({ params }: PageProps<"/c/[slug]/post/[id]">): Promise<Metadata> {
  const { slug } = await params;
  return { title: `Post · ${await clientName(slug)}`, ...clientAppMetadata(slug, "approver") };
}

/** Single post review (§8.2): the push-notification deep link target, with version history. */
export default async function PostPage({ params }: PageProps<"/c/[slug]/post/[id]">) {
  const { slug, id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { user, client, supabase, switcher } = await loadApproverContext(slug);

  const { data: post } = await supabase
    .from("posts")
    .select(POST_COLUMNS)
    .eq("id", id)
    .eq("client_id", client.id)
    .maybeSingle<ApproverPost>();
  if (!post) notFound();
  const names = await fetchMemberNames(supabase, client.id);

  return (
    <PostDetail client={client} initialPost={post} names={names} switcher={switcher} userEmail={user.email} />
  );
}

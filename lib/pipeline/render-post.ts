import "server-only";
import { AssetNotFoundError } from "@/lib/render/assets";
import { RenderError, renderTemplate } from "@/lib/render/renderer";
import { Template } from "@/lib/render/schema";
import { brandAssets } from "@/lib/render/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export type RenderPostResult = {
  design_url: string;
  design_path: string;
  width: number;
  height: number;
  bytes: number;
  warnings: string[];
};

export class PipelineError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type PostRow = {
  id: string;
  client_id: string;
  status: string;
  attempt: number;
  layout: "A" | "B";
  headline: string | null;
  badge: string | null;
  city: string;
  service_label: string;
  photo_path: string;
  history: unknown[] | null;
};
type ClientRow = {
  slug: string;
  name: string;
  phone_display: string | null;
  website: string | null;
  template_a: unknown;
  template_b: unknown;
};

/**
 * Renders a post's design and records it (§9.4):
 *  1. read the post + client, pick the template by layout;
 *  2. download the photo (service role) and render (EXIF rotation, JPEG < 1.5 MB);
 *  3. upload to designs/<slug>/<post_id>-v<attempt>-<layout>.jpg (public bucket);
 *  4. mark_rendered. The status is NOT changed (n8n or the mock calls mark_pending).
 */
export async function renderPost(
  postId: string,
  opts: { layout?: "A" | "B"; actor?: string } = {},
): Promise<RenderPostResult> {
  const db = createSupabaseServiceClient();
  const { data: post } = await db
    .from("posts")
    .select(
      "id, client_id, status, attempt, layout, headline, badge, city, service_label, photo_path, history",
    )
    .eq("id", postId)
    .maybeSingle<PostRow>();
  if (!post) throw new PipelineError(404, "post_not_found", "No post with that id.");
  if (!post.headline?.trim() || !post.badge?.trim()) {
    throw new PipelineError(422, "copy_missing", "The post has no headline/badge yet; call set_copy first.");
  }
  if (post.status !== "generating" && post.status !== "pending_approval") {
    throw new PipelineError(
      409,
      "invalid_state",
      `The post is ${post.status}; only generating or pending posts can be rendered.`,
    );
  }

  const { data: client } = await db
    .from("clients")
    .select("slug, name, phone_display, website, template_a, template_b")
    .eq("id", post.client_id)
    .single<ClientRow>();
  const layout = opts.layout ?? post.layout;
  const template = Template.safeParse(layout === "A" ? client!.template_a : client!.template_b);
  if (!template.success) {
    throw new PipelineError(422, "template_missing", `Layout ${layout} isn't set up for this client.`);
  }

  const photoKey = post.photo_path.replace(/^uploads\//, "");
  const download = await db.storage.from("uploads").download(photoKey);
  if (download.error || !download.data) {
    throw new PipelineError(422, "photo_missing", "The original photo is missing from storage.");
  }
  const photo = Buffer.from(await download.data.arrayBuffer());

  let result;
  try {
    result = await renderTemplate(
      {
        template: template.data,
        photo,
        data: {
          headline: post.headline,
          badge: post.badge,
          city: post.city,
          service: post.service_label,
          phone: client!.phone_display,
          website: client!.website,
          client_name: client!.name,
        },
      },
      brandAssets(),
    );
  } catch (err) {
    if (err instanceof RenderError) throw new PipelineError(422, err.code, err.message);
    if (err instanceof AssetNotFoundError) throw new PipelineError(422, "asset_not_found", err.message);
    throw err;
  }

  // After a technician's fix the versions start again at 1: a -f<n> suffix keeps the earlier
  // designs (shown in the history) from being overwritten.
  const fixes = ((post.history ?? []) as { kind?: string }[]).filter(
    (h) => h.kind === "fix_submitted",
  ).length;
  const designPath = `${client!.slug}/${post.id}-v${post.attempt}-${layout}${fixes ? `-f${fixes}` : ""}.jpg`;
  const up = await db.storage
    .from("designs")
    .upload(designPath, result.jpeg, { contentType: "image/jpeg", upsert: true, cacheControl: "3600" });
  if (up.error)
    throw new PipelineError(503, "storage_unavailable", `Couldn't store the design: ${up.error.message}`);
  const designUrl = db.storage.from("designs").getPublicUrl(designPath).data.publicUrl;

  const { error } = await db.rpc("mark_rendered", {
    p_post: post.id,
    p_design_path: designPath,
    p_design_url: designUrl,
    p_actor: opts.actor ?? "n8n",
  });
  if (error) {
    const code = error.message.split(":")[0];
    throw new PipelineError(code === "invalid_state" ? 409 : 500, code || "render_failed", error.message);
  }

  return {
    design_url: designUrl,
    design_path: designPath,
    width: result.width,
    height: result.height,
    bytes: result.bytes,
    warnings: result.warnings,
  };
}

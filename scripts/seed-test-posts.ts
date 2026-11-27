/**
 * Creates realistic TEST posts for a client, with real rendered designs, going through the
 * same RPCs n8n uses. For trying the approver screens before the Phase 6 mock exists.
 *
 *   npx tsx scripts/seed-test-posts.ts --client atp --pending 3 --posted 2 --scrapped 1 [--platforms]
 *   npx tsx scripts/seed-test-posts.ts --client atp --clean     # deletes all posts by "Test Tech"
 *
 * Posts are made by the tech named "Test Tech". --platforms also writes sample
 * platform_status dates. Decisions are recorded as the first platform admin. Uses .env.local.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { fakeCopy } from "../lib/n8n/fake-copy";
import { cachedAssetSource, supabaseAssetSource } from "../lib/render/assets";
import { renderTemplate } from "../lib/render/renderer";
import { Template } from "../lib/render/schema";

const TEST_TECH = "Test Tech";
const PHOTOS = ["assets/samples/atp-layout-a-photo.jpg", "assets/samples/atp-layout-b-photo.jpg"];

function num(name: string): number {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1] ?? 0) : 0;
}
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

type Client = {
  id: string;
  slug: string;
  name: string;
  template_a: unknown;
  template_b: unknown;
  services: { label: string; short: string }[];
  cities: string[];
  base_hashtags: string[];
};

async function rpc<T>(db: SupabaseClient, fn: string, params: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, params);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

async function main() {
  const slug = arg("client");
  if (!slug)
    throw new Error(
      "Usage: --client <slug> [--pending n] [--posted n] [--scrapped n] [--platforms] [--clean]",
    );
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const db = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

  const { data: client } = await db
    .from("clients")
    .select("id, slug, name, template_a, template_b, services, cities, base_hashtags")
    .eq("slug", slug)
    .single<Client>();
  if (!client) throw new Error(`Client ${slug} not found`);
  const { data: tech } = await db
    .from("techs")
    .select("id")
    .eq("client_id", client.id)
    .eq("name", TEST_TECH)
    .single<{ id: string }>();
  if (!tech) throw new Error(`No tech named "${TEST_TECH}" for ${slug}`);

  if (process.argv.includes("--clean")) {
    const { data: posts } = await db
      .from("posts")
      .select("id, photo_path, design_path")
      .eq("tech_id", tech.id);
    const uploads = (posts ?? []).map((p) => (p.photo_path as string).replace(/^uploads\//, ""));
    const designs = (posts ?? []).flatMap((p) => (p.design_path ? [p.design_path as string] : []));
    if (uploads.length) await db.storage.from("uploads").remove(uploads);
    if (designs.length) await db.storage.from("designs").remove(designs);
    await db.from("posts").delete().eq("tech_id", tech.id);
    console.log(`Deleted ${posts?.length ?? 0} test posts.`);
    return;
  }

  const { data: admin } = await db
    .from("members")
    .select("user_id")
    .is("client_id", null)
    .eq("role", "admin")
    .limit(1)
    .single<{ user_id: string }>();
  if (!admin) throw new Error("No platform admin found (log in once first).");

  const assets = cachedAssetSource(supabaseAssetSource(db));
  const templates = { A: Template.parse(client.template_a), B: Template.parse(client.template_b) };
  let n = 0;

  /** queued → generating → copy → render → pending_approval */
  async function makePending(): Promise<string> {
    const photo = await sharp(readFileSync(PHOTOS[n % 2]))
      .jpeg({ quality: 85 })
      .toBuffer();
    const service = client!.services[n % client!.services.length];
    const city = client!.cities[(n * 7) % client!.cities.length];
    n++;
    const key = `${client!.slug}/${new Date().toISOString().slice(0, 7)}/${randomUUID()}.jpg`;
    const up = await db.storage.from("uploads").upload(key, photo, { contentType: "image/jpeg" });
    if (up.error) throw new Error(`upload: ${up.error.message}`);
    const post = await rpc<{ id: string }>(db, "create_post", {
      p_client: client!.id,
      p_tech: tech!.id,
      p_service_label: service.label,
      p_service_short: service.short,
      p_city: city,
      p_photo_path: `uploads/${key}`,
    });
    await db.rpc("claim_next_posts", { p_client: client!.id, p_actor: "system" });
    return renderAndPend(post.id, photo, service, city, 1);
  }

  async function renderAndPend(
    postId: string,
    photo: Buffer,
    service: { label: string; short: string },
    city: string,
    attempt: number,
  ): Promise<string> {
    const { data: row } = await db.from("posts").select("status, attempt, layout").eq("id", postId).single();
    if (row!.status !== "generating")
      throw new Error(`Post ${postId} is ${row!.status}; raise max_pending or clean first.`);
    const copy = fakeCopy({
      serviceLabel: service.label,
      serviceShort: service.short,
      city,
      clientName: client!.name,
      baseHashtags: client!.base_hashtags ?? [],
      attempt,
    });
    await rpc(db, "set_copy", {
      p_post: postId,
      p_headline: copy.headline,
      p_badge: copy.badge,
      p_caption: copy.caption,
      p_hashtags: copy.hashtags,
      p_alt_text: copy.alt_text,
      p_actor: "system",
    });
    const layout = row!.layout as "A" | "B";
    const result = await renderTemplate(
      {
        template: templates[layout],
        data: { headline: copy.headline, badge: copy.badge, city, service: service.label },
        photo,
      },
      assets,
    );
    const designPath = `${client!.slug}/${postId}-v${row!.attempt}-${layout}.jpg`;
    const up = await db.storage
      .from("designs")
      .upload(designPath, result.jpeg, { contentType: "image/jpeg", upsert: true });
    if (up.error) throw new Error(`design upload: ${up.error.message}`);
    await rpc(db, "mark_rendered", {
      p_post: postId,
      p_design_path: designPath,
      p_design_url: `${url}/storage/v1/object/public/designs/${designPath}`,
      p_actor: "system",
    });
    await rpc(db, "mark_pending", { p_post: postId, p_actor: "system" });
    return postId;
  }

  const decide = (postId: string, decision: "APPROVE" | "REJECT", note: string | null) =>
    rpc<{ action: string }>(db, "decide_post", {
      p_post: postId,
      p_user: admin!.user_id,
      p_decision: decision,
      p_note: note,
    });

  for (let i = 0; i < num("posted"); i++) {
    const id = await makePending();
    await decide(id, "APPROVE", null);
    await rpc(db, "mark_publishing", { p_post: id, p_actor: "system" });
    await rpc(db, "mark_posted", {
      p_post: id,
      p_fb_post_id: `test_fb_${i}`,
      p_ig_media_id: i === 1 ? null : `test_ig_${i}`,
      p_fb_permalink: "https://www.facebook.com/",
      p_ig_permalink: i === 1 ? null : "https://www.instagram.com/",
      p_error: i === 1 ? "Instagram: test partial failure (token expired)" : null,
      p_actor: "system",
    });
    console.log(`posted ${id}`);
  }

  for (let i = 0; i < num("scrapped"); i++) {
    const id = await makePending();
    const { data: p } = await db
      .from("posts")
      .select("service_label, service_short, city, photo_path")
      .eq("id", id)
      .single();
    await decide(id, "REJECT", "Different headline");
    const photo = Buffer.from(
      await (
        await db.storage.from("uploads").download(p!.photo_path.replace(/^uploads\//, ""))
      ).data!.arrayBuffer(),
    );
    await renderAndPend(id, photo, { label: p!.service_label, short: p!.service_short }, p!.city, 2);
    await decide(id, "REJECT", "Wrong photo");
    console.log(`scrapped ${id}`);
  }

  for (let i = 0; i < num("pending"); i++) console.log(`pending ${await makePending()}`);

  if (process.argv.includes("--platforms")) {
    const now = Date.now();
    const day = 86_400_000;
    const rows = [
      {
        platform: "facebook",
        last_post_at: new Date(now - 1 * day).toISOString(),
        last_post_url: "https://www.facebook.com/",
      },
      {
        platform: "instagram",
        last_post_at: new Date(now - 4 * day).toISOString(),
        last_post_url: "https://www.instagram.com/",
      },
      { platform: "gbp", last_post_at: null, last_post_url: null },
    ].map((r) => ({
      ...r,
      client_id: client.id,
      checked_at: new Date(now - 2 * 3600_000).toISOString(),
      source: "api",
    }));
    const { error } = await db.from("platform_status").upsert(rows, { onConflict: "client_id,platform" });
    if (error) throw new Error(`platform_status: ${error.message}`);
    console.log("platform_status: Facebook 1 day ago, Instagram 4 days ago, Google not connected");
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});

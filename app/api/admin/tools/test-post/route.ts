import { randomUUID } from "node:crypto";
import { after, NextResponse } from "next/server";
import sharp from "sharp";
import { z } from "zod";
import { jsonError } from "@/lib/api/respond";
import { parseBody } from "@/lib/api/validate";
import { requireAdminApi } from "@/lib/auth/api";
import { sendEvent } from "@/lib/n8n/client";
import { samplePhoto } from "@/lib/render/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const maxDuration = 30;

const Body = z
  .object({ client_id: z.uuid(), photo: z.enum(["landscape", "portrait"]).default("landscape") })
  .strict();
const TEST_TECH = "Test Tech";

/**
 * Admin test tool (§8.3): creates a post from a sample photo as the client's "Test Tech"
 * (created if missing), exactly like a real upload, then sends post_queued.
 */
export async function POST(request: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const body = await parseBody(request, Body);
  if (!body.ok) return body.response;
  const db = createSupabaseServiceClient();

  const { data: client } = await db
    .from("clients")
    .select("id, slug, services, cities")
    .eq("id", body.data.client_id)
    .maybeSingle<{
      id: string;
      slug: string;
      services: { label: string; short: string }[];
      cities: string[];
    }>();
  if (!client) return jsonError(404, "not_found", "Unknown client.");
  if (!client.services?.length || !client.cities?.length) {
    return jsonError(422, "not_ready", "Add at least one service and one city first.");
  }

  let { data: tech } = await db
    .from("techs")
    .select("id, active")
    .eq("client_id", client.id)
    .eq("name", TEST_TECH)
    .maybeSingle<{ id: string; active: boolean }>();
  if (!tech) {
    ({ data: tech } = await db
      .from("techs")
      .insert({ client_id: client.id, name: TEST_TECH })
      .select("id, active")
      .single<{ id: string; active: boolean }>());
  } else if (!tech.active) {
    await db.from("techs").update({ active: true }).eq("id", tech.id);
  }

  const jpeg = await sharp(await samplePhoto(body.data.photo))
    .jpeg({ quality: 85 })
    .toBuffer();
  const key = `${client.slug}/${new Date().toISOString().slice(0, 7)}/${randomUUID()}.jpg`;
  const up = await db.storage.from("uploads").upload(key, jpeg, { contentType: "image/jpeg" });
  if (up.error) return jsonError(503, "storage_unavailable", "Couldn't store the sample photo.");

  const n = Math.floor(Math.random() * 1000);
  const service = client.services[n % client.services.length];
  const city = client.cities[n % client.cities.length];
  const { data: post, error } = await db
    .rpc("create_post", {
      p_client: client.id,
      p_tech: tech!.id,
      p_service_label: service.label,
      p_service_short: service.short,
      p_city: city,
      p_photo_path: `uploads/${key}`,
    })
    .single<{ id: string; status: string }>();
  if (error || !post) return jsonError(500, "create_failed", error?.message ?? "Couldn't create the post.");
  after(() => sendEvent({ event: "post_queued", client_id: client.id, post_id: post.id }));
  return NextResponse.json({ ok: true, post_id: post.id, service: service.label, city }, { status: 201 });
}

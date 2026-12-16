import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api/respond";
import { requireAdminApi } from "@/lib/auth/api";
import { buildCopyPrompt } from "@/lib/n8n/copy-prompt";
import { loadCopyTraining, type TrainingClient } from "@/lib/n8n/copy-training";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/**
 * The exact prompt the AI would get for this client's next photo (D89), using its first service
 * and city (or ?service=&city=). Read-only: nothing is sent to the AI.
 */
export async function GET(
  request: Request,
  { params }: RouteContext<"/api/admin/clients/[id]/prompt-preview">,
) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "not_found", "Unknown client.");
  const { data: c } = await createSupabaseServiceClient()
    .from("clients")
    .select(
      "id, name, phone_display, website, brand_voice, seo_keywords, base_hashtags, services, cities, caption_instructions, caption_examples, learn_from_approved",
    )
    .eq("id", id.data)
    .maybeSingle<
      TrainingClient & {
        name: string;
        phone_display: string | null;
        website: string | null;
        brand_voice: string | null;
        seo_keywords: string[] | null;
        base_hashtags: string[] | null;
        services: { label: string; short: string }[] | null;
        cities: string[] | null;
      }
    >();
  if (!c) return jsonError(404, "not_found", "Unknown client.");

  const url = new URL(request.url);
  const service = (c.services ?? []).find((s) => s.label === url.searchParams.get("service")) ??
    c.services?.[0] ?? { label: "Drain Cleaning", short: "Drain Cleaning" };
  const city = url.searchParams.get("city") || c.cities?.[0] || "Your City";
  const training = await loadCopyTraining(c);
  const prompt = buildCopyPrompt({
    clientName: c.name,
    phone: c.phone_display,
    website: c.website,
    brandVoice: c.brand_voice,
    seoKeywords: c.seo_keywords ?? [],
    baseHashtags: c.base_hashtags ?? [],
    serviceLabel: service.label,
    serviceShort: service.short,
    city,
    attempt: 1,
    rejectNote: null,
    rejected: [],
    ...training,
  });
  return NextResponse.json({ ok: true, ...prompt, approved_examples: training.approved?.length ?? 0 });
}

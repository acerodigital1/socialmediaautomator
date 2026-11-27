import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/respond";
import { AssetNotFoundError } from "@/lib/render/assets";
import { brandAssets } from "@/lib/render/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/** A client's logo for app headers. Logos are public marketing images, so no login is needed. */
export async function GET(_request: Request, { params }: RouteContext<"/api/public/logo/[slug]">) {
  const { slug } = await params;
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug)) return jsonError(404, "not_found", "No logo.");
  const { data } = await createSupabaseServiceClient()
    .from("clients")
    .select("logo_path, active")
    .eq("slug", slug)
    .maybeSingle<{ logo_path: string | null; active: boolean }>();
  if (!data?.active || !data.logo_path) return jsonError(404, "not_found", "No logo.");
  try {
    const buf = await brandAssets().read(data.logo_path);
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof AssetNotFoundError) return jsonError(404, "not_found", "No logo.");
    throw err;
  }
}

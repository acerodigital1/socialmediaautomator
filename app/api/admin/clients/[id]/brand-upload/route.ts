import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api/respond";
import { requireAdminApi } from "@/lib/auth/api";
import { BRAND_KINDS, uploadBrandFile, uploadCanvaSvg } from "@/lib/render/brand-upload";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const maxDuration = 30;

const Id = z.uuid();
const Kind = z.enum([...BRAND_KINDS, "canva-svg"]);

/**
 * Admin upload of brand files (multipart): file, kind = reference | logo | asset | font | canva-svg.
 * canva-svg also takes layout (A|B) and optional photoIndex, and returns the photo slot info.
 */
export async function POST(
  request: Request,
  { params }: RouteContext<"/api/admin/clients/[id]/brand-upload">,
) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = Id.safeParse((await params).id);
  if (!id.success) return jsonError(400, "invalid_id", "Unknown client.");

  const { data: client } = await createSupabaseServiceClient()
    .from("clients")
    .select("slug")
    .eq("id", id.data)
    .maybeSingle<{ slug: string }>();
  if (!client) return jsonError(404, "not_found", "Unknown client.");

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const kind = Kind.safeParse(form?.get("kind"));
  if (!(file instanceof File) || !kind.success) {
    return jsonError(400, "invalid_request", "Send multipart form data with file and kind.");
  }
  const bytes = Buffer.from(await file.arrayBuffer());

  try {
    if (kind.data === "canva-svg") {
      const layout = form?.get("layout") === "B" ? "B" : "A";
      const rawIndex = form?.get("photoIndex");
      const photoIndex = rawIndex === null || rawIndex === "" ? undefined : Number(rawIndex);
      if (photoIndex !== undefined && !Number.isInteger(photoIndex)) {
        return jsonError(400, "invalid_request", "photoIndex must be a whole number.");
      }
      if (bytes.byteLength > 15 * 1024 * 1024)
        return jsonError(413, "too_large", "SVGs must be 15 MB or smaller.");
      const r = await uploadCanvaSvg(client.slug, layout, bytes.toString("utf8"), photoIndex);
      return NextResponse.json({
        ok: true,
        path: r.path,
        photoIndex: r.photoIndex,
        photo: r.photo,
        images: r.images,
      });
    }
    const path = await uploadBrandFile(client.slug, kind.data, file.name, bytes);
    return NextResponse.json({ ok: true, path });
  } catch (err) {
    const message = (err as Error).message;
    const code = message.split(":")[0];
    if (/^(invalid_svg|invalid_font|not_an_image|too_large)$/.test(code)) {
      return jsonError(422, code, message.slice(code.length + 1).trim());
    }
    console.error("[brand-upload]", err);
    return jsonError(500, "upload_failed", "The file couldn't be stored. Try again.");
  }
}

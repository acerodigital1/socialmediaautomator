import { NextResponse } from "next/server";
import { env } from "@/lib/env";

/** The VAPID public key browsers need to subscribe (it's public by design). */
export function GET() {
  return NextResponse.json(
    { key: env.vapidPublicKey() },
    { headers: { "Cache-Control": "public, max-age=86400" } },
  );
}

import "server-only";
import type { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/respond";
import type { ErrorBody } from "@/lib/contracts/common";
import { getCurrentUser, getMemberships, isPlatformAdmin, type CurrentUser } from "@/lib/auth/session";

/**
 * Route-handler guard for Acero Digital platform admins.
 * Returns the user, or a ready-made 401/403 response to return as-is.
 */
export async function requireAdminApi(): Promise<
  { ok: true; user: CurrentUser } | { ok: false; response: NextResponse<ErrorBody> }
> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, response: jsonError(401, "unauthorized", "Log in first.") };
  const memberships = await getMemberships(user.id);
  if (!isPlatformAdmin(memberships)) {
    return { ok: false, response: jsonError(403, "forbidden", "Admins only.") };
  }
  return { ok: true, user };
}

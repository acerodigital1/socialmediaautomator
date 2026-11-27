import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/api/rate-limit";
import { jsonError } from "@/lib/api/respond";
import { dbError, parseBody } from "@/lib/api/validate";
import { requireAdminApi } from "@/lib/auth/api";
import { MemberInvite } from "@/lib/contracts/admin-clients";
import { env } from "@/lib/env";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

/**
 * Invites an approver (§8.3). New people get Supabase's "Invite user" email, which links to
 * /auth/confirm on this app and lands on the client's approval screen. People who already
 * have an account are just given access (they log in as usual).
 */
export async function POST(request: Request, { params }: RouteContext<"/api/admin/clients/[id]/members">) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return jsonError(404, "not_found", "Unknown client.");
  const body = await parseBody(request, MemberInvite);
  if (!body.ok) return body.response;
  if (!(await rateLimit(`invite:${auth.user.id}`, 30, 3600))) {
    return jsonError(429, "rate_limited", "That's a lot of invites in an hour. Try again later.");
  }

  const db = createSupabaseServiceClient();
  const { data: client } = await db
    .from("clients")
    .select("slug")
    .eq("id", id.data)
    .maybeSingle<{ slug: string }>();
  if (!client) return jsonError(404, "not_found", "Unknown client.");
  const { email, display_name, role } = body.data;

  const redirectTo = `${env.appUrl()}/auth/confirm?next=${encodeURIComponent(`/c/${client.slug}`)}`;
  let userId: string | undefined;
  let invited = false;
  const invite = await db.auth.admin.inviteUserByEmail(email, { redirectTo, data: { display_name } });
  if (!invite.error && invite.data.user) {
    userId = invite.data.user.id;
    invited = true;
  } else if (invite.error && /already|registered|exists/i.test(invite.error.message)) {
    // Existing account: look it up without sending anything.
    const link = await db.auth.admin.generateLink({ type: "magiclink", email });
    userId = link.data.user?.id;
  } else {
    console.error("[invite]", invite.error?.message);
    const rateLimited = invite.error?.status === 429;
    return jsonError(
      rateLimited ? 429 : 502,
      rateLimited ? "email_rate_limited" : "invite_failed",
      rateLimited
        ? "Too many emails sent recently. Wait a few minutes, then try again."
        : "Couldn't send the invite email. Check the email settings (docs/SMTP_SETUP.md).",
    );
  }
  if (!userId) return jsonError(502, "invite_failed", "Couldn't find or create that account.");

  const { data: member, error } = await db
    .from("members")
    .insert({ user_id: userId, client_id: id.data, role, display_name, email })
    .select("id, user_id, role, display_name, email, notify_email_fallback, created_at")
    .single();
  if (error) {
    if (error.code === "23505")
      return jsonError(409, "already_member", "That person already has access to this client.");
    return dbError(error);
  }
  return NextResponse.json({ ok: true, member, invited }, { status: 201 });
}

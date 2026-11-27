"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { env } from "@/lib/env";
import { isAdminEmail } from "@/lib/auth/admin-emails";
import { safeNext } from "@/lib/auth/safe-next";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type LoginState =
  { status: "idle" } | { status: "sent"; email: string } | { status: "error"; message: string };

const Input = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email({ message: "Enter a valid email address." })),
  next: z.string().optional(),
});

async function appOrigin(): Promise<string> {
  try {
    return env.appUrl();
  } catch {
    // Local dev without NEXT_PUBLIC_APP_URL: use the request's own origin.
    const h = await headers();
    return `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  }
}

export async function sendMagicLink(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = Input.safeParse({
    email: formData.get("email") ?? "",
    next: formData.get("next") ?? undefined,
  });
  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message ?? "Enter a valid email address." };
  }
  const { email } = parsed.data;
  const next = safeNext(parsed.data.next);
  const origin = await appOrigin();

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      // /auth/confirm on whichever address asked (localhost, Vercel, production). The email
      // template appends the token: {{ .RedirectTo }}&token_hash=...&type=email (DECISIONS D60).
      emailRedirectTo: `${origin}/auth/confirm?next=${encodeURIComponent(next)}`,
      // Only bootstrap admins can create an account by logging in. Approvers get their account
      // when an admin invites them (Phase 7).
      shouldCreateUser: isAdminEmail(email, env.adminEmails()),
    },
  });

  if (error) {
    // Logged server-side only (no email address) so delivery problems can be diagnosed.
    console.error("[login] signInWithOtp failed", { status: error.status, code: error.code });
    // Unknown emails get the same answer as known ones, so this form can't be used to find
    // out who has access. Rate limits and outages are worth telling the user about.
    if (error.status === 429) {
      return {
        status: "error",
        message: "Too many login emails were requested. Wait a few minutes, then try again.",
      };
    }
    if (error.status && error.status >= 500) {
      return { status: "error", message: "We couldn't send the email just now. Try again in a moment." };
    }
  }
  return { status: "sent", email };
}

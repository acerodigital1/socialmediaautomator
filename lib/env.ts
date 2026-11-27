import "server-only";
import { z } from "zod";

/**
 * Server-side environment, validated on first use. Each getter validates only what it needs,
 * so a page that doesn't push notifications doesn't fail because VAPID keys are missing.
 */
const url = z.url();
const nonEmpty = z.string().trim().min(1);

function read<T>(name: string, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(process.env[name]);
  if (!parsed.success) {
    throw new Error(`Environment variable ${name} is missing or invalid. See .env.example.`);
  }
  return parsed.data;
}

export const env = {
  appUrl: () => read("NEXT_PUBLIC_APP_URL", url).replace(/\/$/, ""),
  supabaseUrl: () => read("NEXT_PUBLIC_SUPABASE_URL", url),
  supabaseAnonKey: () => read("NEXT_PUBLIC_SUPABASE_ANON_KEY", nonEmpty),
  supabaseServiceRoleKey: () => read("SUPABASE_SERVICE_ROLE_KEY", nonEmpty),
  internalApiSecret: () => read("INTERNAL_API_SECRET", z.string().min(32)),
  techSessionSecret: () => read("TECH_SESSION_SECRET", z.string().min(32)),
  vapidPublicKey: () => read("VAPID_PUBLIC_KEY", nonEmpty),
  vapidPrivateKey: () => read("VAPID_PRIVATE_KEY", nonEmpty),
  vapidSubject: () => read("VAPID_SUBJECT", z.string().regex(/^(mailto:|https:\/\/)/)),
  adminEmails: () => process.env.ADMIN_EMAILS ?? "",
  n8nMock: () => process.env.N8N_MOCK === "true",
};

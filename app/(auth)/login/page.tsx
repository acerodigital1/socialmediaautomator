import type { Metadata } from "next";
import Image from "next/image";
import { safeNext } from "@/lib/auth/safe-next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in · ACERO Posting Tool" };

const ERRORS: Record<string, string> = {
  link_invalid: "That login link has expired or was already used. Request a new one below.",
  auth_failed: "We couldn't log you in. Request a new link and try again.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const { next, error } = await searchParams;
  const message = error ? (ERRORS[error] ?? ERRORS.auth_failed) : null;

  return (
    <main className="flex min-h-dvh items-center justify-center bg-neutral-50 px-4 py-10">
      <div className="w-full max-w-sm space-y-6 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="space-y-1">
          <Image
            src="/brand/acero-logo.png"
            alt="Acero Digital"
            width={600}
            height={169}
            priority
            className="h-12 w-auto"
          />
          <p className="pt-2 text-sm font-semibold uppercase tracking-wide text-neutral-500">
            ACERO Posting Tool
          </p>
          <h1 className="text-2xl font-bold text-neutral-900">Log in</h1>
          <p className="text-neutral-600">We&apos;ll email you a one-time link. No password needed.</p>
        </div>
        {message && (
          <p
            role="alert"
            className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
          >
            {message}
          </p>
        )}
        <LoginForm next={safeNext(next)} />
        <p className="text-sm text-neutral-500">
          Technicians: use the link your office gave you (it ends in <span className="font-mono">/t/…</span>).
        </p>
      </div>
    </main>
  );
}

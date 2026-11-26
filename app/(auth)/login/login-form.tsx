"use client";

import { useActionState } from "react";
import { sendMagicLink, type LoginState } from "./actions";

const initial: LoginState = { status: "idle" };

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(sendMagicLink, initial);

  if (state.status === "sent") {
    return (
      <div role="status" className="space-y-3">
        <h2 className="text-lg font-semibold text-neutral-900">Check your email</h2>
        <p className="text-neutral-700">
          If <strong>{state.email}</strong> has access, a login link is on its way. It works once and expires
          in one hour. You can open it on this device or on another one.
        </p>
        <p className="text-sm text-neutral-500">
          Nothing after a few minutes? Check your spam folder, then try again.
        </p>
      </div>
    );
  }

  const hasError = state.status === "error";

  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="next" value={next} />
      <div className="space-y-1.5">
        <label htmlFor="email" className="block text-sm font-medium text-neutral-800">
          Work email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          placeholder="you@company.com"
          aria-invalid={hasError}
          aria-describedby={hasError ? "email-error" : undefined}
          className="block h-12 w-full rounded-lg border border-neutral-300 bg-white px-3 text-base text-neutral-900 shadow-sm outline-none focus-visible:border-neutral-900 focus-visible:ring-2 focus-visible:ring-neutral-900/20"
        />
        {hasError && (
          <p id="email-error" role="alert" className="text-sm text-red-700">
            {state.message}
          </p>
        )}
      </div>
      <button
        type="submit"
        disabled={pending}
        className="flex h-12 w-full items-center justify-center rounded-lg bg-neutral-900 px-4 text-base font-semibold text-white transition hover:bg-neutral-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 disabled:cursor-wait disabled:opacity-70"
      >
        {pending ? "Sending link…" : "Email me a login link"}
      </button>
    </form>
  );
}

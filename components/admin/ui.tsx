"use client";

import { useState } from "react";

export function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-h`}
      className="scroll-mt-20 rounded-2xl border border-neutral-200 bg-white p-5"
    >
      <h2 id={`${id}-h`} className="text-lg font-bold">
        {title}
      </h2>
      {description && <p className="mt-0.5 text-sm text-neutral-600">{description}</p>}
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}

export function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className="block text-sm font-semibold text-neutral-800">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-neutral-500">{hint}</p>}
    </div>
  );
}

export const inputClass =
  "block min-h-11 w-full rounded-lg border border-neutral-300 bg-white px-3 text-base outline-none focus-visible:border-neutral-900 focus-visible:ring-2 focus-visible:ring-neutral-900/10";

export function Toggle({
  id,
  label,
  checked,
  onChange,
  hint,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  hint?: string;
}) {
  return (
    <label htmlFor={id} className="flex min-h-11 cursor-pointer items-start gap-3">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 h-5 w-5 accent-neutral-900"
      />
      <span>
        <span className="font-medium">{label}</span>
        {hint && <span className="block text-xs text-neutral-500">{hint}</span>}
      </span>
    </label>
  );
}

export type Status =
  { kind: "idle" } | { kind: "busy" } | { kind: "ok"; text: string } | { kind: "error"; text: string };

/** Runs an async action and keeps a status message next to its button. */
export function useAction() {
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  async function run(fn: () => Promise<string | void>) {
    setStatus({ kind: "busy" });
    try {
      const text = await fn();
      setStatus({ kind: "ok", text: text || "Saved." });
    } catch (e) {
      setStatus({ kind: "error", text: (e as Error).message || "Something went wrong." });
    }
  }
  return { status, run, setStatus };
}

export function StatusText({ status }: { status: Status }) {
  if (status.kind === "ok")
    return (
      <span role="status" className="text-sm text-green-700">
        {status.text}
      </span>
    );
  if (status.kind === "error")
    return (
      <span role="alert" className="text-sm text-red-700">
        {status.text}
      </span>
    );
  return null;
}

export function SaveButton({
  status,
  children = "Save",
  onClick,
  disabled,
}: {
  status: Status;
  children?: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type={onClick ? "button" : "submit"}
        onClick={onClick}
        disabled={status.kind === "busy" || disabled}
        className="min-h-11 rounded-lg bg-neutral-900 px-5 font-semibold text-white hover:bg-neutral-700 disabled:opacity-50"
      >
        {status.kind === "busy" ? "Saving…" : children}
      </button>
      <StatusText status={status} />
    </div>
  );
}

/** fetch() that throws the API's error message. */
export async function api<T = Record<string, unknown>>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers:
      init.body instanceof FormData ? init.headers : { "Content-Type": "application/json", ...init.headers },
  });
  const body = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!res.ok) throw new Error(body?.error?.message ?? `Request failed (${res.status}).`);
  return body as T;
}

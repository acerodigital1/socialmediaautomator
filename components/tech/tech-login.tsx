"use client";

import { useEffect, useState } from "react";
import type { TechClient } from "./tech-app";

const lastTechKey = (slug: string) => `acero:last-tech:${slug}`;

export function TechLogin({
  client,
  techs,
  onLoggedIn,
}: {
  client: TechClient;
  techs: { id: string; name: string }[];
  onLoggedIn: () => void;
}) {
  const [techId, setTechId] = useState<string>("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Remember who used this device last (§8.1: "remembered on the device").
    const last = localStorage.getItem(lastTechKey(client.slug));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (last && techs.some((t) => t.id === last)) setTechId(last);
  }, [client.slug, techs]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!techId) return setError("Pick your name first.");
    if (!/^\d{4,8}$/.test(pin)) return setError("Enter your team PIN (4 to 8 digits).");
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/tech/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: client.slug, tech_id: techId, pin }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setError(body?.error?.message ?? "Couldn't log in. Try again.");
        setPin("");
        return;
      }
      localStorage.setItem(lastTechKey(client.slug), techId);
      onLoggedIn();
    } catch {
      setError("No connection. Check your signal and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (techs.length === 0) {
    return (
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-10">
        <h1 className="text-2xl font-bold">Not set up yet</h1>
        <p className="mt-2 text-neutral-700">
          No technicians have been added for {client.name}. Ask your office to add you.
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 py-8">
      <form onSubmit={submit} className="space-y-6" noValidate>
        <div>
          <h1 className="text-2xl font-bold">Log in</h1>
          <p className="text-neutral-600">Pick your name, then enter the team PIN.</p>
        </div>

        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-semibold text-neutral-800">Who are you?</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {techs.map((t) => (
              <label
                key={t.id}
                className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border-2 bg-white px-4 font-medium ${
                  techId === t.id ? "border-[var(--brand)]" : "border-neutral-200"
                }`}
              >
                <input
                  type="radio"
                  name="tech"
                  value={t.id}
                  checked={techId === t.id}
                  onChange={() => setTechId(t.id)}
                  className="h-5 w-5 accent-[var(--brand)]"
                />
                {t.name}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="space-y-1.5">
          <label htmlFor="pin" className="block text-sm font-semibold text-neutral-800">
            Team PIN
          </label>
          <input
            id="pin"
            type="password"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="off"
            maxLength={8}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
            aria-invalid={!!error}
            aria-describedby={error ? "login-error" : undefined}
            className="block h-14 w-full rounded-xl border-2 border-neutral-300 bg-white px-4 text-2xl tracking-[0.4em] outline-none focus-visible:border-[var(--brand)]"
          />
        </div>

        {error && (
          <p
            id="login-error"
            role="alert"
            className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900"
          >
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="flex h-14 w-full items-center justify-center rounded-xl text-lg font-bold text-white disabled:opacity-60"
          style={{ backgroundColor: client.brandPrimary }}
        >
          {busy ? "Checking…" : "Log in"}
        </button>
        <p className="text-sm text-neutral-500">
          You&apos;ll stay logged in on this device for 90 days. On a shared computer, log out when
          you&apos;re done.
        </p>
      </form>
    </main>
  );
}

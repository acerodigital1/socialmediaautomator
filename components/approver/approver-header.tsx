"use client";

import { useRouter } from "next/navigation";
import { SignOutButton } from "@/components/sign-out-button";
import type { ApproverClient } from "@/lib/approver/types";

export type SwitcherClient = { slug: string; name: string };

/** Brand header with the client switcher (§7: approvers of several clients). */
export function ApproverHeader({
  client,
  switcher,
  userEmail,
  live,
}: {
  client: ApproverClient;
  switcher: SwitcherClient[];
  userEmail: string | null;
  live: "connecting" | "live" | "polling";
}) {
  const router = useRouter();
  return (
    <header className="sticky top-0 z-30 border-b-4 bg-white" style={{ borderColor: client.brand_primary }}>
      <div className="mx-auto flex h-16 w-full max-w-7xl items-center justify-between gap-3 px-4">
        <div className="flex min-w-0 items-center gap-3">
          {client.logo_path ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/public/logo/${client.slug}`}
              alt={client.name}
              className="h-11 w-auto max-w-[170px] object-contain"
            />
          ) : (
            <span className="truncate text-lg font-bold" style={{ color: client.brand_primary }}>
              {client.name}
            </span>
          )}
          {switcher.length > 1 && (
            <select
              aria-label="Switch business"
              value={client.slug}
              onChange={(e) => router.push(`/c/${e.target.value}`)}
              className="min-h-10 max-w-[160px] rounded-lg border border-neutral-300 bg-white px-2 text-sm font-medium"
            >
              {switcher.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="flex items-center gap-2 text-sm text-neutral-600">
          <span
            className="hidden items-center gap-1.5 lg:flex"
            title={live === "live" ? "Updates instantly" : "Checks for updates every 20 seconds"}
          >
            <span
              className={`h-2 w-2 rounded-full ${live === "live" ? "bg-green-500" : "bg-amber-400"}`}
              aria-hidden
            />
            {live === "live" ? "Live" : live === "connecting" ? "Connecting…" : "Auto-refresh"}
          </span>
          <span className="hidden max-w-[200px] truncate xl:inline">{userEmail}</span>
          <SignOutButton />
        </div>
      </div>
    </header>
  );
}

"use client";

import type { TechClient } from "./tech-app";

export function TechHeader({
  client,
  techName,
  onLogout,
}: {
  client: TechClient;
  techName: string | null;
  onLogout?: () => void;
}) {
  return (
    <header className="sticky top-0 z-20 border-b-4 bg-white" style={{ borderColor: client.brandPrimary }}>
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-3 px-4">
        <div className="flex min-w-0 items-center gap-3">
          {client.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={client.logoUrl}
              alt={client.name}
              className="h-11 w-auto max-w-[180px] object-contain"
            />
          ) : (
            <span className="truncate text-lg font-bold" style={{ color: client.brandPrimary }}>
              {client.name}
            </span>
          )}
        </div>
        {techName && (
          <div className="flex items-center gap-2 text-sm">
            <span className="hidden text-neutral-600 sm:inline">
              Hi, <strong className="text-neutral-900">{techName}</strong>
            </span>
            {onLogout && (
              <button
                onClick={onLogout}
                className="min-h-11 rounded-lg px-3 font-medium text-neutral-700 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-neutral-900"
              >
                Log out
              </button>
            )}
          </div>
        )}
      </div>
    </header>
  );
}

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Offline · ACERO Posting Tool" };
export const dynamic = "force-static";

/** Shown by the service worker when a page can't load without a connection. */
export default function Offline() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-2xl font-bold">You&apos;re offline</h1>
      <p className="text-neutral-700">
        This page needs a connection. Photos you already sent from the upload screen are saved on this device
        and will send by themselves when you&apos;re back online.
      </p>
      <a
        href=""
        className="mt-2 inline-flex min-h-12 items-center rounded-xl bg-neutral-900 px-5 font-bold text-white"
      >
        Try again
      </a>
    </main>
  );
}

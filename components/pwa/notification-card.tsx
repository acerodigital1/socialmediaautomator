"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { devicePlatform, installPrompt, type DevicePlatform } from "@/lib/pwa/device";
import { usePush } from "@/lib/pwa/use-push";

const DISMISS_DAYS = 7;
const dismissKey = (slug: string, kind: string) => `acero:notify-dismissed:${kind}:${slug}`;

/**
 * Onboarding for the installed app and notifications (§8.2, §10).
 *  - iPhone, not installed: illustrated "Add to Home Screen" steps (iOS needs it for push).
 *  - Android: "Install app" when Chrome offers it, plus "Turn on notifications".
 *  - Desktop: no install guide; "Get notified on this computer".
 *  - Denied / unsupported: explains the email fallback (approvers) or that reminders are off (techs).
 * Once on, collapses to a one-line status with "Send a test" and "Turn off".
 */
export function NotificationCard({ slug, kind }: { slug: string; kind: "approver" | "tech" }) {
  const push = usePush(kind === "approver" ? slug : undefined);
  const [platform, setPlatform] = useState<DevicePlatform | null>(null);
  const [dismissed, setDismissed] = useState(true);
  const canInstall = useSyncExternalStore(installPrompt.subscribe, installPrompt.available, () => false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlatform(devicePlatform());
    const until = Number(localStorage.getItem(dismissKey(slug, kind)) ?? 0);
    setDismissed(until > Date.now());
  }, [slug, kind]);

  if (push.state === "loading" || platform === null) return null;

  const dismiss = () => {
    localStorage.setItem(dismissKey(slug, kind), String(Date.now() + DISMISS_DAYS * 86_400_000));
    setDismissed(true);
  };
  const what = kind === "approver" ? "new posts to approve" : "reminders to upload job photos";

  if (push.state === "subscribed") {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-neutral-600" role="status">
        <span>
          <span aria-hidden>🔔</span> Notifications are on for this{" "}
          {platform === "desktop" ? "computer" : "device"}.
        </span>
        <button
          onClick={() => void push.sendTest()}
          disabled={push.busy}
          className="min-h-9 font-semibold underline"
        >
          Send a test
        </button>
        <button onClick={() => void push.unsubscribe()} disabled={push.busy} className="min-h-9 underline">
          Turn off
        </button>
        {push.message && <span className="w-full text-neutral-700">{push.message}</span>}
      </div>
    );
  }

  if (dismissed) {
    return (
      <button
        onClick={() => setDismissed(false)}
        className="min-h-9 text-sm font-semibold text-neutral-700 underline"
      >
        {platform === "desktop" ? "Get notified on this computer" : "Turn on notifications"}
      </button>
    );
  }

  return (
    <section
      aria-labelledby="notify-h"
      className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="notify-h" className="font-bold">
            {push.state === "needs-install"
              ? "Add this app to your home screen"
              : push.state === "denied"
                ? "Notifications are blocked"
                : push.state === "unsupported"
                  ? "Notifications aren't available here"
                  : platform === "desktop"
                    ? "Get notified on this computer"
                    : "Turn on notifications"}
          </h2>
          <p className="text-sm text-neutral-600">
            {push.state === "needs-install"
              ? `iPhone only shows notifications for apps on the home screen. It takes 10 seconds, then you'll get ${what}.`
              : push.state === "denied"
                ? kind === "approver"
                  ? "Notifications are blocked for this site, so we'll email you instead. To switch to notifications, allow them in your browser's site settings."
                  : "Notifications are blocked for this site, so you won't get upload reminders. Allow them in your browser's site settings to turn them on."
                : push.state === "unsupported"
                  ? kind === "approver"
                    ? "This browser can't show notifications. We'll email you when a post needs you."
                    : "This browser can't show notifications."
                  : `We'll let you know about ${what}, even when the app is closed.`}
          </p>
        </div>
        <button onClick={dismiss} className="min-h-9 shrink-0 px-1 text-sm text-neutral-500 underline">
          Not now
        </button>
      </div>

      {push.state === "needs-install" && <IosInstallSteps />}

      {platform === "android" && canInstall && (
        <button
          onClick={() => void installPrompt.prompt()}
          className="h-12 w-full rounded-xl border-2 border-neutral-900 font-bold"
        >
          Install app
        </button>
      )}

      {push.state === "default" && (
        <button
          onClick={() => void push.subscribe()}
          disabled={push.busy}
          className="h-12 w-full rounded-xl bg-neutral-900 font-bold text-white disabled:opacity-60"
        >
          {push.busy
            ? "Turning on…"
            : platform === "desktop"
              ? "Get notified on this computer"
              : "Turn on notifications"}
        </button>
      )}
      {push.message && (
        <p className="text-sm text-neutral-700" role="status">
          {push.message}
        </p>
      )}
    </section>
  );
}

function IosInstallSteps() {
  return (
    <ol className="space-y-2">
      <Step n={1} icon={<ShareIcon />}>
        Tap <strong>Share</strong> in Safari&apos;s toolbar.
      </Step>
      <Step n={2} icon={<AddIcon />}>
        Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.
      </Step>
      <Step n={3} icon={<HomeIcon />}>
        Open the app from your <strong>home screen</strong> and tap <strong>Turn on notifications</strong>.
      </Step>
    </ol>
  );
}

function Step({ n, icon, children }: { n: number; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3 rounded-xl bg-neutral-50 p-3 text-sm">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-xs font-bold text-white">
        {n}
      </span>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-neutral-300 bg-white text-blue-600">
        {icon}
      </span>
      <span>{children}</span>
    </li>
  );
}

const iconProps = {
  width: 20,
  height: 20,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
} as const;
function ShareIcon() {
  return (
    <svg {...iconProps} aria-hidden>
      <path d="M12 15V3m0 0L8 7m4-4 4 4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M7 10H5v11h14V10h-2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function AddIcon() {
  return (
    <svg {...iconProps} aria-hidden>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M12 8v8M8 12h8" strokeLinecap="round" />
    </svg>
  );
}
function HomeIcon() {
  return (
    <svg {...iconProps} aria-hidden>
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M10 18h4" strokeLinecap="round" />
    </svg>
  );
}

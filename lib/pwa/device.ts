"use client";

/**
 * Device checks for install and notification prompts (§8.2, §10). Capabilities are feature-
 * detected; the platform (iOS/Android) is only used to pick the right install instructions.
 */

export type DevicePlatform = "ios" | "android" | "desktop";

export function devicePlatform(): DevicePlatform {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; touch points give it away.
  const iPadOS = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  if (/iPhone|iPad|iPod/.test(ua) || iPadOS) return "ios";
  if (/Android/.test(ua)) return "android";
  return "desktop";
}

export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/** iOS only allows web push for apps installed to the home screen (iOS 16.4+). */
export function needsInstallForPush(): boolean {
  return devicePlatform() === "ios" && !isStandalone();
}

export function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

// Android/desktop Chrome "install" prompt, captured as early as possible.
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let deferredInstall: InstallPromptEvent | null = null;
const installListeners = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstall = e as InstallPromptEvent;
    installListeners.forEach((l) => l());
  });
  window.addEventListener("appinstalled", () => {
    deferredInstall = null;
    installListeners.forEach((l) => l());
  });
}
export const installPrompt = {
  available: () => deferredInstall !== null,
  subscribe: (l: () => void) => {
    installListeners.add(l);
    return () => installListeners.delete(l);
  },
  async prompt(): Promise<boolean> {
    if (!deferredInstall) return false;
    await deferredInstall.prompt();
    const choice = await deferredInstall.userChoice;
    deferredInstall = null;
    installListeners.forEach((l) => l());
    return choice.outcome === "accepted";
  },
};

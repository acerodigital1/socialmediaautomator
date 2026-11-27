"use client";

import { useCallback, useEffect, useState } from "react";
import { devicePlatform, needsInstallForPush, pushSupported, urlBase64ToUint8Array } from "./device";

export type PushState = "loading" | "unsupported" | "needs-install" | "default" | "denied" | "subscribed";

/**
 * This device's notification state and actions (§10). Subscribing only happens from a tap
 * (iOS requires a user gesture). `clientSlug` is sent for approvers; techs are identified by
 * their session cookie.
 */
export function usePush(clientSlug?: string) {
  const [state, setState] = useState<PushState>("loading");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!pushSupported()) return setState(needsInstallForPush() ? "needs-install" : "unsupported");
    if (needsInstallForPush()) return setState("needs-install");
    if (Notification.permission === "denied") return setState("denied");
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    setState(sub && Notification.permission === "granted" ? "subscribed" : "default");
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  const subscribe = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "default");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const { key } = (await (await fetch("/api/push/public-key")).json()) as { key: string };
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(key),
        }));
      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription: sub.toJSON(),
          client_slug: clientSlug,
          platform: devicePlatform(),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message: string } } | null;
        throw new Error(body?.error?.message ?? "Couldn't turn on notifications.");
      }
      setState("subscribed");
      setMessage("Notifications are on for this device.");
    } catch (e) {
      setMessage((e as Error).message || "Couldn't turn on notifications. Try again.");
    } finally {
      setBusy(false);
    }
  }, [clientSlug]);

  const unsubscribe = useCallback(async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await fetch("/api/push/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
        await sub.unsubscribe();
      }
      setState("default");
      setMessage("Notifications are off for this device.");
    } finally {
      setBusy(false);
    }
  }, []);

  const sendTest = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/push/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: window.location.pathname }),
      });
      const body = (await res.json().catch(() => null)) as {
        devices?: number;
        delivered?: number;
        error?: { message: string };
      } | null;
      setMessage(
        res.ok
          ? `Test sent to ${body?.delivered ?? 0} of ${body?.devices ?? 0} device${body?.devices === 1 ? "" : "s"}.`
          : (body?.error?.message ?? "Couldn't send a test."),
      );
    } finally {
      setBusy(false);
    }
  }, []);

  return { state, busy, message, subscribe, unsubscribe, sendTest, refresh };
}

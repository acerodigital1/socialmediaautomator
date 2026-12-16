/* ACERO Posting Tool service worker (§10). Hand-written, no framework.
 * - App shell: network-first for pages (offline fallback), cache-first for hashed build assets.
 * - Never caches /api or /auth.
 * - Push: shows the notification; click focuses an open tab or opens the deep link.
 */
const VERSION = "v3";
// In development the build serves changing files under the same URLs, so never cache them there.
const DEV = ["localhost", "127.0.0.1", "[::1]"].includes(self.location.hostname);
const SHELL_CACHE = `acero-shell-${VERSION}`;
const ASSET_CACHE = `acero-assets-${VERSION}`;
const PRECACHE = ["/offline", "/icons/icon-192.png", "/icons/badge-96.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => ![SHELL_CACHE, ASSET_CACHE].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return;

  // Hashed, immutable build assets and icons: cache-first (production only).
  if (!DEV && (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/"))) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  // Pages: always the network (data is live); the offline page if there's no connection.
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(() => caches.match("/offline").then((r) => r || Response.error())));
  }
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "ACERO Posting Tool", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "ACERO Posting Tool";
  const options = {
    body: data.body || "",
    icon: data.icon || "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    data: { url: data.url || "/" },
    tag: data.tag || undefined,
    renotify: Boolean(data.tag),
  };
  const jobs = [self.registration.showNotification(title, options)];
  if (typeof data.badgeCount === "number" && self.navigator.setAppBadge) {
    jobs.push(self.navigator.setAppBadge(data.badgeCount).catch(() => {}));
  }
  event.waitUntil(Promise.all(jobs));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const exact = windows.find((w) => w.url === target);
      if (exact) return exact.focus();
      const sameOrigin = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (sameOrigin) {
        await sameOrigin.focus();
        if ("navigate" in sameOrigin) {
          try {
            return await sameOrigin.navigate(target);
          } catch {
            /* uncontrolled tab: fall through and open a new one */
          }
        }
      }
      return self.clients.openWindow(target);
    })(),
  );
});

// The browser rotated the subscription: re-register it under the same owner.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const old = event.oldSubscription;
      const sub =
        event.newSubscription ||
        (old && old.options ? await self.registration.pushManager.subscribe(old.options) : null);
      if (!sub) return;
      await fetch("/api/push/subscribe", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: sub.toJSON(), old_endpoint: old ? old.endpoint : null }),
      });
    })(),
  );
});

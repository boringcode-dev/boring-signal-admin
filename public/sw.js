// signal. Admin service worker: keeps the static shell installable and fast.
// It never caches /api traffic, so session checks and the one-time-code
// exchange always reach the Pages Function.
const CACHE = "signal-admin-shell-v2";
const PREVIEW = self.location.hostname.endsWith(".pages.dev");

const SHELL = [
  "/",
  "/site.webmanifest",
  "/favicon.svg",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-192.png",
  "/icon-maskable-512.png",
];

if (PREVIEW) {
  // Preview deployments must always show the newest build. Existing preview
  // workers unregister themselves and drop their cached shell so a stale
  // build can never mask a fix under review.
  self.addEventListener("install", () => {
    self.skipWaiting();
  });

  self.addEventListener("activate", (event) => {
    event.waitUntil(
      (async () => {
        for (const key of await caches.keys()) {
          if (key.startsWith("signal-admin-")) {
            await caches.delete(key);
          }
        }
        await self.registration.unregister();
      })(),
    );
  });
} else {
  self.addEventListener("install", (event) => {
    event.waitUntil(
      caches
        .open(CACHE)
        .then((cache) => cache.addAll(SHELL))
        .catch(() => {
          // A missing asset must not block installing the worker.
        }),
    );
    self.skipWaiting();
  });

  self.addEventListener("activate", (event) => {
    event.waitUntil(
      (async () => {
        for (const key of await caches.keys()) {
          if (key.startsWith("signal-admin-") && key !== CACHE) {
            await caches.delete(key);
          }
        }
        await self.clients.claim();
      })(),
    );
  });

  self.addEventListener("fetch", (event) => {
    const request = event.request;
    if (request.method !== "GET") return;

    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;

    // Auth and data stay authoritative on the network.
    if (url.pathname.startsWith("/api/")) return;

    if (request.mode === "navigate") {
      event.respondWith(
        (async () => {
          try {
            return await fetch(request);
          } catch {
            const shell = await caches.match("/");
            return (
              shell ??
              new Response("Offline", {
                status: 503,
                headers: { "content-type": "text/plain" },
              })
            );
          }
        })(),
      );
      return;
    }

    // Vite hashes asset filenames, so a cached copy never goes stale.
    if (url.pathname.startsWith("/assets/")) {
      event.respondWith(
        (async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          const response = await fetch(request);
          if (response.ok) {
            const cache = await caches.open(CACHE);
            await cache.put(request, response.clone());
          }
          return response;
        })(),
      );
    }
  });
}

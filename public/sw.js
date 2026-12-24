const CACHE = "voidctrl-shell-v41";
const ASSETS = [
  "/",
  "/index.html",
  "/styles.css",
  "/app.js",
  "/dmx",
  "/dmx.html",
  "/dmx.css",
  "/dmx.js",
  "/manifest.webmanifest",
  "/fonts/space-grotesk-latin.woff2",
  "/fonts/jetbrains-mono-latin.woff2",
  "/icons/favicon.svg",
  "/icons/voidctrl-logo.webp",
  "/icons/voidctrl.ico",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/maskable-512.png",
  "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // Skip files the server blocks, such as DMX files when the feature is off.
      .then((cache) => Promise.all(ASSETS.map((asset) => cache.add(asset).catch(() => {}))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/ws") return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        const fresh = await fetch(request);
        if (fresh && fresh.ok) {
          cache.put(request, fresh.clone()).catch(() => {});
        }
        return fresh;
      } catch {
        const cached = await cache.match(request);
        if (cached) return cached;
        if (request.mode === "navigate") {
          const shell = await cache.match(url.pathname.startsWith("/dmx") ? "/dmx.html" : "/index.html");
          if (shell) return shell;
        }
        return new Response("VoidCTRL is offline. Start the desktop app to reconnect.", {
          status: 503,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
    })(),
  );
});

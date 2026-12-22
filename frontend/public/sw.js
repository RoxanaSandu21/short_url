const CACHE_NAME = "shortly-shell-v2";
const APP_SHELL = ["/", "/index.html"];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith("shortly-shell-") && key !== CACHE_NAME)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).then(response => {
        // Never cache a destination reached through a short-link redirect.
        if (response.ok && !response.redirected && response.url.startsWith(self.location.origin)) {
          return caches.open(CACHE_NAME).then(cache =>
            cache.put("/index.html", response.clone()).then(() => response)
          );
        }
        return response;
      }).catch(async () => {
        const cached = await caches.match("/index.html") || await caches.match("/");
        return cached || new Response("Shortly is unavailable offline. Open the app once while connected to cache it.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      })
    );
    return;
  }

  // Network-first keeps fingerprinted Vite assets in sync with the current build.
  // Previously cached versions are used only when the network is unavailable.
  event.respondWith((async () => {
    const cached = await caches.match(request);

    try {
      const response = await fetch(request);
      if (response.ok && response.type === "basic") {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      if (cached) return cached;

      const contentType = request.destination === "style"
        ? "text/css; charset=utf-8"
        : "text/plain; charset=utf-8";

      return new Response("This app asset is not cached and the network request failed. Reconnect and reload Shortly.", {
        status: 503,
        headers: { "Content-Type": contentType }
      });
    }
  })());
});

const CACHE_NAME = "fisha-bana-shell-v18";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/styles.css?v=site-release-v18",
  "./js/supabaseClient.js",
  "./js/data.js",
  "./js/app.js?v=site-release-v18",
  "./js/pwa.js",
  "./js/onesignal.js?v=prayer-notifications-v1",
  "./data/emergency-numbers.json",
  "./assets/logo.png",
  "./assets/payments/vodafone-cash.png",
  "./assets/payments/instapay.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        cache.addAll(APP_SHELL.map((path) => new URL(path, self.registration.scope))),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      caches
        .keys()
        .then((cacheNames) =>
          Promise.all(
            cacheNames
              .filter(
                (cacheName) =>
                  cacheName.startsWith("fisha-bana-shell-") && cacheName !== CACHE_NAME,
              )
              .map((cacheName) => caches.delete(cacheName)),
          ),
        ),
      self.clients.claim(),
    ]),
  );
});

function updateCacheInBackground(request) {
  return fetch(request)
    .then(async (response) => {
      if (response && response.ok && response.type === "basic") {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => null);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const requestUrl = new URL(request.url);

  if (request.method !== "GET" || requestUrl.origin !== self.location.origin) {
    return;
  }

  // Navigations: Network-first with cached app-shell fallback
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          if (response.ok && response.type === "basic") {
            const cache = await caches.open(CACHE_NAME);
            cache.put(request, response.clone()).catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          return caches.match(new URL("./index.html", self.registration.scope));
        }),
    );
    return;
  }

  // Static assets (CSS, JS, images, icons): Stale-while-revalidate for instant loads
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const networkPromise = updateCacheInBackground(request);
      if (cachedResponse) {
        event.waitUntil(networkPromise);
        return cachedResponse;
      }
      return networkPromise.then((res) => {
        if (res) return res;
        return new Response("", { status: 504, statusText: "Offline" });
      });
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawUrl = event.notification?.data?.url;
  let targetUrl;
  try {
    targetUrl = rawUrl ? new URL(rawUrl, self.location.origin).href : new URL("./", self.registration.scope).href;
  } catch {
    targetUrl = new URL("./", self.registration.scope).href;
  }
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url === targetUrl && "focus" in client) return client.focus();
      }
      if (clients.openWindow) return clients.openWindow(targetUrl);
    }),
  );
});

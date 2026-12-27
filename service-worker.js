const CACHE_NAME = "fisha-bana-shell-v1";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/styles.css",
  "./js/supabaseClient.js",
  "./js/data.js",
  "./js/app.js",
  "./js/pwa.js",
  "./assets/logo.png",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/payments/instapay.png",
  "./assets/payments/vodafone-cash.png",
  "./assets/prayers/asr.png",
  "./assets/prayers/dhuhr.png",
  "./assets/prayers/fajr.png",
  "./assets/prayers/isha.png",
  "./assets/prayers/maghrib.png",
  "./assets/prayers/sunrise.png",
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

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const requestUrl = new URL(request.url);

  if (request.method !== "GET" || requestUrl.origin !== self.location.origin) {
    return;
  }

  event.respondWith(
    fetch(request)
      .then(async (response) => {
        if (response.ok && response.type === "basic") {
          await caches
            .open(CACHE_NAME)
            .then((cache) => cache.put(request, response.clone()))
            .catch((error) => console.warn("Could not cache app resource:", error));
        }
        return response;
      })
      .catch(async () => {
        const cachedResponse = await caches.match(request);
        if (cachedResponse) {
          return cachedResponse;
        }

        if (request.mode === "navigate") {
          const appShellUrl = new URL("./index.html", self.registration.scope);
          const appShellResponse = await caches.match(appShellUrl);
          if (appShellResponse) {
            return appShellResponse;
          }
        }

        throw new Error(`No cached response available for ${request.url}`);
      }),
  );
});

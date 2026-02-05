// MOOER DRUMMER X2 MIDI - Service Worker
// Provides offline support for PWA

const CACHE_NAME = "drummer-x2-midi-v1";
const OFFLINE_URL = "/";

// Assets to cache for offline use
const STATIC_ASSETS = ["/", "/favicon.svg", "/manifest.webmanifest"];

// Install event - cache static assets
globalThis.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => {
        console.log("[SW] Caching static assets");
        return cache.addAll(STATIC_ASSETS);
      })
      .then(() => {
        // Force the waiting service worker to become active
        return globalThis.skipWaiting();
      })
  );
});

// Activate event - clean up old caches
globalThis.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) => {
        return Promise.all(
          cacheNames
            .filter((cacheName) => cacheName !== CACHE_NAME)
            .map((cacheName) => {
              console.log("[SW] Deleting old cache:", cacheName);
              return caches.delete(cacheName);
            })
        );
      })
      .then(() => {
        // Take control of all pages immediately
        return globalThis.clients.claim();
      })
  );
});

// Fetch event - serve from cache, fallback to network
globalThis.addEventListener("fetch", (event) => {
  // Skip non-GET requests
  if (event.request.method !== "GET") {
    return;
  }

  // Skip cross-origin requests
  if (!event.request.url.startsWith(globalThis.location.origin)) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        // Return cached response and update cache in background
        event.waitUntil(updateCache(event.request));
        return cachedResponse;
      }

      // Not in cache - fetch from network
      return fetch(event.request)
        .then((response) => {
          // Don't cache non-successful responses
          if (response?.status !== 200 || response?.type !== "basic") {
            return response ?? new Response("No response", { status: 502 });
          }

          // Clone the response - one for cache, one for browser
          const responseToCache = response.clone();

          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });

          return response;
        })
        .catch(() => {
          // Network failed - return offline page for navigation requests
          if (event.request.mode === "navigate") {
            return caches.match(OFFLINE_URL);
          }
          return new Response("Offline", {
            status: 503,
            statusText: "Service Unavailable",
          });
        });
    })
  );
});

// Update cache in background (stale-while-revalidate)
async function updateCache(request) {
  try {
    const response = await fetch(request);
    if (response?.status === 200 && response?.type === "basic") {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(request, response);
    }
  } catch {
    // Network error - intentionally ignored, we already served from cache
  }
}

// Handle messages from the main thread
globalThis.addEventListener("message", (event) => {
  // Verify message origin for security - only accept messages from same origin
  if (event.origin && event.origin !== globalThis.location.origin) {
    console.warn("[SW] Rejected message from untrusted origin:", event.origin);
    return;
  }
  
  if (event.data?.type === "SKIP_WAITING") {
    globalThis.skipWaiting();
  }
});

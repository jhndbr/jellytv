"use strict";

const CACHE_NAME = "jellytv-shell-v4";
const CORE_ASSETS = [
  "/",
  "/index.html",
  "/style.css",
  "/app.js",
  "/fonts/fonts.css",
  "/fonts/MaterialSymbolsRounded.woff2",
  "/fonts/PlusJakartaSans-latin.woff2",
  "/fonts/Roboto-latin.woff2",
  "/vendor/hls.min.js",
  "/manifest.json",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // No interceptar APIs, streaming, subtítulos ni HLS
  if (/^\/(?:api|hls|hls-cast|stream|dlna-stream|sub|sub-srt)(?:\/|$)/.test(url.pathname)) return;

  // Navegación (SPA): red primero, caché shell como respaldo offline
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put("/index.html", copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match("/index.html").then((r) => r || caches.match("/")))
    );
    return;
  }

  // Estáticos locales: caché primero con revalidación en segundo plano
  const cacheable = /\.(?:css|js|woff2|png|svg|json)$/.test(url.pathname) || url.pathname === "/";
  if (!cacheable) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});

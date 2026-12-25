const CACHE = "gp-rio-app-v12";
const ROOT = new URL("./", self.location.href).href;
const url = (path) => new URL(path, ROOT).href;
const library = url("vendor/supabase-2.49.4/supabase.js");
const sync = url("sync.js?v=12");
const excel = "https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js";
const pages = [ROOT, url("viewer.html")];
const assets = [
  "manifest.webmanifest", "viewer.webmanifest", "xt-v4-192.png", "xt-v4-512.png",
  "backups.js", "due-dates.js", "interface.css", "fonts/instrument-sans.woff2", "fonts/red-hat-text.woff2",
  "fonts/inter.woff2", "fonts/source-code-pro.woff2"
].map(url);
const shell = [...pages, ...assets, library, sync];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(shell.map((href) => new Request(href, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith("gp-rio-app-") && k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

// Only cache the public app shell. Supabase requests always go directly to the network.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  if (req.url === excel && req.mode === "cors" && req.destination === "script") {
    event.respondWith(serve(req, excel));
    return;
  }
  if (!req.url.startsWith(ROOT)) return;
  const u = new URL(req.url);
  const path = u.origin + u.pathname;
  let target;
  if (req.mode === "navigate") {
    target = path === url("index.html") ? ROOT : path;
    if (!pages.includes(target)) return;
  } else if (req.url === library || req.url === sync) {
    target = req.url;
  } else if (assets.includes(path)) {
    target = path;
  } else return;
  event.respondWith(serve(req, target));
});

let lastOffline = 0;
async function serve(request, target) {
  // A broken or full cache must never prevent online startup.
  const cache = await caches.open(CACHE).catch(() => null);
  if (!cache) return fetch(request);
  const cached = await cache.match(target).catch(() => null);
  const navigation = pages.includes(target);
  // Reopening while disconnected should not have to wait on the same failed network.
  if (cached && (!navigation || self.navigator.onLine === false || Date.now() - lastOffline < 10000)) return cached;

  // Fall back to the installed shell if a mobile network is connected but stalls.
  const controller = new AbortController();
  const timer = cached ? setTimeout(() => controller.abort(), 4000) : null;
  try {
    const response = await fetch(request, {cache:navigation ? "no-cache" : "default", signal:controller.signal});
    if (!response.ok) return cached || response;
    if (navigation) lastOffline = 0;
    await cache.put(target, response.clone()).catch(() => {});
    return response;
  } catch (error) {
    if (navigation) lastOffline = Date.now();
    return cached || Response.error();
  } finally {
    clearTimeout(timer);
  }
}

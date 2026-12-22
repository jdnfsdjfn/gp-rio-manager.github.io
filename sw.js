const CACHE = "gp-rio-app-v8";
const ROOT = new URL("./", self.location.href).href;
const url = (path) => new URL(path, ROOT).href;
const library = url("vendor/supabase-2.49.4/supabase.js");
const sync = url("sync.js?v=8");
const pages = [ROOT, url("viewer.html")];
const assets = ["manifest.webmanifest", "viewer.webmanifest", "xt-lubricant-icon-v4.png"].map(url);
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
  if (req.method !== "GET" || !req.url.startsWith(ROOT)) return;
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

async function serve(request, target) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(target);
  if (cached && (target === library || target === sync)) return cached;
  try {
    const response = await fetch(request, { cache: "no-cache" });
    if (!response.ok) return cached || response;
    await cache.put(target, response.clone()).catch(() => {});
    return response;
  } catch (error) {
    return cached || Response.error();
  }
}

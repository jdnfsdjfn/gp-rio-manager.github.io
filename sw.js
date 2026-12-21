const CACHE = "gp-rio-app-v1";
const ROOT = new URL("./",self.location.href).href;
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll([ROOT,new URL("manifest.webmanifest",ROOT).href,new URL("icon-192.png",ROOT).href,new URL("icon-512.png",ROOT).href])).then(()=>self.skipWaiting()));
});
self.addEventListener("activate",event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("gp-rio-app-")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener("fetch",event=>{
  const req=event.request, url=new URL(req.url);
  if(req.method!=="GET"||url.origin!==self.location.origin||!url.href.startsWith(ROOT))return;
  if(req.mode==="navigate"){
    event.respondWith(fetch(req).then(response=>{
      if(response.ok && response.headers.get("content-type")?.includes("text/html")){
        const copy=response.clone(); event.waitUntil(caches.open(CACHE).then(c=>c.put(ROOT,copy)));
      }
      return response;
    }).catch(()=>caches.match(ROOT).then(r=>r||Response.error())));
  }else if(/(?:manifest\.webmanifest|icon-(192|512)\.png)$/.test(url.pathname)){
    event.respondWith(caches.match(req).then(r=>r||fetch(req)));
  }
});

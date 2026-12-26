// Keeps the data files for the next visit. Their address has the fingerprint of their content (?v=...),
// so a corrected figure is a new address, and an old copy is never shown in its place. The page itself
// comes from the network; the saved one is for when there is no connection, or a very slow one.
const CACHE = "orbis-files-1";
const PAGE_WAIT = 4000; // ms

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil((async () => {
  const names = await caches.keys();
  await Promise.all(names.filter(name => name.startsWith("orbis-") && name !== CACHE).map(name => caches.delete(name)));
  await self.clients.claim();
})()));

async function keepFile(request, response) {
  const cache = await caches.open(CACHE);
  const { pathname } = new URL(request.url);
  const older = (await cache.keys()).filter(saved => new URL(saved.url).pathname === pathname);
  await Promise.all(older.map(saved => cache.delete(saved)));
  await cache.put(request, response);
}

async function dataFile(event) {
  const saved = await caches.match(event.request);
  if (saved) return saved;
  const response = await fetch(event.request);
  if (response.ok) event.waitUntil(keepFile(event.request, response.clone()).catch(() => {}));
  return response;
}

async function page(event) {
  const address = self.registration.scope; // the same page for every link
  const network = fetch(event.request, { cache: "no-cache" }).then(response => {
    if (response.ok) {
      const copy = response.clone(); // before the browser starts to read it
      event.waitUntil(caches.open(CACHE).then(cache => cache.put(address, copy)).catch(() => {}));
    }
    return response;
  });
  const saved = await caches.match(address);
  if (!saved) return network;
  const wait = new Promise(done => setTimeout(done, PAGE_WAIT, saved));
  return Promise.race([network.then(response => (response.ok ? response : saved), () => saved), wait]);
}

self.addEventListener("fetch", event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.endsWith(".json") && url.searchParams.has("v")) event.respondWith(dataFile(event));
  else if (request.mode === "navigate" && /\/(index\.html)?$/.test(url.pathname)) event.respondWith(page(event));
});

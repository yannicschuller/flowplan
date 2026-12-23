// The display's service worker, for /display only (HTTPS): after a power cut
// the television is up before the server, and nobody is there to press
// "Reload". The page and its files come from the network and from the last
// copy without it; pictures from the copy first – their address changes with
// what they show. Of the app's files only its typefaces pass here.
export {};
// The parts of a worker's own interfaces used here: the page's types know
// only the window.
type WorkerEvent = { data?: string; request: Request; waitUntil(work: Promise<void | boolean>): void; respondWith(answer: Promise<Response>): void };
declare const self: {
  addEventListener(type: string, listener: (event: WorkerEvent) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
};
const CACHE = "flowplan-display-1",
  MEDIA = "flowplan-display-media-1",
  MEDIA_MAX = 80,
  WAIT_MS = 8000;

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("message", (event) => {
  if (event.data === "forget") event.waitUntil(caches.delete(MEDIA));
});
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;
  if (url.searchParams.has("live")) return;
  if (url.pathname.startsWith("/api/display/media/")) event.respondWith(media(request));
  else if (["/display", "/fonts.css"].includes(url.pathname) || /^\/(display|fonts)\//.test(url.pathname)) event.respondWith(fresh(request, url));
});

async function fresh(request: Request, url: URL): Promise<Response> {
  const cache = await caches.open(CACHE);
  // One copy per file, whatever version its address names.
  const key = url.pathname;
  const network = fetch(request).then((response) => {
    if (response.ok && response.type === "basic") cache.put(key, response.clone()).catch((error: Error) => console.error("Display: no copy of", key, error));
    return response;
  });
  const slow = new Promise<null>((resolve) => setTimeout(() => resolve(null), WAIT_MS));
  try {
    const response = await Promise.race([network, slow]);
    // A proxy's "502 Bad gateway" while the server starts.
    if (response && response.status < 500) return response;
    return (await cache.match(key)) || response || (await network);
  } catch (error) {
    const copy = await cache.match(key);
    if (copy) return copy;
    throw error;
  }
}
async function media(request: Request): Promise<Response> {
  const cache = await caches.open(MEDIA);
  const copy = await cache.match(request.url);
  if (copy) return copy;
  const response = await fetch(request.url, { credentials: "same-origin" });
  if (response.ok) {
    try {
      await cache.put(request.url, response.clone());
      const keys = await cache.keys();
      for (const old of keys.slice(0, Math.max(0, keys.length - MEDIA_MAX))) await cache.delete(old);
    } catch {
      // The storage is full: shown all the same.
    }
  }
  return response;
}

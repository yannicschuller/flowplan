/* Flowplan service worker: Web Push and, only after opting in on this
   device, offline copies of the app shell, workspace and page data. */
const DATA_CACHE = "flowplan-data-v1",
  SETTINGS_CACHE = "flowplan-settings",
  OFFLINE_MARKER = "/__flowplan-offline";
/* The app's own files live in one cache per build (flowplan-static-<build>,
   #47): components/offline.ts stores every file of the build there and
   removes the caches of older builds. Mirrors lib/offline-assets.ts
   (tests/offline-assets.test.ts compares them). */
const STATIC_PREFIX = "flowplan-static-",
  LEGACY_STATIC_CACHE = "flowplan-static-v1",
  STORAGE_RESERVE = 20 * 1024 * 1024;
const offlineAssets = {
  staticCacheName(build) {
    return `${STATIC_PREFIX}${build}`;
  },
  isStaticCache(name) {
    return name.startsWith(STATIC_PREFIX);
  },
  staleStaticCaches(names, build) {
    const current = offlineAssets.staticCacheName(build);
    return names.filter((name) => offlineAssets.isStaticCache(name) && name !== current);
  },
  missingAssets(files, keys) {
    const stored = new Set(keys);
    return files.filter((file) => !stored.has(file.path));
  },
  fitsQuota(bytes, estimate) {
    if (!estimate?.quota) return true;
    return estimate.quota - (estimate.usage || 0) - STORAGE_RESERVE >= bytes;
  },
};
/* The shipped draw.io (#454): its files of /drawio/<version>/ in a cache of
   that version, older versions removed once a newer one is stored. Mirrors
   lib/drawio-offline.ts (tests/drawio-offline.test.ts compares them). */
const DRAWIO_PREFIX = "flowplan-drawio-",
  DRAWIO_OFFLINE_LIST = "flowplan-offline.json",
  DRAWIO_FILE = /^\/drawio\/(\d{1,4}\.\d{1,4}\.\d{1,4})\/(.*)$/;
const drawioOffline = {
  drawioCacheName(version) {
    return `${DRAWIO_PREFIX}${version}`;
  },
  isDrawioCache(name) {
    return name.startsWith(DRAWIO_PREFIX);
  },
  staleDrawioCaches(names, version) {
    return names.filter((name) => drawioOffline.isDrawioCache(name) && name !== drawioOffline.drawioCacheName(version));
  },
  drawioRequest(pathname) {
    const match = DRAWIO_FILE.exec(pathname);
    if (!match) return null;
    const file = match[2];
    return {
      version: match[1],
      key: pathname,
      fresh: file === "" || file === "index.html" || file === "js/PreConfig.js" || file === DRAWIO_OFFLINE_LIST,
    };
  },
};
let offlineEnabled, offlineUser, staticCache, drawioCleaned;
// The cache files loaded online go to: the build of the stored copy.
async function currentStaticCache() {
  if (staticCache === undefined) {
    const build = (await offlineMarker())?.app?.build;
    staticCache = build ? offlineAssets.staticCacheName(build) : LEGACY_STATIC_CACHE;
  }
  return staticCache;
}
async function offlineReady() {
  if (offlineEnabled === undefined) {
    const marker = await offlineMarker();
    offlineUser = marker?.user;
    offlineEnabled = !!marker;
  }
  return offlineEnabled;
}
// Pages post this after switching offline use on or off.
self.addEventListener("message", (event) => {
  if (event.data?.type === "flowplan-offline") {
    offlineEnabled = undefined;
    staticCache = undefined;
  }
  // A page listens for "flowplan-answered" (components/use-workspace-signals.ts).
  if (event.data?.type === "flowplan-start" && opened.has(event.source?.id)) {
    opened.set(event.source.id, true);
    if (!unanswered) tellOpened();
  }
});
function offlineKind(request, url) {
  if (request.method !== "GET" || url.origin !== self.location.origin)
    return null;
  // Refreshes of the copy (components/offline.ts) store answers themselves.
  if (request.headers.get("x-flowplan-offline") === "1") return null;
  // draw.io's page (the editor's frame, a navigation) and files.
  if (drawioOffline.drawioRequest(url.pathname)) return "drawio";
  if (request.mode === "navigate") return url.pathname === "/" ? "data" : null;
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/i18n/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/fonts.css" ||
    url.pathname.startsWith("/fonts/")
  )
    return "static";
  // Windows of a large database and its CSV export (lib/row-window.ts):
  // never kept – each window and query would be an entry of its own.
  if (/^\/api\/pages\/[^/]+\/rows$/.test(url.pathname)) return null;
  // A folder as a ZIP (#1660): never kept, and read only as fast as it is saved.
  if (/^\/api\/pages\/[^/]+\/zip$/.test(url.pathname)) return null;
  // The versions of a file and their contents (#1659): never kept.
  if (/^\/api\/files\/[^/]+\/versions/.test(url.pathname) || (url.pathname.startsWith("/api/files/") && url.searchParams.has("fileVersion"))) return null;
  if (
    url.pathname === "/api/bootstrap" ||
    url.pathname.startsWith("/api/pages/") ||
    url.pathname.startsWith("/api/files/")
  )
    return "data";
  return null;
}
// The sign-in page (session expired) must not replace the stored app.
const SIGNED_OUT = "data-signed-out=\"\"";
async function signedOut(request, response) {
  if (request.mode !== "navigate") return false;
  return (await response.clone().text()).includes(SIGNED_OUT);
}
// Whether the last page of the server was the sign-in page: who comes after
// it may be somebody else than the person the copy belongs to.
const SIGNED_OUT_NOTE = "/__flowplan-signed-out";
async function noteSignedOut(out) {
  try {
    const settings = await caches.open(SETTINGS_CACHE);
    if (out) await settings.put(SIGNED_OUT_NOTE, new Response("1"));
    else await settings.delete(SIGNED_OUT_NOTE);
  } catch {}
}
const wasSignedOut = async () => !!(await (await caches.open(SETTINGS_CACHE)).match(SIGNED_OUT_NOTE));
// The app's files a stored page loads (its scripts, style sheets and
// preloads), as the refresh finds them (components/offline.ts).
function pageAssets(html) {
  return [...new Set([...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&")))];
}
// A stored page is shown only with every file it loads (#61): one of an
// older build whose files are gone would be a white page without styles.
async function pageComplete(response) {
  for (const path of pageAssets(await response.clone().text())) if (!(await caches.match(path))) return false;
  return true;
}
// An error page that did not come from Flowplan: every answer of Flowplan
// carries its build (lib/stale-copy.ts BUILD_HEADER).
function fromProxy(response) {
  return !response.ok && !response.headers.get("X-Flowplan-Build");
}
// Keeps a copy of an answer. A copy the browser refuses (Cache.put fails
// with a network error or a full quota, seen in the desktop app with a large
// PDF) is skipped: the answer itself still goes to the page. `own`: the answer
// is for the copy alone. `user`: whose copy it was when the page asked.
// Signing out takes the marker away first, then the copy
// (components/offline.ts disableOffline): an answer that was still on its way
// made the copy anew and stayed on the device. So the marker is read again
// once it is written.
async function store(cacheName, key, response, user, own = false) {
  try {
    await (await caches.open(cacheName)).put(key, own ? response : response.clone());
    if (cacheName !== DATA_CACHE) return;
    const marker = await offlineMarker();
    if (!marker) await caches.delete(DATA_CACHE);
    else if (marker.user !== user) await (await caches.open(DATA_CACHE)).delete(key);
  } catch {
    // Not kept; the network answer is used as it is.
  }
}
/* A device that has a connection but gets no answer (a home server without the
   VPN, one bar of reception): a request may hang for a minute and more. The
   app's page waits this long for the server, then opens from the copy. From
   there on the copy also answers what this page asks for, until the server
   answers anything: each request still goes out as well. Only a start sets
   this. While someone works, in another tab too, a slow answer is waited for:
   the copy would show the state from before their own change. */
const START_LIMIT = 4000;
let unanswered = false;
// The pages opened from the copy (client ids) until they are told that the
// server answers; true: the page listens.
const opened = new Map();
function tellOpened() {
  for (const [id, listens] of opened) {
    if (!listens) continue;
    opened.delete(id);
    void self.clients.get(id).then((page) => page?.postMessage({ type: "flowplan-answered" }), () => undefined);
  }
}
// Flowplan has answered, or something that is no proxy's error page.
function answered(response) {
  if (fromProxy(response)) return;
  unanswered = false;
  tellOpened();
}
// Files may come from the browser's own cache: those say nothing about the
// server.
const fromServer = (key) => key === "/" || key.startsWith("/api/bootstrap") || key.startsWith("/api/pages/");
// A small version of a picture (?small=480) that is not in the copy: the
// picture itself may be. Mirrors lib/offline-kind.ts (tests/offline-app.test.ts).
const SMALL_PICTURE = /^(\/api\/files\/[0-9a-f-]{36})\?small=\d+$/i;
function wholePictureKey(key) {
  return SMALL_PICTURE.exec(key)?.[1] ?? null;
}
// Where the copy may hold an answer to this address, the best one first.
function copyKeys(key) {
  const whole = wholePictureKey(key);
  return appRows(key)?.lookups || (whole ? [key, whole] : [key]);
}
// The stored answer to a request; a page only with every file it loads.
async function storedAnswer(request, cacheName, key, anyCache) {
  for (const lookup of copyKeys(key)) {
    const cached = anyCache ? await caches.match(lookup) : await (await caches.open(cacheName)).match(lookup);
    if (cached && (request.mode !== "navigate" || (await pageComplete(cached)))) return cached;
  }
  return undefined;
}
async function copyWhileUnanswered(event, cacheName, key, anyCache) {
  const { request } = event;
  const start = request.mode === "navigate";
  const network = networkFirst(request, cacheName, key, anyCache, (work) => event.waitUntil(work));
  // The app's files are the same for every tab. A browser that does not name
  // the page a start opens (resultingClientId): the copy is for all tabs.
  const mine = anyCache || !opened.size || opened.has(event.clientId);
  if (!start && !(unanswered && mine)) return network;
  let done = false;
  const settled = network.then(
    () => (done = true),
    () => (done = true),
  );
  if (start) {
    let timer;
    await Promise.race([settled, new Promise((resolve) => (timer = setTimeout(resolve, START_LIMIT)))]);
    clearTimeout(timer);
  }
  const cached = done ? undefined : await storedAnswer(request, cacheName, key, anyCache);
  if (!cached || (start && (await wasSignedOut())) || done) return network;
  if (start) {
    unanswered = true;
    if (event.resultingClientId) opened.set(event.resultingClientId, false);
  }
  // The answer renews the copy, however late it comes; nobody reads it.
  event.waitUntil(network.then((response) => response.body?.cancel()).catch(() => undefined));
  return cached;
}
// Network first; the stored copy is used only when the network fails. The
// app's files are looked up in every build's cache: unchanged files keep
// their names across releases.
const LARGE_FILE = 2 * 1024 * 1024;
async function networkFirst(request, cacheName, key, anyCache = false, later = null) {
  const user = offlineUser;
  try {
    const response = await fetch(request);
    if (fromServer(key)) answered(response);
    // A file of an older build the server no longer has (#61): the stored
    // page that asks for it gets it from the copy instead of a 404.
    if (!response.ok && anyCache) {
      const cached = await caches.match(key);
      if (cached) return cached;
    }
    // The app's page answered by a proxy instead of Flowplan (#284): while
    // the server restarts, Traefik and others say "404 page not found" or
    // 502/503 – the stored app is better than that page. Flowplan's own
    // answers name their build (X-Flowplan-Build, proxy.ts).
    if (request.mode === "navigate" && fromProxy(response)) {
      const cached = await (await caches.open(cacheName)).match(key);
      if (cached && (await pageComplete(cached))) return cached;
    }
    // Protected pages (#950): never in the offline copy, not even while
    // unlocked – a copy kept earlier goes.
    if (response.headers.get("X-Flowplan-No-Copy") === "1") {
      try {
        const copy = await caches.open(cacheName);
        for (const kept of copyKeys(key)) await copy.delete(kept);
      } catch {}
      return response;
    }
    const rows = appRows(key);
    const keptAs = rows ? rows.keep(response.headers.get("X-Flowplan-Rows")) : key;
    // A piece of a file (206) is no copy of it.
    if (response.ok && response.status !== 206 && response.type === "basic" && keptAs) {
      const out = await signedOut(request, response);
      if (request.mode === "navigate") await noteSignedOut(out);
      if (!out) {
        // A large file goes to the page while it is being kept: a PDF shows
        // its first page then, and takes no more of this answer.
        if (later && key.startsWith("/api/files/") && Number(response.headers.get("content-length")) >= LARGE_FILE) {
          later(store(cacheName, keptAs, response.clone(), user, true));
          // Said to the page's own code: it need not load the rest as well.
          if (request.destination === "") {
            const headers = new Headers(response.headers);
            headers.set("X-Flowplan-Kept", "1");
            return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
          }
        } else await store(cacheName, keptAs, response, user);
      }
    }
    return response;
  } catch (error) {
    const cached = await storedAnswer(request, cacheName, key, anyCache);
    if (cached) return cached;
    throw error;
  }
}
// The app asks for pages with `?rows=…` (lib/row-delta.ts): a page that is
// no database answers as without it (no X-Flowplan-Rows) and is kept under
// its plain address; a database's answer with every record (X-Flowplan-Rows:
// all) is kept as `?rows=slim`; deltas and windows are not kept. Offline,
// the page's kept answer serves – the full one of the offline copy first.
// Mirrors appRowsKeys in lib/offline-kind.ts (tests/offline-app.test.ts).
function appRows(key) {
  const [path, search = ""] = key.split("?");
  if (!PAGE_EXACT.test(path) || !new URLSearchParams(search).has("rows")) return null;
  return {
    keep: (rowsHeader) => (!rowsHeader ? path : rowsHeader === "all" ? `${path}?rows=slim` : null),
    lookups: [path, `${path}?rows=slim`],
  };
}
// draw.io's files (#454): those of one version never change – from the
// cache first; its page and settings from the network first. Only
// answers of the shipped copy itself (X-Flowplan-Drawio) are kept.
async function drawioFile(request, url) {
  const { version, key, fresh } = drawioOffline.drawioRequest(url.pathname);
  const cacheName = drawioOffline.drawioCacheName(version);
  if (!fresh) {
    const cached = await caches.match(key, { cacheName });
    if (cached) return cached;
  }
  let response;
  try {
    response = await fetch(request);
  } catch (error) {
    const cached = await caches.match(key, { cacheName });
    if (cached) return cached;
    throw error;
  }
  if (response.ok && response.type === "basic" && response.headers.get("X-Flowplan-Drawio") === version) {
    await store(cacheName, key, response);
    if (drawioCleaned !== version) {
      drawioCleaned = version;
      for (const stale of drawioOffline.staleDrawioCaches(await caches.keys(), version)) await caches.delete(stale);
    }
  }
  return response;
}
// `v` in a file's address (components/file-live-names.ts) only makes an open
// page load a new version (#1659): the copy is kept under the plain address.
// So does `content` (lib/file-pieces.ts) say which content a piece is of: the
// copy answers with the whole file, and that names its own.
function fileKey(url) {
  if (!url.pathname.startsWith("/api/files/") || !(url.searchParams.has("v") || url.searchParams.has("content"))) return url.pathname + url.search;
  const search = url.search.slice(1).split("&").filter((part) => !/^(v|content)=/.test(part)).join("&");
  return url.pathname + (search ? `?${search}` : "");
}
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  const kind = offlineKind(event.request, url);
  // What the page writes: once it is answered, the page reads what the server
  // has now. An upload passes the worker by (its progress is not reported
  // through one) and ends the use of the copy right away.
  if (unanswered && url.origin === self.location.origin && event.request.method !== "GET" && event.request.mode !== "navigate") {
    if (!/^application\/json\b/.test(event.request.headers.get("content-type") || "")) unanswered = false;
    else
      event.respondWith(
        fetch(event.request).then((response) => {
          answered(response);
          return response;
        }),
      );
    return;
  }
  if (!kind || offlineEnabled === false) return;
  event.respondWith(
    (async () => {
      if (!(await offlineReady())) return fetch(event.request);
      if (kind === "drawio") return drawioFile(event.request, url);
      return copyWhileUnanswered(
        event,
        kind === "static" ? await currentStaticCache() : DATA_CACHE,
        event.request.mode === "navigate" ? "/" : fileKey(url),
        kind === "static",
      );
    })(),
  );
});
function notificationTarget(value) {
  if (typeof value !== "string" || !value.startsWith("/#")) return "/#inbox";
  // The test notification (lib/push-test.ts) opens the push settings.
  if (value === "/#inbox" || value === "/#settings/notifications/push") return value;
  const params = new URLSearchParams(value.slice(2));
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (
    ![...params.keys()].every((key) =>
      ["page", "row", "thread"].includes(key),
    ) ||
    !uuid.test(params.get("page") || "") ||
    ["page", "row", "thread"].some(
      (key) =>
        params.getAll(key).length > 1 ||
        (params.has(key) && !uuid.test(params.get(key))),
    )
  )
    return "/#inbox";
  return `/#${params}`;
}

/* Periodic Background Sync (installed apps in Chromium browsers): the same
   refresh as components/offline.ts while no window is open, through the
   same endpoints. Only changed pages and records are fetched again; pages
   gone or no longer readable are dropped with their records and files.
   Records never opened are added only while the app is open – also those
   of items kept offline (#417), so their order and the budget are kept by
   the window's refresh alone (components/offline.ts). */
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PAGE_KEY = new RegExp(`^/api/pages/(${UUID})(?:[/?]|$)`, "i");
const PAGE_EXACT = new RegExp(`^/api/pages/(${UUID})$`, "i");
const ROW_KEY = new RegExp(`^/api/pages/(${UUID})/rows/(${UUID})(?:[/?]|$)`, "i");
const ROW_EXACT = new RegExp(`^/api/pages/(${UUID})/rows/(${UUID})$`, "i");
const FILE_KEY = new RegExp(`^/api/files/(${UUID})(?:[/?]|$)`, "i");
const FILE_REF = new RegExp(`/api/files/(${UUID})`, "gi");
// Flashcard decks studied in the last 14 days, whole (lib/offline-plan.ts planStudy).
const STUDY_KEY = new RegExp(`^/api/pages/(${UUID})/study\\?offline=1$`, "i");
// Mirrors lib/offline-plan.ts (tests/offline-plan.test.ts compares them).
const APP_FILES = "/api/offline/assets";
const offlinePlan = {
  withFailed(changes, failed) {
    const changed = new Set(changes.changed);
    const rows = { ...changes.rows };
    const files = new Set(changes.files ?? []);
    for (const { url } of failed) {
      const page = PAGE_EXACT.exec(url);
      const row = ROW_EXACT.exec(url);
      const file = FILE_KEY.exec(url);
      if (page) changed.add(page[1]);
      else if (row) rows[row[1]] = [...new Set([...(rows[row[1]] || []), row[2]])];
      else if (file) files.add(file[1]);
    }
    return { ...changes, changed: [...changed], rows, files: [...files] };
  },
  recoveredRows(changedRows, rows, before, now) {
    const still = new Set(now.map((item) => item.url.toLowerCase()));
    const result = { ...changedRows };
    for (const { url } of before) {
      const page = PAGE_EXACT.exec(url)?.[1];
      if (page && rows[page] && !still.has(url.toLowerCase())) result[page] = rows[page];
    }
    return result;
  },
  countsAsUpdate({ pages, others, failed }) {
    if (pages > 0 && failed.filter((item) => PAGE_EXACT.test(item.url)).length >= pages) return false;
    const missed = failed.filter((item) => item.reason !== "size" && !(item.reason === "server" && FILE_KEY.test(item.url)));
    return missed.length <= Math.max(3, Math.floor((pages + others) / 10));
  },
  fileRefs(text) {
    return [...new Set([...text.matchAll(FILE_REF)].map((m) => m[1].toLowerCase()))];
  },
  planPages({ keys, readable, changed, full }) {
    const allowed = new Set(readable.map((id) => id.toLowerCase()));
    const touched = new Set(changed.map((id) => id.toLowerCase()));
    const stored = new Set();
    const drop = [];
    for (const key of keys) {
      const page = PAGE_KEY.exec(key)?.[1]?.toLowerCase();
      if (!page) continue;
      if (!allowed.has(page)) drop.push(key);
      else if (PAGE_EXACT.test(key)) stored.add(page);
    }
    const fetch = readable
      .filter((id) => full || !stored.has(id.toLowerCase()) || touched.has(id.toLowerCase()))
      .map((id) => `/api/pages/${id}`);
    return { fetch, drop };
  },
  planRecords({ keys, rows, changedRows, full, includeRecords, kept = [] }) {
    const keep = new Set(kept.map((id) => id.toLowerCase()));
    const drop = [];
    const stored = new Set();
    for (const key of keys) {
      const match = ROW_KEY.exec(key);
      if (!match) continue;
      const [page, row] = [match[1].toLowerCase(), match[2].toLowerCase()];
      const visible = rows[page];
      if (!visible) continue;
      if (!visible.some((id) => id.toLowerCase() === row)) drop.push(key);
      else if (ROW_EXACT.test(key)) stored.add(`${page}/${row}`);
    }
    const refresh = [];
    const first = [];
    const add = [];
    for (const [page, list] of Object.entries(rows)) {
      const changed = new Set((changedRows[page] || []).map((id) => id.toLowerCase()));
      const isKept = keep.has(page.toLowerCase());
      for (const row of list) {
        const has = stored.has(`${page.toLowerCase()}/${row.toLowerCase()}`);
        if (has && (full || changed.has(row.toLowerCase()))) refresh.push(`/api/pages/${page}/rows/${row}`);
        else if (!has && isKept) first.push(`/api/pages/${page}/rows/${row}`);
        else if (!has && includeRecords) add.push(`/api/pages/${page}/rows/${row}`);
      }
    }
    return { refresh, add: [...first, ...add], drop };
  },
  planFiles({ keys, referenced, includeRecords, cards = [], kept = [] }) {
    const keep = new Set(kept.map((id) => id.toLowerCase()));
    const wanted = new Set([...kept, ...referenced, ...cards].map((id) => id.toLowerCase()));
    const always = new Set([...cards, ...kept].map((id) => id.toLowerCase()));
    const stored = new Set();
    const drop = [];
    for (const key of keys) {
      const file = FILE_KEY.exec(key)?.[1]?.toLowerCase();
      if (!file) continue;
      if (!wanted.has(file)) drop.push(key);
      // A small version of a picture seen in a list is not the picture.
      else if (!wholePictureKey(key)) stored.add(file);
    }
    const missing = [...wanted].filter((id) => !stored.has(id) && (includeRecords || always.has(id)));
    const add = [...missing.filter((id) => keep.has(id)), ...missing.filter((id) => !keep.has(id))].map((id) => `/api/files/${id}`);
    return { add, drop };
  },
  planReplaced({ keys, replaced }) {
    const changed = new Set(replaced.map((id) => id.toLowerCase()));
    const refresh = [];
    const drop = [];
    for (const key of keys) {
      const file = FILE_KEY.exec(key)?.[1]?.toLowerCase();
      if (!file || !changed.has(file)) continue;
      if (key.toLowerCase() === `/api/files/${file}`) refresh.push(key);
      else drop.push(key);
    }
    return { refresh, drop };
  },
  planStudy({ keys, decks }) {
    const wanted = new Set(decks.map((id) => id.toLowerCase()));
    const drop = keys.filter((key) => {
      const deck = STUDY_KEY.exec(key)?.[1]?.toLowerCase();
      return !!deck && !wanted.has(deck);
    });
    return { fetch: decks.map((id) => `/api/pages/${id}/study?offline=1`), drop };
  },
};
async function offlineMarker() {
  const marker = await (await caches.open(SETTINGS_CACHE)).match(OFFLINE_MARKER);
  try {
    return marker ? await marker.json() : null;
  } catch {
    return null;
  }
}
const cacheKey = (request) => {
  const url = new URL(request.url);
  return url.pathname + url.search;
};
// JSON from a valid session only: a 401 or a sign-in page ends the run.
async function offlineJson(url) {
  const response = await fetch(url, { cache: "no-store", credentials: "same-origin", headers: { "x-flowplan-offline": "1" } });
  if (response.status === 401) throw new Error("signed-out");
  if (!response.ok) return { response, text: null };
  if (!(response.headers.get("content-type") || "").includes("application/json")) throw new Error("signed-out");
  return { response, text: await response.text() };
}
// Every file of the build in its cache (components/offline.ts storeApp).
async function storeApp(assets, shell, owner) {
  const name = offlineAssets.staticCacheName(assets.build);
  const cache = await caches.open(name);
  const missing = offlineAssets.missingAssets(assets.files, (await cache.keys()).map(cacheKey));
  const app = {
    build: assets.build,
    version: assets.version,
    stored: assets.files.length - missing.length,
    total: assets.files.length,
    bytes: assets.bytes,
    complete: false,
    shell,
  };
  const others = (await caches.keys()).filter((n) => offlineAssets.isStaticCache(n) && n !== name);
  // Unchanged files of an older build, also under its own deployment id
  // (?dpl=…, the only query of the app's files): found by the name.
  const reused = async (path) => {
    for (const other of others) {
      const hit = await (await caches.open(other)).match(path, { ignoreSearch: true });
      if (hit) return hit;
    }
    return null;
  };
  let needed = 0;
  for (const file of missing) if (!(await reused(file.path))) needed += file.size;
  const estimate = await self.navigator.storage?.estimate?.().catch(() => null);
  if (!offlineAssets.fitsQuota(needed, estimate)) return { ...app, space: true };
  const list = missing.map((file) => file.path);
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let path = list.shift(); path; path = list.shift()) {
      try {
        if (!(await owner())) return;
        const old = await reused(path);
        if (old) await cache.put(path, old);
        else {
          const response = await fetch(path, { credentials: "same-origin" });
          if (!response.ok) throw new Error(String(response.status));
          await cache.put(path, response);
        }
        app.stored++;
      } catch {}
    }
  }));
  app.complete = app.stored >= app.total;
  if (app.complete && shell)
    for (const stale of offlineAssets.staleStaticCaches(await caches.keys(), assets.build)) await caches.delete(stale);
  staticCache = undefined;
  return app;
}
async function backgroundRefresh() {
  const marker = await offlineMarker();
  if (!marker?.user || !marker.workspace) return;
  const owner = async () => (await offlineMarker())?.user === marker.user;
  const boot = await offlineJson(`/api/bootstrap?workspace=${marker.workspace}`);
  if (!boot.text || JSON.parse(boot.text).user?.id !== marker.user) return;
  const since = marker.cursor ? `&since=${encodeURIComponent(marker.cursor)}` : "";
  const answer = await offlineJson(`/api/offline/changes?workspace=${marker.workspace}${since}`);
  if (!answer.text) return;
  // What the last run could not store counts as changed (#1741).
  const before = marker.failed || [];
  const changes = offlinePlan.withFailed(JSON.parse(answer.text), before);
  const data = await caches.open(DATA_CACHE);
  if (!(await owner())) return;
  await data.put(`/api/bootstrap?workspace=${marker.workspace}`, new Response(boot.text, { headers: boot.response.headers }));
  const missed = new Map();
  const miss = (url, reason, status) => missed.set(url, { url, reason, ...(status ? { status } : {}) });
  const missedBy = (url, error) => miss(url, error?.name === "QuotaExceededError" ? "storage" : "failed");
  const fetchInto = async (url) => {
    try {
      const result = await offlineJson(url);
      // Protected pages (#950): never in the offline copy.
      if (result.text !== null && result.response.headers.get("X-Flowplan-No-Copy") === "1") await data.delete(url);
      else if (result.text !== null) {
        if (await owner()) await data.put(url, new Response(result.text, { headers: result.response.headers }));
      } else if ([403, 404, 410, 423].includes(result.response.status)) await data.delete(url);
      else miss(url, "server", result.response.status);
    } catch (error) {
      if (error.message === "signed-out") throw error;
      missedBy(url, error);
    }
  };
  const queue = async (urls) => {
    const list = [...urls];
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let url = list.shift(); url; url = list.shift()) await fetchInto(url);
    }));
  };
  // The app's files of the running build; a new release stores the app's
  // page again with them.
  const assets = await offlineJson("/api/offline/assets").then(
    (result) => (result.text ? JSON.parse(result.text) : null),
    (error) => {
      if (error.message === "signed-out") throw error;
      return null;
    },
  );
  if (!assets) miss(APP_FILES, "failed");
  const newBuild = !!assets?.files?.length && (marker.app?.build !== assets.build || !marker.app?.shell);
  let keys = (await data.keys()).map(cacheKey);
  const pages = offlinePlan.planPages({ keys, readable: changes.pages, changed: changes.changed, full: changes.full });
  for (const key of pages.drop) await data.delete(key);
  await queue(pages.fetch);
  // The app itself carries the page tree.
  let shell = false;
  if (newBuild || pages.fetch.length || pages.drop.length || before.some((item) => item.url === "/")) {
    const response = await fetch("/", { cache: "no-store", credentials: "same-origin", headers: { "x-flowplan-offline": "1" } }).catch(() => null);
    const html = response?.ok ? await response.text() : "";
    if (html.includes(SIGNED_OUT)) throw new Error("signed-out");
    if (html && (await owner())) {
      // With the scripts and styles it needs (a new version of the app).
      const statics = await caches.open(assets ? offlineAssets.staticCacheName(assets.build) : LEGACY_STATIC_CACHE);
      const found = [...new Set([...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&")))];
      for (const asset of found) if (!(await statics.match(asset))) await statics.add(asset).catch(() => undefined);
      await data.put("/", new Response(html, { headers: response.headers }));
      shell = true;
    } else if (!html) miss("/", response ? "server" : "failed", response?.status);
  }
  const app = assets?.files?.length
    ? await storeApp(assets, shell || (marker.app?.build === assets.build && !!marker.app?.shell), owner)
    : marker.app;
  if (app && !app.complete && !app.space) miss(APP_FILES, "failed");
  keys = (await data.keys()).map(cacheKey);
  const rows = {};
  for (const key of keys.filter((k) => PAGE_EXACT.test(k))) {
    try {
      const value = await (await data.match(key)).json();
      rows[key.slice("/api/pages/".length)] = Array.isArray(value?.rows) ? value.rows.map((r) => String(r?.id || "")).filter(Boolean) : [];
    } catch {}
  }
  const records = offlinePlan.planRecords({ keys, rows, changedRows: offlinePlan.recoveredRows(changes.rows, rows, before, [...missed.values()]), full: changes.full, includeRecords: false });
  for (const key of records.drop) await data.delete(key);
  await queue(records.refresh);
  if (Array.isArray(changes.study)) {
    keys = (await data.keys()).map(cacheKey);
    const study = offlinePlan.planStudy({ keys, decks: changes.study });
    for (const key of study.drop) await data.delete(key);
    await queue(study.fetch);
  }
  keys = (await data.keys()).map(cacheKey);
  const referenced = new Set();
  for (const key of keys) {
    if (!key.startsWith("/api/pages/") && !key.startsWith("/api/bootstrap")) continue;
    for (const ref of offlinePlan.fileRefs((await (await data.match(key))?.text()) || "")) referenced.add(ref);
  }
  for (const key of offlinePlan.planFiles({ keys, referenced: [...referenced], includeRecords: false }).drop) await data.delete(key);
  // Files with a new version (#1659): the stored ones again, bytes and all.
  if (Array.isArray(changes.files)) {
    keys = (await data.keys()).map(cacheKey);
    const files = offlinePlan.planReplaced({ keys, replaced: changes.files });
    for (const key of files.drop) await data.delete(key);
    for (const key of files.refresh)
      try {
        const response = await fetch(key, { cache: "no-store", credentials: "same-origin", headers: { "x-flowplan-offline": "1" } });
        if (response.ok && response.headers.get("X-Flowplan-No-Copy") !== "1") {
          const body = await response.blob();
          if (await owner()) await data.put(key, new Response(body, { headers: response.headers }));
        } else if (response.ok || [403, 404, 410, 423].includes(response.status)) await data.delete(key);
        else miss(key, "server", response.status);
      } catch (error) {
        missedBy(key, error);
      }
  }
  const current = await offlineMarker();
  if (current?.user !== marker.user) {
    await caches.delete(DATA_CACHE);
    return;
  }
  let bytes = 0;
  for (const request of await data.keys()) {
    const response = await data.match(request);
    bytes += Number(response.headers.get("content-length")) || (await response.blob()).size;
  }
  const failed = [...missed.values()];
  const others = records.refresh.length + (changes.study?.length || 0) + (changes.files?.length || 0);
  const next = {
    ...current,
    pages: (await data.keys()).map(cacheKey).filter((k) => PAGE_EXACT.test(k)).length,
    bytes,
    ...(app ? { app } : {}),
    // As in components/offline.ts: the position always moves on, the date
    // only when the copy is up to date but for a few items.
    cursor: changes.now,
    failed: failed.length ? failed : undefined,
    ...(offlinePlan.countsAsUpdate({ pages: changes.pages.length, others, failed }) ? { lastRefresh: Date.now() } : {}),
  };
  // Counting took a moment: signed out meanwhile, nothing says "on" again.
  if (!(await owner())) return;
  await (await caches.open(SETTINGS_CACHE)).put(OFFLINE_MARKER, new Response(JSON.stringify(next)));
}
self.addEventListener("periodicsync", (event) => {
  if (event.tag !== "flowplan-offline") return;
  event.waitUntil(
    (async () => {
      // An open window refreshes itself (records and files included).
      const windows = await self.clients.matchAll({ type: "window" });
      const visible = windows.filter((client) => client.visibilityState === "visible");
      if (visible.length) {
        visible[0].postMessage({ type: "flowplan-offline-refresh" });
        return;
      }
      const run = () => backgroundRefresh().catch(() => undefined);
      if (self.navigator.locks)
        await self.navigator.locks.request("flowplan-offline-refresh", { ifAvailable: true }, (lock) => (lock ? run() : undefined));
      else await run();
    })(),
  );
});
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      await offlineReady();
    })(),
  ),
);
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data?.json() || {};
  } catch {}
  event.waitUntil(
    self.registration.showNotification("Flowplan", {
      body:
        typeof payload.body === "string"
          ? payload.body.slice(0, 300)
          : "Eine neue Benachrichtigung wartet im Posteingang.",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: typeof payload.tag === "string" ? payload.tag : "flowplan-inbox",
      data: { url: notificationTarget(payload.url) },
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const url = new URL(
        notificationTarget(event.notification.data?.url),
        self.location.origin,
      ).href;
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin) {
          await client.navigate(url);
          await client.focus();
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});

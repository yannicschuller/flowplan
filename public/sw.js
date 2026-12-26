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
   that version, older versions removed once a newer one is stored. */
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
let offlineEnabled, staticCache, drawioCleaned;
// The cache files loaded online go to: the build of the stored copy.
async function currentStaticCache() {
  if (staticCache === undefined) {
    const build = (await offlineMarker())?.app?.build;
    staticCache = build ? offlineAssets.staticCacheName(build) : LEGACY_STATIC_CACHE;
  }
  return staticCache;
}
async function offlineReady() {
  if (offlineEnabled === undefined)
    offlineEnabled = !!(await (await caches.open(SETTINGS_CACHE)).match(
      OFFLINE_MARKER,
    ));
  return offlineEnabled;
}
// Pages post this after switching offline use on or off.
self.addEventListener("message", (event) => {
  if (event.data?.type === "flowplan-build-ready") {
    staticCache = undefined;
    event.waitUntil(retireBuilds(event.data.build, event.source?.id));
  }
  if (event.data?.type === "flowplan-offline") {
    offlineEnabled = undefined;
    staticCache = undefined;
  }
});
// A second tab may still lazy-load code from its original build.
async function retireBuilds(build, sourceId) {
  const windows = await self.clients?.matchAll({ type: "window", includeUncontrolled: true });
  if (windows?.some((client) => client.id !== sourceId)) return;
  const app = (await offlineMarker())?.app;
  if (!app?.complete || !app.shell || app.build !== build) return;
  for (const stale of offlineAssets.staleStaticCaches(await caches.keys(), build)) await caches.delete(stale);
}
function workspaceSection(pathname) {
  if (/^\/w\/(?:home|inbox|tasks|graph|trash|media|tags|study|library|calendars|chat|meetings|search|new|capture|(?:admin|settings)(?:\/[a-z0-9-]{1,64}){0,3})$/.test(pathname)) return true
  if (!pathname.startsWith("/w/")) return false
  const [section, ...ids] = pathname.slice(3).split("/")
  const depth = section === "library" ? 3 : section === "chat" ? 2 : /^(?:tags|collection|space|meetings?)$/.test(section) ? 1 : 0
  return ids.length > 0 && ids.length <= depth && ids.every(id => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id))
}
// Mirrors workspaceFragment and parsePageLocation for links that must
// work before any client JavaScript has loaded.
function workspaceNavigation(path, search) {
  if (path === "/") return true;
  if (!search && workspaceSection(path)) return true;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!path.startsWith("/w/page/") || !uuid.test(path.slice(8))) return false;
  if (!search) return true;
  const params = new URLSearchParams(search);
  for (const [key, value] of params) {
    if (params.getAll(key).length !== 1) return false;
    if (key === "row" || key === "thread") {
      if (!uuid.test(value)) return false;
    } else if (["item", "block", "view"].includes(key)) {
      if (!/^[\w-]{1,64}$/.test(value)) return false;
    } else if (!["full", "study", "edit", "properties"].includes(key) || value !== "1") return false;
  }
  if (params.has("edit") || params.has("properties")) return params.size === 1;
  if (params.has("full") && !params.has("row")) return false;
  if (params.has("study") && !params.has("view")) return false;
  return !(params.has("row") && params.has("view"));
}
function offlineKind(request, url) {
  if (request.method !== "GET" || url.origin !== self.location.origin)
    return null;
  // Refreshes of the copy (components/offline.ts) store answers themselves.
  if (request.headers.get("x-flowplan-offline") === "1") return null;
  // draw.io's page (the editor's frame, a navigation) and files.
  if (drawioOffline.drawioRequest(url.pathname)) return "drawio";
  if (request.mode === "navigate") return workspaceNavigation(url.pathname, url.search) ? "data" : null;
  if (
    url.pathname.startsWith("/assets/") ||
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
// The app's files a stored page loads (its scripts, style sheets and
// preloads), as the refresh finds them (components/offline.ts).
function pageAssets(html) {
  return [...new Set([...html.matchAll(/(?:src|href)="(\/(?:assets|_next\/static)\/[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&")))];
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
  // Navigation redirects reach the worker as opaqueredirect (status 0,
  // no headers). Pass them through so the browser follows the redirect.
  return response.status >= 400 && !response.headers.get("X-Flowplan-Build");
}
// Keeps a copy of an answer. A copy the browser refuses (Cache.put fails
// with a network error or a full quota, seen in the desktop app with a large
// PDF) is skipped: the answer itself still goes to the page.
async function store(cacheName, key, response) {
  try {
    await (await caches.open(cacheName)).put(key, response.clone());
  } catch {
    // Not kept; the network answer is used as it is.
  }
}
// Network first; the stored copy is used only when the network fails. The
// app's files are looked up in every build's cache: unchanged files keep
// their names across releases.
async function networkFirst(request, cacheName, key, anyCache = false) {
  try {
    const response = await fetch(request);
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
    // Only an authenticated refresh may replace the shared root shell,
    // after every file of that build has been stored. A live page or a
    // login redirect must never overwrite it.
    if (request.mode === "navigate") return response;
    // Protected pages (#950): never in the offline copy, not even while
    // unlocked – a copy kept earlier goes.
    if (response.headers.get("X-Flowplan-No-Copy") === "1") {
      try {
        await (await caches.open(cacheName)).delete(key);
      } catch {}
      return response;
    }
    const rows = appRows(key);
    const keptAs = rows ? rows.keep(response.headers.get("X-Flowplan-Rows")) : key;
    if (response.ok && response.type === "basic" && keptAs) await store(cacheName, keptAs, response);
    return response;
  } catch (error) {
    const rows = appRows(key);
    for (const lookup of rows ? rows.lookups : [key]) {
      const cached = anyCache ? await caches.match(lookup) : await (await caches.open(cacheName)).match(lookup);
      if (cached && (request.mode !== "navigate" || (await pageComplete(cached)))) return cached;
    }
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
function fileKey(url) {
  if (!url.pathname.startsWith("/api/files/") || !url.searchParams.has("v")) return url.pathname + url.search;
  const search = url.search.slice(1).split("&").filter((part) => !part.startsWith("v=")).join("&");
  return url.pathname + (search ? `?${search}` : "");
}
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  const kind = offlineKind(event.request, url);
  if (!kind || offlineEnabled === false) return;
  event.respondWith(
    (async () => {
      if (!(await offlineReady())) return fetch(event.request);
      if (kind === "drawio") return drawioFile(event.request, url);
      return networkFirst(
        event.request,
        kind === "static" ? await currentStaticCache() : DATA_CACHE,
        event.request.mode === "navigate" ? "/" : fileKey(url),
        kind === "static",
      );
    })(),
  );
});
function notificationTarget(value) {
  if (typeof value === "string" && value.startsWith("/w/")) {
    const query = value.indexOf("?");
    const path = query < 0 ? value : value.slice(0, query);
    const search = query < 0 ? "" : value.slice(query);
    return workspaceNavigation(path, search) ? value : "/#inbox";
  }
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
      else stored.add(file);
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
    if (!path.startsWith("/assets/") && !path.startsWith("/_next/static/")) return null;
    for (const other of others) {
      const hit = await (await caches.open(other)).match(path, { ignoreSearch: true });
      if (hit) return hit;
    }
    return null;
  };
  let needed = 0;
  for (const file of missing) if (!(await reused(file.path))) needed += file.size;
  const [storage] = await Promise.allSettled([self.navigator.storage?.estimate?.()]);
  const estimate = storage.status === "fulfilled" ? storage.value : null;
  if (!offlineAssets.fitsQuota(needed, estimate)) return { ...app, space: true };
  const list = [...missing];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let file = list.shift(); file; file = list.shift()) {
      const { path, size } = file;
      try {
        if (!(await owner())) return;
        const old = await reused(path);
        if (old) await cache.put(path, old);
        else {
          const signal = typeof AbortSignal !== "undefined" ? AbortSignal.timeout(30000) : undefined;
          const response = await fetch(path, { credentials: "same-origin", redirect: "error", signal });
          if (response.status !== 200) continue;
          const bytes = await response.arrayBuffer();
          if ((path.startsWith("/assets/") || response.headers.has("content-length")) && bytes.byteLength !== size) continue;
          if (!(await owner())) return;
          await cache.put(path, new Response(bytes, { headers: response.headers }));
        }
        app.stored++;
      } catch {}
    }
  }));
  app.complete = app.stored >= app.total;
  if (app.complete && shell && !(await self.clients?.matchAll({ type: "window", includeUncontrolled: true }))?.length)
    for (const stale of offlineAssets.staleStaticCaches(await caches.keys(), assets.build)) await caches.delete(stale);
  staticCache = undefined;
  return app;
}
// Mirrors storeCatalogParts and catalogPartAddresses (modules/offline/ui/offline.ts,
// modules/i18n/catalog-parts-client.ts; tests/offline-assets.test.ts
// compares them): every catalogue part the stored page names, each download
// ending after timeoutMs. True when all are stored.
const offlineCatalog = {
  addresses(html) {
    const found = [...html.matchAll(/src="(\/i18n\/[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
    for (const match of html.matchAll(/globalThis\.flowplanCatalogParts=(\{[^<]*?\});/g)) {
      try {
        const all = JSON.parse(match[1]).all;
        if (Array.isArray(all)) found.push(...all.filter((address) => typeof address === "string" && address.startsWith("/i18n/")));
        break;
      } catch {}
    }
    return [...new Set(found)];
  },
  async store(cache, html, timeoutMs = 15000) {
    let complete = true;
    for (const address of offlineCatalog.addresses(html)) {
      if (await cache.match(address)) continue;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const answer = await fetch(address, { credentials: "same-origin", headers: { "x-flowplan-offline": "1" }, signal: controller.signal });
        if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
        const body = await answer.arrayBuffer();
        await cache.put(address, new Response(body, { status: answer.status, headers: answer.headers }));
      } catch {
        complete = false;
      } finally {
        clearTimeout(timer);
      }
    }
    return complete;
  },
};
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
  const miss = (url, reason, status) => missed.set(url, status ? { url, reason, status } : { url, reason });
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
  // Keep the previous root until every file of the new build is ready.
  let staged;
  const rootDue = newBuild || pages.fetch.length || pages.drop.length || before.some((item) => item.url === "/");
  // Without the build's list the root waits for the next run: it carries the
  // page tree, and the position in the change log moves on.
  if (rootDue && !assets) miss("/", "failed");
  if (assets?.files?.length && rootDue) {
    const [root] = await Promise.allSettled([fetch("/", {
      cache: "no-store", credentials: "same-origin", headers: { "x-flowplan-offline": "1" },
      redirect: "error", signal: typeof AbortSignal !== "undefined" ? AbortSignal.timeout(30000) : undefined,
    })]);
    const response = root.status === "fulfilled" ? root.value : null;
    const html = response?.ok && response.headers.get("X-Flowplan-No-Copy") !== "1" ? await response.text() : "";
    if (html.includes(SIGNED_OUT)) throw new Error("signed-out");
    const build = response?.headers.get("X-Flowplan-Build");
    const statics = await caches.open(offlineAssets.staticCacheName(assets.build));
    const sameBuild = build ? build === assets.build : !assets.files.some(({ path }) => path.startsWith("/assets/"));
    if (html && sameBuild && (await owner()) && (await offlineCatalog.store(statics, html))) {
      staged = new Response(html, { headers: response.headers });
    } else if (response && !response.ok) miss("/", "server", response.status);
    else miss("/", "failed");
  }
  const app = assets?.files?.length
    ? await storeApp(assets, marker.app?.build === assets.build && !!marker.app?.shell, owner)
    : marker.app;
  if (app?.complete && staged && (await owner())) {
    try {
      await data.put("/", staged);
      app.shell = true;
    } catch (error) {
      missedBy("/", error);
    }
  } else if (staged) miss("/", app?.space ? "storage" : "failed");
  if (app && !app.shell) app.complete = false;
  if (app && !app.complete && !app.space) miss(APP_FILES, "failed");
  keys = (await data.keys()).map(cacheKey);
  const rows = {};
  for (const key of keys.filter((k) => PAGE_EXACT.test(k))) {
    try {
      const value = await (await data.match(key)).json();
      rows[key.slice("/api/pages/".length)] = Array.isArray(value?.rows) ? value.rows.map((r) => String(r?.id || "")).filter(Boolean) : [];
    } catch (error) {
      // Its changed records are not planned now: with the page in the list the
      // next run fetches it and them again (recoveredRows).
      missedBy(key, error);
    }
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
    ...(!!app && { app }),
    // As in modules/offline/ui/offline.ts: the position always moves on, the
    // date only when the copy is up to date but for a few items.
    cursor: changes.now,
    failed: failed.length ? failed : undefined,
    ...(offlinePlan.countsAsUpdate({ pages: changes.pages.length, others, failed }) && { lastRefresh: Date.now() }),
  };
  await (await caches.open(SETTINGS_CACHE)).put(OFFLINE_MARKER, new Response(JSON.stringify(next)));
  if (app?.complete && app.shell) await retireBuilds(app.build);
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
      const run = async () => {
        await Promise.allSettled([backgroundRefresh()]);
      };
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
    self.registration.showNotification("K-Note", {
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

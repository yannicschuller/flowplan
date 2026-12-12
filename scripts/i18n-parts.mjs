// The catalogue parts: which texts a page in a catalogue language (Japanese,
// …) loads with which screen, so a first visit downloads only the texts it
// shows instead of the whole catalogue. Written by `pnpm run i18n` into
// modules/i18n/catalog-parts.json from the code alone (scripts/i18n-extract.mjs:
// which file uses which text, which file imports which):
//
// - "head": parts loaded before the app, as scripts in the page's head
//   (src/routes/__root.tsx). "base" holds the texts of the document and
//   error pages. A "page-<route>" part covers each route's static client
//   imports and the other routes' head files it reaches via import().
// - "lazy": the texts of code that only loads through import() (lazyView,
//   loadView …), grouped by module. Texts shared by modules go to "shared".
// - "files": each file of that code with the lazy parts it needs. A loader
//   (scripts/i18n-parts-loader.cjs) makes the file await them before it runs
//   (modules/i18n/catalog-parts-client.ts), so its texts – also those computed
//   when the module loads – are there before anything shows them.
// - "routes": the head part of each route, by address pattern.
//
// Texts that server code translates itself (t(), tr(), serverT() in
// e-mails, push, server-rendered pages) are in no part: the browser never
// shows them. Texts of tables and { de, en } objects in server code only
// join "base": answers carry them to the browser untranslated. A text of the catalogue in no
// part at all (a catalogue newer than this file) joins "base" when the
// server builds the parts (modules/i18n/catalog-parts-server.ts).
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const PARTS_FILE = "modules/i18n/catalog-parts.json";
// createFileRoute("/share/$token/$pageId") → /share/*/*
function routeOf(route) {
  const dirs = route.split("/").filter(Boolean);
  const pattern = "/" + dirs.map((s) => s === "$" ? "**" : s.startsWith("$") ? "*" : s).join("/");
  const name = "page-" + (dirs.map((s) => s.replace(/[^A-Za-z0-9-]/g, "").toLowerCase()).filter(Boolean).join("-") || "start");
  return { pattern, name, dirs };
}

// Everything client code can load from `start`, through imports and import().
function reachable(start, modules, includeLazy = true) {
  const seen = new Set();
  const stack = [...start];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const info = modules.get(file);
    if (info) stack.push(...info.imports, ...(includeLazy ? info.lazy : []));
  }
  return seen;
}
const keysOf = (files, fileKeys) => new Set([...files].flatMap((file) => [...(fileKeys.get(file) ?? [])]));
const sortedObject = (entries) => Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const sortedKeys = (set) => [...set].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const lazyPartOf = (file) => (file.startsWith("modules/") ? file.split("/")[1] : "app");

// The texts the parts were made for (modules/i18n/catalog-parts-server.ts
// compares it with the catalogue it serves).
export const textsVersion = (keys) => createHash("sha256").update([...keys].sort().join("\n")).digest("hex").slice(0, 16);

export function catalogParts({ keys, fileKeys, dataKeys = new Map(), modules }) {
  const layout = ["src/routes/__root.tsx", "src/router.tsx"];
  const base = keysOf(reachable(layout, modules, false), fileKeys);
  const pages = [...modules].filter(([, info]) => info.route).map(([file]) => file).sort();
  const home = pages.find((page) => modules.get(page).route === "/");
  const routes = pages.map((page) => {
    const route = modules.get(page).route;
    const entries = home && route.startsWith("/w/") ? [...layout, home, page] : [...layout, page];
    return { ...routeOf(route), client: reachable(entries, modules, false) };
  });
  const withPage = new Set(routes.flatMap((route) => [...route.client]));
  const lazyFiles = [...reachable(withPage, modules)].filter((file) => !withPage.has(file) && fileKeys.has(file)).sort();
  // Texts of tables and { de, en } objects in server code only travel to
  // the browser in answers (an incident's reason, a marketplace entry) and
  // are shown by whatever screen gets them: they go to "base".
  const client = reachable(withPage, modules);
  const clientKeys = keysOf(client, fileKeys);
  for (const [file, data] of dataKeys) if (!client.has(file)) for (const key of data) if (!clientKeys.has(key)) base.add(key);

  // Head parts: per route, without "base"; routes with the same texts share one.
  const head = new Map([["base", base]]);
  const routeParts = [];
  for (const route of routes) {
    const reached = [...reachable(route.client, modules)].filter((file) => withPage.has(file));
    const own = new Set([...keysOf(reached, fileKeys)].filter((key) => !base.has(key)));
    const signature = sortedKeys(own).join("\u0000");
    const same = [...head].find(([name, set]) => name !== "base" && sortedKeys(set).join("\u0000") === signature);
    const name = same ? same[0] : route.name;
    if (!same) head.set(name, own);
    routeParts.push([route.pattern, name, route.dirs]);
  }
  // Workspace deep links render the same shell as the index document.
  const index = routeParts.find(([pattern]) => pattern === "/");
  if (index && !routeParts.some(([pattern]) => pattern === "/w/**")) routeParts.push(["/w/**", index[1], ["w", "$"]]);
  // Lazy parts: a text used by lazily loaded code of one module goes to that
  // module's part, one used by such code of several modules to "shared".
  const owners = new Map();
  for (const file of lazyFiles)
    for (const key of fileKeys.get(file)) if (!base.has(key)) (owners.get(key) ?? owners.set(key, new Set()).get(key)).add(lazyPartOf(file));
  const lazy = new Map();
  const partOfKey = new Map();
  for (const [key, parts] of owners) {
    const part = parts.size > 1 ? "shared" : [...parts][0];
    partOfKey.set(key, part);
    (lazy.get(part) ?? lazy.set(part, new Set()).get(part)).add(key);
  }
  for (const name of lazy.keys()) if (head.has(name)) throw new Error(`i18n parts: "${name}" names a head and a lazy part`);
  const files = lazyFiles
    .map((file) => [file, sortedKeys(new Set([...fileKeys.get(file)].filter((key) => partOfKey.has(key)).map((key) => partOfKey.get(key))))])
    .filter(([, parts]) => parts.length);
  // More specific patterns first: more segments, then fewer wildcards.
  const wild = (dirs) => dirs.filter((s) => s.startsWith("$")).length;
  routeParts.sort((a, b) => b[2].length - a[2].length || wild(a[2]) - wild(b[2]) || (a[0] < b[0] ? -1 : 1));
  return {
    $comment: "Generated by `pnpm run i18n` (scripts/i18n-parts.mjs) – do not edit. Which texts a page loads with which screen.",
    texts: textsVersion(keys.keys()),
    routes: routeParts.map(([pattern, name]) => [pattern, name]),
    files: sortedObject(files),
    head: sortedObject([...head].map(([name, set]) => [name, sortedKeys(set)])),
    lazy: sortedObject([...lazy].map(([name, set]) => [name, sortedKeys(set)])),
  };
}
export const partsJson = (parts) => `${JSON.stringify(parts, null, 1)}\n`;
// The committed file, or null.
export function committedParts(root) {
  const path = join(root, PARTS_FILE);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

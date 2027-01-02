// Parts of the app load on demand. One that cannot load (offline) says so in
// its own place and comes by itself once the connection is back; React keeps
// a rejected import for good, so one that rejects takes its whole screen
// down until the page is reloaded (the chat did, through its sidebar).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { Window } from "happy-dom";

registerHooks({
  resolve: (name, context, next) =>
    name === "next/error" ? { url: "data:text/javascript,export const catchError=()=>({children})=>children", shortCircuit: true } : next(name, context),
  load: (url, context, next) => (/\.css(\?|$)/.test(url) ? { format: "module", source: "", shortCircuit: true } : next(url, context)),
});

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = `${dir}/${name}`;
    return statSync(path).isDirectory() ? walk(path) : path.endsWith(".tsx") ? [path] : [];
  });

test("every part loaded on demand goes through loadView", () => {
  // The page itself, whose code comes with it: without it there is no page.
  const page = new Set(["components/app-entry.tsx", "components/sign-in-entry.tsx"]);
  for (const file of page)
    for (const m of readFileSync(file, "utf8").matchAll(/^export const .*dynamic\(.*|^const .*dynamic\(.*/gm)) assert.match(m[0], /dynamic\(\(\) => pageCode\(/, `${file}: tried again after a dropped connection (lib/page-code.ts)`);
  let seen = 0;
  for (const file of [...walk("components"), ...walk("app")]) {
    if (page.has(file)) continue;
    const source = readFileSync(file, "utf8");
    for (const m of source.matchAll(/^(?!\s*(?:\/\/|\*)).*(?<![\w.])(?:dynamic|lazy)\(/gm)) {
      seen++;
      const call = source.slice(m.index, m.index + m[0].length + 120);
      assert.match(call.slice(m[0].length), /^\s*\(\) => loadView\(/, `${file}: ${call}`);
    }
  }
  assert.ok(seen > 150, `${seen} lazy parts found`);
});

// Every module a file loads with it (not types, not on demand), by the one
// that first loads it. `enter` says whether to look into a module.
const EDITOR = /^(?:@tiptap\/|prosemirror-|yjs$|y-prosemirror)/;
function loadedWith(files: string[], enter: (file: string) => boolean, check: (name: string, way: string) => void = () => {}) {
  const from = new Map<string, string>();
  const queue = [...files];
  const fileOf = (name: string, by: string) => {
    const path = name.startsWith("@/") ? name.slice(2) : name.startsWith(".") ? join(dirname(by), name) : "";
    return path && ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => path + end).find((p) => /\.tsx?$/.test(p) && existsSync(p));
  };
  for (let file; (file = queue.shift()); )
    for (const m of readFileSync(file, "utf8").matchAll(/^(?:import|export)\s+(?!type\b)(?:([^;"']*?)\s+from\s+)?["']([^"']+)["']/gm)) {
      // import { type A, type B }: only types.
      const names = /^\{([^}]*)\}$/.exec(m[1]?.trim() ?? "");
      if (names && names[1].split(",").every((n) => !n.trim() || n.trim().startsWith("type "))) continue;
      let way: string = `${m[2]} < ${file}`;
      for (let up: string | undefined = from.get(file); up; up = from.get(up)) way += ` < ${up}`;
      check(m[2], way);
      const next = fileOf(m[2], file);
      if (next && !from.has(next)) {
        from.set(next, file);
        if (enter(next)) queue.push(next);
      }
    }
  return from;
}

test("the app's frame and a database come without the editor", () => {
  const modules = loadedWith(
    ["components/workspace-app.tsx", "components/database-view.tsx"],
    (file) => !file.endsWith("workspace-app.tsx"),
    (name, way) => assert.ok(!EDITOR.test(name), way),
  );
  assert.ok(modules.size > 300, `${modules.size} modules`);
});

const inBrowser = (file: string) => /^"use client"/m.test(readFileSync(file, "utf8").slice(0, 2000));
test("a shared page comes without the editor; a board, a feed or the forms of an editing link load with the page that has one", () => {
  // What the server draws stays there: the browser gets the components
  // marked "use client" and everything they load.
  const pages = [...loadedWith(["app/share/[token]/page.tsx"], (file) => !inBrowser(file)).keys()].filter(inBrowser);
  assert.ok(pages.includes("components/read-only-document.tsx") && pages.includes("components/public-parts.tsx"), pages.join(", "));
  const modules = loadedWith(pages, () => true, (name, way) => assert.ok(!EDITOR.test(name), way));
  for (const part of ["components/whiteboard/render.tsx", "components/shared-interactions.tsx", "components/shared-live.ts", "components/cell-input.tsx", "components/feed-compact.tsx", "components/public-study.tsx"])
    assert.ok(!modules.has(part) && !pages.includes(part), `${part} < ${modules.get(part)}`);
});

// Those pages start with their own texts of a language (lib/public-texts.ts):
// a part drawn on the server with the page would show in English, or wait
// for the whole catalogue, if `npm run i18n` did not count it in.
test("a part the server draws with a page opened without the app has its texts there", () => {
  const listed = [...readFileSync("scripts/i18n.mjs", "utf8").match(/DRAWN_WITH_PAGE = new Set\(\[(.*?)\]/)![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const dirs = ["login", "register", "reset", "book", "forms", "ticket", "collect", "share"];
  const starts = ["app/page.tsx", "app/layout.tsx", ...dirs.flatMap((dir) => walk(`app/${dir}`)).filter((file) => file.endsWith("/page.tsx"))];
  const pages = [...loadedWith(starts, (file) => !inBrowser(file)).keys()].filter(inBrowser);
  const drawn = [...new Set([...pages, ...loadedWith(pages, () => true).keys()])].filter((file) =>
    [...readFileSync(file, "utf8").matchAll(/dynamic\(\(\) => loadView\(.*/g)].some((m) => !/ssr: false/.test(m[0])),
  );
  assert.deepEqual(drawn.sort(), listed.filter((file) => file !== "components/sign-in-entry.tsx").sort());
  for (const file of drawn) for (const m of readFileSync(file, "utf8").matchAll(/dynamic\(\(\) => loadView\(.*/g)) assert.match(m[0], /, (?:part|\{ withPage: true \})\)\)/, `${file}: ${m[0]}`);
});

// Every page waits for the style sheets of app/layout.tsx. A feature's sheet
// comes with its component, and only what loads that component may use it.
test("the styles of a feature on demand come with it, and nothing else uses them", () => {
  const classesIn = (sheet: string) => [...readFileSync(sheet, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/\.([a-z][\w-]*)(?=[^{};]*\{)/g)].map((m) => m[1]);
  const sheets = readdirSync("app").filter((name) => name.endsWith(".css")).map((name) => `app/${name}`);
  for (const [sheet, entries, parts] of [
    ["app/admin-users.css", ["components/settings/admin/users.tsx", "components/settings/admin/parts.tsx", "components/settings/admin/directory-groups.tsx"], /^components\/settings\/admin\/(?:users|parts|directory-groups)\.tsx$/],
    ["app/admin-monitoring.css", ["components/settings/admin/monitoring.tsx"], /^components\/settings\/admin\/(?:monitoring|error-issue)[\w-]*\.tsx$/],
    ["app/import-wizard.css", ["components/import-wizard.tsx"], /^components\/import-(?:wizard|running)\.tsx$/],
  ] as const) {
    assert.doesNotMatch(readFileSync("app/layout.tsx", "utf8"), new RegExp(sheet.slice(4)));
    for (const entry of entries) assert.match(readFileSync(entry, "utf8"), new RegExp(`^import "@/${sheet}";$`, "m"), entry);
    const elsewhere = new Set(sheets.filter((other) => other !== sheet).flatMap(classesIn));
    const own = [...new Set(classesIn(sheet))].filter((name) => name.includes("-") && !elsewhere.has(name));
    assert.ok(own.length > 30, `${sheet}: ${own.length}`);
    const used = new RegExp(`["'\\s\`](?:${own.join("|")})["'\\s\`]`);
    for (const file of [...walk("components"), ...walk("app")]) if (!parts.test(file)) assert.doesNotMatch(readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, ""), used, `${file} uses a class of ${sheet}`);
  }
});

test("a part that failed offline comes once the connection is back, also when that was before it showed", async () => {
  const win = new Window({ url: "https://flowplan.test/" });
  let online = false;
  Object.defineProperty(globalThis, "navigator", { value: { get onLine() { return online; }, userAgent: "" }, configurable: true });
  Object.assign(globalThis, { window: win, EventTarget: win.EventTarget, document: win.document, location: win.location, localStorage: win.localStorage, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, IS_REACT_ACT_ENVIRONMENT: true });
  const { act, createElement, lazy, Suspense } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { loadView } = await import("../components/load-view");
  const wait = (ms = 20) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
  const failing = () => {
    const Part = () => createElement("p", null, "Da");
    return async () => {
      if (!online) throw Object.assign(new Error("Failed to load chunk"), { name: "ChunkLoadError" });
      return Part;
    };
  };
  const draw = async (element: React.ReactElement) => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(Suspense, { fallback: "…" }, element)));
    await wait();
    return { text: () => host.textContent || "", close: () => act(async () => root.unmount()) };
  };

  // Shown while offline, then the connection comes back.
  const first = await draw(createElement(lazy(() => loadView(failing()))));
  assert.match(first.text(), /offline/i);
  online = true;
  await act(async () => void window.dispatchEvent(new win.Event("online") as never));
  await wait();
  assert.equal(first.text(), "Da");
  await first.close();

  // An extra stays out quietly until then.
  online = false;
  const quiet = await draw(createElement(lazy(() => loadView(failing(), { quiet: true }))));
  assert.equal(quiet.text(), "");
  online = true;
  await act(async () => void window.dispatchEvent(new win.Event("online") as never));
  await wait();
  assert.equal(quiet.text(), "Da");
  await quiet.close();

  // Back online before the message shows: the event is missed.
  online = false;
  const early = await loadView(failing());
  online = true;
  const late = await draw(createElement(early.default as React.ComponentType));
  await wait();
  assert.equal(late.text(), "Da");
  await late.close();
});

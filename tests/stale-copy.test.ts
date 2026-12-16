// An outdated stored copy never leaves a broken page (#61): the build id in
// every answer and page, the page's own check (modules/platform/stale-copy.ts, run here
// in a small stand-in for the browser) and the service worker that shows a
// stored page only with all its files and fills files of an older build
// from the copy (public/sw.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { Window } from "happy-dom";
import { BUILD_HEADER, BUILD_META, CHECK_EVENT, CHECK_GAP, FRESH_PARAM, HEAL_KEY, HEAL_WINDOW, RETURN_GAP, STALE_BUILD_EVENT, STALE_CHUNK_EVENT, START_WINDOW, healStep, noticeBuild, selfHealScript } from "../modules/platform/stale-copy";

test("the page reloads once when its files are gone, then shows a message", () => {
  const live = { build: "B" };
  // Its own style sheets or scripts did not load.
  assert.equal(healStep("boot", "A", live, false), "reload");
  assert.equal(healStep("boot", "A", live, true), "message");
  // The same build on the server (a hiccup): one reload all the same.
  assert.equal(healStep("boot", "B", live, false), "reload");
  // Offline a reload brings the same copy back.
  assert.equal(healStep("boot", "A", null, false), "message");
  // Later (a part loaded on demand, back/forward cache, service worker):
  // only a newer build is a reason, and only once.
  assert.equal(healStep("later", "A", live, false), "reload");
  assert.equal(healStep("later", "A", live, true), "none");
  assert.equal(healStep("later", "B", live, false), "none");
  assert.equal(healStep("later", "A", null, false), "none");
  assert.equal(healStep("later", "A", { build: null }, false), "none");
});

// A browser just big enough for the inline script.
type Element = {
  localName: string;
  nodeType: 1;
  id?: string;
  attrs: Map<string, string>;
  children: Element[];
  style: Record<string, string>;
  textContent?: string;
  sheet?: object | null;
  isConnected: boolean;
  href?: string;
  listeners: Map<string, (() => void)[]>;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  appendChild(child: Element): Element;
  addEventListener(type: string, listener: () => void): void;
};
const ORIGIN = "https://flowplan.example.test";
function element(localName: string, attrs: Record<string, string> = {}): Element {
  const el: Element = {
    localName,
    nodeType: 1,
    attrs: new Map(Object.entries(attrs)),
    children: [],
    style: {},
    isConnected: true,
    listeners: new Map(),
    getAttribute: (name) => el.attrs.get(name) ?? null,
    setAttribute: (name, value) => {
      el.attrs.set(name, value);
      return undefined;
    },
    appendChild: (child) => (el.children.push(child), child),
    addEventListener: (type, listener) => {
      el.listeners.set(type, [...(el.listeners.get(type) || []), listener]);
      return undefined;
    },
  };
  if (attrs.href) el.href = new URL(attrs.href, ORIGIN).href;
  return el;
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

type PageOptions = {
  url?: string;
  build?: string;
  server?: string | null;
  styled?: boolean;
  next?: boolean;
  sheetLoaded?: boolean;
  copy?: boolean;
  lastHeal?: number | null;
  storage?: boolean;
  worker?: boolean;
  caches?: Map<string, Set<string>> | null;
  desktop?: boolean;
  app?: { platform: string; version: string; openProfileSwitcher?: () => void; openProfiles?: () => void } | null;
  agent?: string;
};
type Timer = { (): void; ms: number };
// What the page's history keeps: the router's tree, or nothing.
type HistoryState = { tree: number } | null;
type PageEvent = { target?: Partial<Element>; error?: Error; reason?: { name: string }; persisted?: boolean };

function page({
  url = `${ORIGIN}/`,
  build = "A",
  server = "B",
  styled = true,
  next = true,
  sheetLoaded = true,
  copy = false,
  lastHeal = null,
  storage = true,
  worker = false,
  caches = null,
  desktop = false,
  app = null,
  agent = "Mozilla/5.0",
}: PageOptions = {}) {
  // The clock of the page (Date.now) and what the server answers can change
  // while it is open.
  const clock = { now: Date.now() };
  const net = { server };
  const desktopCleared: number[] = [];
  const listeners = new Map<string, ((event: PageEvent) => void)[]>();
  // Flush short timers automatically. Advance to the boot deadline explicitly.
  // Oldest first, so a test can run one at a time (timers.shift()?.()).
  const timers: Timer[] = [];
  const stored = new Map<string, string>();
  if (lastHeal !== null) stored.set(HEAL_KEY, String(lastHeal));
  const posted: unknown[] = [];
  const replaced: string[] = [];
  const fetched: string[] = [];
  const assigned: string[] = [];
  const root = Object.assign(element("html"), { lang: "de" });
  const observers = new Map<() => void, MutationObserverInit>();
  const setAttribute = root.setAttribute;
  root.setAttribute = (name, value) => {
    setAttribute(name, value);
    for (const [notify, options] of observers) {
      if (options.attributes && (!options.attributeFilter || options.attributeFilter.includes(name))) queueMicrotask(notify);
    }
  };
  const sheet = element("link", { rel: "stylesheet", href: "/_next/static/chunks/app.css" });
  sheet.sheet = sheetLoaded ? {} : null;
  const state = { url };
  const window = {
    addEventListener: (type: string, listener: (event: PageEvent) => void) => listeners.set(type, [...(listeners.get(type) || []), listener]),
    setTimeout: (callback: () => void, ms = 0) => {
      const timer = Object.assign(() => callback(), { ms });
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer: Timer) => {
      const at = timers.indexOf(timer);
      if (at >= 0) timers.splice(at, 1);
    },
    MutationObserver: class {
      constructor(private notify: () => void) {}
      observe(target: Element, options: MutationObserverInit) {
        assert.equal(target, root);
        observers.set(this.notify, options);
      }
      disconnect() {
        observers.delete(this.notify);
      }
    },
    getComputedStyle: () => ({ getPropertyValue: (name: string) => (styled && name === "--flowplan-styles" ? " 1" : "") }),
    location: {
      get href() {
        return state.url;
      },
      origin: ORIGIN,
      replace: (to: string) => replaced.push(to),
      assign: (to: string) => assigned.push(to),
    },
    history: {
      state: { tree: 1 },
      replaceState: (_: HistoryState, __: string, to: string) => {
        state.url = new URL(to, ORIGIN).href;
      },
    },
    sessionStorage: {
      getItem: (key: string) => {
        if (!storage) throw new Error("blocked");
        return stored.get(key) ?? null;
      },
      setItem: (key: string, value: string) => {
        if (!storage) throw new Error("blocked");
        stored.set(key, value);
      },
      removeItem: (key: string) => {
        stored.delete(key);
        return undefined;
      },
    },
    fetch: async (path: string) => {
      fetched.push(path);
      if (net.server === null) throw new TypeError("offline");
      const build = net.server;
      return { headers: { get: (name: string) => (name.toLowerCase() === BUILD_HEADER.toLowerCase() ? build : null) } };
    },
    navigator: {
      userAgent: agent,
      onLine: server !== null,
      ...((worker || !!caches) &&
        { serviceWorker: { controller: worker ? {} : null, getRegistrations: async () => [{ update: async () => {} }] } }),
    },
    ReactNativeWebView: { postMessage: (data: string) => posted.push(JSON.parse(data)) },
    CSS: { escape: (value: string) => value },
    URL,
    Promise,
    Number,
    String,
    Date: { now: () => clock.now },
    JSON,
    ...(!!app && { FlowplanApp: app }),
    ...(desktop && { FlowplanDesktop: { clearCache: async () => (desktopCleared.push(clock.now), true) } }),
    document: {
      visibilityState: "visible",
      documentElement: root,
      querySelector: (selector: string) => (selector.includes("flowplan-offline-copy") ? (copy ? element("meta") : null) : null),
      querySelectorAll: (selector: string) => (selector.includes("stylesheet") ? [sheet] : []),
      getElementById: (id: string) => root.children.find((child) => child.id === id) || null,
      createElement: (name: string) => element(name),
    },
    ...(next && { next: { version: "16" } }),
    ...(caches && {
      caches: {
        keys: async () => [...caches.keys()],
        open: async (name: string) => ({ delete: async (key: string) => caches.get(name)?.delete(key) }),
        delete: async (name: string) => caches.delete(name),
      },
    }),
  };
  Object.assign(window, { window });
  runInNewContext(selfHealScript(build), window);
  const fire = (type: string, event: PageEvent = {}) => {
    for (const listener of listeners.get(type) || []) listener(event);
  };
  const flush = async (through = 4999) => {
    for (let round = 0; round < 5; round++) {
      await tick();
      // Short timers run until none is left, those they schedule too.
      let next = timers.find((timer) => timer.ms < 5000 && timer.ms <= through);
      while (next) {
        timers.splice(timers.indexOf(next), 1);
        next();
        next = timers.find((timer) => timer.ms < 5000 && timer.ms <= through);
      }
      // Let fetch settle before firing longer timeouts scheduled by these callbacks.
      for (const timer of timers.filter((timer) => timer.ms <= through)) {
        timers.splice(timers.indexOf(timer), 1);
        timer();
      }
    }
    await tick();
  };
  // The page has loaded: its check runs.
  const load = async () => {
    fire("DOMContentLoaded");
    fire("load");
    await flush();
  };
  const message = () => root.children.find((child) => child.id === "flowplan-stale");
  const visibility = async (to: "hidden" | "visible") => {
    window.document.visibilityState = to;
    fire("visibilitychange");
    await flush();
  };
  return { fire, flush, load, posted, replaced, fetched, assigned, stored, message, state, root, clock, net, visibility, desktopCleared, window, timers };
}

test("a page without its styles loads the live page once, past the stored copy", async () => {
  const caches = new Map([
    ["flowplan-data-v1", new Set(["/", "/api/bootstrap"])],
    ["flowplan-static-A", new Set(["/_next/static/chunks/app.css"])],
  ]);
  const p = page({ styled: false, sheetLoaded: false, caches });
  await p.load();
  assert.equal(p.replaced.length, 1);
  const target = new URL(p.replaced[0]);
  assert.equal(target.pathname, "/");
  assert.ok(target.searchParams.has(FRESH_PARAM));
  // The stored page of the older build goes, its data stays.
  assert.deepEqual([...caches.get("flowplan-data-v1")!], ["/api/bootstrap"]);
  assert.ok(caches.has("flowplan-static-A"));
  assert.ok(Number(p.stored.get(HEAL_KEY)) > 0);
  // The app (flowplan-app) hears it.
  assert.deepEqual(p.posted, [{ type: "staleCopy", build: "A", clear: false }]);
  assert.equal(p.message(), undefined);
});

test("missing scripts count as well, the style sheet's error event too", async () => {
  const noScript = page({ next: false });
  await noScript.load();
  assert.equal(noScript.replaced.length, 1);
  const error = page();
  error.fire("error", { target: element("link", { rel: "stylesheet", href: "/_next/static/chunks/old.css" }) });
  await error.flush();
  assert.equal(error.replaced.length, 1);
  // Files elsewhere (fonts.css, other sites) are none of its business.
  const other = page();
  other.fire("error", { target: element("link", { rel: "stylesheet", href: "/fonts.css" }) });
  other.fire("error", { target: element("script", { src: "https://elsewhere.example/x.js" }) });
  await other.flush();
  assert.equal(other.fetched.length, 0);
});

test("no loop: after a recent reload the message with Reload and Clear cache", async () => {
  const p = page({ styled: false, lastHeal: Date.now() - 10_000 });
  await p.load();
  assert.equal(p.replaced.length, 0);
  const box = p.message();
  assert.ok(box);
  const buttons = box!.children[0].children.filter((child) => child.localName === "button");
  assert.deepEqual(
    buttons.map((button) => button.textContent),
    ["Neu laden", "Zwischenspeicher leeren"],
  );
  // "Clear cache" drops the copy's files as well and reloads.
  buttons[1].listeners.get("click")![0]();
  await p.flush();
  assert.equal(p.replaced.length, 1);
  assert.deepEqual(p.posted.at(-1), { type: "staleCopy", build: "A", clear: true });
  // Long enough ago: another reload is allowed.
  const later = page({ styled: false, lastHeal: Date.now() - HEAL_WINDOW - 1000 });
  await later.load();
  assert.equal(later.replaced.length, 1);
});

test("without sessionStorage the address is the guard", async () => {
  const first = page({ styled: false, storage: false });
  await first.load();
  assert.equal(first.replaced.length, 1);
  const second = page({ styled: false, storage: false, url: first.replaced[0] });
  await second.load();
  assert.equal(second.replaced.length, 0);
  assert.ok(second.message());
});

test("offline the page says so instead of reloading", async () => {
  const p = page({ styled: false, server: null });
  await p.load();
  assert.equal(p.replaced.length, 0);
  assert.match(String(p.message()!.children[0].children[1].textContent), /Keine Verbindung/);
});

test("an offline lazy chunk failure right after load leaves the view's retry button available", async () => {
  const p = page({ server: null });
  p.fire("DOMContentLoaded");
  p.fire("load");
  // A cached document can open a different view before the delayed boot check.
  p.fire("error", { target: element("script", { src: "/_next/static/chunks/whiteboard.js" }) });
  await p.flush();
  assert.equal(p.message(), undefined);
  assert.equal(p.replaced.length, 0);
});

test("a working page asks nobody and drops the reload's mark from its address", async () => {
  const p = page({ url: `${ORIGIN}/?w=1&${FRESH_PARAM}=123#page=x` });
  await p.load();
  assert.equal(p.fetched.length, 0);
  assert.equal(p.replaced.length, 0);
  assert.equal(p.state.url, `${ORIGIN}/?w=1#page=x`);
});

// #1214: Next.js writes the address it was loaded with when it starts – after
// "load" on a slow device. The mark goes once Next.js has hydrated (its own
// replaceState in place), so it does not come back.
test("the reload's mark goes after Next.js has written its first address", async () => {
  const p = page({ url: `${ORIGIN}/?w=1&${FRESH_PARAM}=123#page=x` });
  const history = p.window.history;
  const native = history.replaceState;
  p.fire("load");
  // A few checks before Next.js has hydrated: the mark stays for now.
  for (let i = 0; i < 5; i++) {
    await tick();
    p.timers.shift()?.();
  }
  assert.equal(p.state.url, `${ORIGIN}/?w=1&${FRESH_PARAM}=123#page=x`);
  // Next.js starts: the address it was loaded with, then its own replaceState.
  native(null, "", `${ORIGIN}/?w=1&${FRESH_PARAM}=123#page=x`);
  const calls: HistoryState[] = [];
  history.replaceState = (data, unused, to) => (calls.push(data), native(data, unused, to));
  await p.flush();
  assert.equal(p.state.url, `${ORIGIN}/?w=1#page=x`);
  assert.deepEqual(calls, [null], "through Next.js's replaceState, without a state of its own");
});

test("later: parts of an older build reload the page, of the same build they do not", async () => {
  const older = page({ build: "A", server: "B" });
  await older.load();
  older.fire(STALE_CHUNK_EVENT);
  await older.flush();
  assert.equal(older.replaced.length, 1);
  const same = page({ build: "B", server: "B" });
  await same.load();
  same.fire("unhandledrejection", { reason: { name: "ChunkLoadError" } });
  same.fire("error", { target: element("script", { src: "/_next/static/chunks/lazy.js" }) });
  await same.flush();
  assert.equal(same.fetched.length, 1);
  assert.equal(same.replaced.length, 0);
  assert.equal(same.message(), undefined);
  // A page a service worker served is checked once after loading.
  const served = page({ build: "A", server: "B", worker: true });
  await served.load();
  assert.equal(served.replaced.length, 1);
  const current = page({ build: "B", server: "B", worker: true });
  await current.load();
  assert.equal(current.fetched.length, 1);
  assert.equal(current.replaced.length, 0);
  // Back from the back/forward cache after an update.
  const restored = page({ build: "A", server: "B" });
  await restored.load();
  restored.fire("pageshow", { persisted: true });
  await restored.flush();
  assert.equal(restored.replaced.length, 1);
});

test("#182: a page of an older build whose files all load reloads when the app sees the newer build", async () => {
  // Right after loading (an outdated page that loaded completely – from a
  // stored copy or a window open across an update): at once.
  const start = page({ build: "A", server: "B" });
  await start.load();
  assert.equal(start.fetched.length, 0, "a working page asks nobody by itself");
  start.fire(STALE_BUILD_EVENT);
  await start.flush();
  assert.equal(start.replaced.length, 1);
  assert.ok(new URL(start.replaced[0]).searchParams.has(FRESH_PARAM));
  // Later, while someone works in the page: not in the middle of it, but
  // when they come back to it.
  const working = page({ build: "A", server: "B" });
  await working.load();
  working.clock.now += START_WINDOW + 1000;
  working.fire(STALE_BUILD_EVENT);
  await working.flush();
  assert.equal(working.fetched.length, 0);
  await working.visibility("hidden");
  assert.equal(working.replaced.length, 0);
  await working.visibility("visible");
  assert.equal(working.replaced.length, 1);
  // Once: right after its own reload the page does not reload again.
  const again = page({ build: "A", server: "B", lastHeal: Date.now() - 5000 });
  await again.load();
  again.fire(STALE_BUILD_EVENT);
  await again.flush();
  // Every answer of the app names the build: asked once, not for each.
  again.fire(STALE_BUILD_EVENT);
  await again.flush();
  assert.equal(again.fetched.length, 1);
  assert.equal(again.replaced.length, 0);
  assert.equal(again.message(), undefined, "no message over a working page");
});

test("#182: errors ask the server – a newer build reloads, the same build does not, not on every error", async () => {
  const older = page({ build: "A", server: "B" });
  await older.load();
  older.fire(CHECK_EVENT);
  await older.flush();
  assert.equal(older.replaced.length, 1);
  // An error nobody caught (the white page) counts as well.
  const uncaught = page({ build: "A", server: "B" });
  await uncaught.load();
  uncaught.fire("error", { target: {}, error: new TypeError("x is undefined") });
  await uncaught.flush();
  assert.equal(uncaught.replaced.length, 1);
  // The same build: the error is the app's own, asked once in CHECK_GAP.
  const same = page({ build: "B", server: "B" });
  await same.load();
  same.fire(CHECK_EVENT);
  await same.flush();
  same.fire(CHECK_EVENT);
  same.fire("error", { target: {}, error: new TypeError("again") });
  await same.flush();
  assert.equal(same.fetched.length, 1);
  same.clock.now += CHECK_GAP;
  same.fire(CHECK_EVENT);
  await same.flush();
  assert.equal(same.fetched.length, 2);
  assert.equal(same.replaced.length, 0);
  assert.equal(same.message(), undefined);
});

test("#182: a page open for long asks again when one comes back to it", async () => {
  const p = page({ build: "A", server: "A" });
  await p.load();
  await p.visibility("hidden");
  await p.visibility("visible");
  assert.equal(p.fetched.length, 1, "the first return asks");
  await p.visibility("hidden");
  await p.visibility("visible");
  assert.equal(p.fetched.length, 1, "not again within RETURN_GAP");
  // The server was updated meanwhile.
  p.net.server = "B";
  p.clock.now += RETURN_GAP;
  await p.visibility("hidden");
  await p.visibility("visible");
  assert.equal(p.replaced.length, 1);
});

test("#182: a stored page shown without a connection asks again once it is back", async () => {
  const p = page({ build: "A", server: null, worker: true });
  await p.load();
  assert.equal(p.fetched.length, 1);
  assert.equal(p.replaced.length, 0);
  p.net.server = "B";
  p.fire("online");
  await p.flush();
  assert.equal(p.replaced.length, 1);
});

test("#182: in the desktop app the reload clears the window's HTTP cache first", async () => {
  const p = page({ build: "A", server: "B", desktop: true });
  await p.load();
  p.fire(STALE_CHUNK_EVENT);
  await p.flush();
  assert.equal(p.desktopCleared.length, 1);
  assert.equal(p.replaced.length, 1);
});

test("#182: the app's answers name the server's build", async () => {
  const events: string[] = [];
  const win = new Window({ url: "https://flowplan.test/" });
  const meta = win.document.createElement("meta");
  meta.setAttribute("name", BUILD_META);
  meta.setAttribute("content", "A");
  win.document.head.appendChild(meta);
  for (const type of [CHECK_EVENT, STALE_BUILD_EVENT, STALE_CHUNK_EVENT]) win.addEventListener(type, (event) => events.push(event.type));
  const browser = { document: win.document, window: win, Event: win.Event };
  const saved = Object.keys(browser).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(browser)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  try {
    const answer = (build: string | null) => ({ get: (name: string) => (name === BUILD_HEADER ? build : null) });
    noticeBuild(answer("A"));
    noticeBuild(answer(null));
    assert.deepEqual(events, []);
    noticeBuild(answer("B"));
    assert.deepEqual(events, [STALE_BUILD_EVENT]);
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    await win.happyDOM.close();
  }
  assert.match(readFileSync("modules/ui/ui/ui.tsx", "utf8"), /noticeBuild\(r\.headers\);\n  let data;/);
  for (const file of ["app/error.tsx", "app/global-error.tsx", "modules/ui/ui/view-fallback.tsx"])
    assert.match(readFileSync(file, "utf8"), /new Event\((chunk \? STALE_CHUNK_EVENT : )?CHECK_EVENT\)/, file);
});

test("the app's stored copy is the app's to replace", async () => {
  const p = page({ styled: false, copy: true });
  await p.load();
  assert.equal(p.fetched.length, 0);
  assert.equal(p.replaced.length, 0);
  assert.deepEqual(p.posted, [{ type: "staleCopy", build: "A", copy: true }]);
  // An app that does not know the message: the page says it itself.
  assert.ok(p.message());
});

// #539: a server that moved never loads the workspace menu, so inside the
// app the message has the way to the app's server switcher – the same
// request as "Switch instance …" in that menu. In a browser and in the
// desktop app nothing changes.
test("#539: inside the app the message offers the app's server switcher", async () => {
  const labels = (p: ReturnType<typeof page>) =>
    p.message()!.children[0].children.filter((child) => child.localName === "button").map((button) => button.textContent);
  const switcher = (p: ReturnType<typeof page>) => p.message()!.children[0].children.find((child) => child.textContent === "Server wechseln");

  const browser = page({ styled: false, server: null });
  await browser.load();
  assert.deepEqual(labels(browser), ["Neu laden", "Zwischenspeicher leeren"]);
  const desktop = page({ styled: false, server: null, desktop: true, agent: "Mozilla/5.0 FlowplanDesktop/1.4.0 Electron/38" });
  await desktop.load();
  assert.deepEqual(labels(desktop), ["Neu laden", "Zwischenspeicher leeren"]);

  // The app's bridge: its token-carrying openProfileSwitcher, nothing else.
  const calls: string[] = [];
  const app = {
    platform: "ios",
    version: "1.1.5",
    openProfileSwitcher: () => calls.push("switcher"),
    openProfiles: () => calls.push("profiles"),
  };
  const copy = page({ styled: false, copy: true, server: null, app });
  await copy.load();
  assert.deepEqual(labels(copy), ["Neu laden", "Zwischenspeicher leeren", "Server wechseln"]);
  switcher(copy)!.listeners.get("click")![0]();
  await copy.flush();
  assert.deepEqual(calls, ["switcher"]);
  assert.equal(copy.replaced.length, 0);
  assert.deepEqual(copy.posted, [{ type: "staleCopy", build: "A", copy: true }]);

  // An app with its profiles only (before openProfileSwitcher).
  const older = page({ styled: false, server: null, app: { platform: "android", version: "1.0.20", openProfiles: () => calls.push("profiles") } });
  await older.load();
  switcher(older)!.listeners.get("click")![0]();
  assert.deepEqual(calls, ["switcher", "profiles"]);

  // Apps without either: the link every version opens; the user agent alone
  // tells the app (the bridge comes only with the instance's own pages).
  const oldest = page({ styled: false, server: null, agent: "Mozilla/5.0 (iPhone) FlowplanMobile/1.0.3" });
  await oldest.load();
  switcher(oldest)!.listeners.get("click")![0]();
  assert.deepEqual(oldest.assigned, ["flowplan://change-server"]);
  assert.equal(oldest.replaced.length, 0);
});

// public/sw.js: answers for navigations and the app's files.
const SW_ORIGIN = "https://example.test";
function worker({ network, stored }: { network: (path: string) => Response | Error; stored: Record<string, Record<string, Response>> }) {
  type FetchListener = (event: {
    request: Pick<Request, "url" | "method" | "mode" | "headers">;
    respondWith: (promise: Promise<Response>) => void;
  }) => void;
  let fetchListener: FetchListener | null = null;
  const keyOf = (r: string | Pick<Request, "url">) => {
    const url = new URL(r instanceof Object ? r.url : r, SW_ORIGIN);
    return url.pathname + url.search;
  };
  const caches = {
    async open(name: string) {
      stored[name] ??= {};
      const cache = stored[name];
      return {
        match: async (r: string | Request) => cache[keyOf(r)]?.clone(),
        put: async (r: string | Request, response: Response) => {
          cache[keyOf(r)] = response;
        },
      };
    },
    async match(r: string | Request) {
      const key = keyOf(r);
      for (const cache of Object.values(stored)) {
        const hit = cache[key];
        if (hit) return hit.clone();
      }
      return undefined;
    },
    keys: async () => Object.keys(stored),
  };
  const context = {
    self: {
      addEventListener: (type: string, listener: FetchListener) => {
        if (type === "fetch") fetchListener = listener;
      },
      location: { origin: SW_ORIGIN },
    },
    caches,
    fetch: async (request: Request) => {
      const answer = network(new URL(request.url).pathname);
      if (answer instanceof Error) throw answer;
      return answer;
    },
    URL,
    Request,
    Response,
  };
  runInNewContext(readFileSync("public/sw.js", "utf8"), context);
  return async (path: string, mode: RequestMode = "no-cors") => {
    const answers: Promise<Response>[] = [];
    const request = { url: SW_ORIGIN + path, method: "GET", mode, headers: new Headers() };
    fetchListener!({ request, respondWith: (promise: Promise<Response>) => answers.push(promise) });
    assert.equal(answers.length, 1, `${path} is answered by the worker`);
    return answers[0];
  };
}
const MARKER = { "/__flowplan-offline": new Response(JSON.stringify({ user: "u", app: { build: "A" } })) };
const pageA = `<html><head><link rel="stylesheet" href="/_next/static/chunks/a.css"/><script src="/_next/static/chunks/a.js" async=""></script></head><body></body></html>`;
const html = (body: string) => new Response(body, { headers: { "content-type": "text/html" } });

test("the service worker fills files of an older build from the copy instead of a 404", async () => {
  const handle = worker({
    network: (path) => (path === "/_next/static/chunks/a.css" ? new Response("gone", { status: 404 }) : new Response("new")),
    stored: { "flowplan-settings": MARKER, "flowplan-static-A": { "/_next/static/chunks/a.css": new Response(":root{--flowplan-styles:1}") } },
  });
  const css = await handle("/_next/static/chunks/a.css");
  assert.equal(css.status, 200);
  assert.equal(await css.text(), ":root{--flowplan-styles:1}");
  // Not in the copy: the server's answer as it is.
  const missing = worker({ network: () => new Response("gone", { status: 404 }), stored: { "flowplan-settings": MARKER } });
  assert.equal((await missing("/_next/static/chunks/b.js")).status, 404);
});

test("offline the service worker shows the stored page only with all its files", async () => {
  const offline = () => new TypeError("Failed to fetch");
  const complete = worker({
    network: offline,
    stored: {
      "flowplan-settings": MARKER,
      "flowplan-data-v1": { "/": html(pageA) },
      "flowplan-static-A": { "/_next/static/chunks/a.css": new Response("css"), "/_next/static/chunks/a.js": new Response("js") },
    },
  });
  assert.equal(await (await complete("/", "navigate")).text(), pageA);
  // A file of the page is missing: the browser's own offline page (the app
  // shows its offline screen) rather than a page without styles.
  const incomplete = worker({
    network: offline,
    stored: {
      "flowplan-settings": MARKER,
      "flowplan-data-v1": { "/": html(pageA) },
      "flowplan-static-A": { "/_next/static/chunks/a.js": new Response("js") },
    },
  });
  await assert.rejects(incomplete("/", "navigate"), /Failed to fetch/);
  // Online the live page, always.
  const online = worker({ network: () => html("live"), stored: { "flowplan-settings": MARKER, "flowplan-data-v1": { "/": html(pageA) } } });
  assert.equal(await (await online("/", "navigate")).text(), "live");
});

test("Start hydration after load finishes the boot check immediately and cancels the deadline", async () => {
  const url = `${ORIGIN}/?w=1&${FRESH_PARAM}=123#page=x`;
  const p = page({ next: false, worker: true, server: "A", url });
  p.root.setAttribute("data-flowplan-runtime", "tanstack");
  await p.load();
  assert.equal(p.state.url, url);
  assert.deepEqual(p.fetched, []);

  p.root.setAttribute("data-flowplan-ready", "1");
  await tick();
  assert.equal(p.state.url, `${ORIGIN}/?w=1#page=x`);
  assert.equal(p.fetched.length, 1);
  await p.flush(15_000);
  assert.equal(p.fetched.length, 1);
  assert.deepEqual(p.replaced, []);
  assert.equal(p.message(), undefined);
});

test("Start still recovers at the boot deadline if hydration never finishes", async () => {
  const p = page({ next: false });
  p.root.setAttribute("data-flowplan-runtime", "tanstack");
  await p.load();
  assert.deepEqual(p.fetched, []);
  await p.flush(15_000);
  assert.equal(p.replaced.length, 1);
});

test("a hydrated Start page needs no framework global and recognizes failed Vite assets", async () => {
  const p = page({ next: false });
  p.root.setAttribute("data-flowplan-runtime", "tanstack");
  p.root.setAttribute("data-flowplan-ready", "1");
  await p.load();
  assert.deepEqual(p.fetched, []);
  p.fire("error", { target: element("script", { src: "/assets/old.js" }) });
  await p.flush();
  assert.equal(p.replaced.length, 1);
});

test("the service worker passes through opaque navigation redirects even with a complete cached shell", async () => {
  // Response.error() supplies the browser's status 0 and empty headers.
  const redirect = Object.defineProperty(Response.error(), "type", { value: "opaqueredirect" });
  const stored = {
    "flowplan-settings": MARKER,
    "flowplan-data-v1": { "/": html(pageA) },
    "flowplan-static-A": { "/_next/static/chunks/a.css": new Response("css"), "/_next/static/chunks/a.js": new Response("js") },
  };
  const handle = worker({ network: () => redirect, stored });
  assert.equal(await handle("/", "navigate"), redirect);
  const proxyError = worker({ network: () => new Response(null, { status: 502 }), stored });
  assert.equal(await (await proxyError("/", "navigate")).text(), pageA);
});

test("the service worker uses the stored root only for valid workspace paths", async () => {
  const handle = worker({
    network: () => new TypeError("offline"),
    stored: {
      "flowplan-settings": MARKER,
      "flowplan-data-v1": { "/": html('<script src="/assets/app.js"></script>') },
      "flowplan-static-A": { "/assets/app.js": new Response("ready") },
    },
  });
  assert.equal(await (await handle("/assets/app.js")).text(), "ready");
  assert.match(await (await handle("/w/page/5a1e3c2d-0000-4000-8000-0000000000a1", "navigate")).text(), /app.js/);
  await assert.rejects(handle("/w/page/token", "navigate"), /is answered by the worker/);
  await assert.rejects(handle("/share/token", "navigate"), /is answered by the worker/);
});

test("every page and answer names the running build", () => {
  const layout = readFileSync("src/routes/__root.tsx", "utf8");
  assert.match(layout, /<meta name=\{BUILD_META\} content=\{build\} \/>/);
  assert.match(layout, /<script nonce=\{nonce\} dangerouslySetInnerHTML=\{\{ __html: selfHealScript\(build\) \}\} \/>/);
  assert.match(readFileSync("app/http-entry.ts", "utf8"), /response\.headers\.set\(BUILD_HEADER, build\)/);
  assert.match(readFileSync("app/globals.css", "utf8"), /--flowplan-styles: 1;/);
  // The script survives a build id with quotes or a closing tag.
  assert.ok(!selfHealScript('x"</script>').includes("</script>"));
});

// The browser's back on phones (modules/settings-kit/phone-back.ts): it closes what lies on
// top and leaves the page under it; a step left by a layer closed otherwise
// is passed over.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { hideLayerState, layerBase, layerDepth, layerMove, layerState, type HistoryState } from "../modules/ui/layer-entry";

const win = new Window({ url: "https://flowplan.test/" });
// happy-dom keeps no history to go through: the tab's entries as a browser
// has them, a step taking effect later.
type Entry = { hash: string; state: HistoryState };
type Tab = { entries: Entry[]; index: number };
let tab: Tab;
const here = () => tab.entries[tab.index];
const push = (entry: Entry) => {
  tab.entries = [...tab.entries.slice(0, tab.index + 1), entry];
  tab.index++;
};
const heard = (...events: string[]) => events.forEach((name) => win.dispatchEvent(new win.Event(name)));
Object.defineProperty(win, "history", {
  value: {
    get state() {
      return here().state;
    },
    pushState: (state: HistoryState) => push({ hash: here().hash, state }),
    replaceState: (state: HistoryState) => {
      here().state = state;
    },
    back: () => win.history.go(-1),
    go: (delta: number) => {
      setTimeout(() => {
        const to = tab.index + delta;
        // Before the first page: the tab's page before Flowplan.
        if (to < 0 || to >= tab.entries.length) return;
        const from = here().hash;
        tab.index = to;
        heard("popstate", ...(here().hash === from ? [] : ["hashchange"]));
      }, 2);
    },
  },
});
Object.defineProperty(win, "matchMedia", { value: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) });
const place = {
  pathname: "/",
  search: "",
  get hash() {
    return here().hash;
  },
  set hash(value: string) {
    push({ hash: value, state: null });
    heard("popstate", "hashchange");
  },
  replace(value: string) {
    tab.entries[tab.index] = { hash: value, state: null };
    heard("popstate", "hashchange");
  },
};
Object.defineProperty(win, "location", { value: place });
const pageGlobals = {
  window: win,
  document: win.document,
  history: win.history,
  location: place,
  HTMLElement: win.HTMLElement,
  KeyboardEvent: win.KeyboardEvent,
  MutationObserver: win.MutationObserver,
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
};
for (const [key, value] of Object.entries(pageGlobals)) Object.assign(globalThis, { [key]: value });
const { installPhoneBack } = await import("../modules/settings-kit/phone-back");
const { addBackCloser } = await import("../modules/settings-kit/app-back");
const { leaveTo, openPlace, replaceHash, installHistory } = await import("../modules/settings-kit/history-nav");

const wait = (ms = 60) => new Promise((done) => setTimeout(done, ms));
// A finger lifted (the browser marks its own events trusted).
const tap = () => {
  const event = new win.Event("pointerup");
  Object.defineProperty(event, "isTrusted", { value: true });
  win.dispatchEvent(event);
};
const sheets: { el: ReturnType<typeof win.document.createElement>; stubborn: boolean }[] = [];
const openSheet = async (stubborn = false) => {
  tap();
  const el = win.document.createElement("div");
  el.setAttribute("role", "dialog");
  el.setAttribute("data-state", "open");
  win.document.body.append(el);
  sheets.push({ el, stubborn });
  await wait(10);
};
const closeSheet = async () => {
  sheets.pop()?.el.remove();
  await wait(10);
};
win.document.addEventListener("keydown", (e) => {
  if (e instanceof win.KeyboardEvent && e.key === "Escape" && sheets.length && !sheets.at(-1)!.stubborn) sheets.pop()!.el.remove();
});
const back = async () => {
  win.history.back();
  await wait(80);
};
let stop: (() => void)[] = [];
beforeEach(async () => {
  stop.forEach((end) => end());
  sheets.splice(0).forEach(({ el }) => el.remove());
  tab = { entries: [{ hash: "#home", state: null }, { hash: "#page=1", state: null }], index: 1 };
  stop = [installHistory(), installPhoneBack()];
  await wait(5);
});
after(async () => {
  stop.forEach((end) => end());
  await win.happyDOM.close();
});

test("a step's depth, its page's entry, and what a move means", () => {
  const one = layerState(null, "k");
  assert.equal(layerDepth(one), 1);
  assert.equal(layerBase(one), "k");
  const two = layerState(one, "other");
  assert.equal(layerDepth(two), 2);
  assert.equal(layerBase(two), "k");
  assert.equal(layerDepth(layerState(two, "k", true)), 2);
  assert.equal(layerDepth({ flowplanLayers: "2" }), 0);
  assert.deepEqual(layerMove(1, 0, 1), { close: 1 });
  assert.deepEqual(layerMove(2, 0, 2), { close: 2 });
  assert.deepEqual(layerMove(2, 1, 1), { close: 1 });
  assert.deepEqual(layerMove(1, 0, 0), { go: -1 });
  assert.deepEqual(layerMove(2, 1, 0), { go: -2 });
  assert.deepEqual(layerMove(0, 1, 0), { go: 1 });
  assert.equal(layerMove(0, 1, 1), null);
});

test("Next.js does not see a layer's step, which it would reload the page for", () => {
  class Pop {
    get state(): HistoryState {
      return this.own;
    }
    constructor(private own: HistoryState) {}
  }
  const seen = (state: HistoryState) => {
    const event = new Pop(state);
    hideLayerState(event);
    return event.state;
  };
  assert.equal(seen(layerState(null, "k")), null);
  const own = { ...layerState(null, "k"), __NA: true };
  assert.equal(seen(own), own);
  const other = { some: 1 };
  assert.equal(seen(other), other);
  assert.equal(seen(null), null);
});

test("back closes the topmost sheet, then the one under it, then leaves the page", async () => {
  await openSheet();
  await openSheet();
  await back();
  assert.equal(sheets.length, 1);
  assert.equal(here().hash, "#page=1");
  await back();
  assert.equal(sheets.length, 0);
  assert.equal(here().hash, "#page=1");
  await back();
  assert.equal(here().hash, "#home");
});

test("two quick backs close two sheets", async () => {
  await openSheet();
  await openSheet();
  win.history.back();
  win.history.back();
  await wait(200);
  assert.equal(sheets.length, 0);
  assert.equal(here().hash, "#page=1");
});

test("a sheet closed by its button leaves no press of back that does nothing", async () => {
  await openSheet();
  await openSheet();
  await closeSheet();
  await closeSheet();
  await back();
  assert.equal(here().hash, "#home");
  // Forward comes to the page; its left step is passed over again.
  win.history.go(1);
  await wait();
  assert.equal(here().hash, "#page=1");
  await back();
  assert.equal(here().hash, "#home");
});

test("the step of a closed sheet serves the next one", async () => {
  await openSheet();
  await closeSheet();
  await openSheet();
  assert.equal(tab.entries.length, 3);
  await back();
  assert.equal(sheets.length, 0);
  assert.equal(here().hash, "#page=1");
});

test("a link followed inside a sheet: back returns to the page once", async () => {
  await openSheet();
  place.hash = "#page=2";
  await closeSheet();
  await back();
  assert.equal(here().hash, "#page=1");
  await back();
  assert.equal(here().hash, "#home");
});

test("after a reload with a sheet open its step is passed over", async () => {
  await openSheet();
  stop.forEach((end) => end());
  sheets.splice(0).forEach(({ el }) => el.remove());
  stop = [installHistory(), installPhoneBack()];
  await back();
  assert.equal(here().hash, "#home");
});

test("a dialog that asks first stays, and back works on it again", async () => {
  await openSheet(true);
  await back();
  await wait(300);
  assert.equal(sheets.length, 1);
  assert.equal(here().hash, "#page=1");
  sheets[0].stubborn = false;
  tap();
  await wait(5);
  await back();
  assert.equal(sheets.length, 0);
  assert.equal(here().hash, "#page=1");
});

test("a menu opened in the navigation closes before it", async () => {
  tap();
  let drawer = true;
  const remove = addBackCloser(() => {
    drawer = false;
    remove();
  });
  await openSheet();
  await back();
  assert.deepEqual([drawer, sheets.length], [true, 0]);
  await back();
  assert.deepEqual([drawer, here().hash], [false, "#page=1"]);
});

test("a layer that opened by itself has its step with the first touch", async () => {
  const el = win.document.createElement("div");
  el.setAttribute("aria-modal", "true");
  win.document.body.append(el);
  sheets.push({ el, stubborn: false });
  await wait(10);
  assert.equal(tab.entries.length, 2);
  tap();
  assert.equal(tab.entries.length, 3);
});

test("closing a record after a menu goes back to where it was opened", async () => {
  place.hash = "#page=2";
  await openSheet();
  await closeSheet();
  leaveTo("#page=1");
  await wait();
  assert.deepEqual([here().hash, tab.index], ["#page=1", 1]);
  // The next record takes the place of this one, not of the menu's step.
  await openSheet();
  await closeSheet();
  replaceHash("#page=3");
  await wait();
  assert.deepEqual([here().hash, tab.index], ["#page=3", 1]);
});

test("a record tapped while the last one still closes stays open", async () => {
  place.hash = "#page=2";
  await openSheet();
  await closeSheet();
  leaveTo("#page=1");
  openPlace("#page=3");
  await wait();
  assert.deepEqual([here().hash, tab.index], ["#page=3", 2]);
  await back();
  assert.equal(here().hash, "#page=1");
});

test("the same address called up again is no step back", async () => {
  Object.defineProperty(win, "navigation", {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      get currentEntry() {
        return { key: `e${tab.index}`, url: `https://flowplan.test/${here().hash}`, index: tab.index };
      },
      entries: () => tab.entries.map((entry, index) => ({ key: `e${index}`, url: `https://flowplan.test/${entry.hash}`, index })),
      traverseTo: () => ({ committed: Promise.resolve(), finished: Promise.resolve() }),
    }),
  });
  try {
    place.hash = "#page=2";
    await openSheet();
    await closeSheet();
    push({ hash: "#page=2", state: null });
    heard("popstate");
    await wait();
    assert.equal(tab.index, 4);
  } finally {
    Reflect.deleteProperty(win, "navigation");
  }
});

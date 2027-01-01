// Back closes an open file viewer (#1639, components/use-viewer-entry.ts):
// the viewer is a step of the tab's history with the same address, and
// closing it any other way leaves no step behind.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
// happy-dom keeps no history to go through: the tab's entries as a browser
// has them – back() takes effect later, a new entry drops the ones after it.
const tab = { entries: [{ hash: "#home", state: null as unknown }], index: 0 };
const push = (entry: { hash: string; state: unknown }) => {
  tab.entries = [...tab.entries.slice(0, tab.index + 1), entry];
  tab.index++;
};
const here = () => tab.entries[tab.index];
const heard = (...events: string[]) => events.forEach((name) => win.dispatchEvent(new win.Event(name)));
Object.defineProperty(win, "history", {
  value: {
    get state() {
      return here().state;
    },
    pushState: (state: unknown) => push({ hash: here().hash, state }),
    replaceState: (state: unknown) => void (here().state = state),
    back: () =>
      void setTimeout(() => {
        const from = here().hash;
        tab.index = Math.max(0, tab.index - 1);
        heard("popstate", ...(here().hash === from ? [] : ["hashchange"]));
      }, 5),
  },
});
const setHash = (hash: string) => {
  push({ hash, state: null });
  heard("popstate", "hashchange");
};
Object.assign(globalThis, { window: win, EventTarget: win.EventTarget, document: win.document, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event });
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { useViewerEntry, viewerEntryLeft } = await import("../components/use-viewer-entry");

let shown: string | null = null;
let set: (value: string | null) => void = () => {};
const before: { current: (() => Promise<boolean>) | null } = { current: null };
function Host() {
  const [value, setValue] = useViewerEntry<string>(before);
  shown = value;
  set = setValue;
  return null;
}
const root = createRoot(document.body.appendChild(document.createElement("div")));
await act(async () => root.render(React.createElement(Host)));
after(async () => {
  await act(async () => root.unmount());
  await win.happyDOM.close();
});
const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 60)));
const put = async (value: string | null) => {
  await act(async () => set(value));
  await settle();
};
const back = async () => {
  window.history.back();
  await settle();
};
const go = async (hash: string) => {
  setHash(hash);
  await settle();
};
const related = () => (window.history.state as Record<string, unknown> | null)?.flowplanRelated;

test("Back closes the viewer and stays on the page", async () => {
  await go("#page=1");
  await put("a.pdf");
  assert.equal(here().hash, "#page=1");
  await back();
  assert.equal(shown, null);
  assert.equal(here().hash, "#page=1");
  await back();
  assert.equal(here().hash, "#home");
});

test("closed by its button it leaves no step: Back goes to the place before the page", async () => {
  await go("#page=2");
  await put("a.pdf");
  await put(null);
  assert.equal(related(), undefined);
  assert.equal(here().hash, "#page=2");
  await back();
  assert.equal(here().hash, "#home");
});

test("another file takes the open one's step; one opened right after closing gets its own", async () => {
  await go("#page=3");
  await put("a.pdf");
  await put("b.pdf");
  await back();
  assert.deepEqual([shown, here().hash], [null, "#page=3"]);
  await put("a.pdf");
  await act(async () => {
    set(null);
    set("b.pdf");
  });
  await settle();
  assert.equal(shown, "b.pdf");
  assert.ok(related());
  await back();
  assert.deepEqual([shown, here().hash], [null, "#page=3"]);
  await back();
  assert.equal(here().hash, "#home");
});

test("a page opened right after closing is not left again", async () => {
  await go("#page=4");
  await put("list.csv");
  await act(async () => {
    set(null);
    await viewerEntryLeft();
    setHash("#page=5");
  });
  await settle();
  assert.equal(here().hash, "#page=5");
  await back();
  assert.equal(here().hash, "#page=4");
  await back();
  assert.equal(here().hash, "#home");
});

test("Back asks first: what cannot be saved keeps the viewer and its step", async () => {
  await go("#page=6");
  await put("a.pdf");
  before.current = async () => false;
  await back();
  assert.equal(shown, "a.pdf");
  assert.ok(related());
  before.current = async () => true;
  await back();
  assert.equal(shown, null);
  assert.equal(here().hash, "#page=6");
  before.current = null;
});

// Back closes an open file viewer (#1639, modules/ui/ui/use-viewer-entry.ts):
// the viewer is a step of the tab's history with the same address, and
// closing it any other way leaves no step behind.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import type { JsonMembers } from "../modules/shared/json-value";

const win = new Window({ url: "https://flowplan.test/" });
// happy-dom keeps no history to go through: the tab's entries as a browser
// has them – back() takes effect later, a new entry drops the ones after it.
type Entry = { hash: string; state: JsonMembers | null };
const first: Entry = { hash: "#home", state: null };
const tab = { entries: [first], index: 0 };
const push = (entry: Entry) => {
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
    pushState: (state: JsonMembers | null) => push({ hash: here().hash, state }),
    replaceState: (state: JsonMembers | null) => {
      here().state = state;
    },
    back: () => {
      setTimeout(() => {
        const from = here().hash;
        tab.index = Math.max(0, tab.index - 1);
        heard("popstate", ...(here().hash === from ? [] : ["hashchange"]));
      }, 5);
    },
  },
});
const setHash = (hash: string) => {
  push({ hash, state: null });
  heard("popstate", "hashchange");
};
Object.assign(globalThis, { window: win, document: win.document, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, IS_REACT_ACT_ENVIRONMENT: true });
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { useViewerEntry, viewerEntryLeft } = await import("../modules/ui/ui/use-viewer-entry");

const before = React.createRef<() => Promise<boolean>>();
const viewer = { shown: "", set: (_value: string | null) => {} };
function Host() {
  const [value, setValue] = useViewerEntry<string>(before);
  return React.createElement("output", {
    ref: () => {
      viewer.shown = value ?? "";
      viewer.set = setValue;
    },
  });
}
const root = createRoot(document.body.appendChild(document.createElement("div")));
await act(async () => root.render(React.createElement(Host)));
after(async () => {
  await act(async () => root.unmount());
  await win.happyDOM.close();
});
const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 60)));
const put = async (value: string | null) => {
  await act(async () => viewer.set(value));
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
const related = () => here().state?.flowplanRelated;

test("Back closes the viewer and stays on the page", async () => {
  await go("#page=1");
  await put("a.pdf");
  assert.equal(here().hash, "#page=1");
  await back();
  assert.equal(viewer.shown, "");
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
  assert.deepEqual([viewer.shown, here().hash], ["", "#page=3"]);
  await put("a.pdf");
  await act(async () => {
    viewer.set(null);
    viewer.set("b.pdf");
  });
  await settle();
  assert.equal(viewer.shown, "b.pdf");
  assert.ok(related());
  await back();
  assert.deepEqual([viewer.shown, here().hash], ["", "#page=3"]);
  await back();
  assert.equal(here().hash, "#home");
});

test("a page opened right after closing is not left again", async () => {
  await go("#page=4");
  await put("list.csv");
  await act(async () => {
    viewer.set(null);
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
  assert.equal(viewer.shown, "a.pdf");
  assert.ok(related());
  before.current = async () => true;
  await back();
  assert.equal(viewer.shown, "");
  assert.equal(here().hash, "#page=6");
  before.current = null;
});

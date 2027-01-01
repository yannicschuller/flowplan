// The page title typed right before the page goes (#1408,
// components/title-save.ts): it leaves with a keepalive request already on
// "beforeunload", while the page still runs – sent only on "pagehide", it was
// lost about one time in ten in Chromium when the next page came at once
// (tests/browser/title-save.spec.ts on CI). "pagehide" still sends it where
// "beforeunload" never came, and the title goes only once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  HTMLElement: win.HTMLElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
});
// Node's own navigator has no onLine: the page is online.
Object.defineProperty(globalThis, "navigator", { value: win.navigator, configurable: true });
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { useTitleSave, titleToSend } = await import("../components/title-save");

type Sent = { url: string; init: RequestInit };
const sent: Sent[] = [];
let answer = () => Promise.resolve(new Response("{}", { status: 200 }));
globalThis.fetch = ((url: string, init: RequestInit) => {
  sent.push({ url, init });
  return answer();
}) as typeof fetch;

type Hook = ReturnType<typeof useTitleSave>;
async function mount(title = "Alt", answered: () => unknown = () => ({ ok: true })) {
  const saved: string[] = [];
  const states: string[] = [];
  let hook: Hook | null = null;
  function Probe() {
    hook = useTitleSave({
      pageId: "p1",
      title,
      untitled: "Ohne Titel",
      onTitle: (value) => {
        saved.push(value);
        return answered();
      },
      onState: (state) => states.push(state),
    });
    return null;
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(Probe)));
  return { hook: () => hook!, saved, states, unmount: () => act(async () => root.unmount()) };
}
const leave = (type: "beforeunload" | "pagehide") => window.dispatchEvent(new win.Event(type) as unknown as Event);
const bodyOf = (s: Sent) => JSON.parse(String(s.init.body));

test("titleToSend: an unchanged title sends nothing, an emptied one becomes a page without a name", () => {
  assert.equal(titleToSend("", "Alt", "Ohne Titel"), "Ohne Titel");
  assert.equal(titleToSend("  ", "Alt", "Untitled"), "Untitled");
  // Without a name already, in whatever language.
  assert.equal(titleToSend("", "Untitled", "Ohne Titel"), null);
  assert.equal(titleToSend("Alt", "Alt", "Ohne Titel"), null);
  assert.equal(titleToSend("Neu", "Alt", "Ohne Titel"), "Neu");
});

test("an emptied title reaches the server, so a reload does not bring the old one back", async () => {
  sent.length = 0;
  const view = await mount();
  await act(async () => view.hook().change(""));
  await act(async () => view.hook().flush());
  assert.deepEqual(view.saved, ["Ohne Titel"]);
  assert.equal(view.states.at(-1), "saved");
  await view.unmount();
});

test("a title typed right before the page goes leaves on beforeunload, once", async () => {
  sent.length = 0;
  const view = await mount();
  await act(async () => view.hook().change("Sofort"));
  assert.equal(sent.length, 0, "within the pause nothing is sent yet");
  leave("beforeunload");
  assert.equal(sent.length, 1, "sent at once on beforeunload, while the page still runs");
  assert.equal(sent[0].url, "/api/command");
  assert.equal(sent[0].init.method, "POST");
  assert.equal(sent[0].init.keepalive, true);
  assert.deepEqual(bodyOf(sent[0]), { action: "page.update", pageId: "p1", patch: { title: "Sofort" } });
  // pagehide right after: nothing waits any more, the title goes once.
  leave("pagehide");
  await act(async () => new Promise((done) => setTimeout(done, 700)));
  assert.equal(sent.length, 1);
  assert.deepEqual(view.saved, [], "not sent a second time by the pause or the cleanup");
  // The leaving was called off: the answer sets the state back to saved.
  assert.equal(view.states.at(-1), "saved");
  await view.unmount();
  assert.deepEqual(view.saved, []);
});

test("pagehide alone still sends it (no beforeunload, e.g. Safari on iOS)", async () => {
  sent.length = 0;
  const view = await mount();
  await act(async () => view.hook().change("Nur pagehide"));
  leave("pagehide");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].init.keepalive, true);
  assert.deepEqual(bodyOf(sent[0]).patch, { title: "Nur pagehide" });
  leave("beforeunload");
  assert.equal(sent.length, 1);
  await view.unmount();
});

test("nothing waiting: leaving sends nothing", async () => {
  sent.length = 0;
  const view = await mount();
  leave("beforeunload");
  leave("pagehide");
  // Back to the saved title: nothing waits.
  await act(async () => view.hook().change("Neu"));
  await act(async () => view.hook().change("Alt"));
  leave("beforeunload");
  assert.equal(sent.length, 0);
  await view.unmount();
});

test("a refused request on leaving that was called off shows as failed", async () => {
  sent.length = 0;
  answer = () => Promise.resolve(new Response("{}", { status: 423 }));
  const view = await mount();
  await act(async () => view.hook().change("Gesperrt"));
  leave("beforeunload");
  await act(async () => new Promise((done) => setTimeout(done, 0)));
  assert.equal(sent.length, 1);
  assert.equal(view.states.at(-1), "failed");
  answer = () => Promise.resolve(new Response("{}", { status: 200 }));
  await view.unmount();
});

test("after the page goes away, the listeners go too", async () => {
  sent.length = 0;
  const view = await mount();
  await view.unmount();
  leave("beforeunload");
  leave("pagehide");
  assert.equal(sent.length, 0);
});

test("a title on its way when the page goes is sent again: the browser drops that request with the page", async () => {
  sent.length = 0;
  let answered = () => {};
  const view = await mount("Alt", () => new Promise<void>((done) => (answered = done)));
  await act(async () => view.hook().change("Unterwegs"));
  await act(async () => view.hook().flush());
  assert.equal(sent.length, 0, "the page's own save has it");
  leave("beforeunload");
  leave("pagehide");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].init.keepalive, true);
  assert.deepEqual(bodyOf(sent[0]).patch, { title: "Unterwegs" });
  await act(async () => answered());
  // Answered: nothing is on its way any more.
  leave("beforeunload");
  assert.equal(sent.length, 1);
  await view.unmount();
});

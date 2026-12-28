// The page title typed right before the page goes (#1408,
// modules/documents/ui/title-save.ts): it leaves with a keepalive request already on
// "beforeunload", while the page still runs – sent only on "pagehide", it was
// lost about one time in ten in Chromium when the next page came at once
// (tests/browser/title-save.spec.ts on CI). "pagehide" still sends it where
// "beforeunload" never came, and the title goes only once.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import type { CommandAnswer } from "../modules/shared/command-answer";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
// Node's own navigator has no onLine: the page is online.
const browser = {
  window: win, document: win.document, navigator: win.navigator,
  HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event,
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [name, value] of Object.entries(browser)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });

const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { createTitleSaver, useTitleSave, titleToSend } = await import("../modules/documents/ui/title-save");

type Sent = { url: string; init: RequestInit };
const sent: Sent[] = [];
let answer = () => Promise.resolve(new Response("{}", { status: 200 }));
mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
  sent.push({ url, init });
  return answer();
});

type Hook = ReturnType<typeof useTitleSave>;
async function mount(title = "Alt", answered: () => CommandAnswer | Promise<CommandAnswer> = () => ({ ok: true })) {
  const saved: string[] = [];
  const states: string[] = [];
  let hook: Hook | null = null;
  function Probe() {
    hook = useTitleSave({
      pageId: "p1",
      title,
      onTitle: async (value) => {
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
const leave = (type: "beforeunload" | "pagehide") => window.dispatchEvent(new Event(type));
const bodyOf = (s: Sent) => JSON.parse(String(s.init.body));

test("titleToSend: an empty or unchanged title sends nothing", () => {
  assert.equal(titleToSend("", "Alt"), null);
  assert.equal(titleToSend("  ", "Alt"), null);
  assert.equal(titleToSend("Alt", "Alt"), null);
  assert.equal(titleToSend("Neu", "Alt"), "Neu");
});

test("a title typed right before the page goes leaves on beforeunload, once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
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
  await act(async () => t.mock.timers.tick(700));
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

test("the page leaves while an older title travels: only the newest title's answer counts", async () => {
  const settled = () => new Promise((done) => setImmediate(done));
  for (const newest of [true, false]) {
    answer = () => Promise.resolve(new Response("{}", { status: newest ? 200 : 500 }));
    let answerOlder: (value: CommandAnswer) => void = () => {};
    const states: string[] = [];
    const saver = createTitleSaver({
      pageId: "p1",
      title: "Alt",
      delay: 60_000,
      onTitle: () => new Promise((done) => (answerOlder = done)),
      onState: (state) => states.push(state),
    });
    saver.change("Neu");
    saver.flush();
    await settled();
    saver.change("Neuer");
    saver.leave();
    await settled();
    answerOlder(newest ? null : { ok: true });
    await settled();
    assert.equal(states.at(-1), newest ? "saved" : "failed");
  }
  answer = () => Promise.resolve(new Response("{}", { status: 200 }));
});

test("a title on its way when the page goes is sent again: the browser drops that request with the page", async () => {
  sent.length = 0;
  let answered = () => {};
  const view = await mount("Alt", () => new Promise<CommandAnswer>((done) => (answered = () => done({ ok: true }))));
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

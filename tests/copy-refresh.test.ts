// A page opened from the offline copy (public/sw.js) loads what the server
// has once the service worker says that it answers, not only with the next
// timed refresh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
const said: unknown[] = [];
const worker = Object.assign(new EventTarget(), { controller: { postMessage: (data: unknown) => said.push(data) } });
class Stream {
  static last: Stream;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 1;
  constructor() {
    Stream.last = this;
  }
  close() {}
}
Object.assign(globalThis, { window: win, EventTarget: win.EventTarget, document: win.document, location: win.location, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, CustomEvent: win.CustomEvent, EventSource: Stream });
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "", serviceWorker: worker }, configurable: true });
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { CHAT_CHANGED_EVENT, useWorkspaceSignals } = await import("../components/use-workspace-signals");

test("the server answers: the tree and the open page are loaded again, once", async () => {
  const asked: unknown[] = [];
  const openPage = { current: "p" };
  const refresh = async (only: unknown) => void asked.push(only);
  function App() {
    useWorkspaceSignals("u", "w", openPage, refresh);
    return null;
  }
  const root = createRoot(win.document.body.appendChild(win.document.createElement("div")) as unknown as HTMLElement);
  await React.act(async () => root.render(React.createElement(App)));
  assert.deepEqual(said.splice(0), [{ type: "flowplan-start" }]);
  const wait = () => new Promise((resolve) => setTimeout(resolve, 1300));
  const answered = () => worker.dispatchEvent(new MessageEvent("message", { data: { type: "flowplan-answered" } }));
  // The start of the stream alone loads nothing: the page comes from the server.
  await React.act(async () => Stream.last.onmessage?.({ data: '{"type":"ready"}' }));
  worker.dispatchEvent(new MessageEvent("message", { data: { type: "flowplan-offline-refresh" } }));
  await wait();
  assert.deepEqual(asked, []);
  answered();
  await wait();
  assert.deepEqual(asked, [{ boot: true, page: true }]);
  await React.act(async () => root.unmount());
  answered();
  await wait();
  assert.equal(asked.length, 1);
});

test("the chat hears once that signals arrive from here on, and after a reconnect that all may have changed", async () => {
  const heard: unknown[] = [];
  const hear = (e: unknown) => heard.push((e as CustomEvent).detail);
  win.addEventListener(CHAT_CHANGED_EVENT, hear as never);
  const openPage = { current: null };
  const refresh = async () => {};
  function App() {
    useWorkspaceSignals("u", "w", openPage, refresh);
    return null;
  }
  const root = createRoot(win.document.body.appendChild(win.document.createElement("div")) as unknown as HTMLElement);
  await React.act(async () => root.render(React.createElement(App)));
  const say = (event: object) => React.act(async () => Stream.last.onmessage?.({ data: JSON.stringify(event) }));
  assert.deepEqual(heard, []);
  await say({ type: "ready" });
  assert.deepEqual(heard, [[]]);
  await say({ type: "changed", parts: ["chat"], chats: ["c"] });
  // The stream breaks and comes back.
  await React.act(async () => Stream.last.onerror?.());
  await say({ type: "ready" });
  assert.deepEqual(heard, [[], ["c"], null]);
  await React.act(async () => root.unmount());
  win.removeEventListener(CHAT_CHANGED_EVENT, hear as never);
});

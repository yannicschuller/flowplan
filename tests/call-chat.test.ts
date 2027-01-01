// The chat beside a call keeps only its latest lines (components/calls/
// call-session.ts CHAT_KEEP; a conversation's: the latest 40). Once full, a
// new line takes the place of the oldest: it still scrolls into view, and
// the call's own chat counts as read while it is open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";
import type { CallSession, SessionView } from "../components/calls/call-session";

registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "next/error"
      ? { url: "stub:next-error", shortCircuit: true }
      : specifier === "next/dynamic"
        ? { url: new URL("./helpers/next-dynamic.ts", import.meta.url).href, shortCircuit: true }
        : next(specifier, context),
  load: (url, context, next) => {
    const source = url === "stub:next-error" ? "export const catchError = (view) => view; export default null;" : /\.css(\?|$)/.test(url) ? "" : null;
    return source === null ? next(url, context) : { format: "module", shortCircuit: true, source };
  },
});
const win = new Window({ url: "https://flowplan.test/" });
const NAMES = ["localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "SVGElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "PointerEvent", "KeyboardEvent", "FocusEvent", "MutationObserver", "DOMRect"] as const;
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  location: win.location,
  ...Object.fromEntries(NAMES.map((name) => [name, win[name]])),
  matchMedia: win.matchMedia.bind(win),
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  IS_REACT_ACT_ENVIRONMENT: true,
});
// What the list scrolled to.
let shown = "";
win.Element.prototype.scrollIntoView = function (this: { textContent: string | null }) {
  shown = this.textContent ?? "";
};
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Chat } = await import("../components/calls/call-panel");
const { ConversationCallChat } = await import("../components/calls/call-conversation-chat");
const { CHAT_CHANGED_EVENT } = await import("../components/use-workspace-signals");

const lines = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ id: `l${from + i}`, from: "p", name: "Ada", text: `Zeile ${from + i}`, at: from + i, mine: false }));

test("the call's own chat, full: a new line scrolls into view and counts as read, also after the tab was away", async () => {
  let read = 0;
  const session = { readChat: () => void read++ } as unknown as CallSession;
  const root = createRoot(document.createElement("div"));
  const show = (from: number, to: number, active: boolean) => act(async () => root.render(h(Chat, { view: { chat: lines(from, to), speaker: false } as unknown as SessionView, session, active })));
  await show(1, 200, true);
  assert.deepEqual([shown, read], ["AdaZeile 200", 1]);
  await show(2, 201, true);
  assert.deepEqual([shown, read], ["AdaZeile 201", 2]);
  // Another tab in front: not read; read once it is back.
  await show(3, 202, false);
  assert.equal(read, 2);
  await show(3, 202, true);
  assert.deepEqual([shown, read], ["AdaZeile 202", 3]);
  await act(async () => root.unmount());
});

test("a conversation's chat in the call, full: a new message scrolls into view", async () => {
  let last = 40;
  globalThis.fetch = (async () =>
    Response.json({ channel: { mayPost: false }, refs: { users: {}, pages: {} }, messages: lines(last - 39, last).map((l) => ({ id: l.id, text: l.text, author: { id: "p", name: l.name }, attachments: [], deleted: false })) })) as typeof fetch;
  const root = createRoot(document.createElement("div"));
  const settle = (work: () => unknown) => act(async () => (await work(), void (await new Promise((done) => setTimeout(done, 30)))));
  await settle(() => root.render(h(ConversationCallChat, { channelId: "c", self: { id: "me", name: "Ich" }, mayWrite: false })));
  assert.equal(shown, "AdaZeile 40");
  last = 41;
  await settle(() => window.dispatchEvent(new CustomEvent(CHAT_CHANGED_EVENT, { detail: ["c"] })));
  assert.equal(shown, "AdaZeile 41");
  await act(async () => root.unmount());
});

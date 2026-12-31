// A conversation opened at a linked message far back, then as it is (its
// entry in the sidebar): the newest messages are loaded, and in view
// (components/chat/chat-conversation.tsx). happy-dom has no layout, so every
// message is 40 px high here, in a list of 400 px.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";
import type { ChatContext } from "../components/chat/chat-view";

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
const NAMES = ["localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "SVGElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "PointerEvent", "KeyboardEvent", "FocusEvent", "MutationObserver", "DOMRect"] as const;
Object.assign(globalThis, {
  window: win,
  document: win.document,
  location: win.location,
  ...Object.fromEntries(NAMES.map((name) => [name, win[name]])),
  matchMedia: win.matchMedia.bind(win),
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  IS_REACT_ACT_ENVIRONMENT: true,
});
const HEIGHT = 400,
  LINE = 40;
const proto = win.HTMLElement.prototype as unknown as HTMLElement;
const lines = (box: Element) => [...box.querySelectorAll("[data-chat-message]")];
const isList = (el: Element) => el.classList.contains("chat-messages");
const tops = new WeakMap<Element, number>();
Object.defineProperties(proto, {
  clientHeight: { get(this: Element) { return isList(this) ? HEIGHT : 0; } },
  scrollHeight: { get(this: Element) { return isList(this) ? Math.max(HEIGHT, lines(this).length * LINE) : 0; } },
  scrollTop: {
    // A list that gets shorter loses its place, as in the browser.
    get(this: HTMLElement) { return (this.scrollTop = tops.get(this) ?? 0), tops.get(this)!; },
    set(this: HTMLElement, y: number) { tops.set(this, Math.max(0, Math.min(y, this.scrollHeight - this.clientHeight))); },
  },
});
proto.getBoundingClientRect = function (this: HTMLElement) {
  const box = this.closest<HTMLElement>(".chat-messages");
  if (!box || box === this) return { top: 0, height: HEIGHT } as DOMRect;
  return { top: lines(box).indexOf(this) * LINE - box.scrollTop, height: LINE } as DOMRect;
};

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ChatConversation } = await import("../components/chat/chat-conversation");

const CHANNEL = "33333333-3333-4333-8333-333333333333";
const uuid = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, "0")}`;
const stored = Array.from({ length: 200 }, (_, i) => ({
  id: uuid(i + 1), channelId: CHANNEL, seq: i + 1, author: { id: "ben", name: "Ben" }, text: `Zeile ${i + 1}`, cipher: null, threadId: null, alsoChannel: false, replyCount: 0, lastReplyAt: null,
  createdAt: i * 1000, editedAt: null, deleted: false, reactions: [], attachments: [], links: [], mayEdit: false, mayDelete: false,
}));
const channel = { id: CHANNEL, kind: "channel", general: true, name: "", lastSeq: 200, unread: 0, mentions: 0, notify: "all", encrypted: false, mayPost: false, rules: {} };
globalThis.fetch = (async (url: string) => {
  const { pathname, searchParams: q } = new URL(url, "https://flowplan.test");
  // On its way: what is there meanwhile is drawn.
  await new Promise((done) => setTimeout(done, 30));
  void document.querySelector(".chat-messages")?.scrollTop;
  if (pathname === "/api/chat/thread") return Response.json({ parent: stored.find((m) => m.id === q.get("message")), replies: [], refs: { users: {}, pages: {} } });
  if (pathname !== "/api/chat/messages") return Response.json({ scheduled: [], channels: [], direct: [] });
  const all = stored.filter((m) => m.seq < Number(q.get("before") ?? Infinity));
  return Response.json({ channel, messages: all.slice(-Number(q.get("limit"))), refs: { users: {}, pages: {} }, hasOlder: all.length > Number(q.get("limit")) });
}) as typeof fetch;

test("the conversation itself, opened from a linked message far back, shows its newest messages", async () => {
  const ctx = { workspaceId: "w", me: { id: "me", name: "Ada" }, members: [], spaces: [], writableSpaces: null, pages: [], onOpenPage() {}, navigate() {} } as ChatContext;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const inView = () => {
    const box = host.querySelector<HTMLElement>(".chat-messages")!;
    return lines(box).filter((el) => (({ top, height }) => top >= 0 && top + height <= HEIGHT)(el.getBoundingClientRect())).map((el) => el.getAttribute("data-chat-message"));
  };
  const open = async (messageId: string | null, wanted: string) => {
    await act(async () => root.render(h(ChatConversation, { ctx, channelId: CHANNEL, messageId, pane: false, onBack: null })));
    for (const end = Date.now() + 10_000; !inView().includes(wanted) && Date.now() < end; ) await act(async () => void (await new Promise((done) => setTimeout(done, 20))));
    assert.ok(inView().includes(wanted), `in view: ${inView().map((id) => Number(id!.slice(-12)))}`);
  };
  try {
    await open(uuid(60), uuid(60));
    await open(null, uuid(200));
    // And back to the link.
    await open(uuid(60), uuid(60));
  } finally {
    await act(async () => root.unmount());
  }
});

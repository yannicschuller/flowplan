// An open conversation (components/chat/chat-conversation.tsx) against a
// small chat server: the messages are not drawn again while someone writes,
// with each round of presence, or when the server says the same once more –
// only the one that changed is.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";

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
  CSS: { escape: (s: string) => s },
  matchMedia: win.matchMedia.bind(win),
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  IS_REACT_ACT_ENVIRONMENT: true,
});
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ChatConversation } = await import("../components/chat/chat-conversation");
const { refreshPresence } = await import("../components/chat/presence");
const { CHAT_CHANGED_EVENT, CHAT_TYPING_EVENT } = await import("../components/use-workspace-signals");

const CHANNEL = "33333333-3333-4333-8333-333333333333";
const people = [{ id: "ich", name: "Ich" }, { id: "ada", name: "Ada" }];
// Which messages were drawn: `mayDelete` is read by a message alone.
let drawn: string[] = [];
const texts = new Map(Array.from({ length: 30 }, (_, i) => [`m${i + 1}`, `Zeile ${i + 1}`]));
const view = (id: string, seq: number, text: string) => {
  const m = { id, channelId: CHANNEL, seq, author: people[1], text, cipher: null, threadId: null, alsoChannel: false, replyCount: 0, lastReplyAt: null, createdAt: Date.UTC(2031, 2, 3, 10) + seq * 1000, editedAt: null, deleted: false, reactions: [], attachments: [], links: [], mayEdit: false };
  // Not enumerable: comparing two copies of a message does not count as drawing.
  return Object.defineProperty(m, "mayDelete", { get: () => (drawn.push(id), false) });
};
const channel = () => ({
  id: CHANNEL, workspaceId: "w", kind: "direct", spaceId: null, name: null, general: false, topic: null, private: false, archived: false, encrypted: false, members: people.map((p) => ({ ...p })),
  lastSeq: texts.size, readSeq: texts.size, lastMessageAt: 1, unread: 0, mentions: 0, notify: "all", notifyOwn: false, mayPost: true, mayManage: false, mayDelete: false, receipts: [], icon: null, description: null, linkedPage: null,
  rules: { post: "all", mention: "all", call: "all", threadsOnly: false, slowMode: 0, voice: false }, joined: true, mutedUntil: null, mayPostTop: true, mayReply: true, mayAlsoChannel: true, mayMentionChannel: true, mayCall: false, mayAdmin: false,
});
let state = "online";
globalThis.fetch = (async (url: string) => {
  const path = new URL(url, "https://flowplan.test").pathname;
  const answer = (data: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: async () => data }) as Response;
  if (path === "/api/chat/messages") return answer({ channel: channel(), messages: [...texts].map(([id, text], i) => view(id, i + 1, text)), refs: { users: {}, pages: {} }, hasOlder: false, pinned: [] });
  if (path === "/api/chat/presence") return answer({ people: { ada: { state, call: false } } });
  if (path === "/api/chat/channels") return answer({ enabled: true, retentionDays: null, showTyping: true, channels: [], direct: [channel()] });
  if (path === "/api/chat/scheduled") return answer({ scheduled: [] });
  if (path === "/api/chat/typing") return answer({ typing: [] });
  return answer({});
}) as typeof fetch;

const ctx = { workspaceId: "w", me: people[0], members: people, spaces: [], writableSpaces: null, pages: [], onOpenPage: () => {}, navigate: () => {} };
const box = document.createElement("div");
document.body.append(box);
const root = createRoot(box);
after(() => act(async () => root.unmount()));
const settle = (work: () => unknown = () => {}) => act(async () => (await work(), void (await new Promise((done) => setTimeout(done, 40)))));
const during = async (work: () => unknown) => {
  drawn = [];
  await settle(work);
  return [...new Set(drawn)];
};
const text = (selector: string) => box.querySelector(selector)?.textContent ?? "";

test("who writes and who is there show without drawing the messages again", async () => {
  await settle(() => root.render(h(ChatConversation, { ctx, channelId: CHANNEL, messageId: null, pane: false, onBack: null } as never)));
  assert.equal(box.querySelectorAll("[data-chat-message]").length, 30);
  assert.equal(new Set(drawn).size, 30, "drawing is noticed");
  assert.match(text(".chat-header"), /Online/);
  const typing = (stop = false) => window.dispatchEvent(new CustomEvent(CHAT_TYPING_EVENT, { detail: { type: "typing", chat: CHANNEL, thread: null, user: "ada", ...(stop ? { stop: true } : {}) } }));
  assert.deepEqual(await during(() => typing()), []);
  assert.match(text("[data-chat-typing]"), /Ada/);
  assert.deepEqual(await during(() => typing(true)), []);
  assert.equal(text("[data-chat-typing]"), "");
  state = "away";
  assert.deepEqual(await during(() => refreshPresence("w")), []);
  assert.doesNotMatch(text(".chat-header"), /Online/);
});

test("a message that comes or changes is drawn, the others stay", async () => {
  const signal = () => window.dispatchEvent(new CustomEvent(CHAT_CHANGED_EVENT, { detail: [CHANNEL] }));
  assert.deepEqual(await during(signal), [], "the same again");
  texts.set("m31", "Zeile 31");
  assert.deepEqual(await during(signal), ["m31"]);
  texts.set("m7", "Zeile 7, geändert");
  assert.deepEqual(await during(signal), ["m7"]);
  assert.match(text('[data-chat-message="m7"]'), /geändert/);
});

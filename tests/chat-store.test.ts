// The chat's list in a tab (components/chat/chat-store.ts) against a small
// chat server: a live signal fetches the conversations it names and nothing
// else, what was read on another device comes along, and the whole list
// comes after a reconnect and when the tab is shown again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win, document: win.document, location: win.location, localStorage: win.localStorage, sessionStorage: win.sessionStorage,
  HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, CustomEvent: win.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
});
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { conversationOf, loadChatList, patchConversation, useChatList } = await import("../components/chat/chat-store");
const { CHAT_CHANGED_EVENT } = await import("../components/use-workspace-signals");

type Row = { id: string; kind: "channel" | "direct"; lastSeq: number; readSeq: number; unread: number };
const stored: Row[] = ["a", "b", "c"].map((id) => ({ id, kind: "channel", lastSeq: 1, readSeq: 1, unread: 0 }));
let asked: (string | null)[] = [];
let gate: Promise<void> | null = null;
// GET /api/chat/channels as lib/chat.ts listChannels answers it.
globalThis.fetch = (async (url: string) => {
  const ids = new URL(url, "https://flowplan.test").searchParams.get("ids");
  asked.push(ids);
  const rows = stored.filter((c) => !ids || ids.split(",").includes(c.id)).map((c) => ({ ...c }));
  const answer = Response.json({
    enabled: true, retentionDays: null,
    channels: rows.filter((c) => c.kind === "channel"), direct: rows.filter((c) => c.kind === "direct"),
    ...(ids ? { order: stored.map((c) => [c.id, c.lastSeq, c.readSeq]) } : {}),
  });
  await gate;
  return answer;
}) as typeof fetch;
const root = createRoot(document.createElement("div"));
const View = () => {
  useChatList("w1");
  return null;
};
const settle = (ms = 50) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
const said = (ids: string[] | null) => window.dispatchEvent(new CustomEvent(CHAT_CHANGED_EVENT, { detail: ids }));
const unread = () => ["a", "b", "c", "d"].map((c) => conversationOf("w1", c)?.unread);
await act(async () => root.render(createElement(View)));
await settle();

test("a signal fetches what it names, once for a burst", async () => {
  assert.deepEqual(asked, [null]);
  asked = [];
  Object.assign(stored[1], { lastSeq: 3, unread: 2 });
  said(["b"]);
  said(["b", "elsewhere"]);
  await settle(900);
  assert.deepEqual(asked, ["b,elsewhere"]);
  assert.deepEqual(unread(), [0, 2, 0, undefined]);
});

test("read on another device, a new conversation and one no longer there come with any signal", async () => {
  asked = [];
  Object.assign(stored[1], { readSeq: 3, unread: 0 });
  stored.push({ id: "d", kind: "channel", lastSeq: 1, readSeq: 0, unread: 1 });
  stored.splice(2, 1);
  Object.assign(stored[0], { lastSeq: 2, unread: 1 });
  said(["a"]);
  await settle(900);
  assert.deepEqual(asked, ["a", "b,d"]);
  assert.deepEqual(unread(), [1, 0, undefined, 1]);
  // Read here: known already, nothing to ask for.
  asked = [];
  patchConversation("w1", "a", { unread: 0, mentions: 0, readSeq: 2 });
  Object.assign(stored[0], { readSeq: 2, unread: 0 });
  said(["d"]);
  await settle(900);
  assert.deepEqual(asked, ["d"]);
});

test("read here while an answer is on its way: it stays read, unless the server never hears of it", async () => {
  for (const ask of [() => said(["a"]), () => loadChatList("w1")]) {
    const seq = ++stored[0].lastSeq;
    stored[0].unread = 1;
    const held = Promise.withResolvers<void>();
    gate = held.promise;
    void ask();
    await settle(900);
    patchConversation("w1", "a", { unread: 0, mentions: 0, readSeq: seq });
    gate = null;
    held.resolve();
    await settle();
    assert.equal(conversationOf("w1", "a")?.unread, 0);
    Object.assign(stored[0], { readSeq: seq, unread: 0 });
  }
  const seq = ++stored[0].lastSeq;
  stored[0].unread = 1;
  patchConversation("w1", "a", { unread: 0, mentions: 0, readSeq: seq });
  patchConversation("w1", "a", { readSeq: 0 });
  await act(() => loadChatList("w1"));
  assert.equal(conversationOf("w1", "a")?.unread, 1);
  Object.assign(stored[0], { readSeq: seq, unread: 0 });
});

test("the signals begin: what changed just before is found without the whole list", async () => {
  asked = [];
  Object.assign(stored[2], { lastSeq: 2, unread: 2 });
  said([]);
  await settle(900);
  assert.deepEqual(asked, ["a", "d"]);
  assert.equal(conversationOf("w1", "d")?.unread, 2);
  Object.assign(stored[2], { lastSeq: 1, unread: 1 });
  said(["d"]);
  await settle(900);
});

test("the whole list after a reconnect, when asked for, and when asking by id failed", async () => {
  asked = [];
  said(null);
  await settle(2500);
  assert.deepEqual(asked, [null]);
  await act(() => loadChatList("w1"));
  assert.deepEqual(asked, [null, null]);
  const answer = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ error: "x" }, { status: 503 })) as typeof fetch;
  said(["a"]);
  await settle(900);
  globalThis.fetch = answer;
  assert.deepEqual(unread(), [0, 0, undefined, 1], "what is known stays");
  asked = [];
  said(["d"]);
  await settle(900);
  assert.deepEqual(asked, [null]);
  await act(async () => root.unmount());
});

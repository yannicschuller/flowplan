import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import { after, afterEach, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { PENDING_SEQ, type ChatMessage } from "../modules/chat/chat-client";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
const requests: { url: string; reply: (response: Response) => void; reject: (reason: Error) => void }[] = [];
function request(url: string) {
  const pending = Promise.withResolvers<Response>();
  requests.push({ url, reply: pending.resolve, reject: pending.reject });
  return pending.promise;
}
const globals = {
  window: win, document: win.document, location: win.location, CustomEvent: win.CustomEvent, Element: win.Element,
  HTMLElement: win.HTMLElement, Node: win.Node, HTMLInputElement: win.HTMLInputElement, HTMLTextAreaElement: win.HTMLTextAreaElement,
  getComputedStyle: win.getComputedStyle.bind(win), MutationObserver: win.MutationObserver, Event: win.Event,
  requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  fetch: request, IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(globals)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}
afterEach(() => win.happyDOM.abort());
after(() => win.close());
const { createRoot } = await import("react-dom/client");
const { useConversation, useThread } = await import("../modules/chat/ui/use-conversation");
const { useConversationCall } = await import("../modules/chat/ui/chat-call");
const { useTypers, useTypingSender } = await import("../modules/chat/ui/typing");
const { useChatList, loadChatList, conversationOf } = await import("../modules/chat/ui/chat-store");
const { usePresence } = await import("../modules/chat/ui/presence");

function mount<T>(t: TestContext, useValue: (room: string) => T) {
  requests.length = 0;
  const root = createRoot(document.createElement("div"));
  let value: T;
  function Probe({ room }: { room: string }) {
    value = useValue(room);
    return null;
  }
  t.after(() => act(() => root.unmount()));
  return {
    render: async (room: string) => { await act(async () => root.render(createElement(Probe, { room }))); },
    read: () => value,
  };
}
type TestChannel = { id: string; kind?: string; name?: string; mayPost?: boolean; mayPostTop?: boolean; lastSeq?: number; rules?: Record<string, boolean>; notify?: string };
type ChatResponse =
  | { channel: TestChannel; messages: ChatMessage[]; refs: typeof refs; hasOlder?: boolean; hasNewer?: boolean }
  | { parent: ChatMessage; replies: ChatMessage[]; refs: typeof refs }
  | { right: "speak" | "listen" }
  | { typing: { userId: string; threadId: string | null }[] }
  | { channels: TestChannel[]; direct: TestChannel[] }
  | { people: Record<string, { state: "online" }> }
  | { scheduled: { id: string; text: string; sendAt: number }[] };

async function answer(index: number, data: ChatResponse) {
  assert.ok(requests[index], JSON.stringify(requests.map((r) => r.url)));
  await act(async () => { requests[index].reply(Response.json(data)); });
}
async function signal(name: string, detail: string[] | { chat: string; user: string; thread: string | null; stop: boolean }) {
  await act(async () => { win.dispatchEvent(new win.CustomEvent(name, { detail })); });
}
const refs = { users: {}, pages: {} };
function message(id: string, seq = 1): ChatMessage {
  return { id, seq, channelId: "room", author: null, text: id, cipher: null, threadId: null, alsoChannel: false,
    replyCount: 0, lastReplyAt: null, createdAt: 0, editedAt: null, deleted: false, reactions: [], attachments: [],
    links: [], mayEdit: false, mayDelete: false };
}
const page = (room: string, seq: number) => ({ channel: { id: room }, messages: [message(room, seq)], hasOlder: true, refs });
const thread = (id: string) => ({ parent: message(id), replies: [], refs });

test("thread switches ignore late loads and old send callbacks, even after reopening", async (t) => {
  const view = mount(t, (id) => useThread("room", id));
  await view.render("one");
  const old = view.read();
  await view.render("two");
  await answer(1, thread("two"));
  await answer(0, thread("one"));
  await act(async () => old.put([message("old")]));
  assert.equal(view.read().parent?.id, "two");
  assert.deepEqual(view.read().replies, []);
  await view.render("one");
  await act(async () => old.put([message("old")]));
  assert.deepEqual(view.read().replies, []);
});

test("thread refresh preserves failed replies and a later retry replaces them", async (t) => {
  const view = mount(t, (id) => useThread("room", id));
  await view.render("parent");
  await answer(0, thread("parent"));
  const failed = { ...message("unsent", PENDING_SEQ), failed: true, threadId: "parent" };
  await act(async () => view.read().put([failed]));
  await signal("flowplan:chat-changed", ["room"]);
  await answer(1, thread("parent"));
  assert.deepEqual(view.read().replies, [failed]);
  await signal("flowplan:chat-changed", ["room"]);
  const sent = { ...failed, failed: false, seq: 2 };
  await answer(2, { ...thread("parent"), replies: [sent] });
  assert.deepEqual(view.read().replies, [sent]);
});

test("a late history page and refresh cannot enter a different room", async (t) => {
  const view = mount(t, (id) => useConversation(id, null));
  await view.render("a");
  await answer(0, page("a", 5));
  const older = view.read().loadOlder();
  const refresh = view.read().catchUp();
  await view.render("b");
  await answer(3, page("b", 10));
  await answer(2, page("a", 6));
  await answer(1, { ...page("a", 4), messages: [message("old", 4)] });
  await Promise.all([older, refresh]);
  assert.equal(view.read().channel?.id, "b");
  assert.deepEqual(view.read().messages.map((m) => m.id), ["b"]);
});

test("a delayed refresh cannot undo a newer page or discard failed posts across a gap", async (t) => {
  const view = mount(t, (id) => useConversation(id, null));
  await view.render("room");
  await answer(0, page("room", 5));
  const failed = { ...message("retry", PENDING_SEQ), failed: true };
  await act(async () => view.read().put([failed]));
  const first = view.read().catchUp();
  const second = view.read().catchUp();
  await answer(2, page("room", 100));
  await answer(1, page("room", 6));
  await Promise.all([first, second]);
  assert.deepEqual(view.read().messages.map((m) => m.seq), [100, PENDING_SEQ]);
});

test("linked messages catch up after the initial page without a live signal", async (t) => {
  const view = mount(t, (id) => useConversation(id, 10));
  await view.render("room");
  await answer(0, page("room", 10));
  await answer(1, { ...page("room", 11), messages: [message("next", 11)] });
  assert.deepEqual(view.read().messages.map((m) => m.seq), [10, 11]);
});

test("the latest call signal wins over a late initial answer", async (t) => {
  const view = mount(t, (id) => useConversationCall("channel", id));
  await view.render("room");
  await signal("flowplan:calls-changed", [view.read().key]);
  await answer(1, { right: "speak" });
  await answer(0, { right: "listen" });
  assert.equal(view.read().state?.right, "speak");
});

test("a live stop wins over an earlier typing snapshot", async (t) => {
  const view = mount(t, (id) => useTypers(id, null, "me"));
  await view.render("room");
  await signal("flowplan:chat-typing", { chat: "room", user: "one", thread: null, stop: true });
  await answer(0, { typing: [{ userId: "one", threadId: null }, { userId: "two", threadId: null }] });
  assert.deepEqual(view.read(), ["two"]);
});

test("disabled typing does not consume a throttle slot or emit a stop", async (t) => {
  const view = mount(t, (mode) => useTypingSender("room", null, mode === "on"));
  await view.render("off");
  view.read()(true);
  await view.render("on");
  view.read()(true);
  await view.render("off");
  assert.equal(requests.length, 2);
  view.read()(true);
  assert.equal(requests.length, 2);
});

test("a channel list caller waits for the queued refresh", async (t) => {
  const view = mount(t, useChatList);
  await view.render("ws");
  let done = false;
  const queued = loadChatList("ws").then(() => { done = true; });
  await answer(0, { channels: [], direct: [] });
  assert.equal(done, false);
  await answer(1, { channels: [{ id: "new" }], direct: [] });
  await queued;
  assert.equal(conversationOf("ws", "new")?.id, "new");
});

test("visibility changes stop polling workspaces with no presence viewers", async (t) => {
  const view = mount(t, (id) => usePresence(id));
  await view.render("a");
  await answer(0, { people: {} });
  await view.render("b");
  await answer(1, { people: {} });
  await act(async () => { win.document.dispatchEvent(new win.Event("visibilitychange")); });
  assert.deepEqual(requests.slice(2).map((r) => r.url), ["/api/chat/presence?workspace=b&active=1"]);
});

async function openConversation(t: TestContext, channelId: string) {
  const styles = registerHooks({
    load(url, context, next) {
      return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
    },
  });
  const { ChatConversation } = await import("../modules/chat/ui/chat-conversation").finally(() => styles.deregister());
  requests.length = 0;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(() => {
    act(() => root.unmount());
    container.remove();
  });
  const render = async (id: string) => {
    const ctx = {
      workspaceId: channelId, me: { id, name: id }, members: [], spaces: [], writableSpaces: null, pages: [],
      navigate: () => assert.fail(), onOpenPage: () => assert.fail(),
    };
    await act(async () => root.render(createElement(ChatConversation, { ctx, channelId, messageId: null, pane: false, onBack: null })));
  };
  await render("alice");
  await answer(requests.findIndex((r) => r.url.startsWith("/api/chat/messages?")), {
    channel: { id: channelId, kind: "channel", name: "Room", mayPost: true, mayPostTop: true, lastSeq: 1, rules: {}, notify: "all" },
    messages: [], refs,
  });
  return { container, render };
}

test("scheduled messages ignore an older response after the channel loads", async (t) => {
  const { container } = await openConversation(t, "schedule");
  const indices = requests.flatMap((r, i) => r.url.startsWith("/api/chat/scheduled?") ? [i] : []);
  assert.equal(indices.length, 2);
  await answer(indices[1], { scheduled: [{ id: "one", text: "newest", sendAt: 1000 }] });
  await answer(indices[0], { scheduled: [] });
  assert.match(container.textContent, /newest/);
});

test("a draft belongs to its author when the same room opens under another identity", async (t) => {
  const { container, render } = await openConversation(t, "draft");
  const field = container.querySelector("textarea");
  assert.ok(field);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    assert.ok(setter);
    setter.call(field, "private draft");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.equal(container.querySelector("textarea")?.value, "private draft");
  await render("bob");
  assert.equal(container.querySelector("textarea")?.value, "");
  await render("alice");
  assert.equal(container.querySelector("textarea")?.value, "private draft");
});

test("an update arriving while the first page is pending gets one follow-up", async (t) => {
  const view = mount(t, (id) => useConversation(id, null));
  await view.render("room");
  await signal("flowplan:chat-changed", ["room"]);
  await signal("flowplan:chat-changed", ["room"]);
  await answer(0, page("room", 1));
  assert.equal(requests.length, 2);
  await answer(1, page("room", 2));
  assert.equal(view.read().messages[0].seq, 2);
});

test("subsequent signals cannot keep a completed list refresh waiting", async (t) => {
  const view = mount(t, useChatList);
  await view.render("busy");
  let done = false;
  const second = loadChatList("busy").then(() => { done = true; });
  await answer(0, { channels: [], direct: [] });
  const third = loadChatList("busy");
  await answer(1, { channels: [], direct: [] });
  assert.equal(done, true);
  await answer(2, { channels: [], direct: [] });
  await Promise.all([second, third]);
});

test("a live refresh cannot remove a reply acknowledged after the request began", async (t) => {
  const view = mount(t, (id) => useThread("room", id));
  await view.render("parent");
  await answer(0, thread("parent"));
  await signal("flowplan:chat-changed", ["room"]);
  const sent = { ...message("sent", 2), threadId: "parent" };
  await act(async () => view.read().put([sent]));
  await answer(1, thread("parent"));
  assert.deepEqual(view.read().replies, [sent]);
});

test("a rejected list read reports an error without logging private data and permits retry", async (t) => {
  const view = mount(t, useChatList);
  await view.render("broken");
  await act(async () => { requests[0].reject(new TypeError("private message")); });
  const error = view.read().error;
  assert.ok(error);
  assert.doesNotMatch(error, /private message/);
  const retry = loadChatList("broken");
  await answer(1, { channels: [{ id: "ok" }], direct: [] });
  await retry;
  assert.equal(view.read().error, null);
  assert.equal(view.read().list?.channels[0].id, "ok");
});

test("cached channel permissions and names stay with the account that loaded them", async (t) => {
  const { container, render } = await openConversation(t, "private");
  await answer(requests.findIndex((r) => r.url.startsWith("/api/chat/channels?")), {
    channels: [{ id: "private", kind: "channel", name: "Alice only", mayPost: true, mayPostTop: true, rules: {}, notify: "all" }],
    direct: [],
  });
  await render("bob");
  assert.doesNotMatch(container.textContent, /Alice only/);
  assert.equal(container.querySelector("textarea")?.disabled, true);
});

test("a cancelled device check keeps the announcement draft for the same person", async (t) => {
  const { CallAnnounce } = await import("../modules/chat/ui/chat-call");
  const { cancelJoin } = await import("../modules/calls/ui/call-store");
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(() => { cancelJoin(); act(() => root.unmount()); });
  const ctx = {
    workspaceId: "ws", me: { id: "alice", name: "alice" }, members: [], spaces: [], writableSpaces: null, pages: [],
    navigate: () => assert.fail(), onOpenPage: () => assert.fail(),
  };
  const render = async () => {
    await act(async () => root.render(createElement(CallAnnounce, {
      ctx, channelId: "call", id: "card", people: [], onClose: () => root.render(null),
    })));
  };
  await render();
  const field = container.querySelector("textarea");
  assert.ok(field);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    assert.ok(setter);
    setter.call(field, "announcement draft");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    field.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    cancelJoin();
  });
  assert.equal(container.querySelector("textarea"), null);
  await render();
  assert.equal(container.querySelector("textarea")?.value, "announcement draft");
});

test("presence from the previous viewer stays hidden until the new viewer's request resolves", async (t) => {
  const view = mount(t, (viewer) => usePresence("shared", { viewer }));
  await view.render("alice");
  await answer(0, { people: { alice: { state: "online" } } });
  assert.ok(view.read().alice);
  await view.render("bob");
  assert.equal(view.read().alice, undefined);
  await answer(1, { people: {} });
  assert.deepEqual(view.read(), {});
});

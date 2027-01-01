// Back to a conversation one was in a moment ago (lib/chat-kept.ts,
// components/chat/use-conversation.ts): it shows as it stood at once, the
// server's answer takes its place, and nothing stays of one that is closed
// to the person by now.
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win, document: win.document, location: win.location, localStorage: win.localStorage, sessionStorage: win.sessionStorage,
  HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, CustomEvent: win.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
});
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useConversation } = await import("../components/chat/use-conversation");
const { CHAT_CHANGED_EVENT } = await import("../components/use-workspace-signals");
const { forgetConversations, keepConversation, KEPT_CONVERSATIONS, keptConversation } = await import("../lib/chat-kept");

type Message = { id: string; seq: number; text: string };
let stored: Message[] = [];
let refuse = 0;
let gate: Promise<void> | null = null;
let asked = 0;
const add = (text?: string) => {
  const seq = (stored.at(-1)?.seq ?? 0) + 1;
  stored.push({ id: `m${seq}`, seq, text: text ?? `t${seq}` });
};
globalThis.fetch = (async (url: string) => {
  const q = new URL(url, "https://flowplan.test").searchParams;
  asked++;
  const all = stored.filter((m) => m.seq < Number(q.get("before") ?? Infinity));
  const answer = { channel: { id: q.get("channel"), lastSeq: stored.at(-1)?.seq ?? 0, unread: 0 }, messages: all.slice(-Number(q.get("limit"))).map((m) => ({ ...m })), refs: { users: {}, pages: {} }, hasOlder: all.length > Number(q.get("limit")) };
  const status = refuse;
  await gate;
  return status ? Response.json({ error: "nein" }, { status }) : Response.json(answer);
}) as typeof fetch;
beforeEach(() => {
  forgetConversations();
  stored = [];
  for (let i = 0; i < 60; i++) add();
  [refuse, gate, asked] = [0, null, 0];
});

async function open(channel = "c", user: string | undefined = "ich") {
  const seen: { texts: string[]; fresh: boolean }[] = [];
  const view = { now: null as unknown as ReturnType<typeof useConversation> };
  const View = () => {
    view.now = useConversation(channel, null, user);
    seen.push({ texts: view.now.messages.map((m) => m.text ?? ""), fresh: view.now.fresh });
    return null;
  };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(View)));
  const settle = (ms = 20) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
  return { view, seen, settle, texts: () => view.now.messages.map((m) => m.text), close: () => act(async () => root.unmount()) };
}
const visit = async (change?: (c: Awaited<ReturnType<typeof open>>) => unknown) => {
  const c = await open();
  await c.settle();
  if (change) await act(async () => void (await change(c)));
  await c.close();
};

test("it stands there at once, and the answer takes the place of the copy", async () => {
  await visit((c) => c.view.now.loadOlder());
  // Meanwhile one message changed, one went, one came.
  stored[40].text = "geändert";
  stored.splice(20, 1);
  add("neu");
  const answered = Promise.withResolvers<void>();
  gate = answered.promise;
  const c = await open();
  assert.equal(c.seen[0].texts.length, 50, "the first drawing has the newest messages");
  assert.deepEqual([c.seen[0].texts.at(-1), c.view.now.fresh, c.view.now.loaded], ["t60", false, true]);
  assert.equal(c.view.now.loadOlder(), false, "older ones wait for the answer");
  answered.resolve();
  await c.settle();
  assert.equal(c.view.now.fresh, true);
  assert.deepEqual(c.texts(), stored.slice(-50).map((m) => m.text));
  assert.equal(c.view.now.hasOlder, true);
  await c.close();
});

test("a message on its way is not part of the copy, and one written meanwhile stays", async () => {
  await visit((c) => c.view.now.put([{ id: "x", seq: Number.MAX_SAFE_INTEGER - 5, text: "geheim", pending: true } as never]));
  const answered = Promise.withResolvers<void>();
  gate = answered.promise;
  const c = await open();
  assert.ok(!c.texts().includes("geheim"));
  await act(async () => c.view.now.put([{ id: "m61", seq: 61, text: "eben" } as never]));
  answered.resolve();
  await c.settle();
  assert.deepEqual(c.texts().slice(-2), ["t60", "eben"]);
  await c.close();
});

test("closed to the person meanwhile: nothing of it stays", async () => {
  await visit();
  refuse = 404;
  const c = await open();
  await c.settle();
  assert.deepEqual([c.texts(), !!c.view.now.error], [[], true]);
  await c.close();
  assert.equal(keptConversation("ich", "c"), undefined);
  // Also while it is open: the next question to the server says so.
  refuse = 0;
  const d = await open();
  await d.settle();
  refuse = 403;
  await act(async () => void window.dispatchEvent(new CustomEvent(CHAT_CHANGED_EVENT, { detail: null })));
  await d.settle();
  assert.deepEqual([d.texts(), !!d.view.now.error], [[], true]);
  await d.close();
  assert.equal(keptConversation("ich", "c"), undefined);
});

test("without an answer the copy stays in view and is asked for again", async () => {
  await visit();
  refuse = 503;
  const c = await open();
  await c.settle();
  assert.deepEqual([c.texts().length, c.view.now.error, c.view.now.fresh], [50, null, false]);
  refuse = 0;
  add("danach");
  await c.settle(4200);
  assert.deepEqual([c.texts().at(-1), c.view.now.fresh], ["danach", true]);
  await c.close();
});

test("a change that comes while the first answer is on its way is asked for after it", async () => {
  const answered = Promise.withResolvers<void>();
  gate = answered.promise;
  const c = await open();
  add("währenddessen");
  await act(async () => void window.dispatchEvent(new CustomEvent(CHAT_CHANGED_EVENT, { detail: ["c"] })));
  assert.equal(asked, 1);
  gate = null;
  answered.resolve();
  await c.settle(40);
  assert.deepEqual([c.texts().at(-1), asked], ["währenddessen", 2]);
  await c.close();
});

test("a message from before the live signals began shows once they do", async () => {
  const c = await open();
  await c.settle();
  add("dazwischen");
  await act(async () => void window.dispatchEvent(new CustomEvent(CHAT_CHANGED_EVENT, { detail: [] })));
  await c.settle();
  assert.deepEqual([c.texts().at(-1), asked], ["dazwischen", 2]);
  await c.close();
});

test("the last few conversations of one account", async () => {
  for (let i = 0; i <= KEPT_CONVERSATIONS; i++) keepConversation("ich", `c${i}`, i);
  assert.deepEqual([keptConversation("ich", "c0"), keptConversation("ich", "c1")], [undefined, 1]);
  assert.equal(keptConversation("du", "c1"), undefined, "another account");
  assert.equal(keptConversation("ich", "c1"), undefined, "and the first one's are gone");
});

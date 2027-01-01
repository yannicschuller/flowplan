// A conversation opened at a linked message far back (components/chat/
// use-conversation.ts) against a small chat server: the messages after it
// are said to be there and come page by page, a live signal does not put the
// latest page in their place, and what is written goes to the newest ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win, EventTarget: win.EventTarget, document: win.document, location: win.location, localStorage: win.localStorage, sessionStorage: win.sessionStorage,
  HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, CustomEvent: win.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
});
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useConversation } = await import("../components/chat/use-conversation");
const { CHAT_CHANGED_EVENT } = await import("../components/use-workspace-signals");

const CHANNEL = "33333333-3333-4333-8333-333333333333";
type Message = { id: string; seq: number; text: string };
async function open(count: number, around: number | null, unread = 0) {
  const stored: Message[] = [];
  const add = (text = `t${stored.length + 1}`) => {
    stored.push({ id: `m${stored.length + 1}`, seq: stored.length + 1, text });
    return stored.at(-1)!;
  };
  for (let i = 0; i < count; i++) add();
  // GET /api/chat/messages as lib/chat.ts channelMessages answers it.
  globalThis.fetch = (async (url: string) => {
    const q = new URL(url, "https://flowplan.test").searchParams;
    const limit = Number(q.get("limit"));
    const after = q.get("after");
    const all = after !== null ? stored.filter((m) => m.seq > Number(after)) : stored.filter((m) => m.seq < Number(q.get("before") ?? Infinity));
    const messages = (after !== null ? all.slice(0, limit) : all.slice(-limit)).map((m) => ({ ...m }));
    return Response.json({
      channel: { id: CHANNEL, lastSeq: stored.length, unread },
      messages,
      refs: { users: {}, pages: {} },
      ...(after !== null ? { hasNewer: all.length > limit } : { hasOlder: all.length > limit }),
    });
  }) as typeof fetch;
  const view = { now: null as unknown as ReturnType<typeof useConversation> };
  const View = () => {
    view.now = useConversation(CHANNEL, around, "me");
    return null;
  };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(View)));
  const settle = (work: () => unknown = () => {}) =>
    act(async () => {
      await work();
      await new Promise((done) => setTimeout(done, 20));
    });
  await settle();
  const seqs = () => view.now.messages.map((m) => m.seq);
  const run = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return { view, stored, add, settle, seqs, run, signal: () => settle(() => window.dispatchEvent(new CustomEvent(CHAT_CHANGED_EVENT, { detail: [CHANNEL] }))), close: () => act(async () => root.unmount()) };
}

test("the messages after a linked one far back come page by page up to the newest", async () => {
  const c = await open(200, 60);
  assert.deepEqual(c.seqs(), c.run(35, 84));
  assert.equal(c.view.now.hasNewer, true, "84 is not the newest message");
  // Something is written and changed meanwhile: the linked message stays.
  c.add();
  c.stored[59].text = "edited";
  await c.signal();
  assert.deepEqual(c.seqs(), c.run(35, 84));
  assert.equal(c.view.now.messages.find((m) => m.seq === 60)!.text, "edited");
  for (let i = 0; c.view.now.hasNewer && i < 10; i++) await c.settle(() => c.view.now.loadNewer());
  assert.deepEqual(c.seqs(), c.run(35, 201), "none is missing");
  // At the end the live signal brings new ones as ever.
  c.add();
  await c.signal();
  assert.deepEqual(c.seqs(), c.run(35, 202));
  await c.close();
});

test("a message that comes in while the last page is on its way is not lost", async () => {
  const c = await open(100, 60);
  const answer = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    const r = await answer(url);
    if (String(url).includes("after=")) {
      c.add();
      window.dispatchEvent(new CustomEvent(CHAT_CHANGED_EVENT, { detail: [CHANNEL] }));
    }
    return r;
  }) as typeof fetch;
  await c.settle(() => c.view.now.loadNewer());
  assert.equal(c.view.now.hasNewer, false);
  assert.deepEqual(c.seqs(), c.run(35, 101));
  await c.close();
});

test("a message written from further back goes on to the newest ones, with nothing missing before it", async () => {
  const c = await open(200, 60);
  const mine = c.add("mine");
  await c.settle(async () => {
    c.view.now.put([mine as never]);
    assert.equal(await c.view.now.toLatest(), true);
  });
  assert.equal(c.view.now.hasNewer, false);
  assert.deepEqual(c.seqs(), c.run(152, 201));
  assert.equal(c.view.now.hasOlder, true);
  await c.close();
});

test("a linked message among the newest ones, and no link at all, open at the end", async () => {
  const linked = await open(70, 60);
  assert.equal(linked.view.now.hasNewer, false);
  assert.deepEqual(linked.seqs(), linked.run(21, 70));
  await linked.close();
  const plain = await open(200, null);
  assert.equal(plain.view.now.hasNewer, false);
  assert.deepEqual(plain.seqs(), plain.run(151, 200));
  await plain.close();
});

test("a conversation opens with its unread messages, more than one page too", async () => {
  const few = await open(200, null, 20);
  assert.deepEqual(few.seqs(), few.run(151, 200), "one page holds them");
  await few.close();
  const many = await open(200, null, 60);
  assert.deepEqual(many.seqs(), many.run(51, 200));
  assert.equal(many.view.now.hasOlder, true);
  await many.close();
  // Very many: a few pages, the rest while scrolling up.
  const all = await open(600, null, 600);
  assert.deepEqual(all.seqs(), all.run(351, 600));
  await all.close();
});

test("signals in a row ask once at a time, and once more for what came meanwhile", async () => {
  const c = await open(100, null);
  const answer = globalThis.fetch;
  let running = 0,
    most = 0,
    asked = 0;
  const gates: (() => void)[] = [];
  globalThis.fetch = (async (url: string) => {
    asked++;
    most = Math.max(most, ++running);
    // What the server says as it stood when asked.
    const r = await answer(url);
    await new Promise<void>((done) => gates.push(done));
    running--;
    return r;
  }) as typeof fetch;
  for (let i = 0; i < 4; i++) {
    c.add();
    await c.signal();
  }
  assert.deepEqual([asked, c.seqs().at(-1)], [1, 100], "the first request is still on its way");
  for (let i = 0; i < 2; i++) await c.settle(() => gates.shift()?.());
  assert.deepEqual([asked, most], [2, 1]);
  assert.equal(c.seqs().at(-1), 104);
  await c.signal();
  assert.equal(asked, 3, "a later signal asks again");
  await c.settle(() => gates.shift()?.());
  await c.close();
});

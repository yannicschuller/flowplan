// Where a session's ratings go (components/study/focus.tsx): to the server
// one by one; what it does not take now, and what is still on its way when
// the page goes away, waits on the device – never lost, never twice (the
// server knows a rating by its id).
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { act, mount, pass, win } from "./helpers/react-page";
import { createElement as h } from "react";

// IndexedDB as far as lib/study-offline.ts uses it, in memory.
const device = new Map<string, { id: string; userId: string; pageId: string; rating: number }>();
const request = <T,>(result: T) => {
  const r = { result, onsuccess: null as null | (() => void), onerror: null };
  queueMicrotask(() => r.onsuccess?.());
  return r;
};
(globalThis as Record<string, unknown>).indexedDB = {
  open: () =>
    request({
      transaction: () => {
        const tx = { oncomplete: null as null | (() => void), commit() {}, objectStore: () => store };
        const store = {
          put: (value: { id: string; userId: string; pageId: string; rating: number }) => request(device.set(value.id, value)),
          delete: (id: string) => request(device.delete(id)),
          clear: () => request(device.clear()),
          index: () => ({ getAll: (userId: string) => request([...device.values()].filter((r) => r.userId === userId)) }),
        };
        setTimeout(() => tx.oncomplete?.(), 0);
        return tx;
      },
    }),
};

type Call = { body: { action: string; id: string; rowId: string; rating: number; reviewId?: string; reviewedAt?: number }; answer: (status: number, value?: Record<string, unknown>) => Promise<void> };
const calls: Call[] = [];
let batch: unknown;
let flush: Promise<Response> | null = null;
globalThis.fetch = ((url: string, init?: RequestInit) => {
  if (!init?.body) return Promise.resolve(Response.json(String(url).includes("/study?") ? batch : {}));
  // What waits on the device is offered again with the next load: not taken either.
  if (String(init.body).includes('"study.reviews"')) return flush ?? Promise.resolve(Response.json({ error: "Nein" }, { status: 503 }));
  return new Promise<Response>((done) =>
    calls.push({
      body: JSON.parse(String(init.body)),
      answer: async (status, value = {}) => {
        done(Response.json(value, { status }));
        await pass(60);
      },
    }),
  );
}) as typeof fetch;

const { StudyFocus } = await import("../components/study/focus");
const { flushStudyReviews } = await import("../components/study/offline");

const deck = (n: number) => ({
  configured: true, blocked: null, pageId: "p", title: "Stapel", userId: "u", zone: "UTC", dayStart: 4, day: "2026-10-15", dayEnd: Date.now() + 86_400_000, now: Date.now(),
  params: { retention: 0.9, maxInterval: 36500, learningSteps: [1, 10], relearningSteps: [10], fuzz: false },
  limits: { new: 20, review: 200 }, done: { new: 0, review: 0, all: 0 }, prefs: {}, deckDefaults: {}, counts: { new: n, learning: 0, review: 0 }, nextDue: null, total: n, states: { new: n, learning: 0, review: 0 },
  cards: Array.from({ length: n }, (_, i) => ({ rowId: `r${i + 1}`, sub: "", kind: "basic", memory: null, front: { text: `Frage ${i + 1}` }, back: { text: "Antwort" } })),
});
async function open(t: TestContext) {
  calls.length = 0;
  device.clear();
  batch = deck(4);
  const { host, draw, end } = mount();
  let ended = false;
  const leave = async () => {
    if (!ended) await end();
    ended = true;
  };
  t.after(leave);
  await draw(h(StudyFocus, { pageId: "p", title: "Stapel", onClose: () => {} }));
  await pass(60);
  const press = (key: string) => act(async () => void document.body.dispatchEvent(new win.KeyboardEvent("keydown", { key, bubbles: true }) as unknown as Event));
  return {
    leave,
    press,
    rate: async () => {
      await press(" ");
      await press("3");
      await pass();
    },
    question: () => host.querySelector(".study-front")?.textContent?.trim(),
    error: () => host.querySelector(".study-focus-error")?.textContent,
    waiting: () => [...device.values()].map((r) => r.id),
  };
}

for (const status of [500, 503, 429])
  test(`a rating the server does not take now (${status}) waits on the device, and the session goes on`, async (t) => {
    const view = await open(t);
    await view.rate();
    assert.equal(view.question(), "Frage 2");
    await calls[0].answer(status, { error: "Nein" });
    assert.deepEqual(view.waiting(), [calls[0].body.id]);
    assert.equal(view.question(), "Frage 2");
    // Undone there; the server never had it.
    await view.press("z");
    await pass(60);
    assert.deepEqual(view.waiting(), []);
    assert.equal(calls[1].body.reviewId, calls[0].body.id);
    await calls[1].answer(404, { error: "Wertung nicht gefunden." });
    assert.equal(view.question(), "Frage 1");
    assert.ok(!view.error());
  });

test("undo of a rating on the device that the server took all the same undoes it there too", async (t) => {
  const view = await open(t);
  await view.rate();
  // Only the answer was lost.
  await calls[0].answer(503, { error: "Nein" });
  await view.press("z");
  await pass(60);
  await calls[1].answer(200, { ...deck(4), card: { ...deck(1).cards[0], front: { text: "Frage 1 wieder" } } });
  assert.equal(view.question(), "Frage 1 wieder");
  // The next one is just being sent from the device.
  await view.rate();
  await calls[2].answer(503, { error: "Nein" });
  let arrive: (answer: Response) => void = () => {};
  flush = new Promise((done) => (arrive = done));
  t.after(() => void (flush = null));
  const sent = flushStudyReviews("u");
  await pass(60);
  await view.press("z");
  await pass(60);
  assert.equal(calls.length, 3, "not before it is known where the rating is");
  arrive(Response.json({ results: [{ id: calls[2].body.id, status: "ok" }] }));
  await sent;
  await pass(60);
  assert.equal(calls[3].body.reviewId, calls[2].body.id);
  await calls[3].answer(200, { ...deck(4), card: deck(1).cards[0] });
  assert.equal(view.question(), "Frage 1");
});

test("a rating refused for good says why and does not wait on the device", async (t) => {
  const view = await open(t);
  await view.rate();
  await calls[0].answer(404, { error: "Karte nicht gefunden." });
  assert.equal(view.error(), "Karte nicht gefunden.");
  assert.deepEqual(view.waiting(), []);
});

test("ratings still on their way when the page goes away are left on the device until the server has them", async (t) => {
  const view = await open(t);
  await view.rate();
  await view.rate();
  assert.equal(calls.length, 1);
  await act(async () => void window.dispatchEvent(new win.Event("pagehide") as unknown as Event));
  await pass(60);
  assert.equal(view.waiting().length, 2);
  await calls[0].answer(200, { ...deck(0), review: {} });
  assert.equal(view.waiting().length, 1);
  // The session is left: the second still goes out.
  await view.leave();
  assert.equal(calls[1].body.rowId, "r2");
  await calls[1].answer(200, { ...deck(0), review: {} });
  assert.deepEqual(view.waiting(), []);
  assert.equal(calls.length, 2);
});

test("a deck opened again right after leaving waits for the ratings on their way", async (t) => {
  const view = await open(t);
  await view.rate();
  await view.leave();
  const { host, draw, end } = mount();
  t.after(end);
  await draw(h(StudyFocus, { pageId: "p", title: "Stapel", onClose: () => {} }));
  await pass(60);
  assert.ok(!host.querySelector(".study-front"), "its first card was just rated");
  batch = { ...deck(3), cards: deck(4).cards.slice(1) };
  await calls[0].answer(200, { ...deck(0), review: {} });
  assert.equal(host.querySelector(".study-front")?.textContent?.trim(), "Frage 2");
});

test("a rating that waited long in the line counts when it was made, one that did not when it arrives", async (t) => {
  const view = await open(t);
  await view.rate();
  await view.rate();
  const made = Date.now();
  // The phone was locked until the next day.
  const real = Date.now;
  t.after(() => void (Date.now = real));
  Date.now = () => real() + 86_400_000;
  await calls[0].answer(200, { ...deck(0), review: {} });
  Date.now = real;
  assert.equal(calls[0].body.reviewedAt, undefined);
  assert.ok(Math.abs(calls[1].body.reviewedAt! - made) < 5000);
  await calls[1].answer(200, { ...deck(0), review: {} });
});

// Last: the tab asks the server for nothing any more afterwards.
test("a session that ended reloads the page: every rating since is on the device then", async (t) => {
  const view = await open(t);
  await view.rate();
  await calls[0].answer(401, { error: "Abgemeldet." });
  await view.rate();
  assert.equal(view.question(), "Frage 3");
  await act(async () => void window.dispatchEvent(new win.Event("pagehide") as unknown as Event));
  await pass(60);
  assert.equal(view.waiting().length, 2);
});

// A study session does not wait for the server between two cards
// (components/study/focus-core.tsx, components/study/rating-queue.ts): the
// next card comes at once, and every rating still arrives once, in order.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { act, mount, pass, win } from "./helpers/react-page";
import { createElement as h } from "react";
import type { FocusBackend, FocusReview, Ready, StudyCard } from "../components/study/focus-core";

const { FocusSession } = await import("../components/study/focus-core");
const { KEEP_AFTER } = await import("../components/study/rating-queue");

const DAY = 86_400_000;
const card = (n: number, more: Partial<StudyCard> = {}): StudyCard => ({
  rowId: `r${n}`,
  sub: "",
  kind: "basic",
  memory: { state: 2, step: 0, due: 0, dueDay: "2026-10-01", stability: 10, difficulty: 5, reps: 3, lapses: 0, lastReview: Date.now() - 10 * DAY } as StudyCard["memory"],
  front: { text: `Frage ${n}` },
  back: { text: `Antwort ${n}` },
  ...more,
});
const deck = (cards: StudyCard[], review: number): Ready =>
  ({
    configured: true, blocked: null, pageId: "p", title: "Stapel", userId: "u", zone: "UTC", dayStart: 4, day: "2026-10-15", dayEnd: Date.now() + DAY, now: Date.now(),
    params: { retention: 0.9, maxInterval: 36500, learningSteps: [1, 10], relearningSteps: [10], fuzz: false },
    limits: { new: 20, review: 200 }, done: { new: 0, review: 0, all: 0 }, prefs: {}, deckDefaults: {}, counts: { new: 0, learning: 0, review }, nextDue: null, total: review, states: { new: 0, learning: 0, review }, cards,
  }) as unknown as Ready;

type Sent = FocusReview & { answer: (deck?: Ready | null, offline?: boolean) => Promise<void>; refuse: (status: number) => Promise<void> };
async function session(t: TestContext, load: (n: number) => Ready | Promise<Ready>, more: Partial<FocusBackend> = {}) {
  const sent: Sent[] = [],
    undone: string[] = [],
    kept: string[][] = [];
  let loads = 0,
    closed = 0;
  const backend: FocusBackend = {
    load: async () => await load(++loads),
    rate: (review) =>
      new Promise((done, fail) =>
        sent.push({
          ...review,
          answer: async (answer = null, offline) => {
            done({ deck: answer, offline });
            await pass();
          },
          refuse: async (status) => {
            fail(Object.assign(new Error(`Fehler ${status}`), { status }));
            await pass();
          },
        }),
      ),
    undo: async (last) => {
      undone.push(`${last.card.rowId}${last.offline ? " offline" : ""}`);
      return { deck: null, card: null };
    },
    keep: (reviews) => void kept.push(reviews.map((r) => r.card.rowId)),
    ...more,
  };
  const { host, draw, end } = mount();
  t.after(end);
  await draw(h(FocusSession, { pageId: "p", title: "Stapel", onClose: () => void closed++, backend }));
  await pass();
  const press = (key: string, repeat = false) => act(async () => void document.body.dispatchEvent(new win.KeyboardEvent("keydown", { key, repeat, bubbles: true }) as unknown as Event));
  return {
    host,
    sent,
    undone,
    kept,
    press,
    loads: () => loads,
    closed: () => closed,
    question: () => host.querySelector(".study-front")?.textContent?.trim(),
    due: () => host.querySelector(".study-focus-count.review b")?.textContent,
    error: () => host.querySelector(".study-focus-error")?.textContent,
    // Reveals the card and rates it.
    rate: async (rating: 1 | 2 | 3 | 4) => {
      await press(" ");
      await press(String(rating));
    },
    buttons: () => [...host.querySelectorAll<HTMLButtonElement>(".study-rate")],
  };
}

test("the next card comes at once; the ratings go out one after the other, in the order given", async (t) => {
  const view = await session(t, () => deck([card(1), card(2), card(3), card(4)], 4));
  assert.equal(view.question(), "Frage 1");
  await view.rate(3);
  assert.equal(view.question(), "Frage 2");
  // The count does not wait either.
  assert.equal(view.due(), "3");
  await view.rate(1);
  assert.equal(view.question(), "Frage 3");
  await pass();
  assert.deepEqual(view.sent.map((s) => [s.card.rowId, s.rating]), [["r1", 3]], "the second waits for the first");
  // An answer that does not know the second rating leaves the counts alone.
  await view.sent[0].answer(deck([], 3));
  assert.equal(view.due(), "2");
  assert.deepEqual(view.sent.map((s) => [s.card.rowId, s.rating]), [["r1", 3], ["r2", 1]]);
  await view.sent[1].answer({ ...deck([], 7) });
  assert.equal(view.due(), "7", "the last answer says them");
  assert.ok(view.sent[0].reviewedAt <= view.sent[1].reviewedAt);
});

test("two presses in the same moment are one rating", async (t) => {
  const view = await session(t, () => deck([card(1), card(2), card(3)], 3));
  await view.press(" ");
  const good = view.buttons()[2];
  await act(async () => {
    good.click();
    good.click();
  });
  await pass();
  assert.equal(view.question(), "Frage 2");
  await view.sent[0].answer();
  assert.equal(view.sent.length, 1);
});

test("a key held down answers one card, not the ones after it", async (t) => {
  const view = await session(t, () => deck([card(1), card(2), card(3), card(4)], 4));
  await view.press(" ");
  for (let i = 0; i < 6; i++) await view.press(" ", true);
  assert.equal(view.question(), "Frage 1");
  await view.press("3");
  for (let i = 0; i < 6; i++) await view.press(i % 2 ? "3" : " ", true);
  assert.equal(view.question(), "Frage 2");
  assert.ok(!view.host.querySelector(".study-card.revealed"));
});

test("undo waits for the rating on its way, also for where it went", async (t) => {
  const view = await session(t, () => deck([card(1), card(2), card(3)], 3));
  await view.rate(3);
  await pass();
  await view.press("z");
  await pass();
  assert.deepEqual(view.undone, []);
  // Kept on the device meanwhile: taken back there.
  await view.sent[0].answer(null, true);
  assert.deepEqual(view.undone, ["r1 offline"]);
  assert.equal(view.question(), "Frage 1");
  await view.rate(3);
  assert.equal(view.question(), "Frage 2");
});

test("undo while the last card's rating is being saved: done after it, and dropped when it is refused", async (t) => {
  for (const refused of [false, true]) {
    const view = await session(t, (n) => deck(n === 1 ? [card(1), card(2)] : [], n === 1 ? 2 : 0));
    await view.rate(3);
    await view.sent[0].answer();
    await view.rate(4);
    await view.press("z");
    await pass();
    assert.deepEqual(view.undone, [], "its rating is still on its way");
    if (refused) await view.sent[1].refuse(400);
    else await view.sent[1].answer();
    await pass();
    // Refused: not the rating before it instead.
    assert.deepEqual(view.undone, refused ? [] : ["r2"]);
    assert.equal(view.question(), "Frage 2");
  }
});

// The flag of a card (Ctrl+1) waits for its answer, and so does taking it back.
function flags() {
  const calls: { kind: "flag" | "undo"; done: () => Promise<void>; fail: () => Promise<void> }[] = [];
  const call = <T,>(kind: "flag" | "undo", answer: T) =>
    new Promise<T>((done, fail) =>
      calls.push({
        kind,
        done: async () => {
          done(answer);
          await pass();
        },
        fail: async () => {
          fail(new Error("Keine Verbindung"));
          await pass();
        },
      }),
    );
  const actions: FocusBackend["actions"] = { run: () => call("flag", { deck: null, id: "a1" }), undo: () => call("undo", { deck: null }), offline: () => false };
  return { calls, actions, press: () => act(async () => void document.body.dispatchEvent(new win.KeyboardEvent("keydown", { key: "1", code: "Digit1", ctrlKey: true, bubbles: true }) as unknown as Event)) };
}
const flagged = (view: { host: HTMLElement }) => !!view.host.querySelector(".study-card-flag.flag-1");

test("a flag, Z and a rating while the flag is being saved: the flag is taken back, then the card is rated", async (t) => {
  const flag = flags();
  const view = await session(t, () => deck([card(1), card(2), card(3)], 3), { actions: flag.actions });
  await view.press(" ");
  await flag.press();
  await view.press("z");
  await view.press("3");
  await pass();
  assert.deepEqual(flag.calls.map((c) => c.kind), ["flag"]);
  await flag.calls[0].done();
  assert.deepEqual(flag.calls.map((c) => c.kind), ["flag", "undo"]);
  // A key while it is being taken back counts as well: the last one.
  await view.press("4");
  assert.equal(view.question(), "Frage 1");
  await flag.calls[1].done();
  assert.equal(view.question(), "Frage 2");
  assert.deepEqual(view.sent.map((s) => [s.card.rowId, s.rating, !!s.card.flag]), [["r1", 4, false]]);
  await view.sent[0].answer();
  // Nothing is taken back later by itself.
  await view.rate(3);
  await pass();
  await view.sent[1].answer();
  assert.deepEqual(view.undone, []);
  assert.equal(view.question(), "Frage 3");
});

test("Z after a flag and a rating that waits for it drops the rating only", async (t) => {
  const flag = flags();
  const view = await session(t, () => deck([card(1), card(2)], 2), { actions: flag.actions });
  await view.press(" ");
  await flag.press();
  await view.press("3");
  await view.press("z");
  await pass();
  await flag.calls[0].done();
  assert.equal(view.question(), "Frage 1");
  assert.ok(flagged(view));
  assert.equal(flag.calls.length, 1);
  assert.deepEqual(view.sent, []);
});

test("a flag that fails does not take the rating after it along, and stays said", async (t) => {
  const flag = flags();
  const view = await session(t, () => deck([card(1), card(2)], 2), { actions: flag.actions });
  await view.press(" ");
  await flag.press();
  await view.press("3");
  await pass();
  await flag.calls[0].fail();
  assert.deepEqual(view.sent.map((s) => [s.card.rowId, s.rating]), [["r1", 3]]);
  assert.equal(view.question(), "Frage 2");
  assert.equal(view.error(), "Keine Verbindung");
});

for (const [which, cards] of [["", [card(1), card(2)]], [" (the last card)", [card(1)]]] as const)
  test(`closing with a rating that waits for a flag: both are sent, in their order, before the session closes${which}`, async (t) => {
    const flag = flags();
    const view = await session(t, (n) => deck(n === 1 ? [...cards] : [], cards.length), { actions: flag.actions });
    await view.press(" ");
    await flag.press();
    await view.press("3");
    await view.press("Escape");
    await pass();
    assert.equal(view.closed(), 0);
    assert.equal(view.sent.length, 0, "the flag first");
    await flag.calls[0].done();
    assert.deepEqual(view.sent.map((s) => [s.card.rowId, s.rating]), [["r1", 3]]);
    assert.equal(view.closed(), 0);
    await view.sent[0].answer();
    assert.equal(view.closed(), 1);
  });

test("a refused rating brings its card back and is sent again under its id; a card that is gone stays away", async (t) => {
  const view = await session(t, () => deck([card(1), card(2), card(3), card(4)], 4));
  await view.rate(3);
  await pass();
  await view.sent[0].refuse(400);
  assert.equal(view.error(), "Fehler 400");
  assert.equal(view.question(), "Frage 2");
  await view.rate(3);
  assert.equal(view.question(), "Frage 1");
  await view.rate(2);
  await pass();
  await view.sent[1].answer();
  assert.deepEqual(view.sent.map((s) => s.card.rowId), ["r1", "r2", "r1"]);
  assert.equal(view.sent[2].reviewId, view.sent[0].reviewId);
  await view.sent[2].answer();
  await view.rate(3);
  await pass();
  await view.sent[3].refuse(404);
  assert.equal(view.question(), "Frage 4");
});

test("the next batch is asked for before the last card, without cards that are here or were just rated", async (t) => {
  let next: (deck: Ready) => void = () => {};
  const first = Array.from({ length: 8 }, (_, i) => card(i + 1));
  const view = await session(t, (n) => (n === 1 ? deck(first, 12) : new Promise<Ready>((done) => (next = done))), { batch: 8 });
  for (let i = 0; i < 2; i++) {
    await view.rate(3);
    await pass();
    await view.sent[i].answer();
  }
  // Five cards behind the one shown: asked once, and the session goes on.
  assert.equal(view.loads(), 2);
  await view.rate(3);
  assert.equal(view.question(), "Frage 4");
  await act(async () => next(deck([card(3), card(4), card(5), card(9), card(10)], 7)));
  await pass();
  assert.equal(view.sent.length, 3);
  await view.sent[2].answer();
  const seen: (string | undefined)[] = [];
  for (let i = 3; i < 8; i++) {
    seen.push(view.question());
    await view.rate(3);
    await pass();
    await view.sent[i].answer();
  }
  seen.push(view.question());
  assert.deepEqual(seen, ["Frage 4", "Frage 5", "Frage 6", "Frage 7", "Frage 8", "Frage 9"]);
  assert.equal(view.loads(), 2, "the batch was not full: nothing more to ask for");
});

test("the last card waits for its answer, as the next batch depends on it, and says so when it takes long", async (t) => {
  let next = () => {};
  const view = await session(t, (n) => (n === 1 ? deck([card(1)], 1) : new Promise((done) => (next = () => done(deck([card(2)], 1))))));
  const steps = () => view.host.querySelector(".study-progress-text")?.textContent;
  assert.equal(steps(), "1 / 1");
  await view.rate(1);
  await pass();
  assert.equal(view.question(), "Frage 1");
  await pass(450);
  // The rating is on its way, no card: still at the first of one.
  assert.equal(view.host.querySelector(".study-focus-loading")?.textContent, "Einen Moment …");
  assert.equal(steps(), "1 / 1");
  await view.sent[0].answer(deck([], 0));
  assert.equal(steps(), "1 / 1", "it is rated, and the next batch on its way");
  await act(async () => next());
  await pass();
  assert.equal(steps(), "2 / 2");
  assert.equal(view.question(), "Frage 2");
  assert.equal(view.loads(), 2);
});

test("what is still on its way is left on the device when the page goes away, and closing waits for it", async (t) => {
  const view = await session(t, () => deck([card(1), card(2), card(3), card(4)], 4));
  await view.rate(3);
  await view.rate(3);
  await act(async () => void window.dispatchEvent(new win.Event("pagehide") as unknown as Event));
  assert.deepEqual(view.kept, [["r1", "r2"]]);
  await view.press("Escape");
  assert.equal(view.closed(), 0);
  assert.equal(view.host.querySelector(".study-focus-bar button")!.getAttribute("aria-busy"), "true");
  await view.sent[0].answer();
  await view.sent[1].answer();
  assert.equal(view.closed(), 1);
  // With nothing on its way it closes at once.
  const other = await session(t, () => deck([card(1), card(2)], 2));
  await other.press("Escape");
  assert.equal(other.closed(), 1);
});

test("the note of a leech stays until the next rating, not until the next answer", async (t) => {
  const view = await session(t, () => deck([card(1), card(2), card(3), card(4)], 4));
  const note = () => !!view.host.querySelector(".study-focus-note");
  await view.rate(1);
  await view.rate(3);
  await pass();
  await view.sent[0].answer({ ...deck([], 3), review: { leech: { suspended: false } } } as never);
  assert.ok(note());
  await view.sent[1].answer(deck([], 2));
  assert.ok(note());
  await view.rate(3);
  assert.ok(!note());
});

test("a rating without an answer for a while is left on the device, and only once", async (t) => {
  // The wait, in short.
  const real = globalThis.setTimeout;
  globalThis.setTimeout = ((fn: () => void, ms?: number) => real(fn, ms === KEEP_AFTER ? 60 : ms)) as typeof setTimeout;
  t.after(() => void (globalThis.setTimeout = real));
  const view = await session(t, () => deck([card(1), card(2), card(3), card(4)], 4));
  await view.rate(3);
  await pass();
  await view.sent[0].answer();
  await view.rate(3);
  await view.rate(3);
  await pass(150);
  assert.deepEqual(view.kept, [["r2"], ["r3"]]);
});

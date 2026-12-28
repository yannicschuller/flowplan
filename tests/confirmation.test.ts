import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { BUSY_AFTER_MS, DONE_MS, createConfirmation, type ConfirmState } from "../modules/ui/confirmation";

// The state behind buttons that confirm their click (#1844): the check mark
// appears only after work that succeeded.
beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());

function button() {
  let state: ConfirmState = "idle";
  const seen: ConfirmState[] = [];
  const confirmation = createConfirmation((next) => {
    if (next !== state) seen.push(next);
    state = next;
  });
  return { ...confirmation, seen, now: () => state };
}

test("work that succeeded shows done for two seconds, then idle", async () => {
  const b = button();
  assert.equal(await b.run(async () => true), true);
  assert.equal(b.now(), "done");
  mock.timers.tick(DONE_MS - 1);
  assert.equal(b.now(), "done");
  mock.timers.tick(1);
  assert.equal(b.now(), "idle");
  assert.deepEqual(b.seen, ["done", "idle"], "quick work never shows busy");
});

test("only true confirms: a handler that failed quietly shows no check mark", async () => {
  for (const answer of [false, undefined, null, { ok: false }, "sent"]) {
    const b = button();
    assert.equal(await b.run(async () => answer), false);
    assert.equal(b.now(), "idle");
    assert.deepEqual(b.seen, []);
  }
});

test("an error reaches the caller and the button goes back to idle", async () => {
  const b = button();
  await assert.rejects(
    b.run(async () => {
      throw new Error("offline");
    }),
    /offline/,
  );
  assert.equal(b.now(), "idle");
  // The next click works again.
  assert.equal(await b.run(async () => true), true);
});

test("work that takes a moment shows busy, and a second click does not run it twice", async () => {
  const b = button();
  let finish: (done: boolean) => void = () => {};
  let runs = 0;
  const work = () => {
    runs++;
    return new Promise<boolean>((resolve) => (finish = resolve));
  };
  const first = b.run(work);
  assert.equal(b.now(), "idle");
  mock.timers.tick(BUSY_AFTER_MS);
  assert.equal(b.now(), "busy");
  assert.equal(await b.run(work), false);
  assert.equal(runs, 1);
  finish(true);
  assert.equal(await first, true);
  assert.equal(b.now(), "done");
});

test("a click during done starts the two seconds again", async () => {
  const b = button();
  await b.run(async () => true);
  mock.timers.tick(1500);
  await b.run(async () => true);
  assert.deepEqual(b.seen, ["done", "idle", "done"]);
  mock.timers.tick(1500);
  assert.equal(b.now(), "done");
  mock.timers.tick(500);
  assert.equal(b.now(), "idle");
});

test("nothing is set any more once the button is gone", async () => {
  const b = button();
  await b.run(async () => true);
  b.unmount();
  mock.timers.tick(DONE_MS);
  assert.deepEqual(b.seen, ["done"]);
  let finish: (done: boolean) => void = () => {};
  const c = button();
  const running = c.run(() => new Promise<boolean>((resolve) => (finish = resolve)));
  c.unmount();
  finish(true);
  await running;
  mock.timers.tick(DONE_MS);
  assert.deepEqual(c.seen, []);
});

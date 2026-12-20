import { test } from "node:test";
import assert from "node:assert/strict";
import { calmOffline, OFFLINE_NOTICE_DELAY, OFFLINE_START_GRACE, type TimerHandle } from "../modules/offline/calm-offline";

// A clock and timers by hand: `tick` moves the time and runs what is due.
function clock() {
  let now = 0;
  let next = 1;
  const due = new Map<TimerHandle, { at: number; run: () => void }>();
  return {
    timers: {
      now: () => now,
      set: (run: () => void, ms: number) => {
        const id = next++;
        due.set(id, { at: now + ms, run });
        return id;
      },
      clear: (id: TimerHandle) => {
        due.delete(id);
      },
    },
    tick(ms: number) {
      now += ms;
      for (const [id, timer] of [...due].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > now) continue;
        due.delete(id);
        timer.run();
      }
    },
    pending: () => due.size,
  };
}

function setup() {
  const c = clock();
  const seen: boolean[] = [];
  const calm = calmOffline((shown) => seen.push(shown), c.timers);
  // Past the start: a page that has been online for a while.
  c.tick(OFFLINE_START_GRACE + 1000);
  calm.update(true);
  return { c, seen, calm };
}

test("a short drop (a tunnel) shows nothing", () => {
  const { c, seen, calm } = setup();
  calm.update(false);
  c.tick(OFFLINE_NOTICE_DELAY - 500);
  calm.update(true);
  c.tick(OFFLINE_NOTICE_DELAY * 2);
  assert.deepEqual(seen, []);
  assert.equal(c.pending(), 0);
});

test("offline for longer: the icon comes after the delay and goes when the connection is back", () => {
  const { c, seen, calm } = setup();
  calm.update(false);
  c.tick(OFFLINE_NOTICE_DELAY - 1);
  assert.deepEqual(seen, []);
  c.tick(1);
  assert.deepEqual(seen, [true]);
  // Further offline reports change nothing.
  calm.update(false);
  c.tick(OFFLINE_NOTICE_DELAY);
  assert.deepEqual(seen, [true]);
  calm.update(true);
  assert.deepEqual(seen, [true, false]);
});

test("repeated offline reports while waiting do not move the moment", () => {
  const { c, seen, calm } = setup();
  calm.update(false);
  c.tick(1000);
  calm.update(false);
  c.tick(OFFLINE_NOTICE_DELAY - 1000);
  assert.deepEqual(seen, [true]);
});

test("a page that starts offline shows the icon at once", () => {
  const c = clock();
  const seen: boolean[] = [];
  const calm = calmOffline((shown) => seen.push(shown), c.timers);
  // The workspace learns of it in its first effect, a moment after the start.
  c.tick(100);
  calm.update(false);
  assert.deepEqual(seen, [true]);
});

test("stop cancels a waiting icon", () => {
  const { c, seen, calm } = setup();
  calm.update(false);
  calm.stop();
  c.tick(OFFLINE_NOTICE_DELAY * 2);
  assert.deepEqual(seen, []);
});

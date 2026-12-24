import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { liveReload } from "../modules/ui/live-reload";

function setUp() {
  let now = 0,
    hidden = false,
    runs = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let next = 1;
  const reload = liveReload(() => runs++, 2000, {
    now: () => now,
    hidden: () => hidden,
    setTimeout: (fn, ms) => (timers.set(next, { at: now + ms, fn }), next++),
    clearTimeout: (id) => {
      timers.delete(id as number);
    },
  });
  return {
    reload,
    runs: () => runs,
    hide: (value: boolean) => {
      hidden = value;
    },
    pass: (ms: number) => {
      now += ms;
      for (const [id, t] of timers)
        if (t.at <= now) {
          timers.delete(id);
          t.fn();
        }
    },
  };
}

test("the first signal reloads at once, a burst once more after the gap (#1571)", () => {
  const { reload, runs, pass } = setUp();
  reload.signal();
  pass(0);
  assert.equal(runs(), 1);
  for (let i = 0; i < 5; i++) {
    reload.signal();
    pass(100);
  }
  assert.equal(runs(), 1);
  pass(2000);
  assert.equal(runs(), 2);
  pass(60_000);
  assert.equal(runs(), 2);
});

test("a hidden tab reloads when shown; nothing after stop", () => {
  const { reload, runs, pass, hide } = setUp();
  hide(true);
  reload.signal();
  pass(5000);
  assert.equal(runs(), 0);
  hide(false);
  reload.shown();
  pass(0);
  assert.equal(runs(), 1);
  reload.signal();
  reload.stop();
  pass(5000);
  assert.equal(runs(), 1);
});

test("the trash follows the workspace's live signal", () => {
  assert.match(readFileSync("modules/documents/ui/trash-view.tsx", "utf8"), /addEventListener\("flowplan:workspace-changed"/);
});

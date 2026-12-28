import { test } from "node:test";
import assert from "node:assert/strict";
import { backOnline } from "../lib/back-online";

function clock() {
  let now = 0;
  let next: { run: () => void; at: number } | null = null;
  return {
    timers: { now: () => now, set: (run: () => void, ms: number) => (next = { run, at: now + ms }), clear: () => void (next = null) },
    pass(ms: number) {
      const end = now + ms;
      while (next && next.at <= end) {
        const due = next;
        next = null;
        now = due.at;
        due.run();
      }
      now = end;
    },
  };
}

test("back online: said once, only after everything went out", () => {
  const c = clock();
  let waiting = true,
    said = 0;
  const watch = backOnline({ waiting: () => waiting, onSent: () => said++ }, c.timers);
  watch.back();
  c.pass(5000);
  assert.equal(said, 0);
  waiting = false;
  c.pass(5000);
  assert.equal(said, 1);
  c.pass(120_000);
  assert.equal(said, 1);
});

test("what never goes out is never called sent; offline again stops it", () => {
  const c = clock();
  let waiting = true,
    said = 0;
  const watch = backOnline({ waiting: () => waiting, onSent: () => said++ }, c.timers);
  watch.back();
  c.pass(90_000);
  waiting = false;
  c.pass(90_000);
  assert.equal(said, 0);
  watch.back();
  watch.stop();
  c.pass(90_000);
  assert.equal(said, 0);
});

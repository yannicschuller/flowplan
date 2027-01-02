// A command for every selected account (lib/each-item.ts): a failed one does
// not end the run, and it is named at the end.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eachItem, someNames } from "../lib/each-item";

test("a failed one is left out, the others are done", async () => {
  const done: number[] = [],
    counts: number[] = [];
  const result = await eachItem(
    [1, 2, 3, 4],
    async (n) => {
      if (n === 2) throw new Error("the last administrator");
      done.push(n);
    },
    { onDone: (n) => counts.push(n) },
  );
  assert.deepEqual(done, [1, 3, 4]);
  assert.deepEqual(counts, [1, 2, 3, 4]);
  assert.deepEqual(result.failed, [2]);
  assert.equal((result.error as Error).message, "the last administrator");
});

test("one after the other, never two at once", async () => {
  let running = 0;
  await eachItem([1, 2, 3], async () => {
    assert.equal(++running, 1);
    await new Promise((resolve) => setTimeout(resolve, 1));
    running--;
  });
});

test("without an answer from the server the rest is not tried", async () => {
  const tried: number[] = [];
  const result = await eachItem(
    [1, 2, 3, 4],
    async (n) => {
      tried.push(n);
      if (n === 2) throw new TypeError("offline");
    },
    { stops: (error) => error instanceof TypeError },
  );
  assert.deepEqual(tried, [1, 2]);
  assert.deepEqual(result.failed, [2, 3, 4], "what was not tried is not done either");
});

test("nothing failed, and the names of many", async () => {
  assert.deepEqual(await eachItem([1, 2], async () => {}), { failed: [], error: null });
  assert.equal(someNames(["Ada", "Ben"]), "Ada, Ben");
  assert.equal(someNames(["a", "b", "c", "d", "e", "f", "g"]), "a, b, c, d, e +2");
});

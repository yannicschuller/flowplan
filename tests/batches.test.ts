// A long list in parts (lib/batches.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { inBatches } from "../lib/batches";

test("every item goes out once, in order, with the progress after each part", async () => {
  const items = Array.from({ length: 1203 }, (_, i) => i),
    parts: number[][] = [],
    progress: string[] = [];
  await inBatches(items, 500, async (part) => void parts.push(part), (done, total) => progress.push(`${done}/${total}`));
  assert.deepEqual(parts.map((p) => p.length), [500, 500, 203]);
  assert.deepEqual(parts.flat(), items);
  assert.deepEqual(progress, ["500/1203", "1000/1203", "1203/1203"]);
});

test("a part that fails stops the rest and is told", async () => {
  const sent: number[] = [];
  await assert.rejects(
    inBatches([1, 2, 3], 1, async ([n]) => {
      if (n === 2) throw new Error("no");
      sent.push(n);
    }),
    /no/,
  );
  assert.deepEqual(sent, [1]);
});

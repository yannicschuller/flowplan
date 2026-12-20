import assert from "node:assert/strict";
import test from "node:test";
import { dbContext, type TxScope } from "@/modules/platform/db-driver/context";
import { readPair } from "@/modules/platform/read-pair";

test("readPair bounds concurrent reads and preserves error order", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "flowplanAsyncDb");
  const size = process.env.FLOWPLAN_PG_POOL;
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "flowplanAsyncDb", original);
    else Reflect.deleteProperty(globalThis, "flowplanAsyncDb");
    if (size === undefined) delete process.env.FLOWPLAN_PG_POOL;
    else process.env.FLOWPLAN_PG_POOL = size;
  });
  process.env.FLOWPLAN_PG_POOL = "2";
  const pool = { totalCount: 2, idleCount: 2, waitingCount: 0 };
  Object.defineProperty(globalThis, "flowplanAsyncDb", { configurable: true, value: { pool } });
  const calls: string[] = [];
  async function order() {
    calls.length = 0;
    const result = await readPair(async () => {
      calls.push("start");
      await Promise.resolve();
      calls.push("end");
      return 1;
    }, async () => {
      calls.push("second");
      return "two";
    });
    assert.deepEqual(result, [1, "two"]);
    return calls.join(" ");
  }
  assert.equal(await order(), "start second end");
  pool.waitingCount = 1;
  assert.equal(await order(), "start end second");
  pool.waitingCount = 0;
  pool.idleCount = 1;
  assert.equal(await order(), "start end second");
  pool.idleCount = 2;
  const scope = { backend: "sqlite" } as TxScope;
  scope.root = scope;
  assert.equal(await dbContext.als.run(scope, order), "start end second");
  const [inner] = await readPair(order, async () => null);
  assert.equal(inner, "start end second");
  await assert.rejects(readPair(async () => {
    await Promise.resolve();
    throw Error("first");
  }, async () => { throw Error("second"); }), /first/);
  assert.equal(await order(), "start second end");
});

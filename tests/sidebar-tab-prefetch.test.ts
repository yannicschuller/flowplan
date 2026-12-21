// The sidebar's tabs load their data ahead when hovered (modules/ui/tab-prefetch.ts,
// modules/app-shell/ui/sidebar-tab-preload.ts): an answer is asked for once while
// fresh, taken once by the panel, dropped when too old or failed; and the
// tab asks for exactly the address My tasks asks for itself
// (modules/tasks/my-tasks-filter.ts myTasksUrl, myRecordsUrl).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPrefetchCache, prefetchedOr } from "../modules/ui/tab-prefetch";
import { myRecordsUrl, myTasksUrl, recordsFilter, SIDEBAR_TASK_FILTERS, wantsRecords } from "../modules/tasks/my-tasks-filter";

test("prefetch: one request while fresh, taken once", async () => {
  let clock = 1000;
  const cache = createPrefetchCache({ maxAge: 100, now: () => clock });
  let calls = 0;
  const load = () => Promise.resolve(++calls);
  const a = cache.prefetch("k", load);
  const b = cache.prefetch("k", load);
  assert.equal(calls, 1, "a second hover asks nothing");
  assert.equal(a, b);
  assert.ok(cache.has("k"));
  const taken = cache.take<number>("k");
  assert.equal(await taken, 1);
  assert.equal(cache.take("k"), null, "taken once: the next load asks the server");
  assert.equal(cache.has("k"), false);
  clock += 10;
  await cache.prefetch("k", load);
  assert.equal(calls, 2);
});

test("prefetch: an answer older than maxAge is dropped", async () => {
  let clock = 0;
  const cache = createPrefetchCache({ maxAge: 100, now: () => clock });
  await cache.prefetch("k", () => Promise.resolve("old"));
  clock = 101;
  assert.equal(cache.take("k"), null);
  let calls = 0;
  assert.equal(await prefetchedOr("k", () => Promise.resolve(`new ${++calls}`), cache), "new 1");
});

test("prefetch: a failed request is not kept, the panel asks again", async () => {
  const cache = createPrefetchCache();
  const failing = cache.prefetch("k", () => Promise.reject(new Error("offline")));
  await assert.rejects(failing);
  assert.equal(cache.has("k"), false);
  // Taken while still on its way and then failing: asked again.
  let reject!: (e: Error) => void;
  const aheadFails = assert.rejects(cache.prefetch("j", () => new Promise((_, r) => (reject = r))));
  const answer = prefetchedOr("j", () => Promise.resolve("fresh"), cache);
  reject(new Error("boom"));
  assert.equal(await answer, "fresh");
  await aheadFails;
  // A loader that throws at once counts as failed too.
  await assert.rejects(
    cache.prefetch("t", () => {
      throw new Error("sync");
    }),
  );
  assert.equal(cache.has("t"), false);
});

test("prefetch: without one, prefetchedOr asks the server; the oldest go past max", async () => {
  const cache = createPrefetchCache({ max: 2 });
  assert.equal(await prefetchedOr("none", () => Promise.resolve(7), cache), 7);
  await cache.prefetch("a", () => Promise.resolve(1));
  await cache.prefetch("b", () => Promise.resolve(2));
  await cache.prefetch("c", () => Promise.resolve(3));
  assert.equal(cache.has("a"), false);
  assert.ok(cache.has("b") && cache.has("c"));
});

test("the Aufgaben tab asks ahead for the addresses My tasks asks for", () => {
  assert.equal(myTasksUrl("w1", false), "/api/tasks?workspace=w1");
  assert.equal(myTasksUrl("w1", true), "/api/tasks?workspace=w1&done=1");
  assert.equal(SIDEBAR_TASK_FILTERS.range, "week");
  assert.ok(wantsRecords(SIDEBAR_TASK_FILTERS));
  // My tasks' own filter before this change: the shared choices without
  // the day, the day added last – the same JSON.
  const { today: _today, ...filter } = recordsFilter(SIDEBAR_TASK_FILTERS, "", { databases: [], query: "" });
  const before = `/api/records?workspace=w1&filter=${encodeURIComponent(JSON.stringify({ ...filter, today: "2030-01-02" }))}`;
  assert.equal(myRecordsUrl("w1", SIDEBAR_TASK_FILTERS, "2030-01-02"), before);
  assert.equal(myRecordsUrl("w1", SIDEBAR_TASK_FILTERS, "2030-01-02", { databases: [], query: "" }), before);
});

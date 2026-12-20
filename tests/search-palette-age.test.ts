import { test } from "node:test";
import assert from "node:assert/strict";

const { groupByAge } = await import("../modules/search/search-palette");
const DAY = 86_400_000;

test("empty quick search: today, yesterday, the last seven days, earlier", () => {
  const noon = new Date();
  noon.setHours(12, 0, 0, 0);
  const at = noon.getTime();
  const groups = groupByAge([{ visitedAt: at - 30 * DAY }, { visitedAt: at - 3 * DAY }, { visitedAt: at }, { visitedAt: at - DAY }, { visitedAt: at - 60_000 }, { visitedAt: at - 6 * DAY }], at);
  assert.deepEqual(groups.map((g) => g.bucket), ["today", "yesterday", "week", "earlier"]);
  assert.deepEqual(groups.map((g) => g.items.length), [2, 1, 2, 1]);
  assert.ok(groups[0].items[0].visitedAt > groups[0].items[1].visitedAt);
});

test("empty quick search: groups without entries are left out", () => {
  const noon = new Date();
  noon.setHours(12, 0, 0, 0);
  const at = noon.getTime();
  assert.deepEqual(groupByAge([{ visitedAt: at - 8 * DAY }], at).map((g) => g.bucket), ["earlier"]);
  assert.deepEqual(groupByAge([], at), []);
});

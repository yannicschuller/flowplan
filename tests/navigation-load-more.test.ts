// "Load more" of the page browser (modules/app-shell/ui/shell-data/use-navigation.ts,
// loadMore): the key of the new page's first entry; a stale cursor (409,
// stale_cursor) reads the level again from its first page instead of
// ending the list with an empty page.
import { test } from "node:test";
import assert from "node:assert/strict";

const { loadMore, isStaleCursor } = await import("../modules/app-shell/ui/shell-data/use-navigation");
const { ApiError } = await import("../modules/ui/ui/ui");

type Page = { items: { key: string }[] };
function fakeQuery(next: { data?: { pages: Page[] }; error?: Error }) {
  const calls: string[] = [];
  const query = {
    fetchNextPage: async () => {
      calls.push("next");
      return { data: next.data, error: next.error ?? null };
    },
    restart: async () => {
      calls.push("restart");
    },
  };
  return { calls, query };
}

test("the first key of the page loaded", async () => {
  const { calls, query } = fakeQuery({ data: { pages: [{ items: [{ key: "a" }] }, { items: [{ key: "b" }, { key: "c" }] }] } });
  assert.equal(await loadMore(query), "b");
  assert.deepEqual(calls, ["next"]);
});

test("a stale cursor reads the level again from the first page", async () => {
  const stale = new ApiError("Die Liste hat sich geändert.", 409, false, { code: "stale_cursor" });
  assert.ok(isStaleCursor(stale));
  const { calls, query } = fakeQuery({ error: stale });
  assert.equal(await loadMore(query), null);
  assert.deepEqual(calls, ["next", "restart"]);
});

test("a failed page moves focus nowhere, though pages are cached", async () => {
  const { calls, query } = fakeQuery({ data: { pages: [{ items: [{ key: "a" }] }] }, error: new ApiError("Serverfehler", 500) });
  assert.equal(await loadMore(query), null);
  assert.deepEqual(calls, ["next"]);
});

test("another error is no stale cursor and reads nothing again", async () => {
  const other = new ApiError("Konflikt", 409, false, { code: "something_else" });
  assert.ok(!isStaleCursor(other));
  assert.ok(!isStaleCursor(new ApiError("Nicht gefunden.", 404)));
  const { calls, query } = fakeQuery({ error: other });
  assert.equal(await loadMore(query), null);
  assert.deepEqual(calls, ["next"]);
});

// A reloaded bootstrap keeps the objects of what did not change
// (lib/keep-equal.ts), so the sidebar's memoized rows stay as they are.
import { test } from "node:test";
import assert from "node:assert/strict";
import { keepEqual, keepEqualLists } from "../lib/keep-equal";

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const page = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: id, parent_id: null as string | null, position: 1, updated_at: "1", ...extra });
const boot = () => ({ user: { id: "u" }, pages: [page("a"), page("b"), page("c")], spaces: [{ id: "s", name: "S" }], members: [{ id: "u", name: "U" }], look: { accent: "red" } });

test("one page changed: every other page keeps its object", () => {
  const before = boot(),
    answer = copy(before);
  answer.pages[1].updated_at = "2";
  const next = keepEqualLists(before, answer);
  assert.deepEqual(next, answer);
  assert.equal(next.pages[0], before.pages[0]);
  assert.notEqual(next.pages[1], before.pages[1]);
  assert.equal(next.pages[2], before.pages[2]);
  assert.equal(next.spaces, before.spaces, "an unchanged list is the same list");
  assert.equal(next.members, before.members);
});

test("pages that moved, came or went are found by their id", () => {
  const before = boot().pages;
  const moved = keepEqual(before, copy([before[2], page("new"), before[0]]));
  assert.deepEqual(moved.map((p) => p.id), ["c", "new", "a"]);
  assert.equal(moved[0], before[2]);
  assert.equal(moved[2], before[0]);
  const shorter = keepEqual(before, copy(before.slice(0, 2)));
  assert.notEqual(shorter, before, "a page that went is a change of the list");
  assert.equal(shorter.length, 2);
  const swapped = keepEqual(before, copy([before[1], before[0], before[2]]));
  assert.notEqual(swapped, before);
  assert.deepEqual(swapped.map((p) => p.id), ["b", "a", "c"]);
});

test("a value that went missing, null and a nested change are changes", () => {
  const before = { a: 1, b: null, c: { d: [1, 2] } } as Record<string, unknown>;
  assert.equal(keepEqual(before, copy(before)), before);
  assert.deepEqual(keepEqual(before, { a: 1, c: { d: [1, 2] } }), { a: 1, c: { d: [1, 2] } });
  assert.deepEqual(keepEqual(before, { a: 1, b: 0, c: { d: [1, 2] } }).b, 0);
  const nested = keepEqual(before, { a: 1, b: null, c: { d: [1, 3] } });
  assert.deepEqual(nested.c, { d: [1, 3] });
  assert.deepEqual(keepEqual([1, 2], [1]), [1]);
  assert.deepEqual(keepEqual({ 0: 1 }, [1]), [1]);
});

test("the same answer again is the same state, a new one is a new object", () => {
  const before = boot(),
    answer = copy(before);
  const first = keepEqualLists(before, answer);
  assert.equal(keepEqualLists(first, answer), first, "a 304: nothing renders");
  assert.notEqual(keepEqualLists(first, copy(answer)), first, "the start page asks for its widgets again");
  assert.notEqual(keepEqualLists(first, copy(answer)).look, first.look, "a setting comes from the server as it is");
});

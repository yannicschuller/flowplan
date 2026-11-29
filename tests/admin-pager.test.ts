// The administration's shared pager (#738): page buttons with gaps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGE_SIZES, pageList } from "../lib/admin-pager";

test("up to seven pages are all listed", () => {
  assert.deepEqual(pageList(1, 1), [1]);
  assert.deepEqual(pageList(4, 7), [1, 2, 3, 4, 5, 6, 7]);
});

test("more pages: the first, the last and the ones around the current page", () => {
  assert.deepEqual(pageList(1, 20), [1, 2, 3, 4, null, 20]);
  assert.deepEqual(pageList(10, 20), [1, null, 9, 10, 11, null, 20]);
  assert.deepEqual(pageList(20, 20), [1, null, 17, 18, 19, 20]);
});

test("the page sizes of every admin table", () => {
  assert.deepEqual(PAGE_SIZES, [25, 50, 100]);
});

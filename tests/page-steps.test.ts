// "Nach oben"/"Nach unten" and Alt + ↑/↓ for a page of the sidebar's tree
// (#2033, lib/page-steps.ts): the neighbours it goes past are the ones the
// tree shows beside it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pageSteps } from "../lib/page-steps";
import { movePages } from "../lib/optimistic-commands";
import type { Page } from "../lib/types";

const page = (id: string, more: Partial<Page> = {}) => ({ id, title: id, space_id: "s", parent_id: null, position: 0, ...more }) as Page;

test("a page steps past the siblings shown beside it", () => {
  const pages = [
    page("a"),
    page("a1", { parent_id: "a" }),
    page("archived", { archived_at: "2024-01-01" }),
    page("other", { space_id: "t" }),
    page("b"),
    page("c"),
  ];
  assert.deepEqual(pageSteps(pages, "a"), { at: 0, of: 3, up: undefined, down: "b" });
  assert.deepEqual(pageSteps(pages, "b"), { at: 1, of: 3, up: "a", down: "c" });
  assert.deepEqual(pageSteps(pages, "c"), { at: 2, of: 3, up: "b", down: undefined });
  // Alone in its place, archived or unknown: nothing to move past.
  for (const id of ["a1", "other", "archived", "gone"]) assert.equal(pageSteps(pages, id), null, id);
});

test("pages below a record stay among themselves, a journal's days stand by their date", () => {
  const pages = [
    page("db"),
    page("x", { parent_id: "db", parent_row_id: "r1" }),
    page("y", { parent_id: "db", parent_row_id: "r2" }),
    page("z", { parent_id: "db", parent_row_id: "r1" }),
    page("j"),
    page("day1", { parent_id: "j", journal_date: "2024-01-01" }),
    page("day2", { parent_id: "j", journal_date: "2024-01-02" }),
    page("n", { parent_id: "j", journal_date: null }),
    page("m", { parent_id: "j" }),
  ];
  assert.deepEqual(pageSteps(pages, "x"), { at: 0, of: 2, up: undefined, down: "z" });
  assert.equal(pageSteps(pages, "y"), null);
  assert.equal(pageSteps(pages, "day1"), null);
  assert.deepEqual(pageSteps(pages, "m"), { at: 1, of: 2, up: "n", down: undefined });
});

test("one step past the neighbour is one place in the tree", () => {
  const pages = [page("a", { position: 0 }), page("hidden", { position: 1, archived_at: "2024-01-01" }), page("b", { position: 2 }), page("c", { position: 3 })];
  const up = movePages(pages, { pageId: "c", targetId: pageSteps(pages, "c")!.up, placement: "before" });
  assert.deepEqual(up.filter((p) => !p.archived_at).map((p) => p.id), ["a", "c", "b"]);
  const twice = movePages(up, { pageId: "c", targetId: pageSteps(up, "c")!.up, placement: "before" });
  assert.deepEqual(twice.filter((p) => !p.archived_at).map((p) => p.id), ["c", "a", "b"]);
  assert.equal(pageSteps(twice, "c")!.at, 0);
});

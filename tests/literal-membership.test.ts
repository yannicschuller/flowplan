import assert from "node:assert/strict";
import { test } from "node:test";
import { itemTypeOf } from "../modules/database-model/collection-query";
import { storedCommentColor } from "../modules/document-model/comment-colors";
import { normalizeQueryConfig } from "../modules/document-model/query-block";
import { isOneOf } from "../modules/shared/is-one-of";
import { cleanPaper } from "../modules/shared/notebook-paper";
import { isStoredStatus } from "../modules/shared/task-status";
import { cardFieldsOf } from "../modules/workspaces/subspace-tree";

test("only exact strings match, including an explicitly allowed empty string", () => {
  assert.equal(isOneOf(["", "progress"], ""), true);
  assert.equal(isStoredStatus("progress"), true);
  const impostor = { toString() { throw new Error("unexpected conversion"); } };
  for (const value of [null, undefined, false, 0, "", "Progress", "progress ", ["progress"], impostor, Symbol("progress")]) {
    assert.equal(isOneOf(["progress", "cancelled"], value), false);
    assert.equal(isStoredStatus(value), false);
  }
});

test("card dates distinguish a disabled date from a missing or invalid choice", () => {
  assert.equal(cardFieldsOf({ date: "" }).date, "");
  assert.equal(cardFieldsOf({ date: "created" }).date, "created");
  for (const raw of [{}, { date: null }, { date: false }, { date: "Created" }]) {
    assert.equal(cardFieldsOf(raw).date, "updated");
  }
});

test("paper checks read a field once to validate and again only when accepted", () => {
  const reads: string[] = [];
  const paper = cleanPaper({
    get template() { reads.push("template"); return "music"; },
    get size() { reads.push("size"); return "A4"; },
    get orientation() { reads.push("orientation"); return "landscape"; },
    get color() { reads.push("color"); return null; },
  });
  assert.deepEqual(paper, { template: "music", orientation: "landscape" });
  assert.deepEqual(reads, ["template", "template", "size", "orientation", "orientation", "color"]);
});

test("normalizers retain their aliases, defaults and property column handling", () => {
  assert.equal(itemTypeOf("  NOTEBOOK "), "notebook");
  assert.equal(itemTypeOf("row"), "record");
  assert.equal(itemTypeOf("rows"), null);
  assert.equal(storedCommentColor("yellow"), null);
  assert.equal(storedCommentColor("purple"), "purple");
  assert.equal(storedCommentColor(["purple"]), null);
  const config = normalizeQueryConfig({ columns: ["type", "Type", "type", "prop: Owner ", null], display: ["table"] });
  assert.deepEqual(config.columns, ["type", "prop:Owner"]);
  assert.equal(config.display, "list");
});

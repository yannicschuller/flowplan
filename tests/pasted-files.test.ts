import test from "node:test";
import assert from "node:assert/strict";
import { takePasted } from "../modules/files/dropped-files";

const clipboard = (names: string[], text = "") => ({ files: names.map((n) => new File(["x"], n)), items: [], getData: (type: string) => (type === "text/plain" ? text : "") });

test("pasted files: a screenshot and copied files, not the picture beside copied text (#1670)", () => {
  assert.equal(takePasted(clipboard(["image.png"])).length, 1);
  assert.equal(takePasted(clipboard(["a.pdf", "b.pdf"], "a.pdf\nb.pdf")).length, 2);
  assert.equal(takePasted(clipboard(["a.pdf"], "/home/kim/a.pdf")).length, 1);
  assert.equal(takePasted(clipboard(["image.png"], "A1\tB1")).length, 0);
  assert.equal(takePasted(clipboard([], "Text")).length, 0);
  assert.equal(takePasted(null).length, 0);
});

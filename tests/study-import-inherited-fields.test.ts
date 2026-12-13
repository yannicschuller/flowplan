import assert from "node:assert/strict";
import test from "node:test";
import { studySettingsSchema } from "../modules/shared/study-schema";
import { planImport } from "../modules/study/study-import";

test("a multiselect mapped to an inherited field cannot silently discard imported tags", () => {
  const settings = studySettingsSchema.parse({ version: 1, front: { field: "title" }, back: { field: "answer" } });
  for (const id of ["__proto__", "constructor"]) {
    assert.throws(() => planImport([["a", "b", "one two"]], ["title", "answer", id], false, settings, [
      { id: "title", name: "Title", type: "text" },
      { id: "answer", name: "Answer", type: "text" },
      { id, name: "Tags", type: "multiselect" },
    ]), TypeError);
  }
});

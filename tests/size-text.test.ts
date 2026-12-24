import assert from "node:assert/strict";
import test from "node:test";
import { sizeText } from "@/modules/shared/size-text";

// Pages rendered on the server pass the visitor's language (#1658): a shared
// folder in English said "4,9 KB".
test("a size is written in the language it is asked for", () => {
  assert.equal(sizeText(5018, "en"), "4.9 KB");
  assert.equal(sizeText(5018, "de"), "4,9 KB");
  assert.equal(sizeText(11, "en"), "11 B");
});

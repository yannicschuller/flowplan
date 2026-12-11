import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeInline, parseInline, serializeInline, toPlain } from "../lib/inline-markdown";

// #1051: editing "apple_red" in a formatted text cell stored "apple\_red",
// so MCP and the API read IDs and slugs back with backslashes.
test("underscores inside a word stay as typed and read back unchanged", () => {
  for (const id of ["apple_red", "apple_red_juicy", "buster_cannon", "scrap_cleaver", "v1_2", "ä_ö"]) {
    assert.equal(escapeInline(id), id);
    assert.equal(toPlain(escapeInline(id)), id);
    assert.equal(serializeInline([{ text: id }]), id);
    assert.deepEqual(
      parseInline(id).map((r) => r.text).join(""),
      id,
    );
  }
});

test("underscores that could start or end emphasis are still escaped", () => {
  assert.equal(escapeInline("_start"), "\\_start");
  assert.equal(escapeInline("end_"), "end\\_");
  assert.equal(escapeInline("a _b_ c"), "a \\_b\\_ c");
  assert.equal(escapeInline("a__b"), "a\\_\\_b");
  for (const text of ["_start", "end_", "a _b_ c", "a__b", "*x*", "_x_y_"]) assert.equal(toPlain(escapeInline(text)), text);
});

test("an italic run next to a word still round-trips", () => {
  const runs = [{ text: "apple" }, { text: "red", italic: true }, { text: "_juicy" }];
  const md = serializeInline(runs as Parameters<typeof serializeInline>[0]);
  const back = parseInline(md);
  assert.equal(back.map((r) => r.text).join(""), "applered_juicy");
  assert.ok(back.some((r) => r.text === "red" && r.italic));
});

test("the data step drops only backslashes of underscores inside a word", async () => {
  const { unescapeIntrawordUnderscores } = await import("../lib/data-steps");
  assert.equal(unescapeIntrawordUnderscores("apple\\_red\\_juicy"), "apple_red_juicy");
  assert.equal(unescapeIntrawordUnderscores("\\_start end\\_"), "\\_start end\\_");
  assert.equal(unescapeIntrawordUnderscores("a\\\\\\_b"), "a\\\\\\_b");
  assert.equal(unescapeIntrawordUnderscores("code `a\\_b` and x\\_y"), "code `a\\_b` and x\\_y");
  for (const v of ["apple\\_red", "\\_x\\_ y", "a\\\\\\_b", "**b\\_c**"]) assert.equal(toPlain(unescapeIntrawordUnderscores(v)), toPlain(v));
});

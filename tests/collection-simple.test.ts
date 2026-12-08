import { test } from "node:test";
import assert from "node:assert/strict";
import { addSimple, editorStart, removeSimple, simpleConditions, simpleQuery, type SimpleCond } from "../lib/collection-simple";
import { normalizeQuery } from "../lib/collection-query";

// The quick conditions of the collection editor ⇄ the stored query.
test("simple conditions become a query of required terms and back", () => {
  const conds: SimpleCond[] = [
    { type: "tag", value: "Projekt" },
    { type: "in", value: "Team Space" },
    { type: "type", value: "document" },
    { type: "updated", value: "-7d" },
    { type: "creator", value: "me" },
  ];
  const text = simpleQuery(conds);
  assert.equal(text, '#Projekt in:"Team Space" type:document updated:-7d created_by:me');
  assert.deepEqual(simpleConditions(text), conds);
  assert.equal(normalizeQuery(text), text);
  assert.equal(simpleQuery([{ type: "tag", value: "two words" }]), '#"two words"');
  assert.deepEqual(simpleConditions('#"two words"'), [{ type: "tag", value: "two words" }]);
  assert.equal(simpleQuery([]), "");
});

test("stored simple queries read as chips, in any spelling the parser knows", () => {
  assert.deepEqual(simpleConditions(""), []);
  assert.deepEqual(simpleConditions("   "), []);
  assert.deepEqual(simpleConditions("#a #b"), [
    { type: "tag", value: "a" },
    { type: "tag", value: "b" },
  ]);
  assert.deepEqual(simpleConditions("creator:Anna updated:this-week TYPE:Database"), [
    { type: "creator", value: "Anna" },
    { type: "updated", value: "this-week" },
    { type: "type", value: "database" },
  ]);
  // Every simple query written back is the normalised stored text.
  for (const q of ["#a", "#a #b in:Home", "updated:2026-01-01..2026-02-01 created_by:me"]) assert.equal(simpleQuery(simpleConditions(q)!), normalizeQuery(q));
});

test("advanced queries have no simple view", () => {
  for (const q of [
    "#a OR #b",
    "-#a",
    "NOT in:Home",
    "#a (#b OR #c)",
    "-(#a #b)",
    "type:document|database",
    "title:offer",
    "some words",
    "Status:Done",
    "created:-7d",
    "updated_by:me",
    '"Type":Book',
    "#a (",
  ])
    assert.equal(simpleConditions(q), null, q);
});

test("opening the editor keeps the stored text and opens Erweitert only when needed", () => {
  const advanced = "(#a OR #b) -#done title:x";
  assert.deepEqual(editorStart(advanced), { text: advanced, simple: null, advanced: true });
  // Not even normalised: the text stays as stored until someone edits it.
  const odd = "#a   in:Home";
  assert.equal(editorStart(odd).text, odd);
  assert.equal(editorStart(odd).advanced, false);
  assert.deepEqual(editorStart(""), { text: "", simple: [], advanced: false });
});

test("adding and removing quick conditions", () => {
  let conds: SimpleCond[] = [];
  conds = addSimple(conds, { type: "tag", value: "a" });
  conds = addSimple(conds, { type: "tag", value: "A" });
  assert.equal(conds.length, 1, "the same tag once");
  conds = addSimple(conds, { type: "tag", value: "b" });
  conds = addSimple(conds, { type: "updated", value: "-7d" });
  conds = addSimple(conds, { type: "updated", value: "this-month" });
  assert.deepEqual(conds, [
    { type: "tag", value: "a" },
    { type: "tag", value: "b" },
    { type: "updated", value: "this-month" },
  ]);
  // A stored query with two of one kind keeps the first place, drops the rest.
  assert.deepEqual(
    addSimple(
      [
        { type: "in", value: "x" },
        { type: "tag", value: "t" },
        { type: "in", value: "y" },
      ],
      { type: "in", value: "z" },
    ),
    [
      { type: "in", value: "z" },
      { type: "tag", value: "t" },
    ],
  );
  assert.deepEqual(removeSimple(conds, 0), conds.slice(1));
});

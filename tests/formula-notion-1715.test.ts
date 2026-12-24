import { test } from "node:test";
import assert from "node:assert/strict";
import { compileFormula, evaluateFormula, rewriteFormulaReferences } from "../modules/shared/formula";
import { notionFormula } from "../modules/import-export/importers/notion-props";

// #1715: formulas from Notion write their operators as words and compare
// dates directly.
const now = { now: new Date("2026-12-24T11:00:00Z") };
const value = (source: string, cells: Parameters<typeof evaluateFormula>[1] = {}) => {
  const result = evaluateFormula(source, cells, now);
  assert.ok(result.ok, `${source}: ${result.ok ? "" : result.error.message}`);
  return result.value;
};

test("the formula of the report, as the Notion API gives it", () => {
  const source = notionFormula('if(not empty({{notion:block_property:ed:0000:abc}}) and {{notion:block_property:ed:0000:abc}} < today(), 0, 1)', new Map([["ed", "End date"]]));
  assert.equal(source, 'if(not empty(prop("End date")) and prop("End date") < today(), 0, 1)');
  for (const [date, expected] of [["", 1], ["2026-12-23", 0], ["2026-12-24", 1], ["2026-12-25", 1], ["2026-12-23T22:00", 0], ["2026-12-24T09:00", 1], ["2026-12-25T00:30:00+02:00", 1]] as const)
    assert.equal(value(source!, { "End date": date }), expected, date || "empty");
});

test("and, or and not as words bind like &&, || and !", () => {
  for (const a of [true, false]) for (const b of [true, false]) for (const c of [true, false]) {
    const cells = { a, b, c };
    assert.equal(value("a or b and not c", cells), a || (b && !c));
    assert.equal(value("not a and b or c", cells), (!a && b) || c);
    assert.equal(value("a and (b or c)", cells), a && (b || c));
    assert.equal(value("not (a or b) and c", cells), !(a || b) && c);
    assert.equal(value("not not a", cells), a);
    assert.equal(value("not and(a, b) or not or(b, c)", cells), !(a && b) || !(b || c));
  }
  assert.equal(value("1 + 1 == 2 and 3 > 2"), true);
});

test("functions, texts and properties of these names stay what they are", () => {
  assert.equal(value("and(true, not(false))"), true);
  assert.equal(value('"a and b or not c"'), "a and b or not c");
  assert.equal(value('prop("and") + prop("not")', { and: 1, not: 2 }), 3);
  assert.equal(value("not - 1", { not: 3 }), 2);
  assert.equal(value("and + or", { and: 1, or: 2 }), 3);
  assert.equal(value("not", { not: 5 }), 5);
  assert.equal(value("not and or", { not: 1, or: 0 }), false);
  for (const broken of ["a and", "true or or false", "true and and true", "a b", "a not b"]) assert.equal(compileFormula(broken).ok, false, broken);
  const field = { id: "f1", name: "Due", type: "date" as const };
  assert.equal(rewriteFormulaReferences('not empty(prop("Due")) and prop("Due") < today()', [field], "store"), 'not empty(prop("f1")) and prop("f1") < today()');
});

test("dates compare as dates, an empty one is neither before nor after", () => {
  const cells = { a: "2026-12-24", b: "2026-12-24T09:00", empty: "" };
  assert.equal(value("a < b", cells), true);
  assert.equal(value("b >= a", cells), true);
  assert.equal(value("a <= today() && a >= today()", cells), true);
  assert.equal(value("b < now()", cells), true);
  for (const op of ["<", ">", "<=", ">="]) {
    assert.equal(value(`empty ${op} today()`, cells), false);
    assert.equal(value(`today() ${op} empty`, cells), false);
  }
  // Numbers as before; a date and a number do not compare.
  assert.equal(value('"10" > "9"'), true);
  assert.equal(value("empty < 3", cells), true);
  assert.equal(evaluateFormula("a > 3", cells, now).ok, false);
});

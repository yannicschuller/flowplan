// #1411: numbers typed as text – a decimal comma counts whatever the
// browser's language; "1,234" and "1.234" follow the UI language.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decimalSeparator, numberDraft, parseNumberInput } from "../modules/database-model/number-input";
import { formConfigSchema, validateFormValues } from "../modules/database-model/form-settings";
import type { Field } from "../modules/shared/types";

test("decimal commas and points both read right", () => {
  for (const decimal of [".", ","] as const) {
    assert.equal(parseNumberInput("25000,50", decimal), 25000.5);
    assert.equal(parseNumberInput("199,99", decimal), 199.99);
    assert.equal(parseNumberInput("1.234,5", decimal), 1234.5);
    assert.equal(parseNumberInput("1,234.5", decimal), 1234.5);
    assert.equal(parseNumberInput("-3.5", decimal), -3.5);
    assert.equal(parseNumberInput("1e+21", decimal), 1e21);
    assert.equal(parseNumberInput("12abc", decimal), null);
    assert.equal(parseNumberInput("1,2,3", decimal), null);
    assert.equal(parseNumberInput("", decimal), null);
  }
});

test("an ambiguous 1,234 follows the UI language", () => {
  assert.equal(decimalSeparator("en-GB"), ".");
  assert.equal(decimalSeparator("de-DE"), ",");
  assert.equal(parseNumberInput("1,234", "."), 1234);
  assert.equal(parseNumberInput("1,234", ","), 1.234);
  assert.equal(parseNumberInput("1.234", ","), 1234);
  assert.equal(parseNumberInput("1.234", "."), 1.234);
});

test("a stored number reads back as itself", () => {
  for (const decimal of [".", ","] as const)
    for (const n of [1.234, 1234, 25000.5, -0.5, 1e21, 1e-7, 0]) assert.equal(parseNumberInput(numberDraft(n, decimal), decimal), n);
  assert.equal(numberDraft(25000.5, ","), "25000,5");
  assert.equal(numberDraft(null, ","), "");
});

test("a form answer written as text is read on the server, never dropped", () => {
  const fields: Field[] = [{ id: "title", name: "Name", type: "text" }, { id: "amount", name: "Amount", type: "number" }];
  const config = formConfigSchema.parse({});
  assert.equal(validateFormValues(fields, config, { amount: 199.99 }).cells.amount, 199.99);
  assert.equal(validateFormValues(fields, config, { amount: "199,99" }).cells.amount, 199.99);
  assert.ok(validateFormValues(fields, config, { amount: "abc" }).errors.amount);
});

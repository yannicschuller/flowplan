import { test } from "node:test";
import assert from "node:assert/strict";
import { builtinCode, cellNumber } from "../lib/cell-number";

const de = (raw: string, code: string) => cellNumber(raw, code, "de-DE");

test("a cell's number in its format, with the reader's separators (#1664)", () => {
  assert.equal(de("8684.629999999999", "#,##0.00 €"), "8.684,63 €");
  assert.equal(de("8684.629999999999", '#,##0.00\\ "€"'), "8.684,63 €");
  assert.equal(de("8684.629999999999", "#,##0.00\\ [$€-407]"), "8.684,63 €");
  assert.equal(cellNumber("8684.629999999999", "[$$-409]#,##0.00", "en-GB"), "$8,684.63");
  assert.equal(de("0.19", builtinCode(9)), "19%");
  assert.equal(de("1234.5", builtinCode(4)), "1.234,50");
  assert.equal(de("42", "00000"), "00042");
  assert.equal(de("1.5", "0.##"), "1,5");
  assert.equal(de("1234567", "#,##0,"), "1.235");
  assert.equal(de("12345", builtinCode(11)), "1,23E+04");
});

test("negative numbers and zero: their own section, or a sign", () => {
  assert.equal(de("-5", "#,##0.00 €"), "-5,00 €");
  assert.equal(de("-5", "#,##0.00_);[Red](#,##0.00)"), "(5,00)");
  assert.equal(de("0", '#,##0;-#,##0;"–"'), "–");
  assert.equal(de("-0.001", "0.00"), "0,00");
});

test("without a format, or one it cannot read: the plain number", () => {
  assert.equal(de("8684.629999999999", builtinCode(0)), "8684,63");
  assert.equal(de("20260115", ""), "20260115");
  assert.equal(de("0.5", "# ?/?"), "0,5");
  assert.equal(de("12", "[<100]0;0.0"), "12");
  assert.equal(de("123456789", "000-00-0000"), "123456789");
  assert.equal(de("007", "@"), "007");
  assert.equal(de("abc", "0.00"), "abc");
});

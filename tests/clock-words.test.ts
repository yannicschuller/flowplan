import assert from "node:assert/strict";
import { test } from "node:test";
import { clockText } from "../lib/clock-date";
import { formatDateValue } from "../lib/date-values";

// Found on a Korean page: the calendar said "9:00 PM" beside Korean text.
test("12 hours are written in the words of the page's language", () => {
  assert.equal(clockText(21, 0, 12, "ko-KR"), "오후 9:00");
  assert.equal(clockText(0, "05", 12, "ko-KR"), "오전 12:05");
  assert.match(clockText(21, 0, 12, "zh-TW"), /^\S+9:00$/);
  assert.equal(clockText(21, 0, 12, "en-US"), "9:00 PM");
  assert.equal(clockText(0, 5, 12, "de-DE"), "12:05 AM");
  assert.equal(clockText(21, 0, 24, "ko-KR"), "21:00");
  assert.match(formatDateValue("2026-12-29T21:00", "Europe/Berlin", { time: "12", tag: "ko-KR" }), /, 오후 9:00 \(/);
});

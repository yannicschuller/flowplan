import test from "node:test";
import assert from "node:assert/strict";
import { displayDate, displayDateTime, displayTime, displayWeekdayDate, setDisplayTimeZone } from "../modules/shared/display-date";

test("local dates and times are padded, midnight is zero, seconds are optional", () => {
  const local = new Date(2026, 0, 2, 0, 5, 9);
  assert.equal(displayDate(local), "2026-01-02");
  assert.equal(displayTime(+local), "00:05");
  assert.equal(displayDateTime(local), "2026-01-02 00:05");
  assert.equal(displayDateTime(local, undefined, true), "2026-01-02 00:05:09");
  assert.equal(displayTime(local, undefined, true), "00:05:09");
  assert.equal(displayDateTime(NaN), "");
});

test("explicit zones keep the same instant, including the preceding calendar day", () => {
  const at = Date.UTC(2026, 0, 1);
  assert.equal(displayDateTime(at, "UTC"), "2026-01-01 00:00");
  assert.equal(displayDateTime(at, "America/Los_Angeles"), "2025-12-31 16:00");
  assert.equal(displayDateTime(at, "Asia/Tokyo"), "2026-01-01 09:00");
  assert.equal(displayWeekdayDate(at, "ja-JP", "short", "UTC"), "2026-01-01 (木)");
  assert.equal(displayWeekdayDate(at, "en-US", "short", "America/Los_Angeles"), "2025-12-31 (Wed)");
  assert.equal(displayTime(Date.UTC(2026, 0, 1, 15), "Asia/Tokyo"), "00:00");
});

test("daylight saving transitions use the offset of each instant", () => {
  assert.equal(displayDateTime(Date.UTC(2026, 2, 29, 0, 59), "Europe/Berlin"), "2026-03-29 01:59");
  assert.equal(displayDateTime(Date.UTC(2026, 2, 29, 1), "Europe/Berlin"), "2026-03-29 03:00");
});

test("instance display zone changes instant displays in the browser and resets to local", () => {
  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
  try {
    const at = Date.UTC(2026, 0, 1);
    setDisplayTimeZone("Asia/Tokyo");
    assert.equal(displayDateTime(at), "2026-01-01 09:00");
    setDisplayTimeZone(null);
    const local = new Date(at);
    const pad = (value: number) => String(value).padStart(2, "0");
    assert.equal(displayDateTime(at), `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())} ${pad(local.getHours())}:${pad(local.getMinutes())}`);
  } finally {
    if (previousWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else Object.defineProperty(globalThis, "window", { configurable: true, value: previousWindow });
  }
});

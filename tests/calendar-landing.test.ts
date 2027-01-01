// An entry moved in the calendar stands where it was let go at once and
// stays there until the reloaded record is there; refused, it goes back with
// the server's message. Other entries can be moved meanwhile.
// (components/landings.ts, components/database-calendar.tsx)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { act, mount, pass } from "./helpers/react-page";
import type { Field, Row, View } from "../lib/types";

// happy-dom has none; the ids here need no escaping.
(globalThis as { CSS?: unknown }).CSS ??= { escape: String };
const { calendarPatch } = await import("../lib/database-calendar");
const { default: DatabaseCalendar } = await import("../components/database-calendar");

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "start", name: "Beginn", type: "date" },
  { id: "end", name: "Ende", type: "date" },
];
const zone = "Europe/Berlin";
const calendar = (mode: "month" | "week") => ({ id: "v", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "start", endDateField: "end", calendar: { mode, timeZone: zone, weekStart: "monday" } }) as View;
const row = (id: string, cells: Record<string, unknown>, more: object = {}) => ({ id, version: 1, position: 0, recurrence: "", cells: { title: id, ...cells }, ...more }) as unknown as Row;

// A calendar over records the test reloads itself, as the page does after a
// command; what it sends waits for answer() or refuse().
async function setup(rows: Row[], mode: "month" | "week" = "month", day = "2026-10-15") {
  const view = calendar(mode);
  const page = mount();
  const sent: { body: { rowId: string; rowVersion: number; change: never }; done: (v: unknown) => void; fail: (e: Error) => void }[] = [];
  const draw = (rows: Row[]) =>
    page.draw(
      createElement(DatabaseCalendar as never, {
        rows, fields, view, version: 3, pageId: "p", editable: true, viewEditable: true, onOpen() {}, onCreate: async () => {}, onView: async () => {},
        onSchedule: (body: never) => new Promise((done, fail) => sent.push({ body, done, fail })),
      } as never),
    );
  await draw(rows);
  const date = page.host.querySelector<HTMLInputElement>('input[type="date"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(date, day);
    date.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // The days an entry is drawn on.
  const on = (id: string) => [...page.host.querySelectorAll(`[data-entry="${id}"]`)].map((el) => el.closest<HTMLElement>("[data-day]")!.dataset.day);
  const button = (id: string) => page.host.querySelector<HTMLButtonElement>(`[data-entry="${id}"] :is(.calendar-event, .calendar-time-body)`)!;
  const press = async (id: string, key: string, more: object = {}) => {
    button(id).focus();
    const event = new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true, ...more });
    await act(async () => void button(id).dispatchEvent(event));
    return event.defaultPrevented;
  };
  // The server's answer: the record with its new dates and version, reloaded.
  const saved = (rows: Row[], at: number) => {
    const { body } = sent[at];
    return rows.map((r) => (r.id === body.rowId ? { ...r, version: r.version + 1, cells: { ...r.cells, ...calendarPatch(r, fields, view, body.change) } } : r));
  };
  return { ...page, draw, sent, on, button, press, saved, error: () => page.host.querySelector('[role="alert"]')?.textContent ?? null };
}

test("a moved entry is on its new day at once and does not go back before the reload", async () => {
  const rows = [row("A", { start: "2026-10-13", end: "2026-10-14" }), row("B", { start: "2026-10-20" })];
  const c = await setup(rows);
  await c.press("A", "ArrowRight");
  assert.deepEqual(c.on("A"), ["2026-10-14", "2026-10-15"]);
  assert.equal(c.sent.length, 1);
  // Its own next move waits, another entry's does not.
  await c.press("A", "ArrowRight");
  assert.equal(c.sent.length, 1);
  await c.press("B", "ArrowDown");
  assert.deepEqual(c.on("B"), ["2026-10-27"]);
  assert.deepEqual(c.sent.map((s) => [s.body.rowId, s.body.rowVersion]), [["A", 1], ["B", 1]]);
  // Saved, the records come later (a large database loads them on its own).
  await act(async () => c.sent[0].done({}));
  await pass(40);
  assert.deepEqual(c.on("A"), ["2026-10-14", "2026-10-15"]);
  const one = c.saved(rows, 0);
  await c.draw(one);
  assert.deepEqual(c.on("A"), ["2026-10-14", "2026-10-15"]);
  assert.deepEqual(c.on("B"), ["2026-10-27"], "the reload after the first move has B on its old day");
  await c.draw(c.saved(one, 1));
  await act(async () => c.sent[1].done({}));
  assert.deepEqual(c.on("B"), ["2026-10-27"]);
  // Now it can be moved on, with the version it has by then.
  await c.press("A", "ArrowLeft");
  assert.deepEqual(c.on("A"), ["2026-10-13", "2026-10-14"]);
  assert.equal(c.sent[2].body.rowVersion, 2);
  await c.end();
});

test("a refused move goes back with the server's message; the others stay", async () => {
  const rows = [row("A", { start: "2026-10-13" }), row("B", { start: "2026-10-20" })];
  const c = await setup(rows);
  await c.press("A", "ArrowRight");
  await c.press("B", "ArrowRight");
  await act(async () => c.sent[0].fail(new Error("Datensatz wurde inzwischen geändert.")));
  assert.deepEqual(c.on("A"), ["2026-10-13"]);
  assert.deepEqual(c.on("B"), ["2026-10-21"]);
  assert.match(c.error()!, /Datensatz|record/i);
  // It can be tried again.
  await c.press("A", "ArrowRight");
  assert.equal(c.sent.length, 3);
  assert.equal(c.error(), null);
  await c.end();
});

test("somebody else's newer change of the record is shown, not where it was let go", async () => {
  const rows = [row("A", { start: "2026-10-13" })];
  const c = await setup(rows);
  await c.press("A", "ArrowRight");
  await c.draw([{ ...rows[0], version: 2, cells: { title: "A", start: "2026-10-30" } }]);
  assert.deepEqual(c.on("A"), ["2026-10-30"]);
  await c.end();
});

test("a change of the record saved just before the move does not put it back", async () => {
  const rows = [row("A", { start: "2026-10-13" })];
  const c = await setup(rows);
  await c.press("A", "ArrowRight");
  // The title, changed right before, is answered first; the move waits for it.
  const titled = [{ ...rows[0], version: 2, cells: { title: "Neu", start: "2026-10-13" } }];
  await c.draw(titled);
  assert.deepEqual(c.on("A"), ["2026-10-14"]);
  await act(async () => c.sent[0].done({ ok: true, rowVersion: 3 }));
  await pass(40);
  assert.deepEqual(c.on("A"), ["2026-10-14"]);
  const moved = [{ ...titled[0], version: 3, cells: { title: "Neu", start: "2026-10-14" } }];
  await c.draw(moved);
  assert.deepEqual(c.on("A"), ["2026-10-14"]);
  // It is the record's own place now: a later change of it shows.
  await c.draw([{ ...moved[0], version: 4, cells: { title: "Neu", start: "2026-10-13" } }]);
  assert.deepEqual(c.on("A"), ["2026-10-13"]);
  await c.end();
});

test("Alt and an arrow never leave the page while the entry's move is saved", async () => {
  for (const [mode, cells] of [["month", { start: "2026-10-13" }], ["week", { start: "2026-10-13T08:00:00Z", end: "2026-10-13T09:00:00Z" }]] as const) {
    const c = await setup([row("A", cells)], mode, "2026-10-13");
    assert.equal(await c.press("A", "ArrowLeft"), true);
    assert.equal(await c.press("A", "ArrowLeft"), true, mode);
    assert.equal(c.sent.length, 1);
    await c.end();
  }
});

test("the focus goes along with an entry moved with the keyboard, and back", async () => {
  const c = await setup([row("A", { start: "2026-10-13" })]);
  const day = () => document.activeElement?.closest<HTMLElement>("[data-day]")?.dataset.day;
  await c.press("A", "ArrowDown");
  await pass(60);
  assert.equal(day(), "2026-10-20");
  await act(async () => c.sent[0].fail(new Error("Nein.")));
  await pass(60);
  assert.equal(day(), "2026-10-13");
  await c.end();
});

test("times keep their local time over the clock change, and the repetitions move along", async () => {
  // 10:00 in Berlin on the Friday before the clocks go back.
  const c = await setup(
    [row("Zeit", { start: "2026-10-23T08:00:00Z", end: "2026-10-23T09:00:00Z" }), row("Serie", { start: "2026-10-05" }, { recurrence: JSON.stringify({ freq: "weekly", interval: 1 }) })],
    "month",
  );
  const series = () => [...c.host.querySelectorAll<HTMLElement>('[data-entry^="Serie"]')].map((el) => el.closest<HTMLElement>("[data-day]")!.dataset.day);
  assert.deepEqual(series().slice(0, 3), ["2026-10-05", "2026-10-12", "2026-10-19"]);
  await c.press("Zeit", "ArrowDown");
  assert.deepEqual(c.on("Zeit"), ["2026-10-30"]);
  assert.match(c.button("Zeit").textContent!, /^10:00/);
  await c.press("Serie", "ArrowRight");
  assert.deepEqual(series().slice(0, 3), ["2026-10-06", "2026-10-13", "2026-10-20"]);
  await c.end();
});

test("a longer or later entry of the week keeps its new time while it is saved", async () => {
  const c = await setup([row("A", { start: "2026-10-13T08:00:00Z", end: "2026-10-13T09:00:00Z" })], "week", "2026-10-13");
  const time = () => c.button("A").querySelector("span")!.textContent;
  assert.equal(time(), "10:00–11:00");
  await c.press("A", "ArrowDown");
  assert.equal(time(), "10:15–11:15");
  await act(async () => c.sent[0].fail(new Error("Nein.")));
  assert.equal(time(), "10:00–11:00");
  await c.press("A", "ArrowDown", { shiftKey: true });
  assert.equal(time(), "10:00–11:15");
  await c.end();
});

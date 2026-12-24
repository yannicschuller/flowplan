// The "Datum" format of formula properties (#1385): a date or timestamp
// result shows like a date property in its standard format (times in the
// reader's 12/24-hour setting) – in the table, the record and the
// clipboard; numbers, text and errors stay as computed. Values, exports and
// the API keep the ISO value. A calendar view can place its records by such
// a formula; its entries can't be moved, resized or unscheduled.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Field, Identity, Page, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-formula-date-"));
process.env.APP_URL = "https://flowplan.example.test";
const { one, run, id } = await import("../modules/platform/db");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { command, database } = await import("../modules/api/api");
const { addProperty, updateProperty, propertySettings } = await import("../modules/mcp/mcp-properties");
const { calendarFeed } = await import("../modules/calendar/calendar-feed");
const { queryDatabaseRows } = await import("../modules/databases/database-query");
const {
  displayText,
  fieldUnit,
  formatFieldDate,
  FORMULA_DATE_FORMAT,
  formulaDateText,
  formulaFormats,
  formulaNumberFormat,
  unitFormat,
  formatNumber,
} = await import("../modules/database-model/field-format");
const { clipboardCell } = await import("../modules/databases/database-clipboard");
const { scheduleFields, schedulePatch } = await import("../modules/database-model/database-timeline");
const { calendarPatch, calendarRange } = await import("../modules/database-model/database-calendar");
const { englishMessage } = await import("../modules/i18n/i18n-errors");

const formula = (format?: string) => ({ type: "formula" as const, format });
const DATE = FORMULA_DATE_FORMAT;

test("one Date format for formulas, without a unit or number formatting", () => {
  assert.equal(DATE, "date");
  assert.equal(formulaFormats[DATE], "Datum");
  assert.equal(englishMessage("Datum"), "Datum", "a label, not an error message");
  assert.equal(unitFormat(DATE), false);
  assert.equal(fieldUnit({ format: DATE, unit: "kg" }), "");
  assert.equal(formulaNumberFormat({ format: DATE }), false);
  assert.equal(formulaNumberFormat({ format: DATE, unit: "kg" }), false);
});

test("a date result in the date property's standard format", () => {
  for (const day of ["2027-01-06", "2026-09-24"])
    assert.equal(formulaDateText(formula(DATE), day, "UTC"), formatFieldDate(day, undefined, "UTC"));
  // The fork shows dates in its fixed ISO-like format (modules/shared/date-values.ts formatDateValue).
  assert.equal(formulaDateText(formula(DATE), "2027-01-06", "UTC"), "2027-01-06");
  assert.match(formulaDateText(formula(DATE), "2027-01-06", "UTC")!, /2027/);
  // displayText (public pages, labels) and the clipboard the same.
  assert.equal(displayText(formula(DATE), "2027-01-06", "UTC"), formulaDateText(formula(DATE), "2027-01-06", "UTC"));
  const ctx = { yes: "Ja", no: "Nein", untitled: "Ohne Titel", unavailable: "Nicht verfügbar", zone: "UTC" };
  const field: Field = { id: "f", name: "Nächster Geburtstag", ...formula(DATE) };
  assert.equal(clipboardCell(field, "2027-01-06", ctx), formulaDateText(formula(DATE), "2027-01-06", "UTC"));
  assert.equal(clipboardCell(field, "Hallo", ctx), "Hallo");
});

test("a timestamp result with date and time in the reader's time zone", () => {
  const at = "2026-12-20T14:05:00.000Z";
  // The fork keeps a fixed 24-hour clock: the 12/24-hour argument is ignored.
  assert.equal(formulaDateText(formula(DATE), at, "UTC", 24), "2026-12-20 14:05");
  assert.equal(formulaDateText(formula(DATE), at, "UTC", 12), "2026-12-20 14:05");
  // In the viewer's time zone.
  assert.equal(formulaDateText(formula(DATE), at, "Europe/Berlin", 24), "2026-12-20 15:05");
});

test("numbers, text, errors and formulas without the format stay as computed", () => {
  for (const value of [42, "Hallo", "2027-13-40", "#ERROR", "", null, undefined, true, ["2027-01-06"]])
    assert.equal(formulaDateText(formula(DATE), value, "UTC"), null, String(value));
  assert.equal(displayText(formula(DATE), 1234.5, "UTC"), formatNumber(1234.5, "plain"));
  assert.equal(displayText(formula(DATE), "#ERROR", "UTC"), "#ERROR");
  for (const format of [undefined, "", "eur", "link"])
    assert.equal(displayText(formula(format), "2027-01-06", "UTC"), "2027-01-06", String(format));
  // Only formulas.
  assert.equal(formulaDateText({ type: "text", format: DATE }, "2027-01-06", "UTC"), null);
});

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "birthday", name: "Geburtstag", type: "date" },
  { id: "next", name: "Nächster Geburtstag", type: "formula", formula: 'dateAdd(prop("Geburtstag"), 1, "year")', format: DATE },
  { id: "plain", name: "Roh", type: "formula", formula: "today()" },
];
const calendar = (dateField?: string): View => ({ id: "cal", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField });

test("a calendar can be placed by a formula with the Date format, read-only", () => {
  const placed = scheduleFields(fields, calendar("next"));
  assert.equal(placed.start?.id, "next");
  assert.equal(placed.computed, true);
  // Automatic stays the first date property; a formula without the format,
  // or a timeline, doesn't take it.
  assert.equal(scheduleFields(fields, calendar()).start?.id, "birthday");
  assert.equal(scheduleFields(fields, calendar()).computed, false);
  assert.equal(scheduleFields(fields, calendar("plain")).start, undefined);
  assert.equal(scheduleFields(fields, { ...calendar("next"), type: "timeline" }).start, undefined);
  // The computed value places the entry.
  const row = { cells: { title: "Ana", birthday: "2026-01-06", next: "2027-01-06" } };
  assert.deepEqual(calendarRange(row, fields, calendar("next"), "UTC"), {
    timed: false,
    start: "2027-01-06",
    end: "2027-01-06",
    startMs: 0,
    endMs: 0,
    implicitEnd: true,
  });
  // No move, resize or unschedule.
  assert.throws(() => calendarPatch(row, fields, calendar("next"), { operation: "move-calendar", days: 1, timeZone: "UTC" }), /Formel/);
  assert.throws(() => schedulePatch(row, fields, calendar("next"), { operation: "clear" }), /Formel/);
  assert.notEqual(englishMessage("Eine Formel bestimmt das Datum dieser Einträge; es lässt sich hier nicht ändern."), "Eine Formel bestimmt das Datum dieser Einträge; es lässt sich hier nicht ändern.");
});

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
}

test("the format is stored for formulas only; the calendar's feed places records by it and the server refuses moving them", async () => {
  const owner = await person("Ana");
  const wid = await createWorkspace(owner.id, "Team");
  const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const dbId = await createPage(wid, space, owner.id, "Leute", "database");
  const page = async () => (await one<Page>("SELECT * FROM pages WHERE id=?", dbId))!;
  const birthday = await addProperty(owner, await page(), { name: "Geburtstag", type: "date" });
  const next = await addProperty(owner, await page(), {
    name: "Nächster Geburtstag",
    type: "formula",
    formula: 'dateAdd(prop("Geburtstag"), 1, "year")',
    format: DATE,
  });
  assert.equal((await database(dbId)).fields.find((f) => f.id === next)!.format, DATE);
  await assert.rejects(updateProperty(owner, await page(), next, { format: "date-long" }), { status: 400 });
  // Not for number or date properties.
  await assert.rejects(addProperty(owner, await page(), { name: "Betrag", type: "number", format: DATE }), { status: 400 });
  await assert.rejects(addProperty(owner, await page(), { name: "Tag", type: "date", format: DATE }), { status: 400 });
  assert.match(propertySettings.format.description || "", /link \(a text result[^;]*\), date \(a date/);

  const d = await database(dbId);
  await command(owner, { action: "database.update", pageId: dbId, version: d.version, fields: d.fields, views: [calendar(next)] });
  const row = createdResult(await command(owner, { action: "row.create", pageId: dbId, cells: { title: "Ana", [birthday]: "2026-01-06" } }));
  // The API keeps the ISO value.
  const listed = await queryDatabaseRows(owner, await page(), (await database(dbId)).fields, calendar(next), { computed: true });
  assert.equal(listed.rows.find((r) => r.id === row.id)?.cells[next], "2027-01-06");
  // The ICS feed places the record on the formula's day.
  const { url } = z.object({ url: z.string() }).parse(await command(owner, { action: "calendar.feed", pageId: dbId, viewId: "cal" }));
  const ics = String(await calendarFeed(/\/api\/calendar\/([^/]+)\.ics$/.exec(url)![1]));
  assert.match(ics, /DTSTART;VALUE=DATE:20270106/);
  // Moving it is refused.
  const version = (await database(dbId)).version;
  const rowVersion = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", row.id))!.version;
  await assert.rejects(
    command(owner, { action: "row.schedule", pageId: dbId, viewId: "cal", version, rowId: row.id, rowVersion, change: { operation: "move-calendar", days: 1, timeZone: "UTC" } }),
    { status: 400 },
  );

  // A formula that becomes a date property leaves the format behind.
  await updateProperty(owner, await page(), next, { type: "date" });
  assert.equal((await database(dbId)).fields.find((f) => f.id === next)!.format, undefined);
});

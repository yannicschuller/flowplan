// "Termine aus" (#830): which databases and calendars give a journal's
// appointments – the left-out ones are stored, so new databases count at
// once; the list names only databases the person may read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-journal-event-sources-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { databaseEvents, calendarEvents, journalEventChoice, journalEventSources, journalSettings, EVENTS_ICS } = await import("../modules/journal/journal-extras");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("owner"),
  member = await account("member"),
  reader = await account("reader");
const wid = await createWorkspace(owner.id, "Termine");
await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, reader.id, "viewer");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(body: Input, as = owner): Promise<any> => await command(as, body);
const journalId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Tagebuch", kind: "journal" })).id;
const journal = async () => (await one<Page>("SELECT * FROM pages WHERE id=?", journalId))!;
const DATE = "2026-10-05";

async function datedDatabase(title: string, fields: unknown[], views: unknown[], cells: Record<string, string>, spaceId = space) {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId, title, kind: "database" })).id;
  await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(fields), JSON.stringify(views), pageId);
  await run("INSERT INTO rows(id,page_id,cells,position,created_by,updated_by) VALUES(?,?,?,?,?,?)", id(), pageId, JSON.stringify(cells), 0, owner.id, owner.id);
  return pageId;
}
const titled = (fields: unknown[]) => [{ id: "t", name: "Titel", type: "text" }, ...fields];
const titles = async (as = owner) => (await databaseEvents(as, wid, DATE, "Europe/Berlin", await journalEventChoice(journalId))).map((e) => e.title).sort();

const meetings = await datedDatabase(
  "Besprechungen",
  titled([{ id: "d", name: "Datum", type: "date" }]),
  [{ id: "v", name: "Kalender", type: "calendar", dateField: "d" }],
  { t: "Planung", d: `${DATE}T10:00` },
);
// Tasks with two dates: due (the first, the usual one) and planned.
const tasks = await datedDatabase(
  "Aufgaben",
  titled([
    { id: "due", name: "Fällig", type: "date" },
    { id: "plan", name: "Geplant", type: "date" },
  ]),
  [{ id: "v", name: "Tabelle", type: "table" }],
  { t: "Bericht", due: "2026-10-09", plan: DATE },
);
const noDate = await datedDatabase("Notizen", titled([]), [{ id: "v", name: "Tabelle", type: "table" }], { t: "Ohne Datum" });

test("everything counts by default; left-out databases and the calendar are skipped", async () => {
  assert.deepEqual((await journalSettings(journalId)).options.eventsOff, []);
  assert.deepEqual(await titles(), ["Planung"]);
  await act({ action: "journal.settings", pageId: journalId, options: { eventsOff: [meetings] } });
  assert.deepEqual(await titles(), []);
  // Other options stay as they were.
  assert.equal((await journalSettings(journalId)).options.events, true);
  // A database created later counts at once (the left-out ones are stored).
  const later = await datedDatabase(
    "Neu",
    titled([{ id: "d", name: "Datum", type: "date" }]),
    [{ id: "v", name: "Kalender", type: "calendar", dateField: "d" }],
    { t: "Neuer Termin", d: DATE },
  );
  assert.deepEqual(await titles(), ["Neuer Termin"]);
  await act({ action: "journal.settings", pageId: journalId, options: { eventsOff: [meetings, later] } });
  assert.deepEqual(await titles(), []);
  await act({ action: "journal.settings", pageId: journalId, options: { eventsOff: [] } });
  assert.deepEqual(await titles(), ["Neuer Termin", "Planung"]);
  // Without a journal's choice (the meeting block's picker) all count.
  await act({ action: "journal.settings", pageId: journalId, options: { eventsOff: [meetings, later] } });
  assert.deepEqual((await databaseEvents(owner, wid, DATE, "Europe/Berlin")).map((e) => e.title).sort(), ["Neuer Termin", "Planung"]);
  await act({ action: "journal.settings", pageId: journalId, options: { eventsOff: [later] } });
});

test("a left-out iCal calendar is not loaded", async () => {
  // An address nothing answers on: loading it would fail.
  await run("UPDATE journal_settings SET ics_url=? WHERE page_id=?", "https://calendar.invalid/secret.ics", journalId);
  await act({ action: "journal.settings", pageId: journalId, options: { eventsOff: [EVENTS_ICS] } });
  assert.deepEqual(await calendarEvents(journalId, DATE, "Europe/Berlin"), []);
  await run("UPDATE journal_settings SET ics_url=NULL WHERE page_id=?", journalId);
});
test("the chosen date property of a database with several counts", async () => {
  assert.ok(!(await titles()).includes("Bericht"));
  await act({ action: "journal.settings", pageId: journalId, options: { eventDates: { [tasks]: "plan" } } });
  assert.ok((await titles()).includes("Bericht"));
  // A property that is not a date (or no longer exists) falls back to the usual rule.
  await act({ action: "journal.settings", pageId: journalId, options: { eventDates: { [tasks]: "t" } } });
  assert.ok(!(await titles()).includes("Bericht"));
  await act({ action: "journal.settings", pageId: journalId, options: { eventDates: {} } });
});

test("the list names the databases with a date the person may read", async () => {
  const secretSpace = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Geheim", private: true })).id;
  const secret = await datedDatabase(
    "Geheime Termine",
    titled([{ id: "d", name: "Datum", type: "date" }]),
    [{ id: "v", name: "Kalender", type: "calendar", dateField: "d" }],
    { t: "Geheim", d: DATE },
    secretSpace,
  );
  const ownList = await journalEventSources(owner, await journal());
  assert.ok(ownList.some((s) => s.id === secret));
  assert.ok(!ownList.some((s) => s.id === noDate));
  const taskSource = ownList.find((s) => s.id === tasks)!;
  assert.deepEqual(taskSource.dateFields.map((f) => f.id), ["due", "plan"]);
  assert.equal(taskSource.dateField, "due");
  assert.equal(ownList.find((s) => s.id === meetings)!.dateField, "d");
  assert.ok(ownList.find((s) => s.id === meetings)!.space);
  // Someone else who may edit the journal does not see the private space's database.
  const memberList = await journalEventSources(member, await journal());
  assert.ok(!memberList.some((s) => s.id === secret));
  assert.ok(memberList.some((s) => s.id === meetings));
  assert.ok(!(await titles(member)).includes("Geheim"));
});

test("only people who may edit the journal change its sources", async () => {
  await assert.rejects(() => act({ action: "journal.settings", pageId: journalId, options: { eventsOff: [meetings] } }, reader));
  assert.ok(!(await journalSettings(journalId)).options.eventsOff.includes(meetings));
  await act({ action: "journal.settings", pageId: journalId, options: { eventsOff: [meetings] } }, member);
  assert.ok((await journalSettings(journalId)).options.eventsOff.includes(meetings));
  await act({ action: "journal.settings", pageId: journalId, options: { eventsOff: [] } }, member);
});

test("the journal's appointments routes pass the journal's choice; the list needs write access", () => {
  const source = readFileSync(join(import.meta.dirname, "../app/api/[...path]/handler.ts"), "utf8");
  assert.equal(source.match(/databaseEvents\([^)]*journalEventChoice\(/g)?.length, 2);
  assert.match(source, /"event-sources"\) \{\n\s+const journal = await requirePage\(user, z\.uuid\(\)\.parse\(path\[1\]\), true\);/);
});

// Quick capture into a task database (#1379): a time from the shorthand
// ("morgen 20:00") is stored as the instant it means in the person's zone,
// as quick capture's other paths do – not as a floating wall time that the
// calendar feed then exports with a UTC suffix (one hour off in CET).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-capture-task-time-"));
process.env.APP_URL = "https://flowplan.test";
const { id, run, one } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { createCalendarFeed, calendarFeed } = await import("../modules/calendar/calendar-feed");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const anna = await account("Anna");
const wid = await createWorkspace(anna.id, "Team");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(body: Input) => await command(anna, body);
const taskAdded = z.looseObject({ target: z.string(), rowId: z.string() });
const addTask = async <Input extends { action: "task.add" }>(body: Input) => taskAdded.parse(await act(body));
const today = "2026-12-20";
const storedCells = z.record(z.string(), z.json());
const cellsOf = async (rowId: string) => storedCells.parse(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells));
const chooseTaskDatabase = async (databaseId: string | null) => await act({ action: "task.target", workspaceId: wid, databaseId });

const tasksDb = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Projekt", kind: "database", databaseKind: "tasks" })).id;
// The default calendar view has no zone of its own; the feed then falls back to UTC.
const current = await database(tasksDb);
const cal = current.views.find((v) => v.type === "calendar")!;
const due = current.fields.find((f) => f.type === "date")!;
await chooseTaskDatabase(tasksDb);

test("My tasks into a task database: a time is saved as an instant in the person's zone", async () => {
  const added = await addTask({ action: "task.add", workspaceId: wid, text: "Anruf morgen 20:00", today, locale: "de", zone: "Europe/Berlin" });
  assert.equal(added.target, "database");
  const cells = await cellsOf(added.rowId);
  assert.equal(cells.title, "Anruf", "the shorthand leaves the title");
  assert.equal(cells[due.id], "2026-12-21T19:00:00Z", "20:00 in Berlin (CET, UTC+1) is 19:00 UTC");
});

test("the Webcal/ICS feed exports that time as UTC, not shifted", async () => {
  const added = await addTask({ action: "task.add", workspaceId: wid, text: "Kino heute 20:00", today, locale: "de", zone: "Europe/Berlin" });
  const { url } = await createCalendarFeed(anna, tasksDb, cal.id);
  const token = /\/api\/calendar\/([^/]+)\.ics$/.exec(url)![1];
  const ics = await calendarFeed(token);
  assert.match(ics, /^X-WR-TIMEZONE:UTC\r$/m);
  assert.match(ics, /^DTSTART:20261220T190000Z\r$/m);
  assert.match(ics, /^DTEND:20261220T200000Z\r$/m);
  assert.equal(await cellsOf(added.rowId).then((c) => c[due.id]), "2026-12-20T19:00:00Z");
});

test("without a zone the time falls back to the day, as in quick capture", async () => {
  const added = await addTask({ action: "task.add", workspaceId: wid, text: "Zahnarzt morgen 09:30", today, locale: "de" });
  const cells = await cellsOf(added.rowId);
  assert.equal(cells[due.id], "2026-12-21");
});

test("the other capture path into a task database stays an instant too", async () => {
  await chooseTaskDatabase(null);
  const { widgetAction } = await import("../modules/mobile/mobile-widget-actions");
  const saved = z.looseObject({ rowId: z.string() }).parse(await widgetAction(anna, { action: "capture.task", targetId: tasksDb, title: "Termin morgen 15:00", today, locale: "de", zone: "Europe/Berlin", parse: true }));
  assert.equal((await cellsOf(saved.rowId))[due.id], "2026-12-21T14:00:00Z");
});

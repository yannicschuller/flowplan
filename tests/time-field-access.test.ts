// Audit (Nov 2026): a time property can carry its own read and write rule,
// but its entries and total (GET /api/time) and the weekly time report
// ignored it, and anyone who may edit the record started timers or added
// entries on it.
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-time-access-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const { recordTime, timeReport } = await import("../modules/timetracking/time-tracking");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("Olga"),
  editor = await account("Eddi");
const wid = await createWorkspace(owner.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const act = async <Input extends { action: string }>(input: Input, as = owner) => await api.command(as, input);
const status = async <T>(fn: () => Promise<T>) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return rejectionStatus(e) ?? "Missing rejection status";
  }
};
const team = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Team" })).id;
const db = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Mandate", kind: "database", databaseKind: "empty" })).id;
const d = await api.database(db);
await act({
  action: "database.update",
  pageId: db,
  version: d.version,
  views: d.views,
  fields: [
    ...d.fields,
    { id: "billable", name: "Abrechenbar", type: "time", access: { read: "owners", write: "owners" } },
    { id: "spent", name: "Aufwand", type: "time" },
  ],
});
const page = (await one<Page>("SELECT * FROM pages WHERE id=?", db))!;
const rid = createdResult(await act({ action: "row.create", pageId: db, cells: { [d.fields[0].id]: "Mandat A" } })).id;
const today = new Date().toISOString().slice(0, 10);
await act({ action: "time.add", pageId: db, rowId: rid, fieldId: "billable", minutes: 420, date: today, note: "Geheimes Gutachten" });

test("entries of a hidden time property stay with those who may read it", async () => {
  assert.equal(await status(async () => await recordTime(editor, page, rid, "billable")), 404);
  assert.equal((await recordTime(owner, page, rid, "billable")).total, 420 * 60);
  // The weekly report counts only time properties the reader may read.
  await act({ action: "time.add", pageId: db, rowId: rid, fieldId: "spent", minutes: 30, date: today }, editor);
  await act({ action: "time.add", pageId: db, rowId: rid, fieldId: "billable", minutes: 60, date: today });
  const forEditor = await timeReport(editor, db);
  assert.deepEqual(forEditor.records.map((r) => r.seconds), [30 * 60]);
  assert.equal(JSON.stringify(forEditor).includes("Olga"), false);
  assert.deepEqual((await timeReport(owner, db)).records.map((r) => r.seconds), [510 * 60]);
});

test("only people who may write a time property track time on it", async () => {
  assert.equal(await status(async () => await act({ action: "time.start", pageId: db, rowId: rid, fieldId: "billable" }, editor)), 403);
  assert.equal(await status(async () => await act({ action: "time.add", pageId: db, rowId: rid, fieldId: "billable", minutes: 5, date: today }, editor)), 403);
  assert.equal(await status(async () => await act({ action: "time.start", pageId: db, rowId: rid, fieldId: "spent" }, editor)), 200);
  assert.equal(await status(async () => await act({ action: "time.stop", pageId: db, rowId: rid, fieldId: "spent" }, editor)), 200);
});

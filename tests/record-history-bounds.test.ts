// A record's history at its edges (modules/databases/record-entries.ts,
// modules/mail/record-history.ts): what is not shown still counts, an archive
// cannot bring a time no Date holds, and a check adds no 81st property.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-history-bounds-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { createdResult } = await import("./helpers/created-result");
const { addRecordEntry, archivedEntrySchema } = await import("../modules/databases/record-entries");
const { recordHistory } = await import("../modules/mail/record-history");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, "sub-" + uid, "Ada", "ada@example.org");
const user: Identity = { id: uid, name: "Ada", email: "ada@example.org", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(uid, "Sales");
const spaceId = (await bootstrap(user, wid)).spaces[0].id;
const database = async (title: string) => createdResult(await command(user, { action: "page.create", workspaceId: wid, spaceId, kind: "database", title })).id;

test("a call older than the entries shown is still the last contact", async () => {
  const pageId = await database("Kontakte");
  const rowId = createdResult(await command(user, { action: "row.create", pageId, cells: { title: "Anna" } })).id;
  await addRecordEntry(user, { pageId, rowId, kind: "call", at: "2026-01-05T14:00:00Z", text: "" });
  for (let i = 0; i < 501; i++)
    await run("INSERT INTO record_entries(id,page_id,row_id,kind,at,text,mail,user_id,created_at,updated_at) VALUES(?,?,?,'note',?,'n',NULL,?,1,1)", id(), pageId, rowId, Date.parse("2026-02-01T00:00:00Z") + i, uid);
  const history = await recordHistory(user, pageId, rowId);
  assert.ok(history.entries.every((entry) => entry.kind === "note"));
  assert.equal(history.lastContact, "2026-01-05T14:00:00Z");
});

test("an archive's entry with a time no Date holds is refused", () => {
  const entry = { row_id: id(), kind: "note", text: "" };
  assert.ok(archivedEntrySchema.safeParse({ ...entry, at: 8640000000000000 }).success);
  assert.ok(!archivedEntrySchema.safeParse({ ...entry, at: 8640000000000001 }).success);
});

test("the link check adds no property beyond 80", async () => {
  const pageId = await database("Links");
  const fields = [{ id: "title", name: "Titel", type: "text" }, { id: "url", name: "Link", type: "url" }, ...Array.from({ length: 78 }, (_, i) => ({ id: `f${i}`, name: `F${i}`, type: "text" }))];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), pageId);
  const rowId = createdResult(await command(user, { action: "row.create", pageId, cells: { title: "A", url: "https://example.org/a" } })).id;
  await assert.rejects(command(user, { action: "rows.linkCheck", pageId, fieldId: "url", stateField: true, rows: [{ id: rowId, value: "https://example.org/a", state: "ok" }] }), /Zu viele Eigenschaften/);
  assert.equal((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields, JSON.stringify(fields));
});

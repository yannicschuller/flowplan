// "Created time" and "Edited time" are SQLite CURRENT_TIMESTAMP text in UTC
// ("2026-11-05 17:39:02"). People see them in their time zone, like a date
// property with time; exports write ISO 8601 instants, like date properties.
process.env.TZ = "America/New_York";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-timestamps-"));
process.env.APP_URL = "https://flowplan.example.test";
const { displayText, formatTimestamp, formatFieldDate } = await import("../modules/database-model/field-format");
const { clipboardCell } = await import("../modules/databases/database-clipboard");
const { one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, database } = await import("../modules/api/api");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { collectExportContent } = await import("../modules/import-export/export-content");
const { readExportZip } = await import("./helpers/read-export-zip");

const created: Field = { id: "created", name: "Created", type: "created_at" };
const edited: Field = { id: "edited", name: "Edited", type: "updated_at", format: "iso", timeFormat: "12" };

test("created and edited time show in the viewer's zone like a date with time", () => {
  // 17:39 UTC is 12:39 in New York (EST, UTC−5) – the browser's zone.
  assert.equal(formatTimestamp("2026-11-05 17:39:02", created), "2026-11-05 12:39");
  assert.equal(formatTimestamp("2026-11-05 17:39:02", created), formatFieldDate("2026-11-05T17:39:02Z", {}));
  // Legacy field preferences do not change the displayed date and clock.
  assert.equal(formatTimestamp("2026-11-05 17:39:02", edited), "2026-11-05 12:39");
  // Across midnight the local day changes.
  assert.equal(formatTimestamp("2026-11-06 02:00:00", edited), "2026-11-05 21:00");
  // Summer time.
  assert.equal(formatTimestamp("2026-07-01 12:00:00", edited), "2026-07-01 08:00");
  assert.equal(formatTimestamp("2026-11-05 17:39:02", created, "Europe/Berlin"), "2026-11-05 18:39");
  assert.equal(formatTimestamp("", created), "");
  assert.equal(formatTimestamp(undefined, created), "");
  // Plain text for previews and published pages (which pass their zone).
  assert.equal(displayText(created, "2026-11-05 17:39:02"), "2026-11-05 12:39");
  assert.equal(displayText(created, "2026-11-05 17:39:02", "UTC"), "2026-11-05 17:39");
  // Copying cells.
  const ctx = { yes: "Ja", no: "Nein", untitled: "Ohne Titel", unavailable: "Nicht verfügbar", zone: "America/New_York" };
  assert.equal(clipboardCell(edited, "2026-11-05 17:39:02", ctx), "2026-11-05 12:39");
});

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
}

test("exports write created and edited time as ISO 8601 instants", async () => {
  const owner = await user("Exporter"),
    wid = await createWorkspace(owner.id, "Timestamps"),
    space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!;
  const table = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space.id, title: "Records", kind: "database" })).id;
  const schema = await database(table);
  await command(owner, {
    action: "database.update",
    pageId: table,
    version: schema.version,
    fields: [schema.fields[0], created, edited],
    views: schema.views,
  });
  const row = createdResult(await command(owner, { action: "row.create", pageId: table, cells: { title: "Task" } }));
  await run("UPDATE rows SET created_at='2026-11-05 17:39:02',updated_at='2026-11-06 08:00:00' WHERE id=?", row.id);
  const zip = await readExportZip((await exportMarkdown(owner, { pageId: table, format: "zip", includeSubpages: false })).bytes);
  const csv = zip.get(`tables/${table}.csv`)!.toString();
  assert.match(csv, /"2026-11-05T17:39:02Z","2026-11-06T08:00:00Z"/);
  const index = zip.get("index.md")!.toString();
  assert.match(index, /\| 2026-11-05T17:39:02Z \| 2026-11-06T08:00:00Z \|/);
  const record = zip.get([...zip.keys()].find((k) => k.startsWith("records/"))!)!.toString();
  assert.match(record, /Created: "?2026-11-05T17:39:02Z"?/);
  assert.match(record, /Edited: "?2026-11-06T08:00:00Z"?/);
  // Word, PDF and EPUB read the same text.
  const content = await collectExportContent(owner, { pageId: table, maxPages: 10, format: "PDF" });
  assert.match(content.pages[0].html, /<td>2026-11-05T17:39:02Z<\/td><td>2026-11-06T08:00:00Z<\/td>/);
});

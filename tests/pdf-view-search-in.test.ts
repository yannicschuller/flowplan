// The PDF of a view searched in one property (#1171 with #1205): the server
// takes the same records the view shows, not every record that matches in
// any property (modules/databases/view-rows.ts, modules/import-export/pdf-files.ts,
// modules/import-export/export-content.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, View } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-pdf-view-search-in-"));
const { id, run } = await import("../modules/platform/db");
const { bootstrap, command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { viewRowIds } = await import("../modules/databases/view-rows");
const { pdfSelectionOf, pdfSelectionChecks, pdfSelectionFields } = await import("../modules/import-export/pdf-files");
const { collectExportContent } = await import("../modules/import-export/export-content");
const { z } = await import("zod");
const { createdResult } = await import("./helpers/created-result");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const ana = { id: uid, name: "Ana", email: "ana@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
const wid = await createWorkspace(ana.id, "Export");
const space = (await bootstrap(ana, wid)).spaces[0].id;
const fields = [
  { id: "title", name: "Name", type: "text" },
  { id: "notes", name: "Notizen", type: "text" },
] satisfies Field[];
const views = [{ id: "all", name: "Alle", type: "table", filters: [], sorts: [] }] satisfies View[];
const pid = createdResult(await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "Kunden", kind: "database" })).id;
await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(fields), JSON.stringify(views), pid);
const inTitle = id(),
  inNotes = id();
await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", inTitle, pid, JSON.stringify({ title: "Mittel AG", notes: "Kunde" }), 0, ana.id);
await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", inNotes, pid, JSON.stringify({ title: "Groß KG", notes: "Mittel" }), 1, ana.id);

test("a view searched in one property gives the PDF only the records it shows", async () => {
  assert.deepEqual(await viewRowIds(ana, pid, "all", "Mittel"), [inTitle, inNotes]);
  assert.deepEqual(await viewRowIds(ana, pid, "all", "Mittel", "title"), [inTitle]);
  const selection = pdfSelectionOf({ pageId: pid, children: false, viewId: "all", query: "Mittel", searchIn: "title" });
  assert.deepEqual(selection.view, { id: "all", query: "Mittel", searchIn: "title" });
  const content = await collectExportContent(ana, { ...selection, maxPages: 100, format: "PDF", meta: true });
  assert.deepEqual(
    content.pages.map((entry) => entry.rowId),
    [inTitle],
  );
});

test("a long property id reaches the search whole, not cut to a shorter id that shares its start", async () => {
  const short = "p".repeat(64),
    long = `${short}x`;
  const longFields = [{ id: "title", name: "Name", type: "text" }, { id: short, name: "Kurz", type: "text" }, { id: long, name: "Lang", type: "text" }] satisfies Field[];
  const db = createdResult(await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "Lang", kind: "database" })).id;
  await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(longFields), JSON.stringify(views), db);
  const inLong = id(),
    inShort = id();
  await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", inLong, db, JSON.stringify({ title: "A", [long]: "needle" }), 0, ana.id);
  await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", inShort, db, JSON.stringify({ title: "B", [short]: "needle" }), 1, ana.id);
  const body = pdfSelectionChecks(z.object(pdfSelectionFields).strict()).parse({ pageId: db, viewId: "all", query: "needle", searchIn: long });
  const selection = pdfSelectionOf(body);
  assert.deepEqual(await viewRowIds(ana, db, "all", selection.view?.query, selection.view?.searchIn), [inLong]);
});

import type { Page, Row } from "../modules/shared/types";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import * as Y from "yjs";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-catalog-"));
const { run, one, all, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { command } = await import("../modules/api/api");
const { templateCatalog } = await import("../modules/templates/template-catalog");
const { catalogRows } = await import("../modules/templates/template-rows");
const { templateCategoryIds } = await import("../modules/platform/template-categories");
const { stateHtml } = await import("../modules/document-model/document-server");
const { startDemo } = await import("../modules/auth/demo");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { computedCells } = await import("../modules/database-model/database");
const { rollJournal } = await import("../modules/journal/journal");
const { whiteboardItems } = await import("../modules/whiteboards/whiteboard");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

async function session(uid: string) {
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const ana = await session(uid);
const wid = await createWorkspace(uid, "Vorlagen");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const html = async (pageId: string) => {
  const state = (await one<{ state: Uint8Array }>("SELECT state FROM documents WHERE page_id=?", pageId))!.state;
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  return stateHtml(doc);
};

test("every category has several templates", () => {
  for (const category of templateCategoryIds)
    assert.ok(
      Object.values(templateCatalog).filter((t) => t.category === category).length >= 3,
      `${category} has at least three templates`,
    );
});

test("every template creates a valid page", async () => {
  for (const [key, t] of Object.entries(templateCatalog)) {
    const { id: page } = createdResult(await command(ana, {
      action: "page.create",
      workspaceId: wid,
      spaceId: space,
      title: t.name,
      kind: t.kind,
      starterTemplate: key,
    }));
    assert.equal((await one<{ icon: string }>("SELECT icon FROM pages WHERE id=?", page))!.icon, t.icon);
    if (t.kind === "document") {
      // The HTML survives the editor schema (nothing dropped silently).
      const text = (t.html || "").replace(/<[^>]+>/g, " ").split(/\s+/).find((w) => w.length > 6)!;
      assert.ok((await html(page)).includes(text), `${key}: content kept`);
      continue;
    }
    const db = (await one<{ fields: string; views: string; version: number }>("SELECT fields,views,version FROM databases WHERE page_id=?", page))!;
    // The same validation as a change in the app.
    await command(ana, { action: "database.update", pageId: page, version: db.version, fields: JSON.parse(db.fields), views: JSON.parse(db.views) });
    const rows = await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=?", page);
    assert.equal(rows.length, catalogRows(key, t, "de").length, `${key}: example entries`);
    for (const row of rows) assert.doesNotMatch(row.cells, /"@[+-]\d+"/, `${key}: dates resolved`);
  }
});

test("the diagram page: full width, one empty draw.io diagram that opens right away (#110)", async () => {
  const { templateCatalogEn } = await import("../modules/templates/template-catalog-en");
  for (const catalog of [templateCatalog, templateCatalogEn]) {
    const t = catalog.diagram;
    assert.equal(t.kind, "document");
    assert.equal(t.fullWidth, true);
    assert.equal(t.openDiagram, true);
  }
  assert.equal(templateCatalog.diagram.name, "Diagramm-Seite");
  assert.equal(templateCatalogEn.diagram.name, "Diagram page");
  // Only this template opens draw.io or changes the page width.
  for (const [key, t] of Object.entries(templateCatalog))
    if (key !== "diagram") assert.ok(!t.fullWidth && !t.openDiagram, key);
  const { id: page } = createdResult(await command(ana, {
    action: "page.create",
    workspaceId: wid,
    spaceId: space,
    title: "Ablauf",
    kind: "document",
    starterTemplate: "diagram",
  }));
  const row = (await one<{ full_width: number; title: string }>("SELECT full_width,title FROM pages WHERE id=?", page))!;
  assert.equal(row.full_width, 1);
  assert.equal(row.title, "Ablauf");
  const stored = await html(page);
  // One diagram block, still empty (no diagram, no picture).
  assert.equal(stored.match(/data-drawio[\s=>]/g)?.length, 1, stored);
  assert.doesNotMatch(stored, /data-drawio="[^"]|data-drawio-svg="[^"]/, stored);
  // Other templates keep the normal width.
  const { id: other } = createdResult(await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "Wiki", kind: "document", starterTemplate: "wiki" }));
  assert.equal((await one<{ full_width: number }>("SELECT full_width FROM pages WHERE id=?", other))!.full_width, 0);
});

test("the demo workspace shows every part of Flowplan", async () => {
  await saveInstanceSettings({ publicDemo: true });
  const demo = await startDemo("10.9.9.9");
  const pages = await all<{ id: string; title: string; kind: string }>(
    "SELECT p.id,p.title,p.kind FROM pages p JOIN members m ON m.workspace_id=p.workspace_id WHERE m.user_id=? AND p.deleted_at IS NULL",
    demo,
  );
  const byTitle = (title: string) => pages.find((p) => p.title === title)!;
  for (const title of ["Willkommen in der Demo", "Editor-Rundgang", "Projekte", "Team", "Whiteboard: Ideen sammeln", "Journal", "Wissen", "FAQ", "Anleitung"])
    assert.ok(byTitle(title), title);
  // Editor tour: every block kind survives the schema.
  const tour = await html(byTitle("Editor-Rundgang").id);
  for (const marker of ["data-mermaid", "data-math", "data-spoiler", "data-columns", "data-linked-database", "data-whiteboard", "data-callout", "<details", "language-typescript", "data-type=\"taskList\"", "<table", "<iframe", "<sup>", "data-mention", "data-due", "data-reactions", "data-suggestion=\"insert\"", "data-suggestion=\"delete\"", "data-synced-block"])
    assert.ok(tour.includes(marker), `tour keeps ${marker}`);
  // Projects: all nine views, a relation with rollup and a formula.
  const projects = byTitle("Projekte").id;
  const db = (await one<{ fields: string; views: string }>("SELECT fields,views FROM databases WHERE page_id=?", projects))!;
  assert.deepEqual(
    JSON.parse(db.views).map((v: { type: string }) => v.type).sort(),
    ["board", "calendar", "chart", "feed", "form", "gallery", "list", "table", "timeline"],
  );
  const fields = JSON.parse(db.fields);
  type StoredRow = Omit<Row, "cells"> & { cells: string };
  const team = (await all<StoredRow>("SELECT * FROM rows WHERE page_id=?", byTitle("Team").id)).map((r) => ({ ...r, cells: JSON.parse(r.cells) }));
  const row = (await one<StoredRow>("SELECT * FROM rows WHERE page_id=? AND cells LIKE '%Suche beschleunigen%'", projects))!;
  const cells = computedCells({ ...row, cells: JSON.parse(row.cells) }, fields, { [byTitle("Team").id]: team }, { [byTitle("Team").id]: JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", byTitle("Team").id))!.fields) });
  assert.equal(cells.rate, 95, "rollup");
  assert.equal(cells.cost, 24 * 95, "formula on the rollup");
  // Whiteboard items and the journal carrying yesterday's open tasks.
  const board = (await one<{ state: Uint8Array }>("SELECT state FROM whiteboards WHERE page_id=?", byTitle("Whiteboard: Ideen sammeln").id))!;
  const doc = new Y.Doc();
  Y.applyUpdate(doc, board.state);
  const items = whiteboardItems(doc);
  assert.equal(items.length, 22);
  assert.ok(items.some((i) => i.covered));
  assert.ok(items.some((i) => i.stamps && Object.keys(i.stamps).length), "stamps");
  assert.ok(items.some((i) => i.type === "card" && i.rowId), "record card");
  assert.ok(items.some((i) => i.emoji?.startsWith("icon:")), "symbol");
  // The synced block appears on the tour and the welcome page, its tasks in "Meine Aufgaben".
  assert.ok((await html(byTitle("Willkommen in der Demo").id)).includes("data-synced-block"));
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM doc_tasks WHERE page_id=? AND assignee=?", byTitle("Editor-Rundgang").id, demo))!.n, 1);
  const connector = items.find((i) => i.type === "connector")!;
  assert.ok(items.some((i) => i.id === connector.from?.id), "connectors point at shapes");
  const identity = await session(demo);
  const journal = (await one<Page>("SELECT * FROM pages WHERE id=?", byTitle("Journal").id))!;
  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const rolled = await rollJournal(identity, journal, iso, iso);
  const todayHtml = await html(rolled.dayId);
  assert.ok(todayHtml.includes("Interviewtermine vereinbaren"), "open task carried over");
  assert.ok(!todayHtml.includes("Protokoll verschicken"), "done task stays");
});

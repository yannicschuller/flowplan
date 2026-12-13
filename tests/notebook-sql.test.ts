// The SQL of notebooks (modules/notebooks/*) where its meaning is easy to
// change by accident: the versions kept per surface, a guest's save as
// someone else's, the case-insensitive order of templates, trashed
// attachments, the ink of records gone for good, recognised text of an old
// state, the search text of sheets in their order and surfaces moving to
// another page.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-notebook-sql-"));
const { run, id, one, all } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { notebookSheets, notebookAttachments } = await import("../modules/notebooks/notebook");
const store = await import("../modules/notebooks/page-ink-store");
const library = await import("../modules/notebooks/notebook-library");
const { emptyInk, withPage } = await import("../modules/shared/ink/model");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("sql-owner");
const wid = await createWorkspace(owner.id, "SQL");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const create = async (title: string, kind = "notebook") =>
  createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title, kind })).id;
const pageOf = async (pid: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;
const pen = (n: number) => ({ id: `s${n}`, type: "pen" as const, color: "#1f1f1f", width: 1.6, points: [n, n, 0.5, n + 10, n + 2, 0.6] });
const on = (surface: string, ...items: Parameters<typeof withPage>[2]) => withPage(emptyInk(), surface, items);

test("page ink keeps the last PAGE_INK_VERSIONS_KEPT versions of a surface", async () => {
  const pid = await create("Versionen");
  const sheet = (await notebookSheets(pid))[0].id;
  const total = store.PAGE_INK_VERSIONS_KEPT + 5;
  for (let v = 0; v < total; v++) await store.savePageInk(owner, pid, sheet, { base: v, doc: on(sheet, pen(v)) });
  const versions = (await all<{ version: number }>("SELECT version FROM page_ink_versions WHERE page_id=? AND surface=? ORDER BY version", pid, sheet)).map((r) => Number(r.version));
  assert.equal(versions.length, store.PAGE_INK_VERSIONS_KEPT);
  assert.equal(versions[0], total - store.PAGE_INK_VERSIONS_KEPT + 1);
  assert.equal(versions.at(-1), total);
});

test("a guest's save in between (no author) is someone else's", async () => {
  const pid = await create("Gast");
  const page = await pageOf(pid);
  const sheet = (await notebookSheets(pid))[0].id;
  await store.savePageInk(owner, pid, sheet, { base: 0, doc: on(sheet, pen(1)) });
  await store.writePageInk(page, sheet, { base: 1, doc: on(sheet, pen(1), pen(2)) }, { id: null, audit: "guest" });
  const mine = await store.savePageInk(owner, pid, sheet, { base: 1, doc: on(sheet, pen(1), pen(3)) });
  assert.equal(mine.version, 3);
  assert.ok(mine.conflict);
  assert.equal(mine.conflict!.by, null);
  assert.equal(mine.conflict!.version, 2);
});

test("recognised text of a state that is no longer current is dropped", async () => {
  const pid = await create("Erkannt");
  const sheet = (await notebookSheets(pid))[0].id;
  await store.savePageInk(owner, pid, sheet, { base: 0, doc: on(sheet, pen(1)) });
  await store.savePageInk(owner, pid, sheet, { base: 1, doc: on(sheet, pen(1), pen(2)) });
  assert.deepEqual(await store.savePageRecognized(owner, pid, sheet, { version: 1, recognized: "alt" }), { saved: false });
  assert.deepEqual(await store.savePageRecognized(owner, pid, sheet, { version: 2, recognized: "neu" }), { saved: true });
  assert.equal((await store.readPageInk(owner, pid, sheet)).recognized, "neu");
});

test("search text of a notebook follows the order of its sheets", async () => {
  const pid = await create("Reihenfolge");
  const first = (await notebookSheets(pid))[0].id;
  const added = z.object({ created: z.array(z.string()) }).parse(
    await command(owner, { action: "notebook.sheet.add", pageId: pid, at: "start" }),
  );
  const second = added.created[0];
  await store.writeSurface(pid, first, on(first, pen(1)), "zweites");
  await store.writeSurface(pid, second, on(second, pen(2)), "erstes");
  assert.equal(await store.pageInkSearchText(pid, "notebook", ""), "erstes\nzweites");
});

test("templates are listed by name without regard to case, then by age", async () => {
  const pid = await create("Vorlagen");
  const add = async (name: string, at: number) =>
    await run(
      "INSERT INTO notebook_templates(id,workspace_id,name,kind,mime,data,width,height,fit,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      id(),
      wid,
      name,
      "image",
      "image/png",
      new Uint8Array([1]),
      10,
      10,
      "stretch",
      owner.id,
      at,
    );
  await add("beta", 1);
  await add("Alpha", 2);
  await add("alpha", 1);
  await add("Gamma", 3);
  const names = (await library.listTemplates(owner, pid)).map((t) => t.name);
  assert.deepEqual(names, ["alpha", "Alpha", "beta", "Gamma"]);
});

test("attachments in the trash are not shown", async () => {
  const pid = await create("Anhänge");
  const file = async (name: string) => {
    const fid = id();
    await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pid, name, "application/pdf", 10, owner.id);
    return fid;
  };
  const kept = await file("A.pdf"),
    trashed = await file("B.pdf");
  await command(owner, { action: "notebook.attach", pageId: pid, fileId: kept });
  await command(owner, { action: "notebook.attach", pageId: pid, fileId: trashed });
  await run("UPDATE files SET deleted_at=? WHERE id=?", "2026-01-01 00:00:00", trashed);
  assert.deepEqual(await notebookAttachments(pid), [{ id: kept, name: "A.pdf" }]);
});

test("ink of records gone for good goes; the page's own and live records' ink stay", async () => {
  const pid = await create("Tabelle", "database");
  const live = createdResult(await command(owner, { action: "row.create", pageId: pid, cells: {} })).id;
  const gone = id();
  await store.writeSurface(pid, "own", on("own", pen(1)), "", owner.id, Date.now(), "");
  await store.writeSurface(pid, "live", on("live", pen(2)), "", owner.id, Date.now(), live);
  await store.writeSurface(pid, "gone", on("gone", pen(3)), "", owner.id, Date.now(), gone);
  assert.equal(await store.purgeRecordInk(), 1);
  const surfaces = (await all<{ surface: string }>("SELECT surface FROM page_ink WHERE page_id=? ORDER BY surface", pid)).map((r) => r.surface);
  assert.deepEqual(surfaces, ["live", "own"]);
  const versions = (await all<{ surface: string }>("SELECT surface FROM page_ink_versions WHERE page_id=? ORDER BY surface", pid)).map((r) => r.surface);
  assert.deepEqual(versions, ["live", "own"]);
});

test("surfaces move to another page with their versions, unless the target has one already", async () => {
  const from = await create("Von", "document"),
    to = await create("Nach", "database");
  await store.writeSurface(from, "a", on("a", pen(1)));
  await store.writeSurface(from, "a", on("a", pen(1), pen(2)));
  await store.writeSurface(from, "b", on("b", pen(3)));
  await store.writeSurface(to, "b", on("b", pen(4)));
  await store.moveSurfaces({ page: from, row: "" }, { page: to, row: "r1" });
  const at = async (pid: string) => await all<{ surface: string; row_id: string; version: number }>("SELECT surface,row_id,version FROM page_ink WHERE page_id=? ORDER BY surface", pid);
  assert.deepEqual((await at(to)).map((r) => [r.surface, r.row_id, Number(r.version)]), [["a", "r1", 2], ["b", "", 1]]);
  assert.deepEqual((await at(from)).map((r) => r.surface), ["b"]);
  assert.equal((await all("SELECT 1 FROM page_ink_versions WHERE page_id=? AND surface=?", to, "a")).length, 2);
});

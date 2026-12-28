// Flowplan's own Markdown ZIP comes back in every interface language: pages
// below each other, records with their texts – also records without a title,
// with a title like a formula, or several of the same title – and a record
// file that fits no record stays a page and is reported.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import type { Locale } from "../modules/i18n/i18n";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-zip-languages-"));
const { all, one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { bootstrap, command, rows, database } = await import("../modules/api/api");
const { importZip } = await import("../modules/import-export/zip-import");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { htmlState } = await import("../modules/document-model/document-server");
const { yesNoWord } = await import("../modules/shared/checkbox-words");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { ensureCatalog } = await import("../modules/i18n/i18n-catalogs-server");
const { readZip, writeZip } = await import("../modules/import-export/archive");
const { SUBPAGE_WORDS, RECORD_WORDS } = await import("../modules/import-export/export-words");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Mara", "mara@example.test");
const owner = { id: uid, name: "Mara", email: "mara@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const wid = await createWorkspace(uid, "Languages");
await bootstrap(owner, wid);
const act = async (b: Record<string, unknown>) => (await command(owner, { workspaceId: wid, ...b })) as { id: string };
const newSpace = async (name: string) => (await act({ action: "space.create", name })).id;
const write = (pid: string, html: string) => run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pid);

const source = await newSpace("Source");
const root = (await act({ action: "page.create", spaceId: source, title: "Start", kind: "document" })).id;
await write(root, "<p>Root text.</p>");
const child = (await act({ action: "page.create", spaceId: source, title: "Child", kind: "document", parentId: root })).id;
await write(child, "<p>Child text.</p><h2>Links</h2><ul><li><p>one</p></li></ul>");
await act({ action: "page.create", spaceId: source, title: "Grandchild", kind: "document", parentId: child });
const titles = ["", "=1+1", "- dash", "+49 30", "@home", "Twin", "Twin", "", "Record", "a [b](c) | d"];
const makeDatabase = async (title: string, only?: string) => {
  const db = (await act({ action: "page.create", spaceId: source, title, kind: "database", parentId: root })).id;
  if (only) {
    const { version, views } = await database(db);
    await act({ action: "database.update", pageId: db, version, fields: [{ id: "title", name: only, type: "text" }], views });
  }
  for (const [i, title] of titles.entries()) {
    const row = (await act({ action: "row.create", pageId: db, cells: { title } })).id;
    await run("UPDATE rows SET content=?,position=? WHERE id=?", `<p>Body ${i}.</p>`, i, row);
  }
  return db;
};
const db = await makeDatabase("Things");
const single = await makeDatabase("Titles only", "Name");
const recordPage = (await act({ action: "page.create", spaceId: source, title: "Below a record", kind: "document", parentId: db })).id;
await run("UPDATE pages SET parent_row_id=(SELECT id FROM rows WHERE page_id=? AND position=0) WHERE id=?", db, recordPage);

const tree = async (spaceId: string) => {
  const list = await all<{ id: string; title: string; kind: string; parent_id: string | null; parent_row_id: string | null }>("SELECT id,title,kind,parent_id,parent_row_id FROM pages WHERE space_id=? AND deleted_at IS NULL", spaceId);
  return { list, shape: list.map((p) => `${p.kind}:${p.title} <- ${list.find((x) => x.id === p.parent_id)?.title ?? "-"}${p.parent_row_id ? " (record)" : ""}`).sort() };
};
const zipIn = async (locale: Locale, options: Record<string, string> = { pageId: root }) => {
  await ensureCatalog(locale);
  return (await withContentLocale(locale, () => exportMarkdown(owner, { ...options, format: "zip", includeSubpages: true }))).bytes as Buffer;
};
const bodies = async (pid: string) => (await rows(pid)).map((r) => [r.cells.title || "", /Body \d+/.exec(String(r.content))?.[0]]);
const expected = titles.map((title, i) => [title, `Body ${i}`]);

for (const locale of ["de", "en", "fr", "pl", "zh-Hant", "hi"] as const)
  test(`round trip of an export in ${locale}`, async () => {
    for (const options of [{ pageId: root }, { spaceId: source }] as Record<string, string>[]) {
      const target = await newSpace(`Target ${locale}`);
      const result = await importZip(owner, wid, target, await zipIn(locale, options));
      assert.equal(result.report, undefined, JSON.stringify(result.report));
      const { list, shape } = await tree(target);
      assert.deepEqual(shape, (await tree(source)).shape);
      const at = (title: string) => list.find((p) => p.title === title)!.id;
      for (const title of ["Things", "Titles only"]) assert.deepEqual(await bodies(at(title)), expected, title);
      const html = async (title: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", at(title)))!.html;
      assert.match(await html("Child"), /Child text.*Links.*one/s);
      for (const title of ["Start", "Child"]) assert.ok(!/Grandchild|Things/.test(await html(title)), title);
      const above = await one<{ position: number }>("SELECT r.position FROM pages p JOIN rows r ON r.id=p.parent_row_id WHERE p.id=?", at("Below a record"));
      assert.equal(above?.position, 0);
    }
  });

test("a record file without its record stays a page and is reported", async () => {
  const entries = await readZip(await zipIn("fr"), { foreign: true });
  // One record less in the CSV: matched by title, the rest is kept.
  const csv = `tables/${single}.csv`;
  const lines = entries.get(csv)!.toString("utf8").split("\r\n");
  assert.match(lines[2], /^"'=1\+1"$/);
  lines.splice(2, 1);
  entries.set(csv, Buffer.from(lines.join("\r\n")));
  // The other table is missing altogether.
  entries.delete(`tables/${db}.csv`);
  const target = await newSpace("Incomplete");
  const result = await importZip(owner, wid, target, await writeZip(entries));
  assert.ok(result.report, "a report was written");
  const { list, shape } = await tree(target);
  assert.ok(shape.includes("document:=1+1 <- Titles only"), shape.join("\n"));
  assert.equal(shape.filter((line) => line.startsWith("document:") && line.endsWith(" <- Things")).length, titles.length, shape.join("\n"));
  assert.ok(shape.includes("document:Below a record <- Enregistrement"), shape.join("\n"));
  const kept = await bodies(list.find((p) => p.title === "Titles only")!.id);
  const sorted = (list: unknown[][]) => list.map((x) => JSON.stringify(x)).sort();
  assert.deepEqual(sorted(kept), sorted(expected.filter(([title]) => title !== "=1+1")));
});

test("a checkbox stays a checkbox in every language", async () => {
  const space = await newSpace("Checkboxes");
  const done = (await act({ action: "page.create", spaceId: space, title: "Done", kind: "database" })).id;
  const { version, views } = await database(done);
  await act({ action: "database.update", pageId: done, version, fields: [{ id: "title", name: "Name", type: "text" }, { id: "done", name: "Done", type: "checkbox" }], views });
  const values = [true, false, true, false, true];
  for (const [i, value] of values.entries()) await act({ action: "row.create", pageId: done, cells: { title: `R${i}`, done: value } });
  for (const locale of ["de", "en", "es", "fr", "hi", "pl", "pt", "ru", "zh", "zh-Hant"] as const) {
    const target = await newSpace(`Checkboxes ${locale}`);
    await importZip(owner, wid, target, await zipIn(locale, { pageId: done }));
    const copy = (await tree(target)).list.find((p) => p.kind === "database")!.id;
    const field = (await database(copy)).fields.find((f: { name: string }) => f.name === "Done")!;
    assert.equal(field.type, "checkbox", locale);
    assert.deepEqual(Object.fromEntries((await rows(copy)).map((r) => [r.cells.title, !!r.cells[field.id]])), Object.fromEntries(values.map((v, i) => [`R${i}`, v])), locale);
  }
  for (const word of ["x", "maybe", "1", ""]) assert.equal(yesNoWord(word), null);
});

test("the words of the export are known in every language", () => {
  for (const file of readdirSync("locales").filter((f) => f.endsWith(".json"))) {
    const catalog = JSON.parse(readFileSync(join("locales", file), "utf8")) as Record<string, string>;
    assert.ok(SUBPAGE_WORDS.includes(catalog["Sub-pages"]), `${file}: ${catalog["Sub-pages"]}`);
    assert.deepEqual([yesNoWord(catalog.Yes), yesNoWord(catalog.No)], [true, false], file);
    assert.ok(RECORD_WORDS.includes(catalog.Record), `${file}: ${catalog.Record}`);
    const heading = catalog["Flowplan Markdown export\n\n"];
    assert.ok(/Flowplan/.test(heading) && /Markdown/.test(heading), `${file}: ${heading}`);
  }
});

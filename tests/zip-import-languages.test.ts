// Flowplan's own Markdown ZIP comes back in every interface language: pages
// below each other, records with their texts – also records without a title,
// with a title like a formula, or several of the same title – and a record
// file that fits no record stays a page and is reported.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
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
const owner: Identity = { id: uid, name: "Mara", email: "mara@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(uid, "Languages");
await bootstrap(owner, wid);
const act = async <Input extends { action: string }>(b: Input) => await command(owner, { workspaceId: wid, ...b });
const made = async <Input extends { action: string }>(b: Input) => createdResult(await act(b)).id;
const newSpace = async (name: string) => await made({ action: "space.create", name });
const write = (pid: string, html: string) => run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pid);

const source = await newSpace("Source");
const root = await made({ action: "page.create", spaceId: source, title: "Start", kind: "document" });
await write(root, "<p>Root text.</p>");
const child = await made({ action: "page.create", spaceId: source, title: "Child", kind: "document", parentId: root });
await write(child, "<p>Child text.</p><h2>Links</h2><ul><li><p>one</p></li></ul>");
await act({ action: "page.create", spaceId: source, title: "Grandchild", kind: "document", parentId: child });
const titles = ["", "=1+1", "- dash", "+49 30", "@home", "Twin", "Twin", "", "Record", "a [b](c) | d"];
const makeDatabase = async (title: string, only?: string) => {
  const db = await made({ action: "page.create", spaceId: source, title, kind: "database", parentId: root });
  if (only) {
    const { version, views } = await database(db);
    await act({ action: "database.update", pageId: db, version, fields: [{ id: "title", name: only, type: "text" }], views });
  }
  for (const [i, title] of titles.entries()) {
    const row = await made({ action: "row.create", pageId: db, cells: { title } });
    await run("UPDATE rows SET content=?,position=? WHERE id=?", `<p>Body ${i}.</p>`, i, row);
  }
  return db;
};
const db = await makeDatabase("Things");
const single = await makeDatabase("Titles only", "Name");
const recordPage = await made({ action: "page.create", spaceId: source, title: "Below a record", kind: "document", parentId: db });
await run("UPDATE pages SET parent_row_id=(SELECT id FROM rows WHERE page_id=? AND position=0) WHERE id=?", db, recordPage);

const tree = async (spaceId: string) => {
  const list = await all<{ id: string; title: string; kind: string; parent_id: string | null; parent_row_id: string | null }>("SELECT id,title,kind,parent_id,parent_row_id FROM pages WHERE space_id=? AND deleted_at IS NULL", spaceId);
  return { list, outline: list.map((p) => `${p.kind}:${p.title} <- ${list.find((x) => x.id === p.parent_id)?.title ?? "-"}${p.parent_row_id ? " (record)" : ""}`).sort() };
};
type Exported = { pageId?: string; spaceId?: string };
const zipIn = async (locale: Locale, options: Exported = { pageId: root }) => {
  await ensureCatalog(locale);
  return (await withContentLocale(locale, () => exportMarkdown(owner, { ...options, format: "zip", includeSubpages: true }))).bytes;
};
const bodies = async (pid: string) => (await rows(pid)).map((r) => [r.cells.title || "", /Body \d+/.exec(String(r.content))?.[0]]);
const expected = titles.map((title, i) => [title, `Body ${i}`]);

for (const locale of ["de", "en", "fr", "pl", "zh-Hant", "hi"] as const)
  test(`round trip of an export in ${locale}`, async () => {
    const exports: Exported[] = [{ pageId: root }, { spaceId: source }];
    for (const options of exports) {
      const target = await newSpace(`Target ${locale}`);
      const result = await importZip(owner, wid, target, await zipIn(locale, options));
      assert.equal(result.report, undefined, JSON.stringify(result.report));
      const { list, outline } = await tree(target);
      assert.deepEqual(outline, (await tree(source)).outline);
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
  const { list, outline } = await tree(target);
  assert.ok(outline.includes("document:=1+1 <- Titles only"), outline.join("\n"));
  assert.equal(outline.filter((line) => line.startsWith("document:") && line.endsWith(" <- Things")).length, titles.length, outline.join("\n"));
  assert.ok(outline.includes("document:Below a record <- Enregistrement"), outline.join("\n"));
  const kept = await bodies(list.find((p) => p.title === "Titles only")!.id);
  const sorted = (list: unknown[][]) => list.map((x) => JSON.stringify(x)).sort();
  assert.deepEqual(sorted(kept), sorted(expected.filter(([title]) => title !== "=1+1")));
});

test("a checkbox stays a checkbox in every language", async () => {
  const space = await newSpace("Checkboxes");
  const done = await made({ action: "page.create", spaceId: space, title: "Done", kind: "database" });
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
    const catalog: { [text: string]: string } = JSON.parse(readFileSync(join("locales", file), "utf8"));
    assert.ok(SUBPAGE_WORDS.includes(catalog["Sub-pages"]), `${file}: ${catalog["Sub-pages"]}`);
    assert.deepEqual([yesNoWord(catalog.Yes), yesNoWord(catalog.No)], [true, false], file);
    assert.ok(RECORD_WORDS.includes(catalog.Record), `${file}: ${catalog.Record}`);
    const heading = catalog["K-Note Markdown export\n\n"];
    assert.ok(/K-Note/.test(heading) && /Markdown/.test(heading), `${file}: ${heading}`);
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-notion-folders-"));
const { all, one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { bootstrap } = await import("../modules/api/api");
const { writeZip } = await import("../modules/import-export/archive");
const { importZip } = await import("../modules/import-export/zip-import");
const { folderPages, matchRecordPages } = await import("../modules/import-export/importers/notion-tree");
const { importDate } = await import("../modules/import-export/zip-import-fields");
const { notionDate } = await import("../modules/import-export/importers/notion-props");

// Notion's exports since 2026 name folders without the id of their page
// (#1719): "DB Projets <id>.csv" and "DB Projets/Alpha <id>.html".
const nid = (n: number) => n.toString(16).padStart(32, "a");
const dashed = (hex: string) => hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
const html = (n: number, title: string, body: string, properties = "") =>
  `<html><head><title>${title}</title></head><body><article id="${dashed(nid(n))}" class="page sans"><header><h1 class="page-title">${title}</h1>${properties ? `<table class="properties"><tbody>${properties}</tbody></table>` : ""}</header><div class="page-body">${body}</div></article></body></html>`;
const property = (type: string, name: string, value: string) => `<tr class="property-row property-row-${type}"><th>${name}</th><td>${value}</td></tr>`;
const link = (path: string, text: string) => `<a href="${path.split("/").map(encodeURIComponent).join("/")}">${text}</a>`;
const time = (iso: string, text: string) => `<time datetime="${iso}">${text}</time>`;
const select = (name: string) => `<span class="selected-value select-value-color-red">${name}</span>`;
type Files = Record<string, string>;

async function account(): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ada", `${uid.slice(0, 6)}@example.test`);
  return { id: uid, name: "Ada", email: "ada@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
type PageRow = { id: string; title: string; kind: string; parent_id: string | null; parent_row_id: string | null };
async function imported(files: Files) {
  const user = await account();
  const wid = await createWorkspace(user.id, "Notion");
  const space = (await bootstrap(user, wid)).spaces[0].id;
  const before = new Set((await all<{ id: string }>("SELECT id FROM pages WHERE workspace_id=?", wid)).map((p) => p.id));
  const result = await importZip(user, wid, space, await writeZip(new Map(Object.entries(files).map(([name, data]) => [name, Buffer.from(data)]))));
  const pages = (await all<PageRow>("SELECT id,title,kind,parent_id,parent_row_id FROM pages WHERE workspace_id=?", wid)).filter((p) => !before.has(p.id));
  const page = (title: string) => pages.find((p) => p.title === title)!;
  const records = async (title: string) =>
    (await all<{ id: string; cells: string; html: string | null }>("SELECT r.id,r.cells,d.html FROM rows r LEFT JOIN row_documents d ON d.row_id=r.id WHERE r.page_id=? ORDER BY r.position", page(title).id)).map((r) => ({ ...r, cells: JSON.parse(r.cells) }));
  const fields = async (title: string): Promise<{ id: string; name: string; type: string }[]> => JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page(title).id))!.fields);
  const body = async (title: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page(title).id))!.html;
  return { result, pages, page, records, fields, body };
}

const task = (n: number, project: string, due: string, iso: string, text: string) =>
  html(n, "Préparer", `<p>${text}</p>`, property("text", "Projet", project) + property("date", "Échéance", time(iso, due)));
const EXPORT = {
  [`Accueil ${nid(1)}.html`]: html(1, "Accueil", `<p>${link(`Accueil/DB Projets/Projet Alpha ${nid(4)}.html`, "Alpha")}</p><p><a href="https://app.notion.com/p/Projet-Beta-${nid(5)}">Beta</a></p>`),
  [`Accueil/DB Projets ${nid(2)}.csv`]: "Nom,Début,Statut\nProjet Beta,1 février 2027,À faire\nProjet Alpha,4 janvier 2027,En cours\n",
  [`Accueil/DB Projets/Projet Alpha ${nid(4)}.html`]: html(4, "Projet Alpha", "<p>Contenu alpha</p>", property("date", "Début", time("2027-01-04", "4 janvier 2027")) + property("select", "Statut", select("En cours"))),
  [`Accueil/DB Projets/Projet Beta ${nid(5)}.html`]: html(5, "Projet Beta", "<p>Contenu beta</p>", property("date", "Début", time("2027-02-01", "1 février 2027")) + property("select", "Statut", select("À faire"))),
  [`Accueil/DB Projets/Projet Alpha/Cahier ${nid(6)}.html`]: html(6, "Cahier", "<p>Cahier</p>"),
  // Two records of one title, in another order than the pages.
  [`Accueil/DB Tâches ${nid(3)}.csv`]: "Nom,Projet,Échéance\nPréparer,Beta,9 février 2027\nPréparer,Alpha,18 janvier 2027\n",
  [`Accueil/DB Tâches/Préparer ${nid(7)}.html`]: task(7, "Alpha", "18 janvier 2027", "2027-01-18", "Dossier alpha"),
  [`Accueil/DB Tâches/Préparer ${nid(8)}.html`]: task(8, "Beta", "9 février 2027", "2027-02-09", "Dossier beta"),
  [`Accueil/Guide ${nid(9)}.html`]: html(9, "Guide", "<p>Guide</p>"),
  [`Accueil/Guide/Étapes ${nid(10)}.html`]: html(10, "Étapes", "<p>Étapes</p>"),
} satisfies Files;

test("folders without ids: hierarchy, record contents, types and links (#1719)", async () => {
  const { result, pages, page, records, fields, body } = await imported(EXPORT);
  assert.equal(result.rows, 4);
  assert.deepEqual(pages.map((p) => `${p.kind} ${p.title}`).sort(), ["database DB Projets", "database DB Tâches", "document Accueil", "document Cahier", "document Guide", "document Étapes"].sort());
  assert.deepEqual(pages.filter((p) => !p.parent_id).map((p) => p.title), ["Accueil"]);
  for (const title of ["DB Projets", "DB Tâches", "Guide"]) assert.equal(page(title).parent_id, page("Accueil").id);
  assert.equal(page("Étapes").parent_id, page("Guide").id);

  const [beta, alpha] = await records("DB Projets");
  assert.match(alpha.html!, /Contenu alpha/);
  assert.match(beta.html!, /Contenu beta/);
  assert.equal(page("Cahier").parent_row_id, alpha.id);
  const types = await fields("DB Projets");
  assert.deepEqual(types.map((f) => [f.name, f.type]), [["Nom", "text"], ["Début", "date"], ["Statut", "select"]]);
  assert.equal(alpha.cells[types[1].id], "2027-01-04");

  const tasks = await records("DB Tâches");
  assert.match(tasks[0].html!, /Dossier beta/);
  assert.match(tasks[1].html!, /Dossier alpha/);

  const start = await body("Accueil");
  for (const record of [alpha, beta]) assert.ok(start.includes(`/#page=${page("DB Projets").id}&amp;row=${record.id}`), start);
});

test("a record page without a row stays a page below the database and is reported", async () => {
  const { pages, page, records } = await imported({ ...EXPORT, [`Accueil/DB Projets/Projet Perdu ${nid(11)}.html`]: html(11, "Projet Perdu", "<p>Perdu</p>") });
  assert.equal(page("Projet Perdu").parent_id, page("DB Projets").id);
  assert.equal((await records("DB Projets")).length, 2);
  assert.ok(pages.length > 7, "with the import report");
});

test("two pages of one title share a folder: the page that names the child wins", async () => {
  const { page, pages } = await imported({
    [`Base ${nid(1)}.html`]: html(1, "Base", "<p>x</p>"),
    [`Base/Notes ${nid(2)}.html`]: html(2, "Notes", "<p>premier</p>"),
    [`Base/Notes ${nid(3)}.html`]: html(3, "Notes", `<p>second</p><p>${link(`Notes/Enfant ${nid(4)}.html`, "Enfant")}</p>`),
    [`Base/Notes/Enfant ${nid(4)}.html`]: html(4, "Enfant", "<p>e</p>"),
    [`Base/Notes/Orphelin ${nid(5)}.html`]: html(5, "Orphelin", "<p>o</p>"),
  });
  const second = (await all<{ id: string }>("SELECT p.id FROM pages p JOIN documents d ON d.page_id=p.id WHERE d.html LIKE '%second%'"))[0];
  assert.equal(page("Enfant").parent_id, second.id);
  // Named by neither: beside them, never below a guessed page.
  assert.equal(page("Orphelin").parent_id, page("Base").id);
  assert.equal(pages.filter((p) => p.title === "Notes").length, 2);
});

test("records of one title: properties filled on one side only count against a row", () => {
  const page = (key: string, properties: Record<string, string>) => ({ key, title: "Same", properties: () => new Map(Object.entries(properties)) });
  const header = ["Name", "Status", "Note"];
  const match = (records: string[][], pages: ReturnType<typeof page>[]) => [...matchRecordPages(header, records, pages).matched].sort(([a], [b]) => a - b).map(([, key]) => key);
  // The page without a status belongs to the row without one.
  assert.deepEqual(match([["Same", "Open", ""], ["Same", "", ""]], [page("empty", {}), page("open", { Status: "Open" })]), ["open", "empty"]);
  assert.deepEqual(match([["Same", "Open", "x"], ["Same", "Open", ""]], [page("short", { Status: "Open" }), page("long", { Status: "Open", Note: "x" })]), ["long", "short"]);
  // Nothing tells them apart: in order.
  assert.deepEqual(match([["Same", "", ""], ["Same", "", ""]], [page("one", {}), page("two", {})]), ["one", "two"]);
});

test("folders, record pages and dates in other languages", () => {
  const pages = folderPages([`a/Notes ${nid(1)}`, `a/Notes ${nid(2)}`, `b/Plan ${nid(3)}`, `b/Caf\u00e9 ${nid(4)}`]);
  assert.deepEqual(pages(`b/Plan ${nid(3)}`), [`b/Plan ${nid(3)}`]);
  assert.deepEqual(pages("b/Plan"), [`b/Plan ${nid(3)}`]);
  assert.deepEqual(pages("b/Cafe\u0301"), [`b/Caf\u00e9 ${nid(4)}`]);
  assert.equal(pages("a/Notes").length, 2);
  assert.deepEqual(pages("a/Plan"), []);

  const page = (n: number, title: string) => ({ key: `db/${title} ${nid(n)}`, title, properties: () => new Map<string, string>() });
  const table = [{ id: nid(2), title: "Same" }, { id: nid(1), title: "Same" }];
  const { matched, unmatched } = matchRecordPages(["Name"], [["Same"], ["Same"]], [page(1, "Same"), page(2, "Same"), page(3, "Other")], table);
  assert.deepEqual([matched.get(0), matched.get(1)], [`db/Same ${nid(2)}`, `db/Same ${nid(1)}`]);
  assert.deepEqual(unmatched, [`db/Other ${nid(3)}`]);

  for (const [text, date] of [
    ["1 février 2027", "2027-02-01"],
    ["1er août 2026", "2026-08-01"],
    ["24. Dezember 2026", "2026-12-24"],
    ["24 de septiembre de 2026", "2026-09-24"],
    ["3 maart 2026", "2026-03-03"],
    ["September 24, 2026", "2026-09-24"],
    ["24 bananes 2026", null],
    ["Mai 2026", null],
  ] as const)
    assert.equal(importDate(text), date, text);
  assert.equal(notionDate("2026年9月24日", new Map([["2026年9月24日", "2026-09-24"]])), "2026-09-24");
});

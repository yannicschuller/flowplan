import { test } from "node:test";
import assert from "node:assert/strict";
import { createdResult } from "./helpers/created-result";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-space-export-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { readExportZip } = await import("./helpers/read-export-zip");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
// A family: Ada owns the workspace, Ben is a member with his own private space.
const ada = await person("Ada"),
  ben = await person("Ben");
const wid = await createWorkspace(ada.id, "Familie");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const as = (user: Identity) => async <Input extends { action: string }>(b: Input) => await command(user, { workspaceId: wid, ...b });
const shared = (await bootstrap(ada, wid)).spaces[0].id;
const benSpace = createdResult(await as(ben)({ action: "space.create", name: "Ben privat", private: true })).id;
const write = async (pageId: string, html: string) => await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);

const house = createdResult(await as(ada)({ action: "page.create", spaceId: shared, title: "Haus", kind: "document" })).id;
const car = createdResult(await as(ada)({ action: "page.create", spaceId: shared, title: "Auto", kind: "document" })).id;
const heating = createdResult(await as(ada)({ action: "page.create", spaceId: shared, title: "Heizung", kind: "document", parentId: house })).id;
await write(heating, `<p>Siehe <a href="/#page=${car}">Auto</a> und <a href="https://flowplan.example.test/#page=${house}">Haus</a>.</p>`);
await as(ada)({ action: "comment.create", pageId: car, body: "TÜV im März" });
const diary = createdResult(await as(ben)({ action: "page.create", spaceId: benSpace, title: "Tagebuch", kind: "document" })).id;
await write(diary, "<p>Nur für mich.</p>");

test("a space becomes one ZIP: a folder per top-level page, relative links, an index", async () => {
  const result = await exportMarkdown(ben, { spaceId: shared, format: "zip", includeSubpages: false, history: true });
  const files = await readExportZip(result.bytes);
  const names = [...files.keys()];
  const houseDir = `Haus-${house.slice(0, 8)}`,
    carDir = `Auto-${car.slice(0, 8)}`;
  assert.ok(files.has(`${houseDir}/index.md`), names.join(", "));
  assert.ok(files.has(`${carDir}/index.md`));
  const sub = names.find((n) => n.startsWith(`${houseDir}/pages/`) && n.endsWith(`${heating}.md`))!;
  assert.ok(sub, "sub-page inside its top-level page's folder");
  const text = files.get(sub)!.toString("utf8");
  // Links between pages of the space stay inside the ZIP.
  assert.match(text, new RegExp(`\\]\\(<?\\.\\./\\.\\./${carDir}/index\\.md>?\\)`));
  assert.match(text, /\]\(<?\.\.\/index\.md>?\)/);
  // The index lists the top-level pages; comments come along on request.
  const index = files.get("index.md")!.toString("utf8");
  assert.match(index, /^# /);
  assert.match(index, new RegExp(`\\[Haus\\]\\(<?${houseDir}/index\\.md>?\\)`));
  assert.match(files.get(`${carDir}/index.comments.md`)!.toString("utf8"), /TÜV im März/);
  assert.match(files.get("README.txt")!.toString("utf8"), /eigenen Ordner|folder of its own/);
  // Nothing from Ben's private space.
  assert.ok(!names.some((n) => n.includes("Tagebuch")));
  assert.equal(result.name, `${(await bootstrap(ada, wid)).spaces.find((s) => s.id === shared)!.name}.zip`.replace(/[\\/:*?"<>|]/g, "-"));
});

test("only who may read the space exports it, and only as a ZIP", async () => {
  // Ada owns the workspace but Ben's space is private: no export for her.
  await assert.rejects(exportMarkdown(ada, { spaceId: benSpace, format: "zip", includeSubpages: false }), /Keine Berechtigung für diesen Bereich/);
  const own = await readExportZip((await exportMarkdown(ben, { spaceId: benSpace, format: "zip", includeSubpages: false })).bytes);
  assert.match(own.get(`Tagebuch-${diary.slice(0, 8)}/index.md`)!.toString("utf8"), /Nur für mich/);
  await assert.rejects(exportMarkdown(ben, { spaceId: shared, format: "markdown", includeSubpages: false }), /nur als ZIP/);
  await assert.rejects(exportMarkdown(ben, { spaceId: shared, pageId: house, format: "zip", includeSubpages: false }), /Entweder/);
  await assert.rejects(exportMarkdown(ben, { spaceId: id(), format: "zip", includeSubpages: false }), /Bereich nicht gefunden/);
  // A single page keeps its layout (index.md at the top).
  const page = await readExportZip((await exportMarkdown(ada, { pageId: house, format: "zip", includeSubpages: true })).bytes);
  assert.ok(page.has("index.md") && [...page.keys()].some((n) => n.startsWith("pages/")));
});

// ---- Sub-spaces (#1708) ----

// "Firma" (no pages of its own) → "Personal" → "Verträge"; beside them a
// sub-space with own access only Ada sees, holding one shared with Ben.
const sub = async (user: Identity, name: string, parentId: string | undefined, extra: { private?: boolean } = {}) =>
  createdResult(await as(user)({ action: "space.create", name, ...(!!parentId && { parentId }), ...extra })).id;
const page = async (user: Identity, spaceId: string, title: string, html = "", parentId?: string) => {
  const pid = createdResult(await as(user)({ action: "page.create", spaceId, title, kind: "document", ...(!!parentId && { parentId }) })).id;
  if (html) await write(pid, html);
  return pid;
};
const company = await sub(ada, "Firma", undefined);
const hr = await sub(ada, "Personal", company);
const contracts = await sub(ada, "Verträge", hr);
const board = await sub(ada, "GEHEIMRAT", company, { private: true });
const minutes = await sub(ada, "Protokolle", board, { private: true });
await run("INSERT INTO grants(resource_id,user_id,role) VALUES(?,?,'viewer')", minutes, ben.id);
const vault = await sub(ada, "Tresor", company);
const letter = await page(ada, contracts, "Muster", "<p>Vertragstext.</p>");
const holiday = await page(ada, hr, "Urlaub", `<p>Siehe <a href="/#page=${letter}">Muster</a> und <a href="/#space/${contracts}">Verträge</a>.</p>`);
const rules = await page(ada, hr, "Regeln", `<p>Zurück zu <a href="/#page=${holiday}">Urlaub</a>.</p>`, holiday);
await page(ada, board, "Vorstand", "<p>STRENG-GEHEIM</p>");
const minute = await page(ada, minutes, "Januar", "<p>Protokolltext.</p>");
await page(ada, vault, "Kontonummer", "<p>TRESOR-KLARTEXT</p>");
// No command makes an encrypted sub-space; if one exists, it stays closed.
await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
const dirOf = (title: string, of: string) => `${title}-${of.slice(0, 8)}`;
const zipOf = async (user: Identity, options: Partial<Parameters<typeof exportMarkdown>[1]> = {}) =>
  await readExportZip((await exportMarkdown(user, { spaceId: company, format: "zip", includeSubpages: false, ...options })).bytes);

test("sub-spaces come along as nested folders, also when the space has no pages of its own", async () => {
  const files = await zipOf(ben);
  const names = [...files.keys()];
  const hrDir = dirOf("Personal", hr),
    deep = `${hrDir}/${dirOf("Verträge", contracts)}`;
  assert.match(files.get(`${deep}/${dirOf("Muster", letter)}/index.md`)!.toString("utf8"), /Vertragstext/, names.join(", "));
  // Each index lists its pages and the sub-spaces below it.
  const top = files.get("index.md")!.toString("utf8");
  assert.ok(top.startsWith("# Firma\n\n## "));
  assert.match(top, new RegExp(`\\[Personal\\]\\(<?${hrDir}/index\\.md>?\\)`));
  assert.doesNotMatch(top, /keine Seiten|no pages/);
  const own = files.get(`${hrDir}/index.md`)!.toString("utf8");
  assert.match(own, new RegExp(`\\[Urlaub\\]\\(<?${dirOf("Urlaub", holiday)}/index\\.md>?\\)`));
  assert.match(own, /\[Verträge\]\(/);
  assert.match(files.get("README.txt")!.toString("utf8"), /Unterbereich|sub-space/);
  // Links across the spaces, to a sub-space and inside a nested folder.
  const text = files.get(`${hrDir}/${dirOf("Urlaub", holiday)}/index.md`)!.toString("utf8");
  assert.ok(text.includes(encodeURI(`../${dirOf("Verträge", contracts)}/${dirOf("Muster", letter)}/index.md`)) || text.includes(`../${dirOf("Verträge", contracts)}/${dirOf("Muster", letter)}/index.md`), text);
  assert.doesNotMatch(text, /#page=|#space/);
  const below = names.find((n) => n.endsWith(`${rules}.md`))!;
  assert.ok(below.startsWith(`${hrDir}/${dirOf("Urlaub", holiday)}/pages/`));
  assert.match(files.get(below)!.toString("utf8"), /\]\(<?\.\.\/index\.md>?\)/);
});

test("a sub-space someone may not see is left out without its name; one inside it that they may see is kept", async () => {
  const files = await zipOf(ben);
  const all = [...files].map(([name, data]) => name + "\n" + data.toString("utf8")).join("\n");
  assert.doesNotMatch(all, /GEHEIMRAT|STRENG-GEHEIM/);
  assert.ok(!all.includes(board));
  assert.match(files.get(`${dirOf("Protokolle", minutes)}/${dirOf("Januar", minute)}/index.md`)!.toString("utf8"), /Protokolltext/);
  // Ada sees both, one inside the other.
  assert.ok((await zipOf(ada)).has(`${dirOf("GEHEIMRAT", board)}/${dirOf("Protokolle", minutes)}/index.md`));
});

test("an encrypted sub-space is named, never exported, and does not stop the export", async () => {
  const files = await zipOf(ada);
  const all = [...files].map(([name, data]) => name + "\n" + data.toString("utf8")).join("\n");
  assert.doesNotMatch(all, /TRESOR-KLARTEXT|Kontonummer/);
  assert.match(files.get("index.md")!.toString("utf8"), /- Tresor – \*(Ende-zu-Ende verschlüsselt|end-to-end encrypted)/);
  assert.match(files.get("README.txt")!.toString("utf8"), /verschlüsselte Unterbereiche|encrypted sub-spaces/);
});

test("without the sub-spaces (Git exports from before) and in the trash nothing of them is there", async () => {
  const without = await zipOf(ada, { subspaces: false });
  assert.deepEqual([...without.keys()].sort(), ["README.txt", "index.md"]);
  assert.match(without.get("index.md")!.toString("utf8"), /^# Firma\n\n[^#]*(keine Seiten|no pages)/);
  assert.doesNotMatch(without.get("README.txt")!.toString("utf8"), /Unterbereich|sub-space/);
  const version = (await one<{ version: number }>("SELECT version FROM spaces WHERE id=?", hr))!.version;
  await as(ada)({ action: "space.delete", spaceId: hr, version, confirmName: "Personal" });
  try {
    assert.ok(![...(await zipOf(ada)).keys()].some((n) => /Personal|Vertr/.test(n)));
  } finally {
    await as(ada)({ action: "space.restore", spaceId: hr, version: (await one<{ version: number }>("SELECT version FROM spaces WHERE id=?", hr))!.version });
  }
});

test("a sub-space named like a page keeps a folder of its own", async () => {
  const root = await sub(ada, "Doppelt", undefined);
  const twin = await page(ada, root, "Gleich", "<p>Seite.</p>");
  // The same first eight characters of the id, as unlikely as it is.
  const child = `${twin.slice(0, 8)}${id().slice(8)}`;
  await run("INSERT INTO spaces(id,workspace_id,name,visibility,owner_id,icon,parent_id) VALUES(?,?,?,?,?,?,?)", child, wid, "gleich", "team", ada.id, "folder", root);
  const inner = await page(ada, child, "Innen", "<p>Innentext.</p>");
  const files = await zipOf(ada, { spaceId: root });
  assert.match(files.get(`Gleich-${twin.slice(0, 8)}/index.md`)!.toString("utf8"), /Seite\./);
  assert.match(files.get(`gleich-2-${twin.slice(0, 8)}/${dirOf("Innen", inner)}/index.md`)!.toString("utf8"), /Innentext/);
});

test("PDF and e-book: sub-spaces are parts below the space's own pages, in the sidebar's order", async () => {
  const { collectExportContent } = await import("../modules/import-export/export-content");
  const { exportPrintHtml } = await import("../modules/import-export/export-pdf");
  const { exportEpub } = await import("../modules/import-export/export-epub");
  const { nativePdfSource } = await import("../modules/import-export/export-native-pdf");
  const outline = async (user: Identity) =>
    (await collectExportContent(user, { spaceId: company, maxPages: 200, format: "PDF" })).pages.map((p) => `${"  ".repeat(p.depth)}${p.part ? "§" : ""}${p.title}`);
  assert.deepEqual(await outline(ben), ["§Personal", "  Urlaub", "    Regeln", "  §Verträge", "    Muster", "§Protokolle", "  Januar", "§Tresor"]);
  assert.deepEqual((await outline(ada)).slice(5), ["§GEHEIMRAT", "  Vorstand", "  §Protokolle", "    Januar", "§Tresor"]);
  const html = (await exportPrintHtml(ben, { spaceId: company })).html;
  assert.match(html, /<span class="number">1<\/span>Personal/);
  assert.match(html, /<span class="number">1\.2\.1<\/span>Muster/);
  assert.match(html, new RegExp(`href="#p-${letter}"`));
  assert.match(html, /· 4 (Seiten|pages)/);
  assert.match(html, /Ende-zu-Ende verschlüsselt|end-to-end encrypted/);
  assert.doesNotMatch(html, /GEHEIMRAT|TRESOR-KLARTEXT/);
  assert.equal((await exportEpub(ben, { spaceId: company })).mime, "application/epub+zip");
  assert.match((await nativePdfSource(ben, { spaceId: company })).main, /#heading\(level: 2[^\n]*Verträge/);
  await assert.rejects(collectExportContent(ben, { spaceId: company, maxPages: 3, format: "PDF" }), /mit seinen Unterbereichen mehr als 3 Seiten/);
});

// A property of a record in the text (#1885, lib/record-value-node.ts):
// stored as a reference only, shown to each reader with their own rights
// (lib/record-values-server.ts). Every way of not being allowed to see it
// gives the same answer, no value ever reaches the stored text, public
// pages do not name the record, and no copy or save loses the element.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-record-value-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, one, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { identityFromToken } = await import("../lib/auth");
const { identityFromApiToken } = await import("../lib/api-tokens");
const { command, bootstrap, database } = await import("../lib/api");
const { cleanHtml, htmlState, stateHtml } = await import("../lib/document-server");
const { cleanRecordValue, recordValueHtml, recordValuesIn, remapRecordValue } = await import("../lib/record-value-node");
const { answerRecordProperties, answerRecordValues, recordValues, withRecordValues } = await import("../lib/record-values-server");
const { publishedHtml } = await import("../lib/publication");
const { sharedContent, mutateSharedContent } = await import("../lib/shared-content");
const { exportMarkdown } = await import("../lib/markdown-export");
const { exportArchive, importArchive } = await import("../lib/archive");
const { markdownSource } = await import("../lib/markdown");
const { markdownToHtml } = await import("../lib/markdown-import");
const { handleMcpMessage } = await import("../lib/mcp");
const { textBacklinks } = await import("../lib/text-backlinks");
import * as Y from "yjs";

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
const owner = await person("Olga"),
  viewer = await person("Vera"),
  stranger = await person("Sven");
const wid = await createWorkspace(owner.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
await createWorkspace(stranger.id, "Anderswo");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const act = async (input: Record<string, unknown>, as: Identity = owner) => (await command(as, input)) as Record<string, string>;
const closed = (await act({ action: "space.create", workspaceId: wid, name: "Leitung", private: true })).id;
const page = async (title: string, spaceId = team, kind = "document") => (await act({ action: "page.create", workspaceId: wid, spaceId, title, kind })).id;
const db = await page("Kunden", team, "database"),
  secretDb = await page("Budget", closed, "database");
const define = async (pageId: string, fields: Field[]) => {
  const d = await database(pageId);
  await act({ action: "database.update", pageId, version: d.version, fields, views: d.views } as never);
};
await define(secretDb, [{ id: "title", name: "Name", type: "text" }, { id: "sum", name: "Summe", type: "number" }]);
await define(db, [
  { id: "title", name: "Name", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"], optionColors: { Offen: "blue" } },
  { id: "price", name: "Preis", type: "number" },
  { id: "due", name: "Fällig", type: "date" },
  { id: "done", name: "Erledigt", type: "checkbox" },
  { id: "salary", name: "Gehalt", type: "text", access: { read: "owners", write: "owners" } },
  { id: "budget", name: "Posten", type: "relation", relationPage: secretDb },
  { id: "files", name: "Dateien", type: "files" },
]);
const row = async (pageId: string, cells: Record<string, unknown>) => (await act({ action: "row.create", pageId, cells })).id;
const budget = await row(secretDb, { title: "Geheimer Posten", sum: 7 });
const acme = await row(db, { title: "Acme", status: "Offen", price: 1234.5, due: "2026-03-04", salary: "Streng geheim", budget: [budget] });
const ref = (fieldId: string, rowId = acme, pageId = db) => ({ pageId, rowId, fieldId });
const el = (fieldId: string, rowId = acme, pageId = db) => recordValueHtml(ref(fieldId, rowId, pageId));
const save = async (pageId: string, html: string) => {
  const clean = cleanHtml(html);
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", clean, htmlState(clean), pageId);
};
const stored = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
const ask = async (user: Identity, ...refs: ReturnType<typeof ref>[]) => (await answerRecordValues(user, { values: refs.map((r) => ({ page: r.pageId, row: r.rowId, field: r.fieldId })) })).values;

test("the element: only valid references, never a value in the stored text", () => {
  assert.equal(cleanHtml(`<p>${el("status")}</p>`), `<p>${el("status")}</p>`);
  // Text inside, titles, other attributes: gone.
  const forged = cleanHtml(`<p><span data-record-value="/#page=${db}&amp;row=${acme}" data-record-field="status" title="Offen" onclick="x()">Offen <b>1</b></span></p>`);
  assert.doesNotMatch(forged, /Offen|title|onclick/);
  for (const [href, field] of [
    ["javascript:alert(1)", "status"],
    [`https://evil.example/#page=${db}&row=${acme}`, "status"],
    [`/#page=${db}`, "status"],
    [`/#page=${db}&row=${acme}`, 'a"b'],
    [`/#page=${db}&row=${acme}`, ""],
  ])
    assert.equal(cleanRecordValue(href, field), null, `${href} ${field}`);
  assert.doesNotMatch(cleanHtml(`<p><span data-record-value="javascript:alert(1)" data-record-field="status">x</span></p>`), /data-record-value|javascript/);
  // Also in the form that names no record, and around nested elements.
  assert.equal(cleanHtml('<p>a <span data-record-value="">Offen</span> b</p>'), '<p>a <span class="live-value" data-record-value>…</span> b</p>');
  assert.equal(cleanHtml(`<p><span data-record-value=""><span>x</span>y</span> <span>z</span></p>`), '<p><span class="live-value" data-record-value>…</span> <span>z</span></p>');
  // Through the Yjs state and back.
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(`<p>Der Status ist ${el("status")}.</p>`));
  assert.equal(stateHtml(doc), `<p>Der Status ist ${el("status")}.</p>`);
  doc.destroy();
});

test("a file of one's own (HTML export) says the value as shown, without a reference", async () => {
  const { setShownRecordValue, withShownRecordValues, recordValueHtml, RECORD_VALUE_TEXT } = await import("../lib/record-value-node");
  const ref = { pageId: "1b7c6a4e-1d2f-4a3b-9c8d-7e6f5a4b3c2d", rowId: "2b7c6a4e-1d2f-4a3b-9c8d-7e6f5a4b3c2d", fieldId: "status" };
  const html = `<p>Stand: ${recordValueHtml(ref)}.</p>`;
  assert.equal(withShownRecordValues(html), `<p>Stand: ${RECORD_VALUE_TEXT}.</p>`);
  setShownRecordValue((r) => (r?.fieldId === "status" ? "A & <b>" : null));
  try {
    assert.equal(withShownRecordValues(html), "<p>Stand: A &amp; &lt;b&gt;.</p>");
  } finally {
    setShownRecordValue(() => null);
  }
});

test("the values for a reader: chips, raw dates and numbers, empty and unticked", async () => {
  const [status, price, due, done, title] = await ask(owner, ref("status"), ref("price"), ref("due"), ref("done"), ref("title"));
  assert.deepEqual(status, { property: "Status", type: "select", record: "Acme", text: "Offen", chips: [{ text: "Offen", color: "blue" }] });
  assert.equal(price!.raw, 1234.5);
  assert.equal(due!.raw, "2026-03-04");
  assert.equal(done!.text, "Nein");
  assert.equal(title!.text, "Acme");
  const bare = await row(db, { title: "Leer" });
  assert.equal((await ask(owner, ref("status", bare)))[0]!.text, "");
});

test("no access, deleted, hidden, unknown: the same answer, nothing told apart", async () => {
  const gone = await row(db, { title: "Weg", status: "Offen" });
  await act({ action: "row.delete", pageId: db, rowId: gone });
  const refused = [
    ref("salary"), // hidden property
    ref("files"), // not offered
    ref("nope"), // no such property
    ref("status", gone), // deleted record
    ref("status", id()), // never existed
    ref("sum", budget, secretDb), // a database Vera may not read
    ref("sum", id(), secretDb),
    ref("status", acme, id()),
    ref("sum", budget, db), // a record of another database
  ];
  assert.deepEqual(await ask(viewer, ...refused), refused.map(() => null));
  assert.deepEqual(await ask(stranger, ref("status"), ref("title")), [null, null]);
  assert.equal((await ask(owner, ref("salary")))[0]!.text, "Streng geheim");
  // The picker's list: neither hidden properties nor files; one 404 for all.
  const list = await answerRecordProperties(viewer, new URLSearchParams({ page: db, row: acme }));
  assert.deepEqual(list.properties.map((p) => p.id), ["title", "status", "price", "due", "done", "budget"]);
  const errors = await Promise.all(
    [[secretDb, budget], [db, gone], [id(), id()]].map(([p, r]) => answerRecordProperties(viewer, new URLSearchParams({ page: p, row: r })).then(() => null, (e) => `${e.status} ${e.message}`)),
  );
  assert.equal(new Set(errors).size, 1);
  assert.ok(errors[0]?.startsWith("404"));
  // The titles of related records follow the reader's rights.
  assert.match((await ask(owner, ref("budget")))[0]!.text, /Geheimer Posten/);
  assert.doesNotMatch(JSON.stringify(await ask(viewer, ref("budget"))), /Geheimer/);
  // A database in the trash.
  const temp = await page("Kurz", team, "database");
  const inTrash = await row(temp, { title: "x" });
  const first = (JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", temp))!.fields) as Field[])[0].id;
  assert.ok((await ask(viewer, ref(first, inTrash, temp)))[0]);
  await act({ action: "page.delete", pageId: temp });
  assert.deepEqual(await ask(viewer, ref(first, inTrash, temp)), [null]);
});

test("at most 100 values at once", async () => {
  const many = Array.from({ length: 101 }, () => ({ page: db, row: acme, field: "status" }));
  await assert.rejects(answerRecordValues(owner, { values: many }));
  assert.equal((await answerRecordValues(owner, { values: many.slice(1) })).values.length, 100);
});

test("a changed record shows its new value without touching the text", async () => {
  const doc = await page("Bericht");
  await save(doc, `<p>Status: ${el("status")}</p>`);
  const before = await stored(doc);
  const version = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", acme))!.version;
  await act({ action: "row.update", pageId: db, rowId: acme, version, cells: { title: "Acme", status: "Fertig", price: 1234.5, due: "2026-03-04", salary: "Streng geheim", budget: [budget] } } as never);
  assert.equal((await ask(viewer, ref("status")))[0]!.text, "Fertig");
  assert.equal(await stored(doc), before);
  assert.doesNotMatch(before, /Fertig|Offen|Acme/);
});

test("exports for a person carry what that person sees", async () => {
  const doc = await page("Export");
  await save(doc, `<p>S ${el("status")}, G ${el("salary")}, B ${el("sum", budget, secretDb)}.</p>`);
  const text = async (user: Identity, more = {}) => (await exportMarkdown(user, { pageId: doc, format: "markdown", includeSubpages: false, ...more })).bytes.toString();
  assert.match(await text(owner), /S Fertig, G Streng geheim, B 7\./);
  const forVera = await text(viewer);
  assert.match(forVera, /S Fertig, G Nicht verfügbar, B Nicht verfügbar\./);
  assert.doesNotMatch(forVera, /geheim/i);
  // Backups and Git keep the reference, and no value.
  const backup = await text(owner, { recordRefs: true });
  assert.ok(backup.includes(el("status")));
  assert.doesNotMatch(backup, /Fertig|geheim/i);
  // The PDF, Word and preview paths put plain text in place, escaped.
  assert.equal(await withRecordValues(owner, `<p>${el("status")}</p>`), "<p>Fertig</p>");
  const odd = await row(db, { title: "<b>&x</b>" });
  assert.equal(await withRecordValues(owner, `<p>${el("title", odd)}</p>`), "<p>&lt;b&gt;&amp;x&lt;/b&gt;</p>");
});

test("Word and the pages for PDF and EPUB carry the reader's values; a screen on the wall none", async () => {
  const { collectExportContent } = await import("../lib/export-content");
  const doc = await page("Ausgabe");
  await save(doc, `<p>S ${el("status")}, G ${el("salary")}</p>`);
  const text = async (user: Identity) => JSON.stringify(await collectExportContent(user, { pageId: doc, children: false, maxPages: 5, format: "PDF" }));
  const mine = await text(owner),
    hers = await text(viewer);
  assert.match(mine, /S Fertig, G Streng geheim/);
  assert.match(hers, /S Fertig, G Nicht verfügbar/);
  assert.doesNotMatch(mine + hers, /data-record-value/);
  const { documentBlocks } = await import("../lib/displays/render/documents");
  const shown = JSON.stringify(await documentBlocks(await stored(doc), { user: owner, ctx: { lang: "de" } } as never));
  assert.match(shown, /Nicht verfügbar/);
  assert.doesNotMatch(shown, /Fertig|geheim/);
});

test("the Markdown source view keeps the element, also next to other text", () => {
  const html = `<p>Vor ${el("status")} und <strong>fett ${el("price")}</strong>.</p><table><tbody><tr><td><p>${el("due")}</p></td></tr></tbody></table>`;
  const { markdown } = markdownSource(html);
  const back = markdownToHtml(markdown, (href: string) => href);
  assert.deepEqual(recordValuesIn(back), recordValuesIn(html));
  // Written by hand with something else inside: text, never an element with it.
  assert.doesNotMatch(markdownToHtml(`<span data-record-value="/#page=${db}&amp;row=${acme}" data-record-field="status"><img src=x onerror=1></span>`, (href: string) => href), /<img/);
});

let seq = 0;
async function mcp(user: Identity, name: string, args: Record<string, unknown>) {
  const answer = (await handleMcpMessage(user, { jsonrpc: "2.0", id: ++seq, method: "tools/call", params: { name, arguments: args } })) as unknown as {
    result?: { content: { text: string }[]; isError?: boolean };
    error?: { message: string };
  };
  return { error: !!answer.error || !!answer.result!.isError, text: answer.error?.message ?? answer.result!.content[0].text };
}
test("MCP: read, write back, and only properties the writer may read are new", async () => {
  await run("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?", wid, viewer.id);
  const { token } = await act({ action: "token.create", name: "MCP", scope: "write" }, viewer);
  const vera = (await identityFromApiToken(`Bearer ${token}`))!;
  const doc = await page("Für KI");
  await save(doc, `<p>S ${el("status")} G ${el("salary")}</p>`);
  const before = await stored(doc);
  const answer = await mcp(vera, "read_page", { pageId: doc });
  const markdown = /<<<FLOWPLAN-CONTENT-\w+\n([\s\S]*)\nFLOWPLAN-CONTENT-\w+>>>/.exec(answer.text)![1];
  assert.match(markdown, new RegExp(`:value\\[Fertig\\]\\{database=${db} record=${acme} property=status\\}`));
  assert.match(markdown, /:value\[Nicht verfügbar\]\{/);
  const written = await mcp(vera, "update_page", { pageId: doc, markdown: markdown.replace(/^# [^\n]*\n\n/, "") });
  assert.equal(written.error, false, written.text);
  assert.equal(await stored(doc), before, "also the one she may not see stays");
  // New: her rights, one answer for hidden and missing.
  const other = await page("Neu");
  const add = (field: string, r = acme) => mcp(vera, "update_page", { pageId: other, markdown: `x :value[egal]{database=${db} record=${r} property=${field}}` });
  const hidden = await add("salary"),
    missing = await add("nope"),
    noRecord = await add("status", id());
  assert.ok(hidden.error && missing.error && noRecord.error);
  assert.equal(hidden.text, missing.text);
  assert.equal(hidden.text, noRecord.text);
  assert.equal((await add("status")).error, false);
  assert.equal(await stored(other), `<p>x ${el("status")}</p>`);
  await run("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?", wid, viewer.id);
});

test("public pages and share links name no record; a guest's save keeps the element", async () => {
  const doc = await page("Öffentlich");
  await save(doc, `<p>S ${el("status")} Ende</p>`);
  const out = await publishedHtml(await stored(doc), "tok", [{ id: doc }]);
  assert.ok(!out.includes(db) && !out.includes(acme) && !out.includes("status"), out);
  assert.match(out, /<span class="live-value" data-record-value(="")?>…<\/span>/);
  const edit = (await act({ action: "share.create", pageId: doc, role: "editor", name: "Gast" })).token;
  const data = await sharedContent(edit);
  assert.ok(!data.html.includes(db) && !data.html.includes(acme));
  await mutateSharedContent(edit, { action: "save", pageId: doc, version: data.version, title: data.title, html: data.html.replace("Ende", "Schluss") });
  assert.equal(await stored(doc), `<p>S ${el("status")} Schluss</p>`);
  // A guest cannot make one of their own.
  const again = await sharedContent(edit);
  await mutateSharedContent(edit, { action: "save", pageId: doc, version: again.version, title: again.title, html: `${again.html}<p>${el("salary")}</p>` });
  assert.deepEqual(recordValuesIn(await stored(doc)), [ref("status")]);
});

test("copies follow a copied database and keep the reference otherwise", async () => {
  const pages = new Map([[db, id()]]),
    rows = new Map([[acme, id()]]);
  const attrs = (html = `/#page=${db}&row=${acme}`) => ({ "data-record-value": html, "data-record-field": "status" });
  assert.equal(remapRecordValue(attrs(), pages, rows)["data-record-value"], `/#page=${pages.get(db)}&row=${rows.get(acme)}`);
  assert.equal(remapRecordValue(attrs(), pages, new Map())["data-record-value"], `/#page=${db}&row=${acme}`);
  // The page alone: the copy shows the same record.
  const doc = await page("Vorlage");
  await save(doc, `<p>${el("status")}</p>`);
  assert.equal(await stored((await act({ action: "page.duplicate", pageId: doc })).id), `<p>${el("status")}</p>`);
  // A template and the page made from it.
  const templateId = (await act({ action: "template.save", workspaceId: wid, pageId: doc, name: "Mit Wert" })).id;
  const made = (await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Aus Vorlage", kind: "document", templateId })).id;
  assert.equal(await stored(made), `<p>${el("status")}</p>`);
  // The whole workspace: the copy's own record, never the original.
  const target = await createWorkspace(owner.id, "Kopie");
  const { pageIds } = (await importArchive(owner, target, await exportArchive(owner, wid))) as { pageIds: Record<string, string> };
  const [copied] = recordValuesIn(await stored(pageIds[doc]));
  assert.equal(copied.pageId, pageIds[db]);
  assert.notEqual(copied.rowId, acme);
  assert.equal((await recordValues(owner, [copied])).values().next().value?.text, "Fertig");
});

test("a page that shows a property is linked from the record", async () => {
  const doc = (await act({ action: "page.import", workspaceId: wid, spaceId: team, title: "Verweist", content: `<p>${el("status")}</p>`, format: "html" })).id;
  const links = await textBacklinks(owner, { id: db, workspace_id: wid }, acme);
  assert.ok(links.some((l) => l.id === doc));
});

// PDF templates (#1206): who may change and use them (modules/import-export/pdf-templates.ts),
// the data a template gets – resolved at export time with the exporting
// person's rights (modules/import-export/pdf-template-render.ts) –, the sandbox, compile
// errors with their place in the template, and the PDF.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { z } from "zod";
import type { JsonMembers } from "../modules/shared/json-value";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-pdf-templates-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, database } = await import("../modules/api/api");
const { replaceRowDocument } = await import("../modules/document-model/row-document");
const { templatePdfSource, exportTemplatePdf, previewTemplate, templateDiagnostics, TemplateError, PREVIEW_TIMEOUT_MS } = await import("../modules/import-export/pdf-template-render");
const { stopTypstChild, compileTypst, TypstLimitError } = await import("../modules/import-export/typst-pdf");
const { englishMessage } = await import("../modules/i18n/i18n-errors");
const { enterContentLocale } = await import("../modules/platform/content-locale");
enterContentLocale("de");

after(() => stopTypstChild());

function pngImage(width: number, height: number) {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 120)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
}
async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await person("Autor"),
  editor = await person("Redakteurin"),
  viewer = await person("Leserin");
const wid = await createWorkspace(owner.id, "Vorlagen-Werkstatt");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const created = z.object({ id: z.string() });
const space = created.parse(await command(owner, { action: "space.create", workspaceId: wid, name: "Kunden" })).id;
const privateSpace = created.parse(await command(owner, { action: "space.create", workspaceId: wid, name: "Vorstand", private: true })).id;
const createPage = async (title: string, kind: string, spaceId = space) => created.parse(await command(owner, { action: "page.create", workspaceId: wid, spaceId, title, kind })).id;
async function file(pageId: string, name: string, bytes: Buffer) {
  const fid = id();
  mkdirSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads"), { recursive: true });
  writeFileSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads", fid), bytes);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pageId, name, "image/png", bytes.length, owner.id);
  return `/api/files/${fid}`;
}

// Orders (readable), secret deals (owner only), and customers relating to both.
const orders = await createPage("Aufträge", "database");
const deals = await createPage("Geheime Deals", "database", privateSpace);
const customers = await createPage("Kunden", "database");
const setFields = async (pageId: string, fields: unknown[]) => {
  const d = await database(pageId);
  await command(owner, { action: "database.update", pageId, version: d.version, fields: [...d.fields.filter((f) => f.id === "title"), ...fields], views: d.views });
};
await setFields(orders, [{ id: "amount", name: "Betrag", type: "number" }]);
const order1 = created.parse(await command(owner, { action: "row.create", pageId: orders, cells: { title: "Auftrag 1", amount: 100 } })).id;
const order2 = created.parse(await command(owner, { action: "row.create", pageId: orders, cells: { title: "Auftrag 2", amount: 250 } })).id;
const deal = created.parse(await command(owner, { action: "row.create", pageId: deals, cells: { title: "Übernahme Falke" } })).id;
await setFields(customers, [
  { id: "status", name: "Status", type: "select", options: ["Aktiv", "Ruhend"] },
  { id: "hours", name: "Stunden", type: "number" },
  { id: "double", name: "Doppelt", type: "formula", formula: 'prop("Stunden") * 2' },
  { id: "orders", name: "Aufträge", type: "relation", relationPage: orders },
  { id: "total", name: "Umsatz", type: "rollup", relationField: "orders", rollupField: "amount", aggregate: "sum" },
  { id: "deal", name: "Deal", type: "relation", relationPage: deals },
  { id: "who", name: "Betreuung", type: "person" },
  { id: "salary", name: "Marge", type: "text", access: { read: "owners", write: "owners" } },
]);
const acme = created.parse(await command(owner, { action: "row.create", pageId: customers, cells: { title: "ACME GmbH", status: "Aktiv", hours: 21, orders: [order1, order2], deal: [deal], who: editor.id, salary: "GEHEIM-MARGE" } })).id;
await replaceRowDocument(acme, "<p>Langjähriger <strong>Kunde</strong>.</p>", owner.id);
const beta = created.parse(await command(owner, { action: "row.create", pageId: customers, cells: { title: "Beta AG", status: "Ruhend", hours: 3 } })).id;
const hidden = created.parse(await command(owner, { action: "row.create", pageId: customers, cells: { title: "Privat KG", hours: 1 } })).id;
await command(owner, { action: "row.access", pageId: customers, rowId: hidden, access: "private", grants: [] });
const logoPublic = await file(customers, "logo.png", pngImage(30, 10));
const logoSecret = await file(deals, "geheim.png", pngImage(8, 8));

const templateSummary = z.object({ id: z.string(), isDefault: z.boolean(), canEdit: z.boolean() });
const savedTemplate = templateSummary.extend({ version: z.number() });
const templateList = z.object({ templates: z.array(templateSummary.extend({ source: z.string() })) });
const save = async (who: Identity, template: JsonMembers) => savedTemplate.parse(await command(who, { action: "pdfTemplate.save", template }));
const errorStatus = z.object({ status: z.number() });
const status = async (work: Promise<unknown>) => {
  try {
    await work;
    return 200;
  } catch (error) {
    return errorStatus.safeParse(error).data?.status ?? 500;
  }
};
const dataOf = (source: { files: [string, Uint8Array][] }) => JSON.parse(Buffer.from(source.files.find(([path]) => path === "/data.json")![1]).toString("utf8"));
const RECORDS = `#import "/flowplan.typ": *\n#show: flowplan-style\n#for r in data.records [\n  = #r.title\n  #properties(r)\n  #content(r)\n  #pagebreak(weak: true)\n]`;

test("who may change templates: owners the workspace's, editors a database's; readers only use them", async () => {
  const workspaceTemplate = await save(owner, { workspaceId: wid, name: "Briefkopf", source: RECORDS });
  assert.equal(workspaceTemplate.canEdit, true);
  assert.equal(await status(save(editor, { workspaceId: wid, name: "Nein", source: "x" })), 403);
  assert.equal(await status(save(viewer, { databaseId: customers, name: "Nein", source: "x" })), 403);
  const first = await save(editor, { databaseId: customers, name: "Kundenblatt", source: RECORDS, isDefault: true });
  const second = await save(editor, { databaseId: customers, name: "Liste", source: RECORDS, isDefault: true });
  const list = templateList.parse(await command(viewer, { action: "pdfTemplate.list", databaseId: customers }));
  assert.deepEqual(list.templates.map((t) => t.id).sort(), [workspaceTemplate.id, first.id, second.id].sort());
  assert.deepEqual(list.templates.filter((t) => t.isDefault).map((t) => t.id), [second.id], "one default per database");
  assert.ok(list.templates.every((t) => !t.canEdit && t.source === ""), "readers cannot edit; sources only with full");
  assert.equal(await status(save(editor, { id: second.id, version: second.version + 5, name: "Liste", source: RECORDS })), 409);
  assert.equal(await status(command(viewer, { action: "pdfTemplate.delete", id: first.id })), 403);
  await command(editor, { action: "pdfTemplate.delete", id: first.id });
  // A database's template fits only its own database.
  assert.equal(await status(templatePdfSource(viewer, { pageId: orders, rowIds: [order1], templateId: second.id })), 400);
  // Not for sub-pages or spaces.
  assert.equal(await status(templatePdfSource(viewer, { spaceId: space, templateId: workspaceTemplate.id })), 400);
});

test("the data: values resolved at export time, relations, formulas, rollups – only what the exporter may read", async () => {
  const template = await save(editor, { databaseId: customers, name: "Daten", source: RECORDS, logo: logoPublic });
  const source = await templatePdfSource(viewer, { pageId: customers, rowIds: [acme, hidden, beta], templateId: template.id });
  const data = dataOf(source);
  assert.equal(data.schema, 1);
  assert.equal(data.kind, "records");
  assert.equal(data.workspace.name, "Vorlagen-Werkstatt");
  assert.equal(data.exportedBy.name, "Leserin");
  assert.deepEqual(data.records.map((r: { title: string }) => r.title), ["ACME GmbH", "Beta AG"], "the private record is not there, also when named");
  const record = data.records[0];
  assert.equal(record.values.hours.value, 21);
  assert.equal(record.values.double.value, 42, "formulas computed");
  assert.equal(record.values.total.value, 350, "rollups computed");
  assert.equal(record.byName.Status, "Aktiv");
  assert.deepEqual(record.values.who.value, ["Redakteurin"], "people as names, no ids");
  assert.deepEqual(record.relations.orders.map((r: { title: string }) => r.title), ["Auftrag 1", "Auftrag 2"]);
  assert.match(record.relations.orders[0].url, new RegExp(`#page=${orders}&row=${order1}$`));
  assert.deepEqual(record.values.deal.value, [], "a related record of a database the reader cannot open stays out");
  assert.equal("salary" in record.values, false, "a hidden property is not in the data at all");
  assert.doesNotMatch(Buffer.concat(source.files.map(([, bytes]) => Buffer.from(bytes))).toString("utf8"), /GEHEIM-MARGE|Übernahme Falke|Privat KG/);
  assert.equal(data.database.id, customers);
  assert.ok(!data.database.fields.some((f: { id: string }) => f.id === "salary"));
  // The text as the standard layout sets it, in a file of its own.
  const content = Buffer.from(source.files.find(([path]) => path === record.content)![1]).toString("utf8");
  assert.match(content, /^#import "\/flowplan\.typ": \*\n#"Langjähriger "#strong\[#"Kunde"\]#"\."$/);
  assert.match(data.logo, /^\/assets\/logo\.png$/);
  // The owner sees everything.
  const own = dataOf(await templatePdfSource(owner, { pageId: customers, rowIds: [acme, hidden], templateId: template.id }));
  assert.equal(own.records.length, 2);
  assert.equal(own.records[0].values.salary.text, "GEHEIM-MARGE");
  assert.deepEqual(own.records[0].relations.deal.map((r: { title: string }) => r.title), ["Übernahme Falke"]);
  // A logo the exporter may not read is left out.
  const secret = await save(editor, { databaseId: customers, name: "Geheimlogo", source: RECORDS, logo: logoSecret });
  assert.equal(dataOf(await templatePdfSource(viewer, { pageId: customers, rowId: beta, templateId: secret.id })).logo, null);
  assert.match(dataOf(await templatePdfSource(owner, { pageId: customers, rowId: beta, templateId: secret.id })).logo, /^\/assets\/logo\.png$/);
});

test("a template makes a PDF: loops, conditions and a generated table from the data", async () => {
  const source = `#import "/flowplan.typ": *
#show: flowplan-style
#set page(header: [#logo(height: 8mm) #h(1fr) #data.workspace.name], footer: context align(center, counter(page).display("1 / 1", both: true)))
= Kunden
#records-table(data.records, fields: ("Name", "Status", "Umsatz"))
#for r in data.records [
  #pagebreak()
  = #r.title
  #if value(r, "Status") == "Aktiv" [*Aktiver Kunde*] else [_Ruhend_]
  #properties(r, skip: ("Status",))
  #content(r)
]`;
  const template = await save(owner, { workspaceId: wid, name: "Kundenmappe", source, logo: "" });
  const result = await exportTemplatePdf(viewer, { pageId: customers, rowIds: [acme, beta], templateId: template.id });
  assert.equal(result.bytes.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.equal(result.pages, 3);
  assert.equal(result.name, "Kunden.pdf");
  // A page with a workspace template.
  const doc = await createPage("Protokoll", "document");
  await run("UPDATE documents SET html=? WHERE page_id=?", "<h2>Punkte</h2><p>Erledigt.</p>", doc);
  const page = await exportTemplatePdf(viewer, { pageId: doc, templateId: template.id });
  assert.equal(page.pages, 1);
});

test("the sandbox: no server files, no packages, no plugins – and errors say where", async () => {
  const sources: [string, RegExp][] = [
    [`#read("/etc/passwd")`, /nicht verfügbar|not available/],
    [`#import "@preview/cetz:0.3.0": *`, /Typst-Pakete|Typst packages/],
    [`#plugin("/x.wasm")`, /nicht verfügbar|not available/],
    [`#image("/files/../../etc/hostname")`, /nicht verfügbar|not available|failed/],
  ];
  for (const [source, message] of sources) {
    const error = await previewTemplate(editor, { databaseId: customers, source, logo: "" }).catch((cause) => cause);
    assert.ok(error instanceof TemplateError, source);
    assert.match(error.diagnostics[0].message, message, source);
  }
  // A mistake in line 3, column 4 of the template: its place, not the
  // compiler's (the PDF's title line is not counted).
  const error = await previewTemplate(editor, { databaseId: customers, source: `#import "/flowplan.typ": *\n= Titel\nAb #nichtda und`, logo: "" }).catch((cause) => cause);
  assert.ok(error instanceof TemplateError);
  assert.deepEqual([error.diagnostics[0].line, error.diagnostics[0].column], [3, 5]);
  assert.match(error.message, /^PDF-Vorlage, Zeile 3, Spalte 5: unknown variable: nichtda/);
  assert.match(englishMessage(error.message), /^PDF template, line 3, column 5: unknown variable/);
  // An obvious endless loop is an error of Typst's own.
  const endless = await previewTemplate(editor, { databaseId: customers, source: `#let n = 0\n#while true { n += 1 }`, logo: "" }).catch((cause) => cause);
  assert.ok(endless instanceof TemplateError && /always true/.test(endless.diagnostics[0].message));
  // Time: a long computation ends with the preview's limit, not the server.
  const started = Date.now();
  assert.equal(await status(previewTemplate(editor, { databaseId: customers, source: `#let n = 0\n#for i in range(100000) { for j in range(100000) { n += 1 } }`, logo: "" })), 413);
  assert.ok(Date.now() - started < 60_000);
  // The next preview works again.
  const ok = await previewTemplate(editor, { databaseId: customers, source: RECORDS, logo: "" });
  assert.equal(ok.pages, 3, "sample data: three records");
  assert.ok(PREVIEW_TIMEOUT_MS <= 10_000, "a preview has a short time");
});

test("PDFs one at a time per person; a preview whose request ended is not made", async () => {
  // A slow PDF of the editor's is being made.
  const slow = compileTypst({ main: `#let n = 0\n#for i in range(100000) { for j in range(100000) { n += 1 } }`, files: [] }, { owner: editor.id, timeoutMs: 3000 }).catch((cause: unknown) => cause);
  assert.equal(await status(previewTemplate(editor, { databaseId: customers, source: RECORDS, logo: "" }, { owner: editor.id })), 429);
  // Somebody else's waits for its turn.
  const other = await previewTemplate(owner, { workspaceId: wid, source: RECORDS, logo: "" }, { owner: owner.id });
  assert.equal(other.pages, 3);
  assert.ok((await slow) instanceof TypstLimitError);
  const ended = new AbortController();
  ended.abort();
  const gone = await previewTemplate(editor, { databaseId: customers, source: RECORDS, logo: "" }, { owner: editor.id, signal: ended.signal }).catch((cause: unknown) => cause);
  assert.ok(gone instanceof Error);
  assert.equal(gone.name, "AbortError");
  assert.equal((await previewTemplate(editor, { databaseId: customers, source: RECORDS, logo: "" }, { owner: editor.id })).pages, 3, "free again");
});

test("the preview: sample data from the database's properties, or a real record – for those who may change templates", async () => {
  const sample = await previewTemplate(editor, { databaseId: customers, source: `#import "/flowplan.typ": *\n#records-table(data.records)`, logo: "" });
  assert.equal(sample.pages, 1);
  const real = await previewTemplate(editor, { databaseId: customers, source: RECORDS, logo: "", rowId: acme });
  assert.equal(real.pages, 1);
  assert.equal(await status(previewTemplate(viewer, { databaseId: customers, source: RECORDS, logo: "" })), 403);
  assert.equal(await status(previewTemplate(editor, { workspaceId: wid, source: RECORDS, logo: "" })), 403, "workspace templates: owners");
  assert.equal((await previewTemplate(owner, { workspaceId: wid, source: RECORDS, logo: "" })).pages, 3);
});

test("compiler messages in the person's terms", () => {
  const [line] = templateDiagnostics([{ severity: "error", message: "unknown variable: x", range: "4:2-4:3", path: "/main.typ" }]);
  assert.deepEqual([line.line, line.column, line.inTemplate], [4, 3, true]);
  const [library] = templateDiagnostics([{ severity: "error", message: "oops", range: "1:0-1:1", path: "/flowplan.typ" }]);
  assert.equal(library.line, null);
  for (const message of ["PDF-Vorlage nicht gefunden.", "Diese PDF-Vorlage gehört zu einer anderen Datenbank.", "Höchstens 50 PDF-Vorlagen je Arbeitsbereich.", "PDF-Vorlage: x"])
    assert.notEqual(englishMessage(message), message, message);
});

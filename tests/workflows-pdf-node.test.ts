// "PDF erzeugen" (action.pdf.create, #1207) and POST /api/pdf-files: the
// PDF of "Download PDF" made by a workflow as the person it runs as (their
// read rights decide what goes in, their write rights where it goes), kept
// as a file – in a record's Files property, at the end of a document, or
// only passed on –; the outputs feed the next step; a workflow does not
// loop on its own PDF; the hourly limit fails the step with its reason;
// the editor's check. The API: write tokens only, the same rights, the
// file's id in the answer.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { JsonValue } from "../modules/shared/json-value";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wf-pdf-"));
process.env.APP_URL = "https://flow.example.org";
const { inRequestScope } = await import("./helpers/next-request");
const { run, one, all } = await import("../modules/platform/db");
const { drainWorkflows } = await import("../modules/workflows/queue");
const { stopTypstChild } = await import("../modules/import-export/typst-pdf");
const { createApiToken } = await import("../modules/auth/api-tokens");
const { uploadPath } = await import("../modules/platform/storage");
const pdfFilesRoute = await import("../app/api/pdf-files/handler");
const S = await import("./helpers/workflow-setup");
const { act, owner, editor, viewer, node, chain, edge, workflow, runsOf, stepsOf, outputOf, manual, makeDatabase, cells, fields, wid, space } = S;
after(() => stopTypstChild());

const admin = { ...owner, isAdmin: true };
const dbId = await makeDatabase("Rechnungen", [...fields, { id: "docs", name: "Belege", type: "files" }]);
const lastRun = async (pageId: string) => (await runsOf(pageId)).at(-1)!;
const fileRow = async (fid: string) => await one<{ page_id: string; name: string; mime: string; size: number; created_by: string }>("SELECT page_id,name,mime,size,created_by FROM files WHERE id=?", fid);
const fileId = (url: string) => /\/api\/files\/([0-9a-f-]{36})$/.exec(url)![1];
const docsOf = async (rid: string) => z.array(z.string()).parse((await cells(rid)).docs);
const savedTemplate = z.object({ id: z.string(), version: z.number() });
// updated_at and activated_at are milliseconds: a change in the same one as the activation would not count as later.
async function nextMillisecond() {
  const start = Date.now();
  while (Date.now() === start) await new Promise((resolve) => setImmediate(resolve));
}
const isPdf = (fid: string) => readFileSync(uploadPath(fid)).subarray(0, 5).toString("latin1") === "%PDF-";
async function newPage(title: string, html: string, spaceId = space) {
  const id = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId, title })).id;
  await run("UPDATE documents SET html=?,state=NULL WHERE page_id=?", html, id);
  return id;
}

test("a record's PDF goes into its Files property as the runner; the outputs feed the next step", async () => {
  const t = node("trigger.record.created", { database: dbId, includeForm: true }, "Neu");
  const pdf = node("action.pdf.create", { source: "record", save: "record", field: "docs", fileName: "Rechnung {{TRIGGER.record.title}}" }, "PDF");
  const set = node("logic.set", { values: [{ name: "msg", value: `{{${pdf.id}.file.name}}|{{${pdf.id}.pages}}|{{${pdf.id}.file.link}}`, type: "text" }] }, "Weiter");
  pdf.config.fileName = String(pdf.config.fileName).replace("TRIGGER", t.id);
  const { pageId } = await workflow("Rechnung als PDF", chain(t, pdf, set));
  const row = createdResult(await act({ action: "row.create", pageId: dbId, cells: { title: "Nr. 42", body: "Zwei Stunden Beratung" } }, editor));
  await drainWorkflows();
  const r = await lastRun(pageId);
  assert.equal(r.status, "succeeded", r.error || "");
  const docs = await docsOf(row.id);
  assert.equal(docs.length, 1);
  const fid = fileId(docs[0]);
  const file = (await fileRow(fid))!;
  // Owned by the database, stored as the person the workflow runs as.
  assert.equal(file.page_id, dbId);
  assert.equal(file.created_by, owner.id);
  assert.equal(file.mime, "application/pdf");
  assert.equal(file.name, "Rechnung Nr. 42.pdf");
  assert.ok(isPdf(fid));
  const out = await outputOf(r.id, pdf.id);
  assert.equal(out.file.id, fid);
  assert.equal(out.file.url, `/api/files/${fid}`);
  assert.equal(out.file.link, `https://flow.example.org/api/files/${fid}`);
  assert.ok(out.pages >= 1);
  assert.equal((await outputOf(r.id, set.id)).msg, `Rechnung Nr. 42.pdf|${out.pages}|https://flow.example.org/api/files/${fid}`);
  await act({ action: "workflow.pause", pageId });
});

test("no loop on the own PDF: the file's record change does not start the workflow again; with “own changes” the cascade depth ends it", async () => {
  const t = node("trigger.record.changed", { database: dbId, fields: ["status"] }, "Status");
  const pdf = node("action.pdf.create", { source: "record", save: "record", field: "docs" }, "PDF");
  const { pageId } = await workflow("Bei Statuswechsel", chain(t, pdf));
  const row = createdResult(await act({ action: "row.create", pageId: dbId, cells: { title: "Schleife" } }));
  await drainWorkflows();
  const version = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", row.id))!.version;
  await act({ action: "row.update", pageId: dbId, rowId: row.id, version, cells: { status: "Doing" } });
  await drainWorkflows();
  assert.equal((await runsOf(pageId)).length, 1);
  assert.equal((await docsOf(row.id)).length, 1);
  await act({ action: "workflow.pause", pageId });
  // A workflow on every change of the Files property that triggers on its
  // own changes: stopped by the cascade depth, not endless.
  const loop = node("trigger.record.changed", { database: dbId, fields: ["status", "docs"] }, "Dateien");
  const again = node("action.pdf.create", { source: "record", save: "record", field: "docs" }, "PDF");
  const looping = await workflow("Selbstauslöser", { ...chain(loop, again), settings: { triggerOnOwnChanges: true } });
  const other = createdResult(await act({ action: "row.create", pageId: dbId, cells: { title: "Kaskade" } }));
  await drainWorkflows();
  const v2 = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", other.id))!.version;
  await act({ action: "row.update", pageId: dbId, rowId: other.id, version: v2, cells: { status: "Done" } });
  for (let i = 0; i < 10; i++) await drainWorkflows();
  const runs = await runsOf(looping.pageId);
  await act({ action: "workflow.pause", pageId: looping.pageId });
  // Each run is one level deeper; none beyond the cascade depth (5).
  const depths = (await all<{ depth: number }>("SELECT depth FROM workflow_runs WHERE page_id=?", looping.pageId)).map((r) => r.depth);
  assert.ok(runs.length >= 2, `runs: ${runs.length}`);
  assert.equal(Math.max(...depths), 5);
  assert.ok((await docsOf(other.id)).length <= runs.length);
});

test("it runs as the person who activated it: a page they cannot read fails, nothing is stored", async () => {
  const privateSpace = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Privat", private: true })).id;
  const secret = await newPage("Gehaltsliste", "<p>Geheim</p>", privateSpace);
  const t = node("trigger.manual", { inputs: [{ name: "page", type: "text", required: false }] }, "Start");
  const pdf = node("action.pdf.create", { source: "page", page: `{{${t.id}.inputs.page}}`, save: "workflow" }, "PDF");
  const { pageId } = await workflow("PDF einer Seite", chain(t, pdf), editor);
  const before = (await all("SELECT id FROM files")).length;
  await manual(pageId, { page: secret }, editor);
  await drainWorkflows();
  const r = await lastRun(pageId);
  assert.equal(r.status, "failed");
  assert.ok(["permission", "validation"].includes(String(r.error_kind)), String(r.error_kind));
  assert.equal((await all("SELECT id FROM files")).length, before);
  // A page the editor reads: made, kept as a file of the workflow page only.
  const open = await newPage("Protokoll", "<h2>Punkte</h2><p>Alles gut.</p>");
  await manual(pageId, { page: open }, editor);
  await drainWorkflows();
  const ok = await lastRun(pageId);
  assert.equal(ok.status, "succeeded", ok.error || "");
  const out = await outputOf(ok.id, pdf.id);
  const file = (await fileRow(out.file.id))!;
  assert.equal(file.page_id, pageId);
  assert.equal(file.created_by, editor.id);
  assert.equal(file.name, "Protokoll.pdf");
});

test("a page with sub-pages as a file block at the end of a document; a dry run stores nothing", async () => {
  const parent = await newPage("Handbuch", "<p>Einleitung</p>");
  const child = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, parentId: parent, title: "Kapitel 1" })).id;
  await run("UPDATE documents SET html=?,state=NULL WHERE page_id=?", "<p>Inhalt</p>", child);
  const archive = await newPage("Archiv", "<p>Ablage</p>");
  const t = node("trigger.manual", {}, "Start");
  const pdf = node("action.pdf.create", { source: "page", page: parent, children: true, save: "page", targetPage: archive }, "PDF");
  const { pageId } = await workflow("Handbuch ablegen", chain(t, pdf));
  const files = (await all("SELECT id FROM files")).length;
  const dry = z.object({ runId: z.string() }).parse(await act({ action: "workflow.test", pageId, mode: "dry", data: { kind: "sample" } }));
  await drainWorkflows();
  assert.equal((await outputOf(dry.runId, pdf.id)).wouldCreate.target, archive);
  assert.equal((await all("SELECT id FROM files")).length, files);
  assert.ok(!(await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", archive))!.html.includes("/api/files/"));
  await manual(pageId);
  await drainWorkflows();
  const r = await lastRun(pageId);
  assert.equal(r.status, "succeeded", r.error || "");
  const out = await outputOf(r.id, pdf.id);
  assert.ok(out.pages >= 3, "title page, contents, chapters");
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", archive))!.html;
  assert.match(html, /Ablage/);
  assert.ok(html.includes(`/api/files/${out.file.id}`), html);
  assert.equal((await fileRow(out.file.id))!.page_id, archive);
});

test("records of “Find records” with a PDF template, passed on", async () => {
  const template = savedTemplate.parse(
    await act({
      action: "pdfTemplate.save",
      template: { databaseId: dbId, name: "Liste", source: '#import "/flowplan.typ": *\n#show: flowplan-style\n= Liste\n#for r in data.records [ - #r.title ]' },
    }),
  );
  const t = node("trigger.manual", {}, "Start");
  const find = node("action.record.find", { database: dbId, filter: { kind: "group", join: "and", rules: [] }, limit: 10 }, "Finden");
  const pdf = node("action.pdf.create", { source: "records", records: `{{${find.id}.records}}`, template: template.id, save: "workflow" }, "PDF");
  const { pageId } = await workflow("Liste als PDF", chain(t, find, pdf));
  await manual(pageId);
  await drainWorkflows();
  const r = await lastRun(pageId);
  assert.equal(r.status, "succeeded", r.error || "");
  const out = await outputOf(r.id, pdf.id);
  assert.ok(isPdf(out.file.id));
  assert.equal((await fileRow(out.file.id))!.page_id, pageId);
});

test("a template someone else changed after the activation is not compiled over the runner's data until it is activated again", async () => {
  const template = savedTemplate.parse(
    await act({
      action: "pdfTemplate.save",
      template: { databaseId: dbId, name: "Nur Titel", source: '#import "/flowplan.typ": *\n#for r in data.records [ = #r.title ]' },
    }),
  );
  const t = node("trigger.manual", {}, "Start");
  const find = node("action.record.find", { database: dbId, filter: { kind: "group", join: "and", rules: [] }, limit: 10 }, "Finden");
  const pdf = node("action.pdf.create", { source: "records", records: `{{${find.id}.records}}`, template: template.id, save: "workflow" }, "PDF");
  const { pageId } = await workflow("Vorlage nach Aktivierung", chain(t, find, pdf));
  await manual(pageId);
  await drainWorkflows();
  assert.equal((await lastRun(pageId)).status, "succeeded", (await lastRun(pageId)).error || "");
  // A database editor changes the template the owner activated.
  await nextMillisecond();
  const changed = savedTemplate.parse(
    await act(
      {
        action: "pdfTemplate.save",
        template: { id: template.id, version: template.version, databaseId: dbId, name: "Nur Titel", source: '#import "/flowplan.typ": *\n#for r in data.records [ = #r.title (geändert) ]' },
      },
      editor,
    ),
  );
  const files = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM files WHERE page_id=?", pageId))!.n);
  await manual(pageId);
  await drainWorkflows();
  const refused = await lastRun(pageId);
  assert.equal(refused.status, "failed");
  assert.equal(refused.error_kind ?? (await stepsOf(refused.id)).find((s) => s.node_id === pdf.id)?.error_kind, "permission");
  assert.match(refused.error || (await stepsOf(refused.id)).find((s) => s.node_id === pdf.id)?.error || "", /neu aktivieren/);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM files WHERE page_id=?", pageId))!.n), files);
  // The runner's own change needs no new activation; after the editor's, activating again approves it.
  await nextMillisecond();
  await act({ action: "workflow.activate", pageId });
  await manual(pageId);
  await drainWorkflows();
  assert.equal((await lastRun(pageId)).status, "succeeded", (await lastRun(pageId)).error || "");
  await nextMillisecond();
  await act({
    action: "pdfTemplate.save",
    template: { id: template.id, version: changed.version, databaseId: dbId, name: "Nur Titel", source: '#import "/flowplan.typ": *\n#for r in data.records [ = #r.title (Besitzer) ]' },
  });
  await manual(pageId);
  await drainWorkflows();
  assert.equal((await lastRun(pageId)).status, "succeeded", (await lastRun(pageId)).error || "");
  await act({ action: "workflow.pause", pageId });
});

test("the editor's check: a source, a Files property, a template of this database, a view", async () => {
  const t = node("trigger.manual", {}, "Start");
  const bad = [
    node("action.pdf.create", { source: "record", save: "record" }, "Ohne Auslöser"),
    node("action.pdf.create", { source: "page", page: "", save: "workflow" }, "Ohne Seite"),
    node("action.pdf.create", { source: "view", database: dbId, view: "nope", save: "workflow" }, "Falsche Ansicht"),
    node("action.pdf.create", { source: "page", page: "{{x}}", save: "record" }, "Seite in Eigenschaft"),
    node("action.pdf.create", { source: "view", database: dbId, view: "", template: "00000000-0000-4000-8000-000000000000", save: "workflow" }, "Vorlage"),
  ];
  const graph = { nodes: [t, ...bad], edges: bad.map((n) => edge(t, n)) };
  const { issues } = await workflow("Prüfung", graph, owner, false);
  const codes = (nodeId: string) => issues.filter((i) => i.nodeId === nodeId).map((i) => i.code);
  assert.ok(codes(bad[0].id).includes("no_record_trigger"));
  assert.ok(codes(bad[1].id).includes("no_pdf_source"));
  assert.ok(codes(bad[2].id).includes("unknown_view"));
  assert.ok(codes(bad[3].id).includes("pdf_save_record"));
  assert.ok(codes(bad[4].id).includes("unknown_template") && codes(bad[4].id).includes("no_pdf_view"));
});

test("POST /api/pdf-files: a write token stores the PDF in a record's Files property; read tokens and missing rights are refused", async () => {
  const row = createdResult(await act({ action: "row.create", pageId: dbId, cells: { title: "API" } }));
  const answer = z.looseObject({ file: z.object({ id: z.string(), url: z.string(), name: z.string(), size: z.number(), pages: z.number() }).optional(), fieldId: z.string().nullish() });
  const call = async (token: string, body: JsonValue) => {
    const req = new Request("http://localhost/api/pdf-files", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    const res = (await inRequestScope(req, () => pdfFilesRoute.POST(req))).value;
    return { status: res.status, body: answer.parse(await res.json()) };
  };
  const body = { pageId: dbId, rowId: row.id, saveTo: { pageId: dbId, rowId: row.id, fieldId: "docs" } };
  const read = (await createApiToken(owner, { name: "Lesen", scope: "read" })).token;
  assert.equal((await call(read, body)).status, 403);
  const viewerToken = (await createApiToken(viewer, { name: "Zuschauer", scope: "write" })).token;
  assert.equal((await call(viewerToken, body)).status, 403);
  const write = (await createApiToken(owner, { name: "Skript", scope: "write" })).token;
  const ok = await call(write, { ...body, fileName: "Beleg" });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const file = ok.body.file;
  assert.ok(file, JSON.stringify(ok.body));
  assert.equal(file.name, "Beleg.pdf");
  assert.ok(file.pages >= 1);
  assert.deepEqual((await cells(row.id)).docs, [file.url]);
  assert.equal(ok.body.fieldId, "docs");
  // A document: the file block at its end.
  const page = await newPage("Ablage API", "<p>x</p>");
  const doc = await call(write, { pageId: page, saveTo: { pageId: page } });
  assert.equal(doc.status, 201, JSON.stringify(doc.body));
  assert.ok(doc.body.file, JSON.stringify(doc.body));
  assert.ok((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page))!.html.includes(doc.body.file.url));
});

test("the hourly limit fails the step with its reason and stores nothing; 0 switches the step off", async () => {
  await act({ action: "admin.workflowLimits", limits: { pdfsPerHour: 1 } }, admin);
  try {
    const t = node("trigger.manual", {}, "Start");
    const pdf = node("action.pdf.create", { source: "view", database: dbId, view: (await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", dbId))!.views.match(/"id":"([^"]+)"/)![1], save: "workflow" }, "PDF");
    const { pageId } = await workflow("Zu viele", chain(t, pdf));
    const before = (await all("SELECT id FROM files")).length;
    await manual(pageId);
    await drainWorkflows();
    const r = await lastRun(pageId);
    assert.equal(r.status, "failed");
    assert.equal(r.error_kind, "limit");
    assert.match(r.error || "", /Höchstens 1 PDFs je Arbeitsbereich und Stunde/);
    assert.equal((await all("SELECT id FROM files")).length, before);
    const steps = await stepsOf(r.id);
    assert.equal(steps.at(-1)!.error_kind, "limit");
    await act({ action: "admin.workflowLimits", limits: { pdfsPerHour: 0 } }, admin);
    const off = await workflow("Aus", chain(node("trigger.manual", {}, "Start"), node("action.pdf.create", { source: "page", page: "{{x}}", save: "workflow" }, "PDF")), owner, false);
    assert.ok(off.issues.some((i) => i.code === "pdf_off"));
  } finally {
    await act({ action: "admin.workflowLimits", limits: { pdfsPerHour: null } }, admin);
  }
});

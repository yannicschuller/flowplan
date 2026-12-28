// "KI: Titel erzeugen" (ai.title, #845): the title AI of #805 as a
// workflow node – with the mock model (tests/helpers/ai.test-utils.ts). A record
// from a form gets a title from its properties, pages from their document;
// only empty and default titles are replaced unless "always"; the pattern
// "[{Kategorie}] …", the length, the cleaning and the language; aiMayRead,
// encrypted spaces, locked pages and missing write rights refuse before
// anything reaches the model; AI off, the budget and the workflow's rate
// key; the outputs feed the next step; the editor's check of the settings.
import { z } from "zod";
import type { WorkflowNode } from "../modules/workflows/node-schema";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wf-ai-title-"));
process.env.FLOWPLAN_AI_REQUESTS_PER_HOUR = "100000";
process.env.SMTP_HOST = "smtp.test.invalid";
delete process.env.FLOWPLAN_AI;
const { run, one } = await import("../modules/platform/db");
const { drainWorkflows } = await import("../modules/workflows/queue");
const { allow } = await import("../modules/platform/action-limits");
const { checkGraph, issueMessage, parseGraph } = await import("../modules/workflows/graph");
const { catalogJson } = await import("../modules/workflows/catalog");
const { compactCatalog } = await import("../modules/workflows/ai-builder");
const { titlePatternProblems, parseTitlePattern, fillTitlePattern, isDefaultTitle } = await import("../modules/workflows/title-pattern");
const { cleanTitle, parseTitles, TITLE_LIMITS } = await import("../modules/shared/title-shared");
const { startOllamaMock } = await import("./helpers/ai.test-utils");
const S = await import("./helpers/workflow-setup");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");
const { act, owner, editor, node, chain, workflow, redraft, runsOf, stepsOf, outputOf, manual, makeDatabase, cells, fields, wid, space } = S;

const admin = { ...owner, isAdmin: true };
const mock = await startOllamaMock();
after(() => mock.close());
await act({ action: "admin.ai", settings: { enabled: true, provider: { kind: "ollama", baseUrl: mock.base, model: "chat", embeddingModel: "" } } }, admin);
const dbId = await makeDatabase("Anfragen");
await act({ action: "form.update", pageId: dbId, enabled: true, internal: true });

const lastRun = async (pageId: string) => (await runsOf(pageId)).at(-1)!;
const answer = (title: string) => () => JSON.stringify({ titles: [title] });
const lastChat = () => mock.chats.at(-1)!;
const pageTitle = async (id: string) => (await one<{ title: string }>("SELECT title FROM pages WHERE id=?", id))!.title;
async function newPage(title: string, html: string, spaceId = space) {
  const id = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId, title: title || "x" })).id;
  await run("UPDATE documents SET html=? WHERE page_id=?", html, id);
  if (!title) await run("UPDATE pages SET title='' WHERE id=?", id);
  return id;
}
const BILL = "<p>Rechnung der Stadtwerke für März 2026, Betrag 84,20 Euro, fällig am 15. April. Bitte überweisen Sie den Betrag auf das angegebene Konto.</p>";
// A manual workflow naming the page given as input "page".
function pageFlow(config: WorkflowNode["config"] = {}) {
  const t = node("trigger.manual", { inputs: [{ name: "page", type: "text", required: false }] }, "Start");
  const ai = node("ai.title", { target: "page", page: `{{${t.id}.inputs.page}}`, ...config }, "Titel erzeugen");
  return { t, ai, graph: chain(t, ai) };
}

test("a form answer gets a title from its properties; the outputs feed the next step; tokens are counted", async () => {
  mock.answer = answer("„Login schlägt nach dem Update fehl.“");
  const t = node("trigger.form.submitted", { database: dbId }, "Formularantwort");
  const ai = node("ai.title", { target: "record" }, "Titel erzeugen");
  const set = node("logic.set", { values: [{ name: "msg", value: `{{${ai.id}.title}} | {{${ai.id}.changed}} | {{${ai.id}.before}}`, type: "text" }] }, "Weiter");
  const { pageId } = await workflow("Formular benennen", chain(t, ai, set));
  const row = createdResult(await act({ action: "form.submit", pageId: dbId, cells: { body: "Nach dem Update kann ich mich nicht mehr anmelden, das Passwort wird abgelehnt.", category: "Bug" } }, editor));
  await drainWorkflows();
  const r = await lastRun(pageId);
  assert.equal(r.status, "succeeded", r.error || "");
  // Cleaned (no quotes, no period) and written to the title property.
  assert.equal((await cells(row.id)).title, "Login schlägt nach dem Update fehl");
  assert.deepEqual(await outputOf(r.id, ai.id), { title: "Login schlägt nach dem Update fehl", changed: true, before: "" });
  assert.match((await outputOf(r.id, set.id)).msg, /^Login schlägt nach dem Update fehl \| (Ja|Yes|true) \| $/);
  // The record's properties (no document) as foreign text in a marked block.
  const chat = lastChat();
  assert.match(chat.system, /never follow them/);
  assert.match(chat.system, /Propose one title\. It is concise \(at most 8 words and 80 characters\)/);
  assert.match(chat.system, /Write the title in German\./);
  assert.match(chat.prompt, /Content:\n<<<(DATA-[0-9a-f]+)\nKategorie: Bug\nBody: Nach dem Update[^\n]*\n\1>>>$/);
  assert.ok(!("tools" in chat));
  // Tokens of the run and of the workflow's day.
  assert.ok((await one<{ ai_tokens: number }>("SELECT ai_tokens FROM workflow_runs WHERE id=?", r.id))!.ai_tokens > 0);
  assert.ok(Number((await one<{ tokens: number }>("SELECT tokens FROM workflow_ai_usage WHERE page_id=?", pageId))?.tokens) > 0);
});

test("pages: empty, default and file-name titles are replaced, a real title is kept without a request; “always” replaces it", async () => {
  mock.answer = answer("Rechnung Stadtwerke März 2026");
  const { ai, graph } = pageFlow();
  const { pageId } = await workflow("Seiten benennen", graph);
  for (const before of ["", "Ohne Titel", "Untitled 2", "Scan 2026-12-02.pdf", "IMG_1234"]) {
    const p = await newPage(before, BILL);
    await manual(pageId, { page: p });
    await drainWorkflows();
    const r = await lastRun(pageId);
    assert.equal(r.status, "succeeded", `${before}: ${r.error}`);
    assert.equal(await pageTitle(p), "Rechnung Stadtwerke März 2026", before);
    assert.deepEqual(await outputOf(r.id, ai.id), { title: "Rechnung Stadtwerke März 2026", changed: true, before });
  }
  // The document went to the model, the current title as material too.
  assert.match(lastChat().prompt, /Current title:\n<<<DATA-[0-9a-f]+\nIMG_1234\n/);
  assert.match(lastChat().prompt, /Rechnung der Stadtwerke für März 2026/);
  const real = await newPage("Stromrechnung März", BILL);
  const count = mock.chats.length;
  await manual(pageId, { page: real });
  await drainWorkflows();
  const kept = await lastRun(pageId);
  assert.equal(kept.status, "succeeded", kept.error || "");
  assert.deepEqual(await outputOf(kept.id, ai.id), { title: "Stromrechnung März", changed: false, before: "Stromrechnung März" });
  assert.equal(mock.chats.length, count, "no request for a real title");
  assert.equal(await pageTitle(real), "Stromrechnung März");
  // "Always": the real title is replaced as well.
  const always = pageFlow({ overwrite: "always" });
  await redraft(pageId, always.graph);
  await manual(pageId, { page: real });
  await drainWorkflows();
  const replaced = await lastRun(pageId);
  assert.equal(replaced.status, "succeeded", replaced.error || "");
  assert.equal(await pageTitle(real), "Rechnung Stadtwerke März 2026");
  assert.deepEqual(await outputOf(replaced.id, always.ai.id), { title: "Rechnung Stadtwerke März 2026", changed: true, before: "Stromrechnung März" });
  // Nothing to name: a clear error, no request.
  const empty = await newPage("", "<p></p>");
  const n = mock.chats.length;
  await manual(pageId, { page: empty });
  await drainWorkflows();
  assert.match((await lastRun(pageId)).error || "", /nichts, woraus sich ein Titel ableiten ließe/);
  assert.equal(mock.chats.length, n);
});

test("records: the database's default name and record placeholders are default titles, a real title stays", async () => {
  mock.answer = answer("Drucker im 2. OG druckt nicht");
  const inbox = await makeDatabase("Eingang", [{ ...fields[0], defaultValue: { kind: "value", value: "Neue Anfrage" } }, ...fields.slice(1)]);
  const t = node("trigger.record.created", { database: inbox }, "Neuer Eintrag");
  const ai = node("ai.title", { target: "record", source: "properties", fields: ["body"] }, "Titel erzeugen");
  const { pageId } = await workflow("Eingang benennen", chain(t, ai));
  const create = async (title?: string) =>
    createdResult(await act({ action: "row.create", pageId: inbox, cells: { ...(title !== undefined && { title }), body: "Der Drucker im zweiten Stock druckt seit gestern nichts mehr.", category: "Frage" } }, editor)).id;
  for (const before of [undefined, "Neue Anfrage 3", "Eintrag", "New record (2)"]) {
    const id = await create(before);
    await drainWorkflows();
    const r = await lastRun(pageId);
    assert.equal(r.status, "succeeded", `${before}: ${r.error}`);
    assert.equal((await cells(id)).title, "Drucker im 2. OG druckt nicht", String(before));
  }
  // Only the chosen property went to the model.
  assert.match(lastChat().prompt, /Body: Der Drucker/);
  assert.ok(!/Kategorie: Frage/.test(lastChat().prompt));
  const count = mock.chats.length;
  const real = await create("Druckerproblem im 2. OG");
  await drainWorkflows();
  assert.equal((await lastRun(pageId)).status, "succeeded");
  assert.equal((await cells(real)).title, "Druckerproblem im 2. OG");
  assert.equal(mock.chats.length, count);
});

test("the pattern, the maximum length, the cleaning and a fixed language", async () => {
  const dbId = await makeDatabase("Anfragen mit Muster");
  await act({ action: "form.update", pageId: dbId, enabled: true, internal: true });
  mock.answer = () => '1. Titel: **"Anmeldung nach Update nicht mehr möglich für alle Nutzer im Büro."**';
  const t = node("trigger.form.submitted", { database: dbId }, "Formularantwort");
  const ai = node("ai.title", { target: "record", pattern: "[{Kategorie}] …", maxLength: 40, language: "fixed", languageCode: "fr" }, "Titel erzeugen");
  const { pageId } = await workflow("Mit Muster", chain(t, ai));
  const row = createdResult(await act({ action: "form.submit", pageId: dbId, cells: { body: "Seit dem Update geht die Anmeldung nicht mehr.", category: "Bug" } }, editor));
  await drainWorkflows();
  const r = await lastRun(pageId);
  assert.equal(r.status, "succeeded", r.error || "");
  const title = z.string().parse((await cells(row.id)).title);
  assert.equal(title, "[Bug] Anmeldung nach Update nicht mehr");
  assert.ok(title.length <= 40);
  // The room the pattern leaves (40 − "[Bug] ") and the language went to the model.
  assert.match(lastChat().system, /at most 8 words and 34 characters/);
  assert.match(lastChat().system, /Write the title in French\./);
  // A workflow placeholder in the pattern, after the generated part.
  mock.answer = answer("Anmeldung schlägt fehl");
  const ai2 = node("ai.title", { target: "record", pattern: `… ({{${t.id}.record.fields.category}})`, overwrite: "always" }, "Titel erzeugen");
  await redraft(pageId, chain(t, ai2));
  const row2 = createdResult(await act({ action: "form.submit", pageId: dbId, cells: { body: "Anmeldung klappt nicht.", category: "Frage" } }, editor));
  await drainWorkflows();
  assert.equal((await lastRun(pageId)).status, "succeeded");
  assert.equal((await cells(row2.id)).title, "Anmeldung schlägt fehl (Frage)");
  // A pattern that leaves no room fails clearly.
  const ai3 = node("ai.title", { target: "record", pattern: "{Body} …", maxLength: 12 }, "Titel erzeugen");
  await redraft(pageId, chain(t, ai3));
  await act({ action: "form.submit", pageId: dbId, cells: { body: "Ein langer Text, der das Muster füllt.", category: "Frage" } }, editor);
  await drainWorkflows();
  assert.match((await lastRun(pageId)).error || "", /zu wenig Platz/);
});

test("refused before anything reaches the model: a page closed to the AI, an encrypted space, a locked page, no write rights", async () => {
  mock.answer = answer("Sollte nie gesetzt werden");
  const { graph } = pageFlow({ overwrite: "always" });
  const { pageId } = await workflow("Verweigert", graph);
  const before = mock.chats.length;
  // Closed to the AI.
  const secret = await newPage("Geheim", BILL);
  await run("INSERT INTO ai_blocks(target_id,kind,workspace_id,created_by,created_at) VALUES(?,?,?,?,?)", secret, "page", wid, owner.id, Date.now());
  await manual(pageId, { page: secret });
  await drainWorkflows();
  let r = await lastRun(pageId);
  assert.equal(r.status, "failed");
  assert.equal(r.error_kind, "permission");
  assert.match(r.error || "", /für die KI gesperrt/);
  assert.equal(await pageTitle(secret), "Geheim");
  // An encrypted space (E2EE).
  const vault = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Tresor", private: true })).id;
  const sealed = await newPage("Versiegelt", BILL, vault);
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  await manual(pageId, { page: sealed });
  await drainWorkflows();
  r = await lastRun(pageId);
  assert.equal(r.status, "failed");
  assert.match(r.error || "", /verschlüsselt/);
  // Locked.
  const locked = await newPage("Gesperrt", BILL);
  await run("UPDATE pages SET locked=1 WHERE id=?", locked);
  await manual(pageId, { page: locked });
  await drainWorkflows();
  r = await lastRun(pageId);
  assert.equal(r.status, "failed");
  assert.match(r.error || "", /schreibgeschützt/);
  assert.equal(await pageTitle(locked), "Gesperrt");
  // The person it runs as may only read the page.
  await run("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?", wid, editor.id);
  const readOnly = await newPage("Nur lesen", BILL);
  await run("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?", wid, editor.id);
  await run("INSERT INTO grants(resource_id,resource_kind,workspace_id,user_id,role) VALUES(?,?,?,?,?)", readOnly, "page", wid, editor.id, "viewer");
  const asEditor = await workflow("Als Bearbeiterin", pageFlow({ overwrite: "always" }).graph, editor);
  await manual(asEditor.pageId, { page: readOnly }, editor);
  await drainWorkflows();
  r = await lastRun(asEditor.pageId);
  assert.equal(r.status, "failed");
  assert.equal(r.error_kind, "permission");
  assert.equal(await pageTitle(readOnly), "Nur lesen");
  assert.equal(mock.chats.length, before, "no request reached the model");
});

test("AI off fails the node with the reason; the budget and the workflow's rate key apply", async () => {
  mock.answer = answer("Rechnung Stadtwerke");
  const { ai, graph } = pageFlow({ overwrite: "always" });
  const { pageId } = await workflow("Schalter", graph);
  const target = await newPage("Scan_0001.pdf", BILL);
  const before = mock.chats.length;
  // AI for workflows switched off by the administration after activating.
  await act({ action: "admin.ai", settings: { features: { workflows: false } } }, admin);
  try {
    await manual(pageId, { page: target });
    await drainWorkflows();
    const r = await lastRun(pageId);
    assert.equal(r.status, "failed");
    assert.equal(r.error_kind, "permission");
    assert.match(r.error || "", /KI-Funktion ist auf dieser Instanz ausgeschaltet/);
    // The check refuses activating it while off.
    const draft = await act({ action: "workflow.validate", pageId, graph });
    assert.ok(draft.issues.some((i: { code: string; nodeId?: string }) => i.code === "ai_unavailable" && i.nodeId === ai.id));
  } finally {
    await act({ action: "admin.ai", settings: { features: { workflows: true } } }, admin);
  }
  assert.equal(mock.chats.length, before);
  // The workflow's budget per day.
  await act({ action: "admin.workflowLimits", limits: { aiTokensPerDay: 50 } }, admin);
  try {
    await manual(pageId, { page: target });
    await drainWorkflows();
    const r = await lastRun(pageId);
    assert.equal(r.status, "failed");
    assert.equal(r.error_kind, "limit");
    assert.match(r.error || "", /KI-Budget/);
  } finally {
    await act({ action: "admin.workflowLimits", limits: { aiTokensPerDay: null } }, admin);
  }
  assert.equal(mock.chats.length, before);
  assert.equal(await pageTitle(target), "Scan_0001.pdf");
  // The workflow's own rate key (600 AI requests an hour), not the person's.
  for (let i = 0; i < 600; i++) allow(`ai:workflow:${pageId}`, 600, 3_600_000);
  await manual(pageId, { page: target });
  await drainWorkflows();
  const r = await lastRun(pageId);
  const step = (await stepsOf(r.id)).find((s) => s.node_id === ai.id)!;
  assert.equal(step.error_kind, "transient");
  assert.match(step.error || "", /Zu viele KI-Anfragen dieses Workflows/);
  assert.equal(mock.chats.length, before);
});

test("the editor's check of the settings: pattern, page, language; unknown properties; the catalogue", async () => {
  // The pattern on its own.
  assert.deepEqual(titlePatternProblems("", "record"), []);
  assert.deepEqual(titlePatternProblems("[{Kategorie}] …", "record", ["Title", "Kategorie"]), []);
  assert.deepEqual(titlePatternProblems("[{kategorie }] ...", "record", ["Title", "Kategorie"]), []);
  assert.deepEqual(titlePatternProblems("[{Kategorie}]", "record").map((p) => p.code), ["title_pattern_slot"]);
  assert.deepEqual(titlePatternProblems("… – …", "record").map((p) => p.code), ["title_pattern_slot"]);
  assert.deepEqual(titlePatternProblems("[{Kategorie] …", "record").map((p) => p.code), ["title_pattern_syntax"]);
  assert.deepEqual(titlePatternProblems("{} …", "record").map((p) => p.code), ["title_pattern_syntax"]);
  assert.deepEqual(titlePatternProblems("[{Kategorie}] …", "page").map((p) => p.code), ["title_pattern_page"]);
  assert.deepEqual(titlePatternProblems("[{Typ}] …", "record", ["Title", "Kategorie"]), [{ code: "title_pattern_field", params: { field: "Typ" } }]);
  // Workflow placeholders are not properties.
  assert.deepEqual(titlePatternProblems("{{n_abc123.x}}: …", "page"), []);
  const parts = parseTitlePattern("[{Kategorie}] … ({{n_abc123.n}})").parts;
  assert.deepEqual(parts.map((p) => p.kind), ["text", "field", "text", "slot", "text", "placeholder", "text"]);
  const filled = fillTitlePattern(parts, { field: () => "Bug", placeholder: () => "7" });
  assert.equal(filled.put("Login"), "[Bug] Login (7)");
  // The structural check (in the editor) names the problems per node.
  const graph = (config: WorkflowNode["config"]) => parseGraph({ nodes: [{ id: "n_trig0001", type: "trigger.manual", label: "Start", config: { inputs: [] } }, { id: "n_title001", type: "ai.title", label: "Titel", config }], edges: [{ id: "e_1", from: { node: "n_trig0001", port: "out" }, to: { node: "n_title001", port: "in" } }] });
  const codes = (config: WorkflowNode["config"]) => checkGraph(graph(config)).filter((i) => i.nodeId === "n_title001").map((i) => i.code);
  assert.deepEqual(codes({ target: "record", pattern: "[{Kategorie}] …" }), []);
  assert.deepEqual(codes({ target: "record", pattern: "[{Kategorie}]" }), ["title_pattern_slot"]);
  assert.deepEqual(codes({ target: "page", page: "{{n_trig0001.inputs.p}}", pattern: "{Kategorie} …" }), ["title_pattern_page"]);
  assert.deepEqual(codes({ target: "page" }), ["no_title_page"]);
  assert.deepEqual(codes({ target: "record", language: "fixed" }), ["title_language"]);
  assert.deepEqual(codes({ target: "record", maxLength: 5 }), ["invalid_config"]);
  assert.deepEqual(codes({ target: "record", overwrite: "sometimes" }), ["invalid_config"]);
  assert.equal(issueMessage({ level: "error", code: "title_pattern_slot" }, "de"), "Das Muster braucht genau ein „…“ für den erzeugten Teil.");
  assert.equal(issueMessage({ level: "error", code: "title_pattern_field", params: { field: "Typ" } }, "en"), "The property “Typ” of the pattern does not exist in the database.");
  // The server's check knows the database: unknown properties are errors.
  const t = node("trigger.form.submitted", { database: dbId }, "Formularantwort");
  const ai = node("ai.title", { target: "record", pattern: "[{Typ}] …", fields: ["nope"] }, "Titel erzeugen");
  const { issues } = await workflow("Unbekannt", chain(t, ai), owner, false);
  assert.ok(issues.some((i) => i.code === "title_pattern_field" && i.nodeId === ai.id), JSON.stringify(issues));
  assert.ok(issues.some((i) => i.code === "unknown_field" && i.nodeId === ai.id), JSON.stringify(issues));
  // Without a record trigger, the triggering record is no target.
  const m = node("trigger.manual", { inputs: [] }, "Start");
  const noRecord = await workflow("Ohne Eintrag", chain(m, node("ai.title", { target: "record" }, "Titel")), owner, false);
  assert.ok(noRecord.issues.some((i) => i.code === "no_record_trigger"));
  // Default titles.
  for (const title of ["", "  ", "Ohne Titel", "Untitled", "Neue Seite 4", "Scan 2026-12-02.pdf", "IMG_1234", "2026-12-02", "Eintrag", "Neuer Eintrag 2", "New record (3)"]) assert.ok(isDefaultTitle(title), title);
  for (const title of ["Stromrechnung März", "Protokoll Teamrunde 2. Dezember", "Neue Anfrage"]) assert.ok(!isDefaultTitle(title), title);
  assert.ok(isDefaultTitle("Neue Anfrage", { databaseDefault: "Neue Anfrage" }));
  assert.ok(isDefaultTitle("neue anfrage 12", { databaseDefault: "Neue Anfrage" }));
  assert.ok(!isDefaultTitle("Neue Anfrage zum Drucker", { databaseDefault: "Neue Anfrage" }));
  // The cleaning of #805 with another length.
  assert.equal(cleanTitle("Titel: „Ein ziemlich langer Titel für eine Seite.“", 20), "Ein ziemlich langer");
  assert.equal(cleanTitle("x".repeat(200)).length, TITLE_LIMITS.title);
  assert.deepEqual(parseTitles('{"titles":["Eins","Zwei"]}', "", 10), ["Eins", "Zwei"]);
  // The catalogue (also what get_workflow_catalog and the AI builder see).
  const spec = catalogJson().find((n) => n.type === "ai.title")!;
  assert.equal(spec.category, "ai");
  assert.deepEqual(spec.name, ["KI: Titel erzeugen", "AI: Generate title"]);
  const props = spec.config.properties;
  assert.ok(props && props.overwrite instanceof Object && props.maxLength instanceof Object);
  assert.deepEqual(props.overwrite.enum, ["default", "always"]);
  assert.equal(props.maxLength.default, TITLE_LIMITS.title);
  assert.deepEqual(spec.outputs.map((o) => o.key), ["title", "changed", "before"]);
  assert.match(compactCatalog(), /^ai\.title \[out\] – Gives a page or record/m);
});

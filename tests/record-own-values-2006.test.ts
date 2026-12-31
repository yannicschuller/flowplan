// A record's own properties in its text (#2006): "{{Name}}" typed becomes the
// live value (lib/record-value-input.ts), a record template keeps "this
// record" and every record made from it gets its own, copies follow
// (lib/record-value-node.ts moveRecordValues).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import * as Y from "yjs";
import type { Field, Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-own-values-"));
process.env.APP_URL = "https://flowplan.example.test";
const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser", "KeyboardEvent"])
  if (!(key in g)) g[key] = key === "window" ? win : (win as unknown as Record<string, unknown>)[key];
if (!("requestAnimationFrame" in g)) g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
after(async () => {
  await win.happyDOM.close();
});
const { run, one, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { identityFromToken } = await import("../lib/auth");
const { command, bootstrap, database } = await import("../lib/api");
const { htmlState, stateHtml } = await import("../lib/document-server");
const { recordValueHtml, recordValuesIn, suitableProperty, TEMPLATE_RECORD } = await import("../lib/record-value-node");
const { recordValues } = await import("../lib/record-values-server");
const { typedProperty } = await import("../lib/record-value-input");
const { replaceRowDocument } = await import("../lib/row-documents");
const { textBacklinks } = await import("../lib/text-backlinks");
const { ownProperties, mentionOrder } = await import("../lib/mention-people");

// ---- Typing ----

const PAGE = "1b7c6a4e-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
  ROW = "2b7c6a4e-1d2f-4a3b-9c8d-7e6f5a4b3c2d";
const FIELDS: Pick<Field, "id" | "name" | "type">[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "town", name: "Main Settlement", type: "text" },
  { id: "x", name: "x", type: "text" },
  { id: "files", name: "Dateien", type: "files" },
];
const own = (field: string) => recordValueHtml({ pageId: PAGE, rowId: ROW, fieldId: field });

async function editorOf(html: string, options: { draft?: boolean; suggesting?: boolean; doc?: Y.Doc } = {}) {
  const { Editor } = await import("@tiptap/core");
  const Collaboration = (await import("@tiptap/extension-collaboration")).default;
  const { documentExtensions } = await import("../lib/document-schema");
  const { MathDollars } = await import("../lib/math-input");
  const { BlockIds } = await import("../lib/block-ids-plugin");
  const { SuggestChanges } = await import("../lib/suggestions");
  const { RecordValueInput } = await import("../lib/record-value-input");
  const { Selection } = await import("@tiptap/pm/state");
  const { yUndoPluginKey } = await import("@tiptap/y-tiptap");
  const doc = options.doc ?? new Y.Doc();
  if (!options.doc) Y.applyUpdate(doc, htmlState(html));
  const element = win.document.createElement("div");
  win.document.body.appendChild(element);
  const record = options.draft ? null : { pageId: PAGE, rowId: ROW, fields: FIELDS.filter(suitableProperty) };
  const editor = new Editor({
    element: element as unknown as HTMLElement,
    extensions: [
      ...documentExtensions,
      BlockIds,
      MathDollars,
      SuggestChanges.configure({ enabled: () => !!options.suggesting, user: () => ({ id: "u", name: "U" }) }),
      RecordValueInput.configure({ record: () => record }),
      Collaboration.configure({ document: doc }),
    ],
  });
  editor.view.dispatch(editor.state.tr.setSelection(Selection.atEnd(editor.state.doc)));
  const input = (text: string) => {
    const { view } = editor,
      { from, to } = view.state.selection;
    if (!view.someProp("handleTextInput", (f) => f(view, from, to, text, () => view.state.tr.insertText(text, from, to)))) view.dispatch(view.state.tr.insertText(text, from, to));
  };
  const type = (text: string) => [...text].forEach(input);
  const undo = yUndoPluginKey.getState(editor.state)!.undoManager;
  const text = () => {
    const out: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.isText) out.push(node.text!);
      else if (node.type.name === "recordValue") out.push(`[${node.attrs.field}]`);
    });
    return out.join("");
  };
  return { editor, doc, type, input, undo, text };
}

test("the name that was just closed, by whatever case and spaces", () => {
  const found = (text: string) => typedProperty(text, FIELDS);
  assert.deepEqual(found("in {{ main  settlement }}"), { length: 22, fieldId: "town" });
  for (const text of ["{{Main Settlement}", "{{Main}}", "{Name}}", "{{Name}} ", "{{Na{me}}", "{{}}", "{{Today}}", "{{field:town}}", "{{Name}}}"]) assert.equal(found(text), null, text);
});

test("typed {{Name}} becomes the live value; undo gives the typed text back and it stays", async () => {
  const e = await editorOf("<p></p>");
  e.type("Von {{main settlement}} aus");
  assert.equal(e.text(), "Von [town] aus");
  const stored = stateHtml(e.doc);
  assert.ok(stored.includes(own("town")), stored);
  e.undo.undo();
  assert.equal(e.text(), "Von [town]");
  e.undo.undo();
  assert.equal(e.text(), "Von {{main settlement}}");
  e.type(" ja");
  assert.equal(e.text(), "Von {{main settlement}} ja");
  e.undo.undo();
  e.editor.destroy();
  // Redo brings the value back.
  const again = await editorOf("<p></p>");
  again.type("{{Name}}");
  again.undo.undo();
  assert.equal(again.text(), "{{Name}}");
  again.undo.redo();
  assert.equal(again.text(), "[title]");
  again.editor.destroy();
});

test("what stays as written: unknown and built-in names, files, code, formulas, a template's draft", async () => {
  for (const text of ["{{Gibt es nicht}}", "{{Today}}", "{{Titel}}", "{{Dateien}}", "$\\frac{{x}}"]) {
    const e = await editorOf("<p></p>");
    e.type(text);
    assert.equal(e.text(), text);
    e.editor.destroy();
  }
  for (const html of ["<pre><code>a</code></pre>", "<p><code>a</code></p>"]) {
    const e = await editorOf(html);
    // Behind the "a", also where a paragraph follows the block.
    e.editor.commands.setTextSelection(2);
    e.type("{{Name}}");
    assert.equal(e.text(), "a{{Name}}", html);
    e.editor.destroy();
  }
  const draft = await editorOf("<p></p>", { draft: true });
  draft.type("{{Name}}");
  assert.equal(draft.text(), "{{Name}}");
  draft.editor.destroy();
  // Pasted and loaded text is not typed.
  const pasted = await editorOf("<p>{{Name}}</p>");
  pasted.editor.view.pasteText("{{Name}}", { clipboardData: null } as unknown as ClipboardEvent);
  assert.equal(pasted.text(), "{{Name}}{{Name}}");
  pasted.editor.destroy();
});

test("typed in an IME composition (Android) it converts once that is over", async () => {
  const e = await editorOf("<p></p>");
  const state = (e.editor.view as unknown as { input: { composing: boolean } }).input;
  state.composing = true;
  e.input("{{Name}}");
  assert.equal(e.text(), "{{Name}}");
  state.composing = false;
  e.editor.view.dom.dispatchEvent(new win.Event("compositionend") as unknown as Event);
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(e.text(), "[title]");
  e.editor.destroy();
});

test("two people at once: one element, made by the one who types; as a suggestion too", async () => {
  const a = await editorOf("<p>Start</p>");
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(a.doc));
  const b = await editorOf("", { doc: copy });
  a.doc.on("update", (update: Uint8Array, origin: unknown) => origin !== "peer" && Y.applyUpdate(copy, update, "peer"));
  copy.on("update", (update: Uint8Array, origin: unknown) => origin !== "peer" && Y.applyUpdate(a.doc, update, "peer"));
  a.type("{{Name}}");
  assert.equal(a.text(), "Start[title]");
  assert.equal(b.text(), "Start[title]");
  a.editor.destroy();
  b.editor.destroy();
  const s = await editorOf("<p>Start</p>", { suggesting: true });
  s.type("{{Name}}");
  assert.equal(s.text(), "Start[title]");
  s.editor.destroy();
});

// ---- The "@" menu ----

test("@: matching properties first, none for a bare @, at most five", () => {
  const names = ["Wohnort", "Ort", "Main Settlement", "Sort 1", "Sort 2", "Sort 3", "Neuer Ort"].map((name) => ({ name }));
  assert.deepEqual(ownProperties(names, ""), []);
  assert.deepEqual(ownProperties(names, " ort").map((f) => f.name), ["Ort", "Neuer Ort", "Wohnort", "Sort 1", "Sort 2"]);
  assert.equal(mentionOrder({ own: true, peopleFirst: false, named: true, dates: "first" })[0], "own");
  // In a task's line "@" gives the task to someone.
  assert.deepEqual(mentionOrder({ own: true, peopleFirst: true, named: true, dates: "first" }).slice(0, 2), ["people", "own"]);
});

// ---- Templates and copies ----

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
const owner = await person("Olga"),
  member = await person("Mia");
const wid = await createWorkspace(owner.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "editor");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const act = async (input: Record<string, unknown>, as: Identity = owner) => (await command(as, input)) as Record<string, string>;
const newDatabase = async (title: string, fields: Field[]) => {
  const pageId = (await act({ action: "page.create", workspaceId: wid, spaceId: team, title, kind: "database" })).id;
  const d = await database(pageId);
  await act({ action: "database.update", pageId, version: d.version, fields, views: d.views } as never);
  return pageId;
};
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "town", name: "Main Settlement", type: "text" },
  { id: "due", name: "Due", type: "date" },
  { id: "done", name: "Done", type: "checkbox" },
  { id: "secret", name: "Secret", type: "text", access: { read: "owners", write: "owners" } },
];
const db = await newDatabase("Orte", fields);
const row = async (cells: Record<string, unknown>, extra: Record<string, unknown> = {}, as = owner) => (await act({ action: "row.create", pageId: db, cells, templateId: null, ...extra }, as)).id;
const html = async (rowId: string) => (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", rowId))?.html ?? "";
const version = async (rowId: string) => Number((await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rowId))!.version);
const refs = async (rowId: string) => recordValuesIn(await html(rowId)).map((r) => [r.pageId, r.rowId, r.fieldId]);
const value = (rowId: string, fieldId = "town", pageId = db) => recordValueHtml({ pageId, rowId, fieldId });
const shown = async (rowId: string, as: Identity = owner) => [...(await recordValues(as, recordValuesIn(await html(rowId)))).values()].map((v) => v?.text ?? null);

const other = await row({ title: "Andere", town: "Fern" });
const origin = await row({ title: "Ursprung", town: "Alt" });
await replaceRowDocument(origin, `<p>${value(origin)} {{Main Settlement}} ${value(other)}</p>`, owner.id);
const template = (await act({ action: "row.template.save", pageId: db, rowId: origin, name: "Ort" })).id ?? (await one<{ id: string }>("SELECT id FROM row_templates WHERE page_id=?", db))!.id;
const templateHtml = async () => (await one<{ html: string }>("SELECT html FROM row_templates WHERE id=?", template))!.html;

test("a template keeps “this record”, not the record it was made from", async () => {
  assert.deepEqual(recordValuesIn(await templateHtml()).map((r) => r.rowId), [TEMPLATE_RECORD, other]);
  assert.match(await templateHtml(), /\{\{field:town\}\}/);
});

test("each record made from it shows its own value; {{…}} is filled in once", async () => {
  const made = await row({ title: "Neu", town: "Crestvale" }, { templateId: template });
  assert.deepEqual(await refs(made), [[db, made, "town"], [db, other, "town"]]);
  assert.match(await html(made), /Crestvale/);
  assert.deepEqual(await shown(made), ["Crestvale", "Fern"]);
  await act({ action: "row.update", pageId: db, rowId: made, version: await version(made), cells: { town: "Neustadt" } });
  assert.deepEqual(await shown(made), ["Neustadt", "Fern"]);
  assert.match(await html(made), /Crestvale/);
});

test("editing the template: the draft shows its own values and gives them back", async () => {
  const draft = await row({}, { templateId: template, rawTemplate: true });
  assert.deepEqual((await refs(draft))[0], [db, draft, "town"]);
  assert.match(await html(draft), /\{\{Main Settlement\}\}/);
  await replaceRowDocument(draft, `${await html(draft)}<p>${value(draft, "due")}</p>`, owner.id);
  await act({ action: "row.template.save", pageId: db, rowId: draft, name: "Ort", replaceId: template });
  await act({ action: "row.delete", pageId: db, rowId: draft });
  assert.deepEqual(recordValuesIn(await templateHtml()).map((r) => r.rowId), [TEMPLATE_RECORD, other, TEMPLATE_RECORD]);
  const made = await row({ title: "Danach", town: "Hier" }, { templateId: template });
  assert.deepEqual((await refs(made)).map((r) => r[1]), [made, other, made]);
});

test("applied to an existing record, by hand and by the shared step of automations and capture", async () => {
  const there = await row({ title: "Schon da", town: "Dort" });
  await act({ action: "row.template.apply", pageId: db, rowId: there, templateId: template, mode: "empty" });
  assert.equal((await refs(there))[0][1], there);
  // Appended below what refers to the record already.
  const written = await row({ title: "Mit Text" });
  await replaceRowDocument(written, `<p>Text ${value(written)}</p>`, owner.id);
  await act({ action: "row.template.apply", pageId: db, rowId: written, templateId: template, mode: "append" });
  assert.ok((await refs(written)).every((r) => r[1] === written || r[1] === other));
  const { fillNewRecord } = await import("../lib/record-template-apply");
  const page = (await one("SELECT * FROM pages WHERE id=?", db)) as never,
    stored = (await one("SELECT * FROM row_templates WHERE id=?", template)) as never;
  assert.equal(recordValuesIn(await fillNewRecord({ page, rowId: there, template: stored, actor: null }))[0].rowId, there);
});

test("a template whose text shows a restricted property: each reader by their own rights", async () => {
  await replaceRowDocument(origin, `<p>${value(origin, "secret")}</p>`, owner.id);
  await act({ action: "row.template.save", pageId: db, rowId: origin, name: "Geheim" });
  const secret = (await one<{ id: string }>("SELECT id FROM row_templates WHERE name='Geheim'"))!.id;
  const made = await row({ title: "Von Mia" }, { templateId: secret }, member);
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ title: "Von Mia", secret: "Schatz" }), made);
  assert.deepEqual(await refs(made), [[db, made, "secret"]]);
  assert.deepEqual(await shown(made), ["Schatz"]);
  assert.deepEqual(await shown(made, member), [null]);
});

test("a duplicated record shows its own values, also of those duplicated along", async () => {
  const a = await row({ title: "A", town: "Astadt" }),
    b = await row({ title: "B", town: "Bstadt" });
  await replaceRowDocument(a, `<p>${value(a)} ${value(b)} ${value(other)}</p>`, owner.id);
  const { ids } = (await act({ action: "rows.bulk", pageId: db, operation: "duplicate", rows: [{ id: a, version: await version(a) }, { id: b, version: await version(b) }] })) as unknown as { ids: string[] };
  assert.deepEqual((await refs(ids[0])).map((r) => r[1]), [ids[0], ids[1], other]);
  assert.deepEqual((await refs(a)).map((r) => r[1]), [a, b, other]);
});

test("the next of a repeating record and an occurrence taken out of a series", async () => {
  const task = await row({ title: "Woche", town: "Hof", due: "2026-03-02", done: false });
  await replaceRowDocument(task, `<p>${value(task)}</p>`, owner.id);
  await act({ action: "row.repeat", pageId: db, rowId: task, version: await version(task), repeat: { freq: "weekly", interval: 1, field: "due" } } as never);
  await act({ action: "row.update", pageId: db, rowId: task, version: await version(task), cells: { done: true } });
  const next = (await one<{ id: string }>("SELECT id FROM rows WHERE page_id=? AND id<>? AND cells LIKE '%Woche%'", db, task))!.id;
  assert.deepEqual(await refs(next), [[db, next, "town"]]);
  await run("UPDATE rows SET recurrence=? WHERE id=?", JSON.stringify({ freq: "weekly", interval: 1 }), other);
  await act({ action: "row.update", pageId: db, rowId: other, version: await version(other), cells: { due: "2026-03-02" } });
  await replaceRowDocument(other, `<p>${value(other)}</p>`, owner.id);
  await act({ action: "row.detachOccurrence", pageId: db, rowId: other, version: await version(other), date: "2026-03-09", startField: "due" } as never);
  const taken = (await one<{ id: string }>("SELECT id FROM rows WHERE page_id=? AND id<>? AND cells LIKE '%Andere%'", db, other))!.id;
  assert.deepEqual(await refs(taken), [[db, taken, "town"]]);
});

test("copied or moved into another database: the property there", async () => {
  const target = await newDatabase("Ziel", [{ id: "title", name: "Name", type: "text" }, { id: "place", name: "Main Settlement", type: "text" }]);
  const from = await row({ title: "Wandert", town: "Bergen" });
  await replaceRowDocument(from, `<p>${value(from)} ${value(from, "due")}</p>`, owner.id);
  const copied = ((await act({ action: "rows.transfer", pageId: db, rowIds: [from], targetPageId: target, mode: "copy", addMissing: false })) as unknown as { ids: string[] }).ids[0];
  // The target has no such date: the original's.
  assert.deepEqual(await refs(copied), [[target, copied, "place"], [db, from, "due"]]);
  await act({ action: "rows.transfer", pageId: db, rowIds: [from], targetPageId: target, mode: "move" });
  assert.deepEqual((await refs(from))[0], [target, from, "place"]);
  assert.equal((await shown(from))[0], "Bergen");
});

test("a copied database: its template makes records of the copy", async () => {
  const copy = (await act({ action: "page.duplicate", pageId: db })).id;
  const copied = (await one<{ id: string }>("SELECT id FROM row_templates WHERE page_id=? AND name='Ort'", copy))!.id;
  const made = (await act({ action: "row.create", pageId: copy, cells: { title: "Kopie", town: "Zwei" }, templateId: copied })).id;
  assert.deepEqual((await refs(made))[0], [copy, made, "town"]);
  assert.equal((await shown(made))[0], "Zwei");
});

test("a record's own values are no links to its database", async () => {
  const alone = await newDatabase("Allein", [{ id: "title", name: "Name", type: "text" }]);
  const self = (await act({ action: "row.create", pageId: alone, cells: { title: "Ich" } })).id;
  await replaceRowDocument(self, `<p>${value(self, "title", alone)}</p>`, owner.id);
  const page = { id: alone, workspace_id: wid };
  assert.deepEqual(await textBacklinks(owner, page), []);
  assert.deepEqual(await textBacklinks(owner, page, undefined, 100, { scan: true }), []);
  const second = (await act({ action: "row.create", pageId: alone, cells: { title: "Du" } })).id;
  await replaceRowDocument(second, `<p>${value(self, "title", alone)}</p>`, owner.id);
  assert.deepEqual((await textBacklinks(owner, page)).map((l) => l.rowId), [second]);
});

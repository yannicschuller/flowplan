// #1111: a task from quick capture joins the task list a document ends with
// instead of starting a task list of its own each time.
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import { updateYFragment, yDocToProsemirrorJSON } from "y-prosemirror";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Identity } from "../modules/shared/types";
import type { JsonValue } from "../modules/shared/json-value";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-task-append-1111-"));
process.env.FLOWPLAN_OCR = "0";
delete process.env.WHISPER_URL;
const { id, one, all, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { rewriteSchema } = await import("../modules/document-model/document-rewrite");
const { htmlState } = await import("../modules/document-model/document-server");
const { appendBlocks, appendTask, taskItemJson } = await import("../modules/tasks/task-append");
const D = await import("../modules/capture/desktop-capture");
const { widgetAction } = await import("../modules/mobile/mobile-widget-actions");

type Json = { type: string; attrs?: Record<string, JsonValue>; content?: Json[]; text?: string };
const schema = rewriteSchema();
const p = (text: string): Json => ({ type: "paragraph", content: [{ type: "text", text }] });
const item = (text: string, children: Json[] = []): Json => ({ type: "taskItem", attrs: { checked: false }, content: [p(text), ...children] });
const list = (...items: Json[]): Json => ({ type: "taskList", content: items });
const doc = (...content: Json[]) => schema.nodeFromJSON({ type: "doc", content });
const blockOutline = (node: PMNode) => {
  const out: string[] = [];
  node.forEach((child) => out.push(child.type.name === "taskList" ? `list(${itemTexts(child).join(",")})` : `${child.type.name}:${child.textContent}`));
  return out;
};
const itemTexts = (listNode: PMNode) => {
  const texts: string[] = [];
  listNode.forEach((i) => texts.push(i.firstChild?.textContent || ""));
  return texts;
};
const newList = (text: string) => schema.nodeFromJSON(list(item(text)));

test("appendBlocks: a task joins the task list the document ends with", () => {
  const out = appendBlocks(doc(p("Intro"), list(item("A"), item("B"))), [newList("C")]);
  assert.equal(out.merged, 1);
  assert.deepEqual(blockOutline(out.doc), ["paragraph:Intro", "list(A,B,C)"]);
});

test("appendBlocks: a new task list when the document does not end with one", () => {
  const out = appendBlocks(doc(list(item("A")), p("Danach")), [newList("C")]);
  assert.equal(out.merged, 0);
  assert.deepEqual(blockOutline(out.doc), ["list(A)", "paragraph:Danach", "list(C)"]);
  // A bullet list is no task list.
  const bullets = doc({ type: "bulletList", content: [{ type: "listItem", content: [p("x")] }] });
  assert.deepEqual(blockOutline(appendBlocks(bullets, [newList("C")]).doc), ["bulletList:x", "list(C)"]);
});

test("appendBlocks: the rest of the capture follows the list", () => {
  const out = appendBlocks(doc(list(item("A"))), [newList("C"), schema.nodeFromJSON(p("Details"))]);
  assert.equal(out.merged, 1);
  assert.deepEqual(blockOutline(out.doc), ["list(A,C)", "paragraph:Details"]);
  // Notes (no task first) are appended as they are.
  const note = appendBlocks(doc(list(item("A"))), [schema.nodeFromJSON(p("Notiz"))]);
  assert.equal(note.merged, 0);
  assert.deepEqual(blockOutline(note.doc), ["list(A)", "paragraph:Notiz"]);
});

test("appendBlocks: a nested list – the task becomes a top-level item, not a child's", () => {
  const out = appendBlocks(doc(list(item("A", [list(item("A.1"), item("A.2"))]))), [newList("C")]);
  const top = out.doc.child(0);
  assert.equal(out.doc.childCount, 1);
  assert.deepEqual(itemTexts(top), ["A", "C"]);
  assert.deepEqual(itemTexts(top.child(0).child(1)), ["A.1", "A.2"], "the child list stays as it was");
});

test("appendBlocks: an empty document becomes the task list; a list inside a toggle is not at the end", () => {
  const empty = appendBlocks(doc({ type: "paragraph" }), [newList("C")]);
  assert.deepEqual(blockOutline(empty.doc), ["list(C)"]);
  // A note into an empty document keeps it as it was before (#1111 changes tasks only).
  assert.deepEqual(blockOutline(appendBlocks(doc({ type: "paragraph" }), [schema.nodeFromJSON(p("Notiz"))]).doc), ["paragraph:", "paragraph:Notiz"]);
  const toggled = doc({ type: "toggle", content: [p("Zu"), list(item("A"))] });
  const out = appendBlocks(toggled, [newList("C")]);
  assert.equal(out.merged, 0);
  assert.deepEqual(blockOutline(out.doc).at(-1), "list(C)");
  assert.equal(out.doc.childCount, 2);
});

test("appendBlocks: an editor's empty paragraph after the list (TrailingNode) – the task still joins, the paragraph stays last", () => {
  const out = appendBlocks(doc(p("Intro"), list(item("A")), { type: "paragraph" }), [newList("C"), schema.nodeFromJSON(p("Details"))]);
  assert.equal(out.merged, 1);
  assert.deepEqual(blockOutline(out.doc), ["paragraph:Intro", "list(A,C)", "paragraph:Details", "paragraph:"]);
  // Only empty paragraphs count so: text after the list starts a new one.
  assert.equal(appendBlocks(doc(list(item("A")), p("Danach"), { type: "paragraph" }), [newList("C")]).merged, 0);
  // A note is appended at the very end, as before.
  assert.deepEqual(blockOutline(appendBlocks(doc(list(item("A")), { type: "paragraph" }), [schema.nodeFromJSON(p("Notiz"))]).doc), ["list(A)", "paragraph:", "paragraph:Notiz"]);
  assert.deepEqual(blockOutline(appendTask(doc(list(item("A")), { type: "paragraph" }), schema, taskItemJson([{ type: "text", text: "B" }]))), ["list(A,B)", "paragraph:"]);
});

test("appendTask (My tasks, the widget): the same rule", () => {
  const out = appendTask(doc(list(item("A"))), schema, taskItemJson([{ type: "text", text: "B" }], { due: "2026-12-14" }));
  assert.deepEqual(blockOutline(out), ["list(A,B)"]);
  assert.equal(out.child(0).child(1).attrs.due, "2026-12-14");
});

// ---- Quick capture into a page ----

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Qc Owner", "qc-owner@example.test");
const O: Identity = { id: uid, name: "Qc Owner", email: "qc-owner@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(O.id, "QC");
const sid = (await bootstrap(O, wid)).spaces[0].id;
const TODAY = new Date().toISOString().slice(0, 10);
const en = <T>(fn: () => T) => withContentLocale("en", fn);
const page = async (title: string) => createdResult(await command(O, { action: "page.create", workspaceId: wid, spaceId: sid, title, kind: "document" })).id;
const save = (body: Record<string, JsonValue>) => en(() => D.desktopCaptureSave(O, { today: TODAY, timeZone: "Europe/Berlin", task: true, ...body }));
const stored = async (pageId: string) => {
  const row = (await one<{ state: Uint8Array | null; html: string }>("SELECT state,html FROM documents WHERE page_id=?", pageId))!;
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, row.state || htmlState(row.html));
  return ydoc;
};
const pmOf = (ydoc: Y.Doc) => schema.nodeFromJSON(yDocToProsemirrorJSON(ydoc, "default"));
const tasksOf = async (pageId: string) => (await all<{ text: string; due: string | null }>("SELECT text,due FROM doc_tasks WHERE page_id=? AND row_id='' ORDER BY idx", pageId)).map((t) => `${t.text}|${t.due || ""}`);

test("quick capture twice into the same page: one task list with two items, both registered", async () => {
  const pageId = await page("Inbox page");
  const first = await save({ targetId: pageId, text: "Erste Aufgabe" });
  const second = await save({ targetId: pageId, text: "Zweite Aufgabe morgen" });
  assert.equal(first.kind, "append");
  const pm = pmOf(await stored(pageId));
  assert.deepEqual(blockOutline(pm), ["list(Erste Aufgabe,Zweite Aufgabe)"]);
  const tomorrow = new Date(`${TODAY}T00:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  assert.deepEqual(await tasksOf(pageId), [`Erste Aufgabe|${TODAY}`, `Zweite Aufgabe|${tomorrow.toISOString().slice(0, 10)}`]);
  assert.equal(second.undo?.blocks, 0);
  assert.equal(z.looseObject({ items: z.number().optional() }).parse(second.undo).items, 1);

  // Undo takes back the second task only, then the first (the list with it).
  assert.deepEqual(await en(() => D.captureUndo(O, { kind: "append", pageId, ...second.undo! })), { undone: true });
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))), ["list(Erste Aufgabe)"]);
  assert.deepEqual(await tasksOf(pageId), [`Erste Aufgabe|${TODAY}`]);
  assert.deepEqual(await en(() => D.captureUndo(O, { kind: "append", pageId, ...second.undo! })), { undone: false, reason: "changed" }, "only once");
  assert.deepEqual(await en(() => D.captureUndo(O, { kind: "append", pageId, ...first.undo! })), { undone: true });
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))), ["paragraph:"]);
  assert.deepEqual(await tasksOf(pageId), []);
});

test("quick capture: a task with more text, a note in between, undo of a joined task that changed", async () => {
  const pageId = await page("Mixed");
  await save({ targetId: pageId, text: "Eins" });
  const withBody = await save({ targetId: pageId, text: "Zwei\n\nmit Details" });
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))), ["list(Eins,Zwei)", "paragraph:mit Details"]);
  assert.equal(withBody.undo?.blocks, 1);
  // The paragraph after the list: the next task starts a new list.
  await save({ targetId: pageId, text: "Drei" });
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))), ["list(Eins,Zwei)", "paragraph:mit Details", "list(Drei)"]);
  // A note keeps its place after the list.
  await save({ targetId: pageId, text: "Nur notiert", task: false });
  const four = await save({ targetId: pageId, text: "Vier" });
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))).slice(-2), ["paragraph:Nur notiert", "list(Vier)"]);
  assert.equal(four.undo?.blocks, 1, "a list of its own: undone as a block");
  // A joined task ticked off since: kept.
  const five = await save({ targetId: pageId, text: "Fünf" });
  const tick = await stored(pageId);
  const pm = pmOf(tick);
  const last = pm.child(pm.childCount - 1);
  const ticked = last.copy(last.content.replaceChild(1, last.child(1).type.create({ ...last.child(1).attrs, checked: true }, last.child(1).content)));
  const next = pm.type.create(pm.attrs, pm.content.replaceChild(pm.childCount - 1, ticked));
  tick.transact(() => updateYFragment(tick, tick.getXmlFragment("default"), next, { mapping: new Map(), isOMark: new Map() }));
  await run("UPDATE documents SET state=? WHERE page_id=?", Y.encodeStateAsUpdate(tick), pageId);
  assert.deepEqual(await en(() => D.captureUndo(O, { kind: "append", pageId, ...five.undo! })), { undone: false, reason: "changed" });
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))).at(-1), "list(Vier,Fünf)");
});

test("quick capture with an open editor: undo while the editor's empty paragraph ends the page", async () => {
  const pageId = await page("Trailing");
  await save({ targetId: pageId, text: "Erste" });
  // The editor opens the page: an empty paragraph after the list.
  const editor = await stored(pageId);
  const mine = pmOf(editor);
  editor.transact(() =>
    updateYFragment(editor, editor.getXmlFragment("default"), mine.type.create(mine.attrs, mine.content.addToEnd(schema.nodes.paragraph.create())), { mapping: new Map(), isOMark: new Map() }),
  );
  await run("UPDATE documents SET state=? WHERE page_id=?", Y.encodeStateAsUpdate(editor), pageId);
  const second = await save({ targetId: pageId, text: "Zweite\n\nmit Details" });
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))), ["list(Erste,Zweite)", "paragraph:mit Details", "paragraph:"]);
  assert.deepEqual(await en(() => D.captureUndo(O, { kind: "append", pageId, ...second.undo! })), { undone: true });
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))), ["list(Erste)", "paragraph:"]);
  // The editor's paragraph added only after the capture: the same.
  const third = await save({ targetId: pageId, text: "Dritte" });
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))), ["list(Erste,Dritte)", "paragraph:"]);
  assert.deepEqual(await en(() => D.captureUndo(O, { kind: "append", pageId, ...third.undo! })), { undone: true });
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))), ["list(Erste)", "paragraph:"]);
});

test("quick capture with an open editor: the joined task merges with the editor's change", async () => {
  const pageId = await page("Live");
  await save({ targetId: pageId, text: "Alt" });
  // An editor has the page open and types into the first task meanwhile.
  const editor = await stored(pageId);
  const before = Y.encodeStateVector(editor);
  const mine = pmOf(editor);
  const firstList = mine.child(0);
  const edited = firstList.copy(firstList.content.replaceChild(0, schema.nodeFromJSON(item("Alt geändert"))));
  editor.transact(() =>
    updateYFragment(editor, editor.getXmlFragment("default"), mine.type.create(mine.attrs, mine.content.replaceChild(0, edited)), { mapping: new Map(), isOMark: new Map() }),
  );
  const editorUpdate = Y.encodeStateAsUpdate(editor, before);
  // The capture arrives on the server before the editor's change.
  await save({ targetId: pageId, text: "Neu" });
  const server = await stored(pageId);
  Y.applyUpdate(server, editorUpdate);
  Y.applyUpdate(editor, Y.encodeStateAsUpdate(server, Y.encodeStateVector(editor)));
  assert.deepEqual(yDocToProsemirrorJSON(editor, "default"), yDocToProsemirrorJSON(server, "default"), "both converge");
  const merged = pmOf(server);
  assert.equal(merged.childCount, 1, "still one task list");
  const texts = itemTexts(merged.child(0));
  assert.equal(texts.length, 2);
  assert.equal(texts[1], "Neu");
  assert.match(texts[0], /Alt/);
});

test("today's journal: tasks join the day's task list", async () => {
  const journal = createdResult(await command(O, { action: "page.create", workspaceId: wid, spaceId: sid, title: "Diary", kind: "journal" })).id;
  const a = await save({ targetId: journal, text: "Morgens" });
  await save({ targetId: journal, text: "Abends" });
  const pm = pmOf(await stored(a.pageId));
  assert.equal(pm.lastChild?.type.name, "taskList");
  assert.deepEqual(itemTexts(pm.lastChild!).slice(-2), ["Morgens", "Abends"]);
  assert.equal(blockOutline(pm).filter((s) => s.startsWith("list(")).length, 1);
});

test("the mobile capture widget (capture.task): the same rule", async () => {
  const pageId = await page("Widget");
  await en(() => widgetAction(O, { action: "capture.task", targetId: pageId, title: "Eins" }));
  await en(() => widgetAction(O, { action: "capture.task", targetId: pageId, title: "Zwei", due: TODAY }));
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))), ["list(Eins,Zwei)"]);
  assert.deepEqual(await tasksOf(pageId), ["Eins|", `Zwei|${TODAY}`]);
});

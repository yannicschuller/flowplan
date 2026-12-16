// #1122: quick capture into a page – "#word" names one of the page's
// headings; the task (or the note) goes to the end of that heading's section.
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

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-capture-heading-1122-"));
process.env.FLOWPLAN_OCR = "0";
delete process.env.WHISPER_URL;
const { id, one, all, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { rewriteSchema } = await import("../modules/document-model/document-rewrite");
const { htmlState } = await import("../modules/document-model/document-server");
const { appendBlocks, appendTask, taskItemJson, sectionEnd, documentHeadings } = await import("../modules/tasks/task-append");
const { matchHeading, parseCapture, tokens } = await import("../modules/database-model/capture-parse");
const D = await import("../modules/capture/desktop-capture");
const { widgetAction } = await import("../modules/mobile/mobile-widget-actions");
const { captureParse } = await import("../modules/mobile/mobile-capture");

type Json = { type: string; attrs?: Record<string, JsonValue>; content?: Json[]; text?: string };
const schema = rewriteSchema();
const p = (text: string): Json => ({ type: "paragraph", content: [{ type: "text", text }] });
const h = (level: number, text: string): Json => ({ type: "heading", attrs: { level }, content: [{ type: "text", text }] });
const item = (text: string): Json => ({ type: "taskItem", attrs: { checked: false }, content: [p(text)] });
const list = (...items: Json[]): Json => ({ type: "taskList", content: items });
const doc = (...content: Json[]) => schema.nodeFromJSON({ type: "doc", content });
const itemTexts = (listNode: PMNode) => {
  const texts: string[] = [];
  listNode.forEach((i) => texts.push(i.firstChild?.textContent || ""));
  return texts;
};
const blockOutline = (node: PMNode) => {
  const out: string[] = [];
  node.forEach((child) => out.push(child.type.name === "taskList" ? `list(${itemTexts(child).join(",")})` : `${child.type.name}:${child.textContent}`));
  return out;
};
const newList = (text: string) => schema.nodeFromJSON(list(item(text)));
const TODAY = new Date().toISOString().slice(0, 10);

// ---- Matching ----

test("matchHeading: case, accents, '-' and '_' for spaces, the first match", () => {
  const headings = ["Morning routines", "Évènements", "Routines", "Q&A", "routines"];
  assert.equal(matchHeading("routines", headings), 2);
  assert.equal(matchHeading("ROUTINES", headings), 2, "case does not count; the first in document order");
  assert.equal(matchHeading("morning-routines", headings), 0);
  assert.equal(matchHeading("Morning_Routines", headings), 0);
  assert.equal(matchHeading("morningroutines", headings), 0, "without spaces too");
  assert.equal(matchHeading("evenements", headings), 1, "accents do not count");
  assert.equal(matchHeading("q-a", headings), 3);
  assert.equal(matchHeading("abends", headings), -1);
  assert.equal(matchHeading("", headings), -1);
});

test("tokens: '#word' is a heading only with the page's headings and in the first line", () => {
  const context = { today: "2026-12-13", locale: "en", headings: ["Routines", "Work"] };
  const found = tokens("Morning Routine tomorrow 08:00 #routines #work", context);
  const heading = found.filter((t) => t.kind === "heading");
  assert.equal(heading.length, 1, "only the first heading counts");
  assert.deepEqual(heading[0].value, { index: 0, title: "Routines" });
  assert.equal(found.find((t) => t.raw === "#work")?.kind, "tag");
  // A database (no headings): a tag, as before.
  assert.equal(tokens("Call #routines", { today: "2026-12-13" })[0].kind, "tag");
  // Not in the note's further lines.
  assert.equal(tokens("Title\nmore #routines", context)[0].kind, "tag");
});

test("parseCapture: the token leaves the title; no match stays text; a removed chip stays text", () => {
  const context = { today: "2026-12-13", locale: "en", task: true, headings: ["Morning routines"] };
  const parsed = parseCapture("Morning Routine tomorrow 08:00 #morning-routines", context);
  assert.equal(parsed.title, "Morning Routine");
  assert.deepEqual(parsed.heading, { index: 0, title: "Morning routines", word: "morning-routines" });
  assert.equal(parsed.due, "2026-12-14");
  const chip = parsed.chips.find((c) => c.kind === "heading")!;
  assert.equal(chip.label, "Morning routines");
  const none = parseCapture("Morning Routine #evening", context);
  assert.equal(none.title, "Morning Routine #evening");
  assert.equal(none.heading, undefined);
  assert.equal(none.chips.find((c) => c.raw === "#evening")?.field, null, "stays text");
  const kept = parseCapture("Morning Routine #morning-routines", { ...context, literal: [chip.id] });
  assert.equal(kept.title, "Morning Routine #morning-routines");
  assert.equal(kept.heading, undefined);
});

// ---- The section ----

test("sectionEnd: up to the next heading of the same or a higher level, nested levels inside", () => {
  const d = doc(h(1, "A"), p("a"), h(2, "A.1"), p("a1"), h(3, "A.1.x"), p("x"), h(2, "A.2"), h(1, "B"), p("b"));
  const children: PMNode[] = [];
  d.forEach((n) => children.push(n));
  assert.equal(sectionEnd(children, 0), 7, "h1: up to the next h1");
  assert.equal(sectionEnd(children, 2), 6, "h2: its h3 inside, up to the next h2");
  assert.equal(sectionEnd(children, 4), 6);
  assert.equal(sectionEnd(children, 7), 9, "the last heading: the document's end");
  assert.deepEqual(documentHeadings(d).map((x) => x.title), ["A", "A.1", "A.1.x", "A.2", "B"]);
});

test("appendBlocks under a heading: joins the task list that ends the section, else a list of its own", () => {
  const d = doc(h(2, "Routines"), list(item("Stretch")), h(2, "Work"), p("w"));
  const joined = appendBlocks(d, [newList("Run")], { under: "routines" });
  assert.deepEqual(blockOutline(joined.doc), ["heading:Routines", "list(Stretch,Run)", "heading:Work", "paragraph:w"]);
  assert.equal(joined.merged, 1);
  assert.equal(joined.at, 2);
  // The section ends with a paragraph: a new list there.
  const own = appendBlocks(doc(h(2, "Routines"), p("text"), h(2, "Work")), [newList("Run")], { under: "routines" });
  assert.deepEqual(blockOutline(own.doc), ["heading:Routines", "paragraph:text", "list(Run)", "heading:Work"]);
  assert.equal(own.merged, 0);
  assert.equal(own.at, 2);
  // An empty section: right below the heading.
  assert.deepEqual(blockOutline(appendBlocks(doc(h(2, "Routines"), h(2, "Work")), [newList("Run")], { under: "routines" }).doc), ["heading:Routines", "list(Run)", "heading:Work"]);
  // A note: its paragraphs at the end of the section.
  const note = appendBlocks(d, [schema.nodeFromJSON(p("Idea"))], { under: "routines" });
  assert.deepEqual(blockOutline(note.doc), ["heading:Routines", "list(Stretch)", "paragraph:Idea", "heading:Work", "paragraph:w"]);
  // The last section: at the end, as before (no `at`).
  const last = appendBlocks(d, [newList("Mail")], { under: "work" });
  assert.deepEqual(blockOutline(last.doc).at(-1), "list(Mail)");
  assert.equal(last.at, undefined);
  // No such heading: the document's end.
  assert.deepEqual(blockOutline(appendBlocks(d, [newList("X")], { under: "evening" }).doc).at(-1), "list(X)");
});

test("appendTask with `under`: the same place, never a new heading", () => {
  const d = doc(h(2, "Routines"), list(item("Stretch")), h(2, "Work"));
  const out = appendTask(d, schema, taskItemJson([{ type: "text", text: "Run" }]), "", { under: "Routines" });
  assert.deepEqual(blockOutline(out), ["heading:Routines", "list(Stretch,Run)", "heading:Work"]);
  const none = appendTask(d, schema, taskItemJson([{ type: "text", text: "X" }]), "", { under: "nothing" });
  assert.deepEqual(blockOutline(none), ["heading:Routines", "list(Stretch)", "heading:Work", "list(X)"]);
});

// ---- Quick capture of the desktop app ----

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Hd Owner", "hd-owner@example.test");
const O: Identity = { id: uid, name: "Hd Owner", email: "hd-owner@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(O.id, "HD");
const sid = (await bootstrap(O, wid)).spaces[0].id;
const en = <T>(fn: () => T) => withContentLocale("en", fn);
const page = async (title: string, html: string) => {
  const pageId = createdResult(await command(O, { action: "page.create", workspaceId: wid, spaceId: sid, title, kind: "document" })).id;
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
  return pageId;
};
const save = (body: Record<string, JsonValue>) => en(() => D.desktopCaptureSave(O, { today: TODAY, timeZone: "Europe/Berlin", task: true, locale: "en", ...body }));
const stored = async (pageId: string) => {
  const row = (await one<{ state: Uint8Array | null; html: string }>("SELECT state,html FROM documents WHERE page_id=?", pageId))!;
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, row.state || htmlState(row.html));
  return ydoc;
};
const pmOf = (ydoc: Y.Doc) => schema.nodeFromJSON(yDocToProsemirrorJSON(ydoc, "default"));
const ROUTINES = "<h2>Morning routines</h2><ul data-type=\"taskList\"><li data-type=\"taskItem\" data-checked=\"false\"><p>Stretch</p></li></ul><h2>Work</h2><p>Mails</p>";

test("preview: 'Under: Morning routines', removable, the headings for suggestions; no match stays text", async () => {
  const pageId = await page("Backlog", ROUTINES);
  const preview = await en(() => D.capturePreview(O, { targetId: pageId, text: "Morning Routine tomorrow 08:00 #morning-routines", today: TODAY, task: true, locale: "en" }));
  const chip = preview.chips.find((c) => c.kind === "heading")!;
  assert.equal(chip.label, "Morning routines");
  assert.deepEqual(chip.field, { id: "heading", name: "Under" });
  assert.equal(chip.applies, true);
  assert.equal(chip.type, "heading");
  assert.equal(preview.title, "Morning Routine");
  assert.deepEqual(z.looseObject({ headings: z.array(z.string()).optional() }).parse(preview).headings, ["Morning routines", "Work"]);
  const none = await en(() => D.capturePreview(O, { targetId: pageId, text: "Morning Routine #routines", today: TODAY, task: true }));
  const text = none.chips.find((c) => c.raw === "#routines")!;
  assert.equal(text.kind, "tag");
  assert.equal(text.applies, false, "stays text");
  // Removed: the token stays text.
  const removed = await en(() => D.capturePreview(O, { targetId: pageId, text: "Morning Routine #morning-routines", today: TODAY, literal: [chip.id] }));
  assert.equal(removed.title, "Morning Routine #morning-routines");
  assert.equal(removed.chips.some((c) => c.kind === "heading"), false);
});

test("save under a heading: joins the section's task list, registered; undo there, also after edits above", async () => {
  const pageId = await page("Under", ROUTINES);
  const saved = await save({ targetId: pageId, text: "Run tomorrow #MORNING_ROUTINES" });
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))), ["heading:Morning routines", "list(Stretch,Run)", "heading:Work", "paragraph:Mails"]);
  assert.equal(saved.title, "Run");
  assert.deepEqual(saved.undo, { ...saved.undo, blocks: 0, items: 1, at: 2 });
  const tasks = await all<{ text: string }>("SELECT text FROM doc_tasks WHERE page_id=? AND row_id='' ORDER BY idx", pageId);
  assert.deepEqual(tasks.map((t) => t.text), ["Stretch", "Run"]);
  // A note with more text under the heading, after the task list.
  const note = await save({ targetId: pageId, text: "Idea #morning-routines\n\nwith details", task: false });
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))), ["heading:Morning routines", "list(Stretch,Run)", "paragraph:Idea", "paragraph:with details", "heading:Work", "paragraph:Mails"]);
  // Someone adds a paragraph at the top meanwhile: the undo still finds the note.
  const ydoc = await stored(pageId);
  const pm = pmOf(ydoc);
  const next = pm.type.create(pm.attrs, pm.content.addToStart(schema.nodeFromJSON(p("Intro"))));
  ydoc.transact(() => updateYFragment(ydoc, ydoc.getXmlFragment("default"), next, { mapping: new Map(), isOMark: new Map() }));
  await run("UPDATE documents SET state=? WHERE page_id=?", Y.encodeStateAsUpdate(ydoc), pageId);
  assert.deepEqual(await en(() => D.captureUndo(O, { kind: "append", pageId, ...note.undo! })), { undone: true });
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))), ["paragraph:Intro", "heading:Morning routines", "list(Stretch,Run)", "heading:Work", "paragraph:Mails"]);
  // And the task: its item leaves the list, the rest stays.
  assert.deepEqual(await en(() => D.captureUndo(O, { kind: "append", pageId, ...saved.undo! })), { undone: true });
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))), ["paragraph:Intro", "heading:Morning routines", "list(Stretch)", "heading:Work", "paragraph:Mails"]);
  assert.deepEqual(await en(() => D.captureUndo(O, { kind: "append", pageId, ...saved.undo! })), { undone: false, reason: "changed" }, "only once");
});

test("save: no matching heading – the token stays text, the task at the end", async () => {
  const pageId = await page("Nomatch", ROUTINES);
  const saved = await save({ targetId: pageId, text: "Morning Routine #routines" });
  assert.equal(saved.title, "Morning Routine #routines");
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))).at(-1), "list(Morning Routine #routines)");
  assert.equal(z.looseObject({ at: z.number().optional() }).parse(saved.undo).at, undefined);
});

test("save under a heading with an open editor: both changes merge", async () => {
  const pageId = await page("Live", ROUTINES);
  const editor = await stored(pageId);
  const before = Y.encodeStateVector(editor);
  const mine = pmOf(editor);
  // The editor changes the text under "Work" meanwhile.
  const edited = mine.type.create(mine.attrs, mine.content.replaceChild(3, schema.nodeFromJSON(p("Mails and calls"))));
  editor.transact(() => updateYFragment(editor, editor.getXmlFragment("default"), edited, { mapping: new Map(), isOMark: new Map() }));
  const editorUpdate = Y.encodeStateAsUpdate(editor, before);
  await save({ targetId: pageId, text: "Run #morning-routines" });
  const server = await stored(pageId);
  Y.applyUpdate(server, editorUpdate);
  Y.applyUpdate(editor, Y.encodeStateAsUpdate(server, Y.encodeStateVector(editor)));
  assert.deepEqual(yDocToProsemirrorJSON(editor, "default"), yDocToProsemirrorJSON(server, "default"), "both converge");
  assert.deepEqual(blockOutline(pmOf(server)), ["heading:Morning routines", "list(Stretch,Run)", "heading:Work", "paragraph:Mails and calls"]);
});

test("today's journal: under a heading of the day", async () => {
  const journal = createdResult(await command(O, { action: "page.create", workspaceId: wid, spaceId: sid, title: "Diary", kind: "journal" })).id;
  const first = await save({ targetId: journal, text: "Erst" });
  const dayId = first.pageId;
  const html = "<h2>Morgens</h2><p>früh</p><h2>Abends</h2><p>spät</p>";
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), dayId);
  const preview = await en(() => D.capturePreview(O, { targetId: journal, text: "Laufen #morgens", today: TODAY, task: true }));
  assert.equal(preview.chips.find((c) => c.kind === "heading")?.label, "Morgens");
  const saved = await save({ targetId: journal, text: "Laufen #morgens" });
  assert.equal(saved.pageId, dayId);
  assert.deepEqual(blockOutline(pmOf(await stored(dayId))), ["heading:Morgens", "paragraph:früh", "list(Laufen)", "heading:Abends", "paragraph:spät"]);
});

test("a database: '#' stays a tag, no headings", async () => {
  const db = createdResult(await command(O, { action: "page.create", workspaceId: wid, spaceId: sid, title: "DB", kind: "database" })).id;
  const preview = await en(() => D.capturePreview(O, { targetId: db, text: "Call #routines", today: TODAY }));
  assert.equal(preview.chips[0].kind, "tag");
  assert.equal("headings" in preview, false);
});

// ---- The mobile apps' capture sheet ----

test("mobile capture sheet: the heading chip and the task under the heading", async () => {
  const pageId = await page("Phone", ROUTINES);
  const parsed = await en(() => captureParse(O, { text: "Run #morning-routines", today: TODAY, locale: "en", targetId: pageId }));
  assert.equal(parsed.title, "Run");
  assert.deepEqual(parsed.chips.find((c) => c.kind === "heading"), { kind: "heading", raw: "#morning-routines", label: "Morning routines" });
  await en(() => widgetAction(O, { action: "capture.task", targetId: pageId, title: "Run #morning-routines", parse: true, today: TODAY, locale: "en" }));
  assert.deepEqual(blockOutline(pmOf(await stored(pageId))), ["heading:Morning routines", "list(Stretch,Run)", "heading:Work", "paragraph:Mails"]);
});

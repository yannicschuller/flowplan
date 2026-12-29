// One new task in a document (#208): "Aufgabe hinzufügen" in My tasks
// (lib/personal-tasks.ts), the workflow node "Aufgabe erstellen"
// (lib/workflows/nodes/pages.ts) and quick capture as a task (#1111: the
// desktop app's capture, lib/desktop-capture.ts, and the mobile capture
// widget, lib/mobile-widget-actions.ts). The task joins the task list it
// follows – at the end of the document, or at the end of the section below a
// heading (made at the end when there is none) – instead of starting a list
// of its own each time. Only a top-level task list right before the place
// counts, and the task becomes its last top-level item (never one of a
// nested list's); a list inside a toggle, callout, column or synced block is
// not at the place. Plain functions on ProseMirror nodes, no database.
//
// "#Heading" (#1122): quick capture into a page names one of its headings
// (lib/capture-parse.ts matchHeading); the task – or a note's blocks – goes
// to the end of that heading's section, joining a task list that ends it.
import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import { taskAssigneesValue } from "./task-assignee";
import { matchHeading } from "./capture-parse";

type Json = { type: string; attrs?: Record<string, unknown>; content?: Json[]; text?: string; marks?: unknown[] };

// The task item: its line (text nodes, links), a person and a due date.
// The person is the task's assignee (#998, lib/task-assignee.ts), not a
// mention in its text.
export function taskItemJson(line: Json[], options: { due?: string | null; assignee?: { id: string; name: string } | null; repeat?: string | null; notes?: string } = {}): Json {
  const content: Json[] = [...line];
  const assignees = options.assignee ? taskAssigneesValue([options.assignee]) : null;
  return {
    type: "taskItem",
    attrs: { checked: false, ...(options.due ? { due: options.due } : {}), ...(options.repeat ? { repeat: options.repeat } : {}), ...(assignees ? { assignees } : {}) },
    content: [{ type: "paragraph", ...(content.length ? { content } : {}) }, ...noteParagraphs(options.notes || "")],
  };
}

// More text of a captured task: paragraphs below its line, in the task.
const noteParagraphs = (text: string): Json[] =>
  text
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => ({ type: "paragraph", content: p.split("\n").flatMap((line, i) => [...(i ? [{ type: "hardBreak" }] : []), ...(line ? [{ type: "text", text: line }] : [])]) }));

const isEmptyDoc = (children: PMNode[]) => children.length === 1 && children[0].type.name === "paragraph" && !children[0].content.size;
const isEmptyParagraph = (node: PMNode | undefined) => node?.type.name === "paragraph" && !node.content.size;
// Where "the end of the document" is for a task: an editor that has the page
// open keeps an empty paragraph after a list that ends the document
// (tiptap's TrailingNode) – the list still ends it, so the task joins it
// there and the empty paragraphs stay last. Otherwise the document's end.
export function taskListEnd(children: readonly PMNode[]) {
  let end = children.length;
  while (end > 0 && isEmptyParagraph(children[end - 1])) end--;
  return end < children.length && children[end - 1]?.type.name === "taskList" ? end : children.length;
}
// The same for the undo of a capture: its blocks end before such empty
// paragraphs (whatever ends the document).
export function contentEnd(children: readonly PMNode[]) {
  let end = children.length;
  while (end > 0 && isEmptyParagraph(children[end - 1])) end--;
  return end;
}
const sameHeading = (node: PMNode, wanted: string) => node.type.name === "heading" && node.textContent.trim().toLowerCase() === wanted;
const levelOf = (node: PMNode) => Number(node.attrs.level || 1);

// The headings "#word" may name (#1122): top-level headings h1–h3 in
// document order, with their place among the document's blocks.
export function documentHeadings(doc: PMNode) {
  const out: { index: number; level: number; title: string }[] = [];
  doc.forEach((node, _offset, index) => {
    const title = node.textContent.trim();
    if (node.type.name === "heading" && levelOf(node) <= 3 && title) out.push({ index, level: levelOf(node), title });
  });
  return out;
}
// The end of the section below the heading at `at`: the next heading of the
// same or a higher level, else the end of the document.
export function sectionEnd(children: readonly PMNode[], at: number) {
  const level = levelOf(children[at]);
  let end = at + 1;
  while (end < children.length && !(children[end].type.name === "heading" && levelOf(children[end]) <= level)) end++;
  return end;
}
// Where a capture with "#word" goes (#1122): the end of the section of the
// first heading it names, or null when none does (then: the document's end).
export function headingInsertAt(doc: PMNode, word: string | undefined) {
  if (!word) return null;
  const headings = documentHeadings(doc);
  const found = matchHeading(word, headings.map((h) => h.title));
  if (found < 0) return null;
  const children: PMNode[] = [];
  doc.forEach((n) => children.push(n));
  return { heading: headings[found].index, end: sectionEnd(children, headings[found].index) };
}

// The document with the task added. `heading`: below the first heading with
// that text (case does not matter), else a new heading at the end. `under`
// (#1122, a capture's "#word"): at the end of the section of the heading it
// names – never a new heading; without a match as without `under`.
export function appendTask(doc: PMNode, schema: Schema, item: Json, heading = "", options: { under?: string } = {}): PMNode {
  const task = schema.nodeFromJSON(item);
  const list = () => schema.nodes.taskList.create(null, [task]);
  const children: PMNode[] = [];
  doc.content.forEach((n) => children.push(n));
  const kept = isEmptyDoc(children) ? [] : children;
  // Into the task list just before `end`, or a new list at `end`.
  const insertAt = (end: number, from: number) => {
    const before = end - 1 >= from ? kept[end - 1] : undefined;
    if (before?.type.name === "taskList") kept[end - 1] = before.copy(before.content.addToEnd(task));
    else kept.splice(end, 0, list());
  };
  const wanted = heading.trim().toLowerCase();
  const under = kept.length ? headingInsertAt(doc, options.under) : null;
  if (under) insertAt(under.end, under.heading + 1);
  else if (!wanted) insertAt(taskListEnd(kept), 0);
  else {
    const at = kept.findIndex((n) => sameHeading(n, wanted));
    if (at < 0) kept.push(schema.nodes.heading.create({ level: 2 }, schema.text(heading.trim())), list());
    // The section: up to the next heading of the same or a higher level.
    else insertAt(sectionEnd(kept, at), at + 1);
  }
  return doc.type.create(doc.attrs, kept, doc.marks);
}

// Blocks appended at the end of the document (quick capture, #1111): when
// the first is a task list and the document ends with one, its items join
// that list and the rest follows. `merged`: how many items joined (0 when
// the blocks were appended as they are). A document that is only an empty
// paragraph is replaced by a task list, as appendTask does.
//
// `under` (#1122, a capture's "#word"): the same at the end of the section
// of the heading it names instead of the document's end (no match: the
// end). `at`: where the blocks after a joined list start, when that is not
// the document's end – the undo finds them there.
export function appendBlocks(doc: PMNode, nodes: PMNode[], options: { under?: string } = {}): { doc: PMNode; merged: number; at?: number } {
  const children: PMNode[] = [];
  doc.content.forEach((n) => children.push(n));
  const [first, ...rest] = nodes;
  const kept = isEmptyDoc(children) && first?.type.name === "taskList" ? [] : children;
  const place = kept.length ? headingInsertAt(doc, options.under) : null;
  const end = place ? place.end : first?.type.name === "taskList" ? taskListEnd(kept) : kept.length;
  const before = end > (place ? place.heading + 1 : 0) ? kept[end - 1] : undefined;
  const make = (blocks: PMNode[], at: number, merged: number) => ({
    doc: doc.type.create(doc.attrs, blocks, doc.marks),
    merged,
    ...(place && end < kept.length ? { at } : {}),
  });
  if (first?.type.name === "taskList" && before?.type.name === "taskList" && first.childCount) {
    const joined = [...kept];
    joined[end - 1] = before.copy(before.content.append(first.content));
    return make([...joined.slice(0, end), ...rest, ...joined.slice(end)], end, first.childCount);
  }
  return make([...kept.slice(0, end), ...nodes, ...kept.slice(end)], end, 0);
}

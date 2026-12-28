// "Titel bearbeiten" in My tasks (#962): a task's text changed outside its
// document. Only the part of the task's own line (its first paragraph)
// that really changed is replaced: the text before and after keeps its
// marks (bold, links …), a mention (@Name, the task's person) or another
// inline node stays where it was unless its text was taken out, and
// nothing else of the document – the subtasks, the other paragraphs of
// the item, the other blocks – is touched.
//
// The line as My tasks shows it (modules/tasks/doc-tasks.ts lineOf): text, mentions
// as "@Name", hard breaks as a space, other inline nodes as nothing, runs
// of white space as one and trimmed. The new text is compared with it:
// the common start and end stay, the middle is replaced.
import type { Mark, Node as PMNode } from "@tiptap/pm/model";

type Item = { kind: "char"; ch: string; marks: readonly Mark[] } | { kind: "node"; node: PMNode; text: string };
// What an inline node shows in the line.
const shownText = (node: PMNode) =>
  node.type.name === "mention" ? `@${String(node.attrs.label || "")}` : node.type.name === "hardBreak" ? " " : "";

// The new text as it is stored: one line, white space as single spaces.
export const cleanTaskText = (text: string) => text.replace(/\s+/g, " ").trim();

// The paragraph with `next` instead of `line` (the text My tasks showed),
// or null when the paragraph no longer shows `line`.
export function editTaskLine(paragraph: PMNode, line: string, next: string): PMNode | null {
  const schema = paragraph.type.schema;
  const items: Item[] = [];
  paragraph.forEach((child) => {
    if (child.isText) for (const ch of child.text!) items.push({ kind: "char", ch, marks: child.marks });
    else items.push({ kind: "node", node: child, text: shownText(child) });
  });
  // The shown line, each character with the item it comes from.
  const raw: { ch: string; at: number }[] = [];
  items.forEach((item, at) => {
    if (item.kind === "char") raw.push({ ch: item.ch, at });
    else for (const ch of item.text) raw.push({ ch, at });
  });
  const shown: { ch: string; at: number }[] = [];
  for (const unit of raw) {
    if (/\s/.test(unit.ch)) {
      if (!shown.length || /\s/.test(shown[shown.length - 1].ch)) continue;
      shown.push({ ch: " ", at: unit.at });
    } else shown.push(unit);
  }
  while (shown.length && shown[shown.length - 1].ch === " ") shown.pop();
  if (shown.map((u) => u.ch).join("") !== line) return null;
  const text = cleanTaskText(next);
  if (text === line) return paragraph;
  // The common start and end, by whole characters as `shown` counts them:
  // an emoji is one, though two units of the string.
  const old = shown.map((u) => u.ch),
    fresh = [...text];
  let start = 0;
  while (start < old.length && start < fresh.length && old[start] === fresh[start]) start++;
  let end = 0;
  while (end < old.length - start && end < fresh.length - start && old[old.length - 1 - end] === fresh[fresh.length - 1 - end]) end++;
  let from = start,
    to = old.length - end;
  // Never half a mention: the whole node is in the changed part.
  while (from > 0 && from < shown.length && shown[from - 1].at === shown[from].at && items[shown[from].at].kind === "node") from--;
  while (to > 0 && to < shown.length && shown[to - 1].at === shown[to].at && items[shown[to].at].kind === "node") to++;
  let replacement = fresh.slice(from, fresh.length - (old.length - to)).join("");
  // The items replaced: from the first shown character changed to the last
  // one, with the white space folded into it.
  const first = from < shown.length ? shown[from].at : shown.length ? shown[shown.length - 1].at + 1 : items.length;
  let last = to > from ? shown[to - 1].at + 1 : first;
  // White space at the end of the changed part goes with it.
  if (to > from && shown[to - 1].ch === " ") {
    while (last < items.length) {
      const item = items[last];
      if (item.kind !== "char" || !/\s/.test(item.ch)) break;
      last++;
    }
  }
  // The marks of the new text: those of the text it replaces, else of the
  // text it continues.
  const before = items.slice(0, first).reverse().find((i) => i.kind === "char");
  const inside = items.slice(first, last).find((i) => i.kind === "char");
  const marks = (inside?.kind === "char" ? inside.marks : before?.kind === "char" ? before.marks : undefined) ?? [];
  const out: Item[] = items.slice(0, first);
  const chars = (s: string) => {
    for (const ch of s) out.push({ kind: "char", ch, marks });
  };
  for (const item of items.slice(first, last)) {
    if (item.kind !== "node") continue;
    // A node that shows nothing (an inline image, an emoji …) stays.
    if (!item.text) {
      out.push(item);
      continue;
    }
    // A mention kept in the new text keeps its place there.
    const at = item.text.trim() ? replacement.indexOf(item.text) : -1;
    if (at < 0) continue;
    chars(replacement.slice(0, at));
    out.push(item);
    replacement = replacement.slice(at + item.text.length);
  }
  chars(replacement);
  out.push(...items.slice(last));
  // Back to nodes: neighbouring characters with the same marks as one text.
  const content: PMNode[] = [];
  let run = "";
  let runMarks: readonly Mark[] | null = null;
  const flush = () => {
    if (run && runMarks) content.push(schema.text(run, runMarks));
    run = "";
    runMarks = null;
  };
  for (const item of out) {
    if (item.kind === "node") {
      flush();
      content.push(item.node);
      continue;
    }
    if (runMarks && (runMarks === item.marks || (runMarks.length === item.marks.length && runMarks.every((m, i) => m.eq(item.marks[i]))))) run += item.ch;
    else {
      flush();
      run = item.ch;
      runMarks = item.marks;
    }
  }
  flush();
  return paragraph.type.create(paragraph.attrs, content, paragraph.marks);
}

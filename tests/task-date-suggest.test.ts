// A date typed at the end of a task's line, offered as its due date (#996,
// lib/task-date-suggest.ts): the words My tasks understands, only at the
// very end, and only in the line of a task – not in code, links or other
// paragraphs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import type { Node } from "@tiptap/pm/model";
import { documentSchema } from "../lib/document-schema";
import { taskDateAt, trailingTaskDate } from "../lib/task-date-suggest";

const today = "2026-12-08"; // a Tuesday
const at = (text: string, locale = "de") => {
  const hit = trailingTaskDate(text, { today, locale });
  return hit && { rest: text.slice(0, hit.start), raw: hit.raw, due: hit.due, repeat: hit.repeat, time: hit.time };
};

test("a date at the end of the text, the text before it kept (German, English, ISO)", () => {
  assert.deepEqual(at("Bericht morgen"), { rest: "Bericht", raw: "morgen", due: "2026-12-09", repeat: null, time: undefined });
  assert.deepEqual(at("Bericht bis morgen"), { rest: "Bericht", raw: "bis morgen", due: "2026-12-09", repeat: null, time: undefined });
  assert.equal(at("Angebot Fr. 14 Uhr")?.due, "2026-12-11");
  assert.equal(at("Angebot Fr. 14 Uhr")?.time, "14:00");
  assert.equal(at("Angebot Fr. 14 Uhr")?.rest, "Angebot");
  assert.equal(at("Angebot Freitag")?.due, "2026-12-11");
  assert.equal(at("Anrufen in 3 Tagen")?.due, "2026-12-11");
  assert.deepEqual(at("Call the bank in 3 days", "en"), { rest: "Call the bank", raw: "in 3 days", due: "2026-12-11", repeat: null, time: undefined });
  assert.equal(at("Report tomorrow 3pm", "en")?.due, "2026-12-09");
  assert.equal(at("Review 2026-12-24")?.due, "2026-12-24");
  assert.equal(at("Treffen am 24.12.")?.due, "2026-12-24");
  assert.equal(at("Planung nächste Woche")?.due, "2026-12-14");
});

test("repeats as in My tasks (#978), alone or with a date", () => {
  assert.deepEqual(at("Müll rausbringen jeden Montag"), { rest: "Müll rausbringen", raw: "jeden Montag", due: "2026-12-14", repeat: "weekly/1/d=1", time: undefined });
  assert.deepEqual(at("Blumen gießen morgen täglich"), { rest: "Blumen gießen", raw: "morgen täglich", due: "2026-12-09", repeat: "daily/1", time: undefined });
  assert.equal(at("Water the plants every week", "en")?.repeat, "weekly/1");
});

test("nothing when the date is not the end, is the whole line, or is only a time", () => {
  for (const text of ["Bericht morgen ", "morgen", "Morgen fertig machen", "Zahlen um 15 Uhr", "Seite 3", "Version 2.0", "Kapitel 2026", "Mail an Mo", "I may", "", "Treffen mit Anna"])
    assert.equal(at(text), null, text);
});

const schema = documentSchema();
const t = (text: string, marks: string[] = []) => schema.text(text, marks.map((m) => (m === "link" ? schema.marks.link.create({ href: "https://example.org" }) : schema.marks[m].create())));
const p = (...content: Node[]) => schema.nodes.paragraph.create(null, content);
const task = (...content: Node[]) => schema.nodes.taskItem.create({ checked: false }, content);
const stateAtEnd = (doc: Node, inParagraph = 0) => {
  let end = -1,
    seen = -1;
  doc.descendants((node, pos) => {
    if (node.type.name === "paragraph" && ++seen === inParagraph) end = pos + node.nodeSize - 1;
    return true;
  });
  return EditorState.create({ doc, selection: TextSelection.create(doc, end) });
};

test("in the editor: only in a task's own line, not in code or a link", () => {
  const list = (...items: Node[]) => schema.nodes.doc.create(null, schema.nodes.taskList.create(null, items));
  // In a task: the words' range and the task.
  const state = stateAtEnd(list(task(p(t("Bericht morgen")))));
  const found = taskDateAt(state, "de", today)!;
  assert.equal(state.doc.textBetween(found.from, found.to), " morgen");
  assert.equal(state.doc.nodeAt(found.taskPos)?.type.name, "taskItem");
  assert.equal(found.hit.due, "2026-12-09");
  // A mention before the words counts as one character.
  const withMention = stateAtEnd(list(task(p(t("Mit "), schema.nodes.mention.create({ userId: "u1", label: "Ana" }), t(" reden morgen")))));
  const hit = taskDateAt(withMention, "de", today)!;
  assert.equal(withMention.doc.textBetween(hit.from, hit.to), " morgen");
  // Not in a plain paragraph, not in a task's second paragraph.
  assert.equal(taskDateAt(stateAtEnd(schema.nodes.doc.create(null, p(t("Bericht morgen")))), "de", today), null);
  assert.equal(taskDateAt(stateAtEnd(list(task(p(t("Bericht")), p(t("Notiz morgen")))), 1), "de", today), null);
  // Not in inline code or a link.
  assert.equal(taskDateAt(stateAtEnd(list(task(p(t("Bericht "), t("morgen", ["code"]))))), "de", today), null);
  assert.equal(taskDateAt(stateAtEnd(list(task(p(t("Bericht "), t("morgen", ["link"]))))), "de", today), null);
  // Not with the caret before the end of the line.
  const doc = list(task(p(t("Bericht morgen"))));
  assert.equal(taskDateAt(EditorState.create({ doc, selection: TextSelection.create(doc, 5) }), "de", today), null);
});

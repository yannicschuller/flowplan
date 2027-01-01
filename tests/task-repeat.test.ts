// Recurring tasks in documents (#810): the rule, its next dates, the short
// syntax in text, Markdown, and ticking one off in the editor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "@tiptap/pm/state";
import { history, undo } from "@tiptap/pm/history";
import type { Node } from "@tiptap/pm/model";
import { documentSchema } from "../lib/document-schema";
import { firstTaskDue, formatTaskRepeat, nextRepeatDay, nextTaskDue, parseTaskRepeat, repeatUnit, taskRepeatText, taskRepeatValue, type TaskRepeat } from "../lib/task-repeat";
import { findRepeatPhrase, repeatPhrase, withoutPhrase } from "../lib/task-repeat-parse";
import { nextOccurrence } from "../lib/recurrence";
import { repeatTicked, taskRepeatPlugin } from "../lib/task-repeat-plugin";
import { nextRepeatTask } from "../lib/task-repeat-node";
import { markdownToHtml } from "../lib/markdown-import";
import { htmlToMarkdown } from "../lib/markdown";

const en = (_de: string, english: string) => english;
const de = (german: string) => german;

test("rules are stored as short text and read back", () => {
  const rules: TaskRepeat[] = [
    { freq: "daily", interval: 1 },
    { freq: "weekly", interval: 2, weekdays: [1, 3] },
    { freq: "monthly", interval: 1, day: 31, done: true },
    { freq: "yearly", interval: 3 },
  ];
  for (const rule of rules) assert.deepEqual(parseTaskRepeat(formatTaskRepeat(rule)), rule);
  assert.equal(formatTaskRepeat({ freq: "weekly", interval: 1, weekdays: [1, 2, 3, 4, 5] }), "weekly/1/d=1,2,3,4,5");
  // Unknown or broken text is no rule; objects are normalised.
  for (const bad of ["", "hourly/1", "weekly/x", "weekly/1/d=8", "daily/1/foo", 7, null]) assert.equal(parseTaskRepeat(bad), null);
  assert.equal(taskRepeatValue({ freq: "weekly", interval: 1, weekdays: [3, 1, 3], day: 5 }), "weekly/1/d=1,3");
  assert.equal(taskRepeatValue({ freq: "daily", interval: 500 }), "daily/1");
});

test("the next date agrees with repeating records, month ends included", () => {
  const rules: TaskRepeat[] = [
    { freq: "daily", interval: 1 },
    { freq: "daily", interval: 3 },
    { freq: "weekly", interval: 1 },
    { freq: "weekly", interval: 2, weekdays: [2, 5] },
    { freq: "weekly", interval: 1, weekdays: [1, 2, 3, 4, 5] },
    { freq: "monthly", interval: 1 },
    { freq: "monthly", interval: 1, day: 31 },
    { freq: "monthly", interval: 2, day: 30 },
    { freq: "yearly", interval: 1, day: 29 },
  ];
  const days: string[] = [];
  for (let d = new Date(Date.UTC(2027, 11, 20)); d < new Date(Date.UTC(2028, 3, 5)); d.setUTCDate(d.getUTCDate() + 1)) days.push(d.toISOString().slice(0, 10));
  for (const rule of rules) for (const day of days) assert.equal(nextRepeatDay(day, rule), nextOccurrence(day, rule), `${formatTaskRepeat(rule)} from ${day}`);
  // 31 Jan → 29 Feb (leap year) → 31 Mar on the last day.
  const last: TaskRepeat = { freq: "monthly", interval: 1, day: 31 };
  assert.equal(nextRepeatDay("2028-01-31", last), "2028-02-29");
  assert.equal(nextRepeatDay("2028-02-29", last), "2028-03-31");
  assert.equal(nextRepeatDay("2027-02-28", last), "2027-03-31");
  // 29 Feb yearly: 28 Feb in common years, 29 Feb again in leap years.
  assert.equal(nextRepeatDay("2028-02-29", { freq: "yearly", interval: 1, day: 29 }), "2029-02-28");
  assert.equal(nextRepeatDay("2031-02-28", { freq: "yearly", interval: 1, day: 29 }), "2032-02-29");
  // Every weekday: Friday → Monday. Across the change to summer time
  // (Europe, 28 Mar 2027) days stay days.
  assert.equal(nextRepeatDay("2027-03-26", { freq: "weekly", interval: 1, weekdays: [1, 2, 3, 4, 5] }), "2027-03-29");
  assert.equal(nextRepeatDay("2027-03-27", { freq: "daily", interval: 1 }), "2027-03-28");
});

test("fixed schedule counts from the due date, 'after completion' from today", () => {
  const weekly: TaskRepeat = { freq: "weekly", interval: 1 };
  assert.equal(nextTaskDue(weekly, "2027-05-03", "2027-05-12"), "2027-05-10");
  assert.equal(nextTaskDue({ ...weekly, done: true }, "2027-05-03", "2027-05-12"), "2027-05-19");
  // Without a due date: from today.
  assert.equal(nextTaskDue(weekly, null, "2027-05-12"), "2027-05-19");
  // The first due date of a new task.
  assert.equal(firstTaskDue({ freq: "weekly", interval: 1, weekdays: [1] }, "2027-05-12"), "2027-05-17");
  assert.equal(firstTaskDue({ freq: "weekly", interval: 1, weekdays: [3] }, "2027-05-12"), "2027-05-12");
  assert.equal(firstTaskDue({ freq: "monthly", interval: 1, day: 31 }, "2027-02-10"), "2027-02-28");
  assert.equal(firstTaskDue({ freq: "monthly", interval: 1, day: 5 }, "2027-02-10"), "2027-03-05");
  assert.equal(firstTaskDue({ freq: "daily", interval: 1 }, "2027-02-10"), "2027-02-10");
});

test("the rule in words", () => {
  assert.equal(taskRepeatText({ freq: "weekly", interval: 1, weekdays: [1, 2, 3, 4, 5] }, en), "Every weekday");
  assert.equal(taskRepeatText({ freq: "weekly", interval: 1, weekdays: [1, 4] }, de), "Jeden Mo, Do");
  // One weekday in full, several short; not the two letters of the buttons (#2060).
  assert.equal(taskRepeatText({ freq: "weekly", interval: 1, weekdays: [4] }, en), "Every Thursday");
  assert.equal(taskRepeatText({ freq: "weekly", interval: 1, weekdays: [2, 4] }, en), "Every Tue, Thu");
  assert.equal(taskRepeatText({ freq: "weekly", interval: 2, weekdays: [5] }, en), "Every 2 weeks: Friday");
  assert.equal(taskRepeatText({ freq: "monthly", interval: 1, day: 31, done: true }, de), "Monatlich am letzten Tag · nach Erledigung");
  assert.equal(taskRepeatText({ freq: "daily", interval: 3 }, en), "Every 3 days");
});

test("the unit beside the interval is singular for one (#2060)", () => {
  for (const [freq, one, many] of [["daily", "day", "days"], ["weekly", "week", "weeks"], ["monthly", "month", "months"], ["yearly", "year", "years"]] as const) {
    assert.equal(repeatUnit(freq, 1, en), one);
    assert.equal(repeatUnit(freq, 2, en), many);
  }
});

test("the short syntax in German, English and French", () => {
  const cases: [string, string, string][] = [
    ["Müll rausbringen jeden Montag", "weekly/1/d=1", "Müll rausbringen"],
    ["Gießen montags und donnerstags", "weekly/1/d=1,4", "Gießen"],
    ["Report every 2 weeks on friday", "weekly/2/d=5", "Report"],
    ["Standup every weekday", "weekly/1/d=1,2,3,4,5", "Standup"],
    ["Zeiten erfassen werktags", "weekly/1/d=1,2,3,4,5", "Zeiten erfassen"],
    ["Miete monatlich am letzten Tag", "monthly/1/m=31", "Miete"],
    ["Rent every month on the 15th", "monthly/1/m=15", "Rent"],
    ["Pflanzen alle 3 Tage nach Erledigung", "daily/3/done", "Pflanzen"],
    ["Water plants every 3 days when done", "daily/3/done", "Water plants"],
    ["Steuer jährlich", "yearly/1", "Steuer"],
    ["Backup jeden Tag", "daily/1", "Backup"],
    ["Facture chaque lundi", "weekly/1/d=1", "Facture"],
    ["Rapport tous les mois", "monthly/1", "Rapport"],
    ["Ménage toutes les 2 semaines", "weekly/2", "Ménage"],
  ];
  for (const [text, rule, rest] of cases) {
    const found = findRepeatPhrase(text);
    assert.ok(found, text);
    assert.equal(formatTaskRepeat(found.rule), rule, text);
    assert.equal(withoutPhrase(text, found), rest, text);
  }
  // A plain weekday is a date, not a rule; words that only contain a unit are not one either.
  for (const text of ["Anrufen Montag", "Call on Monday", "Everyday carry", "Allemagne"]) assert.equal(findRepeatPhrase(text), null, text);
  // Obsidian Tasks' words round-trip.
  for (const rule of ["weekly/1/d=1,5", "monthly/1/m=31", "monthly/2/m=15", "daily/3/done", "weekly/1/d=1,2,3,4,5", "yearly/1"]) {
    const phrase = repeatPhrase(parseTaskRepeat(rule)!);
    assert.equal(formatTaskRepeat(findRepeatPhrase(phrase)!.rule), rule, phrase);
  }
});

test("Markdown keeps the rule as Obsidian Tasks writes it", () => {
  const html = '<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2027-05-03" data-repeat="weekly/1/d=1"><p>Müll</p></li></ul>';
  const md = htmlToMarkdown(html, { url: (url) => url, linked: () => null });
  assert.match(md, /- \[ \] Müll 🔁 every week on Monday 📅 2027-05-03/);
  const back = markdownToHtml(md);
  assert.match(back, /data-due="2027-05-03"/);
  assert.match(back, /data-repeat="weekly\/1\/d=1"/);
  assert.doesNotMatch(back, /🔁/);
});

const schema = documentSchema();
const p = (text: string) => schema.nodes.paragraph.create(null, schema.text(text));
const item = (text: string, attrs: Record<string, unknown> = {}, ...sub: Node[]) =>
  schema.nodes.taskItem.create({ checked: false, ...attrs }, [p(text), ...(sub.length ? [schema.nodes.taskList.create(null, sub)] : [])]);
const doc = (...items: Node[]) => schema.nodes.doc.create(null, schema.nodes.taskList.create(null, items));
const tasksOf = (d: Node) => {
  const out: { text: string; checked: boolean; due: string | null; repeat: string | null }[] = [];
  d.descendants((n) => {
    if (n.type.name === "taskItem") out.push({ text: n.firstChild!.textContent, checked: !!n.attrs.checked, due: n.attrs.due, repeat: n.attrs.repeat });
    return true;
  });
  return out;
};

test("the repeat attribute survives HTML", () => {
  const node = schema.nodeFromJSON({ type: "taskItem", attrs: { repeat: "monthly/1/m=31" }, content: [{ type: "paragraph" }] });
  assert.equal(node.attrs.repeat, "monthly/1/m=31");
});

test("ticking a recurring task inserts the next one right after it, as one undo step", () => {
  let state = EditorState.create({
    schema,
    doc: doc(item("Müll", { due: "2027-05-03", repeat: "weekly/1/d=1", blockId: "b1" }, item("Tonne", { blockId: "b2" })), item("Anderes")),
  });
  const before = state.doc;
  const tick = state.tr.setNodeMarkup(1, undefined, { ...state.doc.nodeAt(1)!.attrs, checked: true });
  const next = state.apply(tick);
  const extra = repeatTicked([tick], state, next, "2027-05-04");
  assert.ok(extra);
  state = next.apply(extra);
  assert.deepEqual(tasksOf(state.doc), [
    { text: "Müll", checked: true, due: "2027-05-03", repeat: null },
    { text: "Tonne", checked: false, due: null, repeat: null },
    { text: "Müll", checked: false, due: "2027-05-10", repeat: "weekly/1/d=1" },
    { text: "Tonne", checked: false, due: null, repeat: null },
    { text: "Anderes", checked: false, due: null, repeat: null },
  ]);
  // The copy gets new block ids.
  const copy = state.doc.firstChild!.child(1);
  assert.equal(copy.attrs.blockId, null);
  assert.equal(copy.lastChild!.firstChild!.attrs.blockId, null);
  // Unticking and ticking the old one again adds nothing.
  const untick = state.tr.setNodeMarkup(1, undefined, { ...state.doc.nodeAt(1)!.attrs, checked: false });
  const s2 = state.apply(untick);
  assert.equal(repeatTicked([untick], state, s2, "2027-05-04"), null);

  // With the plugins in the state (as in the editor): one undo step.
  let live = EditorState.create({ schema, doc: before, plugins: [history(), taskRepeatPlugin()] });
  live = live.apply(live.tr.setNodeMarkup(1, undefined, { ...live.doc.nodeAt(1)!.attrs, checked: true }));
  assert.equal(tasksOf(live.doc).length, 5);
  let undone: EditorState | null = null;
  undo(live, (tr) => (undone = live.apply(tr)));
  assert.ok(undone);
  assert.ok((undone as EditorState).doc.eq(before));
});
test("a task pasted already done, and changes of others, make no copy", () => {
  const state = EditorState.create({ schema, doc: doc(item("Erst")) });
  const done = item("Fertig", { checked: true, repeat: "daily/1" });
  const tr = state.tr.insert(state.doc.firstChild!.nodeSize - 1, done);
  assert.equal(repeatTicked([tr], state, state.apply(tr), "2027-05-04"), null);
});

test("the next task is open, without journal marks, due on the next day", () => {
  const ticked = item("Gießen", { checked: true, due: "2027-05-03", repeat: "daily/2/done", journalSince: "2027-05-01", status: null });
  const next = nextRepeatTask(ticked, "2027-05-06")!;
  assert.equal(next.attrs.checked, false);
  assert.equal(next.attrs.journalSince, null);
  assert.equal(next.attrs.due, "2027-05-08");
  assert.equal(next.attrs.repeat, "daily/2/done");
  assert.equal(nextRepeatTask(item("Ohne"), "2027-05-06"), null);
});

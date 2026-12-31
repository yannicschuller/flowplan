// "Erledigte löschen" / "Delete checked items" (#1052, lib/task-delete-checked.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import type { Node } from "@tiptap/pm/model";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-delete-checked-"));
const { documentSchema } = await import("../lib/document-schema");
const { statusAttrs, taskStatusOf } = await import("../lib/task-status");
const { blockMenuTasks, checklistTasks, selectionTasks } = await import("../lib/task-bulk");
const { canDeleteChecked, checkedRemoval, deleteCheckedQuestion, deleteCheckedTasks, sameTasks } = await import("../lib/task-delete-checked");

const schema = documentSchema();
const p = (text: string) => schema.nodes.paragraph.create(null, schema.text(text));
const task = (text: string, status: Parameters<typeof statusAttrs>[0] = "open", ...sub: Node[]) =>
  schema.nodes.taskItem.create(statusAttrs(status), [p(text), ...(sub.length ? [schema.nodes.taskList.create(null, sub)] : [])]);
const tasks = (...items: Node[]) => schema.nodes.taskList.create(null, items);
const doc = (...blocks: Node[]) => schema.nodes.doc.create(null, blocks);
const posOf = (d: Node, text: string) => {
  let at = -1;
  d.descendants((n, pos) => {
    if (at < 0 && n.type.name === "taskItem" && n.firstChild?.textContent === text) at = pos;
    return at < 0;
  });
  return at;
};
// The tasks as an outline: "  " per level, then text and state.
const outline = (d: Node) => {
  const out: string[] = [];
  const walk = (node: Node, depth: number) =>
    node.forEach((child) => {
      if (child.type.name === "taskItem") {
        out.push(`${"  ".repeat(depth)}${child.firstChild!.textContent}:${taskStatusOf(child.attrs)}`);
        walk(child, depth + 1);
      } else if (child.type.name === "taskList") walk(child, depth);
      else if (!child.isTextblock) walk(child, depth);
    });
  walk(d, 0);
  return out;
};
const run = (d: Node, at: string) => {
  const state = EditorState.create({ schema, doc: d });
  const positions = checklistTasks(d, posOf(d, at));
  const tr = deleteCheckedTasks(state, positions);
  return { positions, tr, after: tr ? state.apply(tr).doc : d };
};

test("only the checked items of that one checklist go", () => {
  const d = doc(
    p("Einkauf"),
    tasks(task("Milch", "done"), task("Brot"), task("Eier", "cancelled"), task("Butter", "progress"), task("Käse", "deferred")),
    p("Sonst"),
    tasks(task("Anderes", "done")),
  );
  const { tr, after, positions } = run(d, "Brot");
  assert.ok(tr);
  assert.deepEqual(outline(after), ["Brot:open", "Butter:progress", "Käse:deferred", "Anderes:done"], "the other list keeps its checked task");
  assert.deepEqual(checkedRemoval(d, positions), { removed: 2, moved: 0 });
  assert.equal(after.child(0).textContent, "Einkauf");
  assert.equal(after.child(2).textContent, "Sonst");
});

test("one transaction (one undo step) with replace steps only", () => {
  const d = doc(tasks(task("A", "done"), task("B"), task("C", "done"), task("D")));
  const { tr, after } = run(d, "B");
  assert.ok(tr);
  assert.deepEqual(outline(after), ["B:open", "D:open"]);
  // Undo inverts the steps of the one transaction.
  let back = after;
  for (let i = tr.steps.length - 1; i >= 0; i--) back = tr.steps[i].invert(tr.docs[i]).apply(back).doc!;
  assert.ok(back.eq(d));
});

test("a checked task takes its checked subtasks with it", () => {
  const d = doc(tasks(task("Koffer", "done", task("Socken", "done"), task("Hemden", "cancelled", task("Weiß", "done"))), task("Pass")));
  const { after, positions } = run(d, "Pass");
  assert.deepEqual(outline(after), ["Pass:open"]);
  assert.deepEqual(checkedRemoval(d, positions), { removed: 4, moved: 0 });
});

test("open subtasks of a checked task stay and move up to its place", () => {
  const d = doc(
    tasks(
      task("Vorher"),
      task("Koffer", "done", task("Socken", "done"), task("Hemden", "open", task("Weiß", "done"), task("Blau")), task("Gürtel", "progress")),
      task("Nachher"),
    ),
  );
  const { after, positions } = run(d, "Vorher");
  assert.deepEqual(outline(after), ["Vorher:open", "Hemden:open", "  Blau:open", "Gürtel:progress", "Nachher:open"]);
  // Koffer, Socken and Weiß go; Hemden and Gürtel move up.
  assert.deepEqual(checkedRemoval(d, positions), { removed: 3, moved: 2 });
});

test("open tasks below checked ones on several levels end up on the level of the outermost checked one", () => {
  const d = doc(tasks(task("Projekt", "open", task("Phase", "done", task("Schritt", "done", task("Rest"))))));
  const { after } = run(d, "Projekt");
  assert.deepEqual(outline(after), ["Projekt:open", "  Rest:open"]);
});

test("checked subtasks of an open task go, a sublist left empty goes too", () => {
  const d = doc(tasks(task("Reise", "open", task("Pass", "done"), task("Ticket", "done")), task("Karte", "open", task("Stift", "done"), task("Block"))));
  const { after } = run(d, "Reise");
  assert.deepEqual(outline(after), ["Reise:open", "Karte:open", "  Block:open"]);
  const reise = after.child(0).child(0);
  assert.equal(reise.childCount, 1, "no empty task list left behind");
  assert.ok(after.check() === undefined);
});

test("a checked task's other blocks go with it", () => {
  const item = schema.nodes.taskItem.create(statusAttrs("done"), [p("Notiz"), p("mehr Text"), tasks(task("Offen"))]);
  const d = doc(tasks(item, task("B")));
  const { after } = run(d, "B");
  assert.deepEqual(outline(after), ["Offen:open", "B:open"]);
  assert.ok(!after.textContent.includes("mehr Text"));
});

test("a list with only checked tasks goes as a whole; an empty page keeps a paragraph", () => {
  const d = doc(p("Oben"), tasks(task("A", "done"), task("B", "done")), p("Unten"));
  const { after } = run(d, "A");
  assert.equal(after.childCount, 2);
  assert.deepEqual(outline(after), []);
  const only = doc(tasks(task("A", "done")));
  const out = run(only, "A").after;
  assert.equal(out.childCount, 1);
  assert.equal(out.child(0).type.name, "paragraph");
  out.check();
});

test("nothing checked: greyed out and no change", () => {
  const d = doc(tasks(task("A"), task("B", "progress"), task("C", "deferred")));
  const positions = checklistTasks(d, posOf(d, "A"));
  assert.equal(canDeleteChecked(d, positions), false);
  assert.deepEqual(checkedRemoval(d, positions), { removed: 0, moved: 0 });
  assert.equal(run(d, "A").tr, null);
  assert.equal(canDeleteChecked(d, []), false);
  const checked = doc(tasks(task("A"), task("B", "done")));
  assert.equal(canDeleteChecked(checked, checklistTasks(checked, 1)), true);
});

test("a continued journal task shown open, or carried over before #536, stays", () => {
  const continued = schema.nodes.taskItem.create({ ...statusAttrs("cancelled"), journalContinued: "2026-12-10", journalWas: "open" }, [p("Weiter")]);
  const legacy = schema.nodes.taskItem.create({ ...statusAttrs("cancelled"), journalContinued: "2026-11-02" }, [p("Alt")]);
  const d = doc(tasks(continued, task("Fertig", "done"), legacy));
  const { after } = run(d, "Fertig");
  assert.equal(after.childCount, 1);
  assert.deepEqual(outline(after), ["Weiter:cancelled", "Alt:cancelled"]);
});

test("the chosen blocks or the selection limit it like the other bulk actions", () => {
  const d = doc(tasks(task("A", "done"), task("B", "done"), task("C", "done")));
  // Several chosen blocks: only the tasks inside them.
  const chosen = blockMenuTasks(d, [posOf(d, "A"), posOf(d, "B")]);
  const state = EditorState.create({ schema, doc: d });
  const after = state.apply(deleteCheckedTasks(state, chosen)!).doc;
  assert.deepEqual(outline(after), ["C:done"]);
  // A selection over A and B.
  const sel = state.apply(state.tr.setSelection(TextSelection.create(d, posOf(d, "A") + 3, posOf(d, "B") + 3)));
  assert.deepEqual(outline(sel.apply(deleteCheckedTasks(sel, selectionTasks(sel))!).doc), ["C:done"]);
});

test("inside a column or callout the container keeps a block", () => {
  const callout = schema.nodes.callout.create(null, [tasks(task("A", "done"))]);
  const d = doc(p("x"), callout);
  const { after } = run(d, "A");
  after.check();
  assert.equal(after.child(1).type.name, "callout");
  assert.equal(after.child(1).child(0).type.name, "paragraph");
});

test("positions still hold only while the tasks are unchanged", () => {
  const d = doc(p("x"), tasks(task("A", "done"), task("B")));
  const positions = checklistTasks(d, posOf(d, "A"));
  const later = doc(p("x"), tasks(task("A", "done"), task("B")), p("neu"));
  assert.equal(sameTasks(d, later, positions), true, "an edit after the list");
  const shifted = doc(p("xy"), tasks(task("A", "done"), task("B")));
  assert.equal(sameTasks(d, shifted, positions), false, "an edit before it moves the tasks");
  const ticked = doc(p("x"), tasks(task("A", "done"), task("B", "done")));
  assert.equal(sameTasks(d, ticked, positions), false, "a task ticked meanwhile");
});

test("the question names the count and the open subtasks that stay", () => {
  const t = (_de: string, en: string) => en;
  assert.match(deleteCheckedQuestion(t, { removed: 1, moved: 0 }, "").text, /^Delete 1 checked item\?/);
  const many = deleteCheckedQuestion(t, { removed: 3, moved: 2 }, " (Ctrl + Z)");
  assert.match(many.text, /^Delete 3 checked items\? Open subtasks stay/);
  // The keys as the device writes them, nothing without a keyboard.
  assert.match(many.text, / This can be undone \(Ctrl \+ Z\)\.$/);
  assert.match(deleteCheckedQuestion(t, { removed: 1, moved: 0 }, "").text, / This can be undone\.$/);
  assert.equal(many.confirm, "Delete");
  const de = (german: string) => german;
  assert.match(deleteCheckedQuestion(de, { removed: 3, moved: 0 }, "").text, /^3 erledigte Aufgaben löschen\?/);
});

// Stored documents outside the editor (published pages, templates, feeds,
// exports): the box of a task is named, as in the editor.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
after(async () => {
  await win.happyDOM.close();
});
const { labelTasks } = await import("../lib/document-html");

const names = (items: string) => {
  const div = win.document.createElement("div");
  div.innerHTML = `<ul data-type="taskList">${items}</ul>`;
  labelTasks(div as unknown as HTMLElement);
  return [...div.querySelectorAll("input")].map((box) => box.getAttribute("aria-label"));
};
const task = (attrs: string, content: string) => `<li data-type="taskItem" ${attrs}><label><input type="checkbox"><span></span></label><div>${content}</div></li>`;

test("a task's box says its state and its text, without the sub-tasks", () => {
  const inner = `<ul data-type="taskList">${task('data-checked="true"', "<p>Innen</p>")}</ul>`;
  assert.deepEqual(names(task('data-checked="false"', `<p>Milch <strong>holen</strong></p>${inner}`)), ["Offen: Milch holen", "Erledigt: Innen"]);
});

test("every state, an unknown symbol and an empty task have a name", () => {
  assert.deepEqual(
    names(
      task('data-checked="false" data-status="progress"', "<p>A</p>") +
        task('data-checked="true" data-status="cancelled"', "<p>B</p>") +
        task('data-checked="false" data-status="deferred"', "<p>C</p>") +
        task('data-checked="false" data-symbol="?"', "<p>D</p>") +
        task('data-checked="true" data-status="cancelled" data-journal-continued="2026-10-02" data-journal-was="open"', "<p>E</p>") +
        task('data-checked="false"', "<p></p>"),
    ),
    ["In Arbeit: A", "Abgebrochen: B", "Verschoben: C", "Offen [?]: D", "Offen: E", "Offen: Leere Aufgabe"],
  );
});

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
  return [...div.querySelectorAll("input")].map((box) => `${box.hasAttribute("checked") ? "x" : "-"} ${box.getAttribute("aria-label")}`);
};
// As stored: a closed task's box is ticked.
const task = (attrs: string, content: string) =>
  `<li data-type="taskItem" ${attrs}><label><input type="checkbox"${attrs.includes('data-checked="true"') ? ' checked="checked"' : ""}><span></span></label><div>${content}</div></li>`;

test("a task's box says its state and its text, without the sub-tasks", () => {
  const inner = `<ul data-type="taskList">${task('data-checked="true"', "<p>Innen</p>")}</ul>`;
  assert.deepEqual(names(task('data-checked="false"', `<p>Milch <strong>holen</strong></p>${inner}`)), ["- Offen: Milch holen", "x Erledigt: Innen"]);
});

test("every state, an unknown symbol and an empty task have a name", () => {
  assert.deepEqual(
    names(
      task('data-checked="false" data-status="progress"', "<p>A</p>") +
        task('data-checked="true" data-status="cancelled"', "<p>B</p>") +
        task('data-checked="false" data-status="deferred"', "<p>C</p>") +
        task('data-checked="false" data-symbol="?"', "<p>D</p>") +
        task('data-checked="false"', "<p></p>"),
    ),
    ["- In Arbeit: A", "x Abgebrochen: B", "- Verschoben: C", "- Offen [?]: D", "- Offen: Leere Aufgabe"],
  );
});

test("a journal task copied on to a later day shows the state it kept, not that it is closed", () => {
  const copied = 'data-checked="true" data-status="cancelled" data-journal-continued="2026-10-02"';
  assert.deepEqual(
    names(
      task(`${copied} data-journal-was="open"`, "<p>A</p>") +
        task(`${copied} data-journal-was="cancelled"`, "<p>B</p>") +
        task('data-checked="true" data-journal-continued="2026-10-02"', "<p>C</p>") +
        // From before the state was kept.
        task(copied, "<p>D</p>"),
    ),
    [
      "- Offen, Weitergeführt am 2. Oktober 2026: A",
      "x Abgebrochen, Weitergeführt am 2. Oktober 2026: B",
      "x Erledigt, Weitergeführt am 2. Oktober 2026: C",
      "x Übernommen in einen späteren Tag: D",
    ],
  );
});

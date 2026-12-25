// The new task in My tasks' list (modules/tasks/my-task-added.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { addedTask, countTasks } from "../modules/tasks/my-task-added";

const task = (pageId: string, index: number, text: string) => ({ pageId, rowId: null, index, text });

test("the new task is found by its text, also when another one reads the same", () => {
  const old = [task("p", 0, "Call"), task("p", 1, "Milk"), task("q", 0, "Post")];
  const before = countTasks(old);
  assert.equal(addedTask(before, old, "p"), null);
  assert.equal(addedTask(before, [...old, task("p", 2, "Post")], "p")?.index, 2);
  assert.equal(addedTask(before, [...old, task("p", 2, "Milk")], "p")?.index, 2);
  // Someone else's new task on another page is not it.
  assert.equal(addedTask(before, [...old, task("q", 1, "New")], "p"), null);
  // On top of the page (a journal day): the places of the others moved.
  assert.equal(addedTask(before, [task("p", 0, "New"), task("p", 1, "Call"), task("p", 2, "Milk")], "p")?.index, 0);
});

// #1043: editing a task's title in My tasks (#962) showed the selected text
// struck through. The cause is styling, not data: every row's text carried
// a transparent line-through (for the fade-in on ticking off), Chrome and
// Edge paint the decorations of selected text in the selection's colour, and
// a decoration reaches every box inside the text – the textarea of the title
// edit included, where its own `text-decoration: none` cannot take it away.
// The field also started at the 100 px every textarea gets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Node as PMNode } from "@tiptap/pm/model";
import { documentSchema } from "../lib/document-schema";
import { editTaskLine } from "../lib/task-line-edit";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const edit = readFileSync(new URL("../components/task-title-edit.tsx", import.meta.url), "utf8");

// Every rule as [selectors, body], without the @media wrappers.
const rules = [...css.matchAll(/([^{}@;]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: m[1].split(",").map((s) => s.trim().replace(/\s+/g, " ")),
  body: m[2],
}));
const decoration = (body: string) => /text-decoration(-line)?\s*:\s*([^;]+)/.exec(body)?.[2].trim();

test("an open task's text has no line-through, not even a transparent one", () => {
  for (const r of rules) {
    for (const sel of r.selectors) {
      if (!/\.my-task-text\b/.test(sel) || /\.checked\b|done-tasks-plain|:has\(/.test(sel)) continue;
      const d = decoration(r.body);
      assert.ok(!d || !/line-through/.test(d), `${sel} { text-decoration: ${d} }`);
    }
  }
  assert.doesNotMatch(
    rules
      .filter((r) => r.selectors.some((s) => /\.my-task-text\b/.test(s)))
      .map((r) => r.body)
      .join("\n"),
    /line-through\s+transparent/,
  );
});

test("a done task keeps its line, faded in as in the documents", () => {
  const done = rules.find((r) => r.selectors.includes(".my-tasks-group li.checked .my-task-text") && decoration(r.body));
  assert.equal(decoration(done!.body), "line-through");
  assert.ok(rules.some((r) => r.selectors.includes(".my-tasks-group li.checked .my-task-text") && /animation:\s*strike-in\b/.test(r.body)));
});

test("while the title is edited, the text around the field drops the line – also on a done task, and it comes last", () => {
  const editing = rules.filter((r) => r.selectors.some((s) => s.includes(".my-task-text:has(.my-task-title-edit)")));
  assert.equal(editing.length, 1);
  const [r] = editing;
  assert.ok(r.selectors.includes(".my-tasks-group li .my-task-text:has(.my-task-title-edit)"));
  assert.ok(r.selectors.includes(".my-tasks-group li.checked .my-task-text:has(.my-task-title-edit)"));
  assert.equal(decoration(r.body), "none");
  assert.match(r.body, /animation:\s*none/);
  // Same specificity as the done rules: it must come after them.
  const at = css.indexOf(".my-tasks-group li .my-task-text:has(.my-task-title-edit)");
  for (const m of css.matchAll(/\.my-tasks-group li\.checked \.my-task-text\s*[{,]/g)) assert.ok(m.index! < at);
});

test("the field is one line high for a short title, not a 100 px textarea", () => {
  const field = rules.find((r) => r.selectors.includes(".my-task-title-edit"))!;
  assert.match(field.body, /min-height:\s*0;/);
  assert.match(field.body, /field-sizing:\s*content;/);
  assert.match(edit, /rows=\{1\}/);
});

test("the field is plain text: no editor, no marks, nothing formats a selection", () => {
  assert.match(edit, /<textarea/);
  assert.doesNotMatch(edit, /contentEditable|useEditor|toggleStrike|setMark/);
});

test("the saved title of a plain task gets no strike mark", () => {
  const schema = documentSchema();
  const p = PMNode.fromJSON(schema, { type: "paragraph", content: [{ type: "text", text: "Planlæg coworking med Albert" }] });
  for (const next of ["Planlæg coworking med Albert i morgen", "Noget helt andet", "Planlæg"]) {
    const out = editTaskLine(p, "Planlæg coworking med Albert", next)!;
    assert.equal(out.textContent, next);
    out.descendants((n) => {
      assert.deepEqual(n.marks.map((m) => m.type.name), [], next);
    });
  }
});

// #1121: every chip of My tasks (its rows, "Aufgabe hinzufügen …", the
// start page's widget) starts with the icon of its property's type – the
// one the table's column headers show (modules/databases/ui/field-type-icon.tsx);
// a type without one gets a neutral icon. The icons are decorative: the
// chips' text for screen readers stays as it was.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_FIELD_TYPE_ICON,
  FIELD_TYPE_ICONS,
  PropertyChipIcon,
  REMINDER_ICON,
  REPEAT_ICON,
  fieldTypeIcon,
} from "../modules/databases/ui/field-type-icon";
import { TaskPropertyChips } from "../modules/tasks/ui/task-properties";
import { MY_TASK_PROPERTY_TYPES, type TaskPropertyField, type TaskPropertyValue } from "../modules/tasks/my-task-properties";

test("every property type a chip can show has an icon of its own", () => {
  // The record row's state (select), people (person) and due date (date),
  // the properties My tasks shows, and the kinds of the capture preview.
  for (const type of [...MY_TASK_PROPERTY_TYPES, "select", "person", "date", "multiselect", "relation"]) {
    assert.ok(Object.hasOwn(FIELD_TYPE_ICONS, type), type);
    assert.notEqual(fieldTypeIcon(type), DEFAULT_FIELD_TYPE_ICON, type);
  }
  assert.equal(fieldTypeIcon("date"), FIELD_TYPE_ICONS.date);
});

test("an unknown type gets the neutral default, never something inherited", () => {
  for (const type of ["", "reminder", "status", "nonsense", "__proto__", "constructor", "toString"])
    assert.equal(fieldTypeIcon(type), DEFAULT_FIELD_TYPE_ICON, type);
  // The bell and the repeat are no property types and differ from them all.
  const icons = new Set(Object.values(FIELD_TYPE_ICONS));
  assert.ok(!icons.has(REMINDER_ICON) && !icons.has(REPEAT_ICON));
});

test("the chip icon is decorative, text-sized and in the chip's colour", () => {
  const html = renderToStaticMarkup(createElement(PropertyChipIcon, { type: "date" }));
  assert.match(html, /^<svg\b/);
  assert.match(html, /class="chip-type-icon"/);
  assert.match(html, /aria-hidden="true"/);
  assert.match(html, /focusable="false"/);
  assert.match(html, /width="1em"/);
  assert.match(html, /height="1em"/);
  assert.match(html, /fill="currentColor"/);
  assert.doesNotMatch(html, /<title>/);
});

test("each property chip of a record starts with its type's icon; the text is unchanged", () => {
  const fields: TaskPropertyField[] = [
    { id: "s", name: "Phase", type: "select" },
    { id: "m", name: "Labels", type: "multiselect" },
    { id: "n", name: "Points", type: "number" },
    { id: "d", name: "Start", type: "date" },
    { id: "c", name: "Billable", type: "checkbox" },
    { id: "t", name: "Note", type: "text" },
  ];
  const values = {
    s: { kind: "options", values: [{ text: "Review", color: null }] },
    m: { kind: "options", values: [{ text: "UI", color: null }, { text: "API", color: null }] },
    n: { kind: "number", value: 3 },
    d: { kind: "text", value: "2030-01-15" },
    c: { kind: "checkbox", value: true },
    t: { kind: "text", value: "Call first" },
  } satisfies Record<string, TaskPropertyValue>;
  const html = renderToStaticMarkup(createElement(TaskPropertyChips, { fields, values, onOpen: () => {} }));
  const chips = [...html.matchAll(/<span class="my-task-prop[ "][^>]*data-type="([^"]+)">(.*?)(?=<span class="my-task-prop[ "]|<\/span>$)/g)];
  assert.deepEqual(chips.map((c) => c[1]), ["select", "multiselect", "number", "date", "checkbox", "text"]);
  for (const [, type, inner] of chips) {
    assert.match(inner, /^<svg [^>]*class="chip-type-icon"[^>]*aria-hidden="true"/, type);
    // Exactly one icon per chip (the date's own calendar is gone).
    assert.equal(inner.match(/<svg/g)?.length, 1, type);
  }
  // What screen readers read: unchanged.
  for (const text of ["Phase: ", "Labels: ", "Points: ", "Start: ", "Note: "]) assert.ok(html.includes(`<span class="sr-only">${text}</span>`), text);
  assert.ok(html.includes("Review") && html.includes("Call first") && html.includes("Billable"));
});

test("#1135: a people chip shows no type icon – the avatars say enough; the other chips keep theirs", () => {
  const fields: TaskPropertyField[] = [
    { id: "p", name: "Owner", type: "person" },
    { id: "s", name: "Phase", type: "select" },
  ];
  const values = {
    p: { kind: "people", values: [{ id: "u1", name: "Ada" }] },
    s: { kind: "options", values: [{ text: "Review", color: null }] },
  } satisfies Record<string, TaskPropertyValue>;
  const html = renderToStaticMarkup(createElement(TaskPropertyChips, { fields, values, onOpen: () => {} }));
  const person = html.match(/<span class="my-task-prop[ "][^>]*data-type="person">(.*?)(?=<span class="my-task-prop[ "])/)?.[1] ?? "";
  assert.ok(person.includes("Ada"));
  assert.doesNotMatch(person, /chip-type-icon/);
  assert.ok(person.includes('<span class="sr-only">Owner: </span>'));
  const select = html.match(/<span class="my-task-prop[ "][^>]*data-type="select">(.*)$/)?.[1] ?? "";
  assert.match(select, /^<svg [^>]*class="chip-type-icon"/);
});

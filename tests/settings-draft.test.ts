// The settings with a Save button that others may change meanwhile
// (components/settings-draft.tsx), at the status rules: what was entered
// stays and is said to be behind, and one's own save is no such change,
// also when the server stores it a little differently.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import type { DatabaseSettings } from "../lib/database-settings-schema";
import type { Field } from "../lib/types";

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  location: win.location,
  HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  CustomEvent: win.CustomEvent,
  MouseEvent: win.MouseEvent,
  KeyboardEvent: win.KeyboardEvent,
  FocusEvent: win.FocusEvent,
  MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { DatabaseWorkflow } = await import("../components/database-workflow");

const fields = [
  { id: "title", name: "Name", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Offen", "Geprüft", "Erledigt"] },
] as Field[];

async function mounted(save: (patch: Record<string, unknown>) => Promise<boolean>) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const dirty: boolean[] = [];
  const show = (settings: DatabaseSettings) =>
    act(async () => root.render(React.createElement(DatabaseWorkflow, { fields, settings, editable: true, save, onDirty: (d) => void dirty.push(d) })));
  const box = (label: string) => [...host.querySelectorAll("label")].find((l) => l.textContent?.trim() === label)!.querySelector("input")!;
  return { host, show, box, dirty, conflict: () => !!host.querySelector("[role=alert]"), end: () => act(async () => root.unmount()) };
}

test("changed elsewhere: an untouched form follows, a changed one keeps its draft and says so", async () => {
  const form = await mounted(async () => true);
  await form.show({ done: { field: "status", values: ["Erledigt"] } });
  await form.show({ done: { field: "status", values: ["Geprüft"] } });
  assert.deepEqual([form.box("Offen").checked, form.box("Geprüft").checked, form.box("Erledigt").checked], [false, true, false]);
  assert.equal(form.dirty.at(-1) ?? false, false);

  await act(async () => form.box("Offen").click());
  assert.equal(form.dirty.at(-1), true);
  assert.equal(form.conflict(), false);
  await form.show({ done: { field: "status", values: ["Erledigt"] } });
  assert.equal(form.box("Offen").checked, true);
  assert.equal(form.conflict(), true);
  assert.equal(form.host.querySelector<HTMLButtonElement>(".button.primary")!.disabled, true);
  await act(async () => form.host.querySelector<HTMLButtonElement>("[role=alert] button")!.click());
  assert.deepEqual([form.box("Offen").checked, form.box("Erledigt").checked, form.conflict()], [false, true, false]);
  await form.end();
});

test("one's own save, stored differently by the server, is no conflict", async () => {
  let answer = (_: boolean) => {};
  const form = await mounted(() => new Promise<boolean>((resolve) => (answer = resolve)));
  await form.show({ done: { field: "status", values: ["Erledigt"] } });
  await act(async () => form.box("Offen").click());
  await act(async () => form.host.querySelector("form")!.requestSubmit());
  // The new settings arrive before the answer; the dialog then closes.
  await form.show({ done: { field: "status", values: ["Offen", "Erledigt"] } });
  assert.equal(form.conflict(), false);
  await act(async () => answer(true));
  assert.equal(form.conflict(), false);
  assert.equal(form.dirty.at(-1), false);
  await form.end();
});

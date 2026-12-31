// An open notebook gets its page's data again and again: a moment after it
// opened from its kept copy, and whenever somebody else – or the same
// person's iPad – changed it. The view takes over sheets, paper, contents
// and attachments, but never a state from before an own step
// (lib/notebook-structure.ts, components/notebook/notebook-view.tsx).
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { act, mount, pass, win } from "./helpers/react-page";
import { createElement as h } from "react";
import type { NotebookPayload, NotebookSheetData } from "../lib/notebook";

// The server: commands wait until the test answers them.
type Call = { url: string; body: Record<string, unknown> | null; answer: (value: unknown, status?: number) => void };
const calls: Call[] = [];
globalThis.fetch = ((url: string, init?: RequestInit) => {
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  if (!body) return Promise.resolve(Response.json({}));
  return new Promise<Response>((done) => calls.push({ url: String(url), body, answer: (value, status = 200) => done(Response.json(value, { status })) }));
}) as typeof fetch;

const { default: NotebookView } = await import("../components/notebook/notebook-view");
const { notebookStructure, sheetAfterGone } = await import("../lib/notebook-structure");
const { DEFAULT_PAPER } = await import("../lib/notebook-paper");
const { emptyInk, withPage } = await import("../lib/ink/model");

const stroke = (id: string) => ({ id, type: "pen" as const, color: "#1f1f1f", width: 1.6, points: [10, 10, 0.5, 60, 20, 0.6] });
const sheet = (id: string, more: Partial<NotebookSheetData> = {}): NotebookSheetData => ({ id, position: 0, paper: {}, background: null, ink: emptyInk(), version: 0, ...more });
const written = (id: string, version = 1) => ({ ink: withPage(emptyInk(), id, [stroke(`s-${id}`)]), version });
const notebook = (updatedAt: number, sheets: NotebookSheetData[], more: Partial<NotebookPayload> = {}): NotebookPayload => ({ paper: DEFAULT_PAPER, sheets, canEdit: true, outline: [], attachments: [], updatedAt, ...more });

async function open(t: TestContext, first: NotebookPayload) {
  calls.length = 0;
  localStorage.setItem("flowplan-notebook-thumbs", "1");
  const { host, draw, end } = mount();
  t.after(end);
  const errors: string[] = [];
  const show = async (data: NotebookPayload) => {
    await draw(h(NotebookView, { pageId: "11111111-1111-4111-8111-111111111111", userId: "u", title: "Heft", notebook: data, editable: true, onError: (message: string) => void errors.push(message) }));
    await pass();
  };
  await show(first);
  return {
    show,
    errors,
    sheets: () => [...host.querySelectorAll<HTMLElement>(".notebook-sheet")].map((s) => s.dataset.sheet),
    strokes: (id: string) => host.querySelectorAll(`.notebook-sheet[data-sheet="${id}"] .ink-strokes > g[clip-path] > path:not(.ink-draft):not(.ink-lasso)`).length,
    titles: () => [...host.querySelectorAll(".notebook-thumb-title")].map((s) => s.textContent),
    command: (action: string) => calls.find((c) => c.body?.action === action),
  };
}
const said = (updatedAt: number, sheets: NotebookSheetData[], more: Record<string, unknown> = {}) => ({ ...notebook(updatedAt, sheets), ...more });

test("sheets added, deleted and renamed elsewhere show in the open notebook, with their ink", async (t) => {
  const view = await open(t, notebook(1, [sheet("a", written("a")), sheet("b")]));
  assert.deepEqual(view.sheets(), ["a", "b"]);
  await view.show(notebook(2, [sheet("c", written("c")), sheet("a", { ...written("a"), title: "Kapitel" })]));
  assert.deepEqual(view.sheets(), ["c", "a"]);
  assert.equal(view.strokes("c"), 1);
  assert.equal(view.strokes("a"), 1);
  assert.deepEqual(view.titles(), ["Kapitel"]);
});

test("an own step on its way is not undone by what was loaded before it, and nothing loaded meanwhile is lost", async (t) => {
  const start = [sheet("a"), sheet("b")];
  const view = await open(t, notebook(1, start));
  await act(async () => document.querySelector<HTMLButtonElement>(".notebook-add-end")!.click());
  const add = view.command("notebook.sheet.add")!;
  // Loaded again while the new sheet is on its way: with somebody's sheet "x".
  await view.show(notebook(2, [...start, sheet("x", written("x"))]));
  assert.deepEqual(view.sheets(), ["a", "b"], "waits for the own step");
  await act(async () => add.answer(said(3, [...start, sheet("x"), sheet("n")], { created: ["n"] })));
  await pass();
  assert.deepEqual(view.sheets(), ["a", "b", "x", "n"]);
  assert.equal(view.strokes("x"), 1, "its ink came with the page's data");
  // An answer the server read before the step comes last.
  await view.show(notebook(2, [...start, sheet("x", written("x"))]));
  assert.deepEqual(view.sheets(), ["a", "b", "x", "n"]);
});

test("a new order the server refuses is put back", async (t) => {
  const view = await open(t, notebook(1, [sheet("a"), sheet("b")]));
  await act(async () => {
    const thumb = document.querySelector<HTMLElement>(".notebook-thumb-open")!;
    thumb.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }) as unknown as Event);
  });
  assert.deepEqual(view.sheets(), ["b", "a"], "at once on the screen");
  await act(async () => view.command("notebook.sheet.move")!.answer({ error: "Die Blätter haben sich inzwischen geändert." }, 409));
  await pass();
  assert.deepEqual(view.sheets(), ["a", "b"]);
  assert.equal(view.errors.length, 1);
});

test("copying the only sheet stays a copy when somebody adds one meanwhile", async (t) => {
  const { draw, end } = mount();
  t.after(end);
  const { TransferDialog } = await import("../components/notebook/notebook-dialogs");
  const show = (canMove: boolean) => draw(h(TransferDialog, { open: true, pageId: "p", count: 1, canMove, onClose() {}, onTransfer() {} }));
  const chosen = () => [...document.querySelectorAll<HTMLInputElement>('input[name="notebook-transfer"]')].map((radio) => radio.checked);
  await show(false);
  assert.deepEqual(chosen(), [false, true]);
  await show(true);
  assert.deepEqual(chosen(), [false, true]);
});

test("which state is the newer one; unchanged parts stay the same object", () => {
  const first = notebookStructure(notebook(5, [sheet("a"), sheet("b")]));
  assert.equal(notebookStructure(notebook(4, [sheet("a")]), first), first);
  const same = notebookStructure(notebook(5, [sheet("a", written("a")), sheet("b")]), first);
  assert.equal(same.sheets, first.sheets, "only the ink changed");
  const next = notebookStructure({ paper: DEFAULT_PAPER, sheets: [sheet("b"), sheet("a", { bookmark: true })], updatedAt: 6 }, first);
  assert.equal(next.sheets[0], first.sheets[1]);
  assert.equal(next.sheets[1].bookmark, true);
  assert.equal(next.outline, first.outline, "an answer without the contents leaves them");
});

test("the sheet to be at once the current one went", () => {
  const before = ["a", "b", "c", "d"].map((id) => ({ id }));
  const left = (...ids: string[]) => ids.map((id) => ({ id }));
  assert.equal(sheetAfterGone(before, left("a", "c", "d"), "c"), "c");
  assert.equal(sheetAfterGone(before, left("a", "d"), "b"), "d");
  assert.equal(sheetAfterGone(before, left("a", "b"), "d"), "b");
});

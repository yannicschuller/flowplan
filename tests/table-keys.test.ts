// The keys of a database table drawn whole (components/database-view.tsx):
// where the focus is after them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, pass, until, win } from "./helpers/react-page";
import { mountDatabase, DATABASE_ID } from "./helpers/mount-database";
import type { Field, Row, View } from "../lib/types";

const some = (cells: Record<string, unknown>[]) =>
  cells.map((c, i) => ({ id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, page_id: DATABASE_ID, position: i, number: i, version: 1, created_at: "2026-12-01 10:00:00", updated_at: "2026-12-01 10:00:00", created_by: "anna", updated_by: "anna", cells: c }) as unknown as Row);
async function table(fields: Field[], cells: Record<string, unknown>[], view: Partial<View> = {}) {
  const sent: unknown[] = [];
  const page = await mountDatabase({ fields, rows: some(cells), view, props: { mutate: async (body: unknown) => (sent.push(body), null) } });
  const press = (key: string, more: object = {}) => act(async () => void document.activeElement!.dispatchEvent(new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }) as unknown as Event));
  const row = (title: string) => [...page.host.querySelectorAll<HTMLElement>("tr[data-row-id]")].find((r) => r.querySelector(".row-title-text")?.textContent === title);
  await until(() => assert.ok(row(String(cells[0].title))));
  return {
    ...page,
    sent,
    press,
    row,
    focus: (title: string) => act(async () => row(title)!.querySelector<HTMLElement>(".row-title-link")!.focus()),
    // The title of the record with the focus.
    at: () => document.activeElement?.closest("tr")?.querySelector(".row-title-text")?.textContent,
    drawn: () => page.host.querySelectorAll("tr[data-row-id]").length,
  };
}

test("Up and Down go through every record of a group that is drawn in steps", async () => {
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "state", name: "Status", type: "select", options: ["Offen", "Fertig"] },
  ];
  const cells = [...Array(220).keys()].map((i) => ({ title: `Offen ${i + 1}`, state: "Offen" })).concat([...Array(120).keys()].map((i) => ({ title: `Fertig ${i + 1}`, state: "Fertig" })));
  const page = await table(fields, cells, { groupBy: "state" });
  assert.equal(page.drawn(), 200);
  // The next step comes with the key.
  await page.focus("Offen 100");
  await page.press("ArrowDown");
  assert.equal(page.at(), "Offen 101");
  assert.equal(page.drawn(), 300);
  // From below the group's real last record, not the last one drawn.
  await page.focus("Fertig 1");
  await page.press("ArrowUp");
  assert.equal(page.at(), "Offen 220");
  await page.press("ArrowDown");
  assert.equal(page.at(), "Fertig 1");
  await page.press("End", { ctrlKey: true });
  assert.equal(page.at(), "Fertig 120");
  await page.press("ArrowDown");
  assert.equal(page.at(), "Fertig 120");
  await page.end();
});

test("a required value left empty stays in its editor with the focus, and the cell has it after", async () => {
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "note", name: "Notiz", type: "text", required: true },
    { id: "count", name: "Menge", type: "number", required: true },
  ];
  const page = await table(fields, [{ title: "Eins", note: "Text", count: 5 }, { title: "Zwei", note: "Text", count: 5 }]);
  const cell = (n: number) => page.row("Eins")!.querySelectorAll<HTMLElement>("td")[n];
  for (const [n, how] of [[2, "Enter"], [2, "Tab"], [3, "Enter"], [3, "Tab"]] as const) {
    await act(async () => cell(n).focus());
    await page.press("Enter");
    const field = await until2(() => cell(n).querySelector<HTMLElement>(".inline-cell :is(input, [contenteditable=true])"));
    await until(() => assert.equal(document.activeElement, field));
    await act(async () => {
      if (field instanceof win.HTMLInputElement) {
        Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(field, "");
        field.dispatchEvent(new win.Event("input", { bubbles: true }));
      } else (field as unknown as { editor: { commands: { clearContent: (told: boolean) => void } } }).editor.commands.clearContent(true);
    });
    if (how === "Enter") await page.press("Enter");
    else await act(async () => page.row("Zwei")!.querySelector<HTMLElement>(".row-title-link")!.focus());
    await until(() => assert.match(cell(n).textContent!, /ist ein Pflichtfeld/));
    // Longer than an editor that was left stays open.
    await pass(200);
    assert.ok(cell(n).querySelector(".inline-cell")?.contains(document.activeElement), `${how} in cell ${n}`);
    await page.press("Escape");
    await until(() => assert.equal(document.activeElement, cell(n)));
  }
  assert.deepEqual(page.sent, []);
  await page.end();
});
async function until2<T>(find: () => T | null): Promise<T> {
  let found: T | null = null;
  await until(() => assert.ok((found = find())));
  return found!;
}

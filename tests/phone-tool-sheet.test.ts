// The phone's sheets of a database's tools (components/database-phone.tsx,
// components/database-toolbar.tsx): one button empties the sheet, at its
// foot, and it is called what it does.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { act, mount } from "./helpers/react-page";
import { createElement as h, type ReactNode } from "react";
import type { Field, View } from "../lib/types";

const { PhoneToolSheet } = await import("../components/database-phone");
const { FilterChipBody, SortChipBody } = await import("../components/database-toolbar");

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
];
const view = { id: "v", name: "Alle", type: "table", sorts: [{ field: "title", direction: "asc" }], filters: [{ field: "status", operator: "equals", value: "Offen" }] } as unknown as View;
const buttons = () => [...document.querySelectorAll("button")].map((b) => b.textContent?.trim());
const emptying = () => buttons().filter((name) => name === "Alle entfernen" || name === "Zurücksetzen");
const sorting = (phone: boolean) => h(SortChipBody, { view, fields, editable: true, updateView: async () => {}, phone });

async function sheet(t: TestContext, of: "sort" | "filter" | "group", children: ReactNode, onReset?: () => void) {
  const page = mount();
  t.after(page.end);
  await page.draw(h(PhoneToolSheet, { sheet: of, onClose: () => {}, query: "", onQuery: () => {}, onReset, children }));
}

test("the sort sheet has one button that removes all, at its foot", async (t) => {
  let removed = 0;
  await sheet(t, "sort", sorting(true), () => removed++);
  assert.deepEqual(emptying(), ["Alle entfernen"]);
  const foot = [...document.querySelectorAll<HTMLButtonElement>(".phone-sheet-footer button")].find((b) => b.textContent === "Alle entfernen");
  await act(async () => foot!.click());
  assert.equal(removed, 1);
});

test("the toolbar's sort panel on a computer has no foot: the button is in it", async (t) => {
  const panel = mount();
  t.after(panel.end);
  await panel.draw(sorting(false));
  assert.deepEqual(emptying(), ["Alle entfernen"]);
});

test("the filter sheet's button says that it removes the conditions", async (t) => {
  await sheet(
    t,
    "filter",
    h(FilterChipBody, { view, fields, rows: [], related: {}, members: [], editable: true, save: async () => {}, onAdvanced: () => {}, phone: { onDone: () => {} } }),
  );
  assert.deepEqual(emptying(), ["Alle entfernen"]);
});

test("the group sheet still resets", async (t) => {
  await sheet(t, "group", null, () => {});
  assert.deepEqual(emptying(), ["Zurücksetzen"]);
});

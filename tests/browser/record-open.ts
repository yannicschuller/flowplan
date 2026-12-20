import { test, type Locator, type Page } from "@playwright/test";

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A record of a table, opened the way the project's pointer opens it: the
// "Öffnen" pill at the end of the title cell with a mouse (a click on the
// title text edits it), a tap on the title on phones.
export async function openRecord(scope: Page | Locator, title: string) {
  if (test.info().project.name === "mobile") return scope.locator(".title-cell").getByText(title, { exact: true }).click();
  return scope.getByRole("button", { name: new RegExp(`^Eintrag öffnen: ${escaped(title)}( \\(hat Inhalt\\))?$`) }).click();
}

// The same for a row known by its id: a click on the title cell edits the
// title on desktop; the pill opens the record.
export async function openRecordById(scope: Page | Locator, rowId: string) {
  const row = scope.locator(`[data-row-id="${rowId}"]`);
  if (test.info().project.name === "mobile") return row.locator(".title-cell").click();
  return row.locator(".row-open-pill").click();
}

import type { Locator, Page } from "@playwright/test";

// On a phone a record always fills the screen, with its actions in one sheet
// behind "Weitere Aktionen"; on a computer it is a dialog or a page of its
// own with a button for each.
export const onPhone = (page: Page) => (page.viewportSize()?.width ?? 1440) < 768;

// The record opened as a page (`&full=1`, "Ganze Seite"); on a phone the
// full screen it opens on.
export const openRecord = (page: Page) => page.locator(".record-page, .record-dialog-phone");

// The sheet of a record's actions.
export async function recordSheet(page: Page, record: Locator) {
  await record.getByRole("button", { name: "Weitere Aktionen" }).click();
  return page.locator(".phone-action-sheet");
}

// One of a record's actions: a button at its top, on a phone an entry of the
// sheet (`phone`: what it is called there).
export async function recordAction(page: Page, record: Locator, name: string | RegExp, phone: string | RegExp = name) {
  if (onPhone(page)) await (await recordSheet(page, record)).getByRole("button", { name: phone, exact: true }).click();
  else await record.getByRole("button", { name, exact: true }).first().click();
}

// An entry of "Weitere Aktionen", which is a menu on a computer.
export async function recordMenuItem(page: Page, record: Locator, name: string) {
  if (onPhone(page)) return (await recordSheet(page, record)).getByRole("button", { name, exact: true }).click();
  await record.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

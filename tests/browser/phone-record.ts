import type { Locator, Page } from "@playwright/test";
import { leaveMenuLevel, menuLevel } from "./page-top-bar";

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

// "Mehr" in a record's open menu: a submenu, on a phone a level of the sheet.
export async function recordMore(page: Page) {
  if (onPhone(page)) await page.locator(".phone-action-sheet").getByRole("button", { name: "Mehr …", exact: true }).click();
  else await menuLevel(page);
}

// One of a record's actions: a button at its top, on a phone an entry of the
// sheet (`phone`: what it is called there).
export async function recordAction(page: Page, record: Locator, name: string | RegExp, phone: string | RegExp = name) {
  if (onPhone(page)) await recordMenuItem(page, record, phone);
  else await record.getByRole("button", { name, exact: true }).first().click();
}

// An entry of "Weitere Aktionen" (components/record-menu.tsx), on its first
// level or under "Mehr".
export async function recordMenuItem(page: Page, record: Locator, name: string | RegExp) {
  const sheet = onPhone(page) ? await recordSheet(page, record) : null;
  if (!sheet) await record.getByRole("button", { name: "Weitere Aktionen" }).click();
  const entry = sheet ? sheet.getByRole("button", { name, exact: true }) : page.getByRole("menuitem", { name, exact: true }).or(page.getByRole("menuitemcheckbox", { name, exact: true }));
  // The first level is there at once, "Mehr" with it.
  await (sheet ? sheet.getByRole("button", { name: "Mehr …", exact: true }) : page.getByRole("menuitem", { name: "Mehr", exact: true })).waitFor();
  const more = !(await entry.count());
  if (more) await recordMore(page);
  await entry.click();
  // A switch leaves the menu open (#2101).
  if (!sheet && name === "Volle Breite") await (more ? leaveMenuLevel(page) : page.keyboard.press("Escape"));
}

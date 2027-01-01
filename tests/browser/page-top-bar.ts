import { expect, type Page } from "@playwright/test";

// The top bar of an open page (components/workspace-app.tsx): on phones
// (≤ 767 px) it holds the sidebar button, the title and ⋯; favourite
// and share are at the top of the ⋯ menu there, follow and reading mode in
// its "Mehr …".
export const phoneTopBar = (page: Page) => (page.viewportSize()?.width ?? 1440) <= 767;

export async function openPageMenu(page: Page) {
  await page.getByRole("button", { name: "Seitenaktionen", exact: true }).click();
  return page.getByRole("menu");
}

// "Teilen" from the top bar, or from the ⋯ menu on phones.
export async function openShare(page: Page) {
  if (phoneTopBar(page)) await (await openPageMenu(page)).getByRole("menuitem", { name: "Teilen", exact: true }).click();
  else await page.getByRole("button", { name: "Teilen", exact: true }).click();
}

// Reading mode on or off ("Lesemodus" / "Bearbeiten").
export async function toggleReadingMode(page: Page, name: "Lesemodus" | "Bearbeiten" = "Lesemodus") {
  if (phoneTopBar(page)) {
    // Both ways are on the first level (#2100).
    const menu = await openPageMenu(page);
    await menu.getByRole("menuitem", { name, exact: true }).click();
  }
  else await page.getByRole("button", { name, exact: true }).click();
}

// The page's menus have levels (components/page-menu.tsx): what is rarer lies
// behind "Mehr" or "Darstellung", on phones ("Mehr …") a level of the same
// sheet, on wider screens a submenu. A space's and a tab's menu open their
// "Mehr" the same way.
export async function menuLevel(page: Page, level = "Mehr") {
  if ((page.viewportSize()?.width ?? 1440) <= 600) return page.getByRole("menuitem", { name: `${level} …`, exact: true }).click();
  // With the keys: after a click the pointer's jump to an entry may leave
  // the area that keeps a submenu open. Off the menu first: one that opened
  // upwards lies under the pointer, and leaving its entry takes the focus
  // out of the submenu, which closes it.
  await page.mouse.move(0, 0);
  await page.getByRole("menuitem", { name: level, exact: true }).focus();
  await page.keyboard.press("ArrowRight");
}

// Escape goes one level back at a time (#2081): out of the level, to the entry
// that opened it, then out of the menu.
export async function leaveMenuLevel(page: Page, level = "Mehr") {
  await page.keyboard.press("Escape");
  const sheet = (page.viewportSize()?.width ?? 1440) <= 600;
  await expect(page.getByRole("menuitem", { name: sheet ? `${level} …` : level, exact: true })).toBeFocused();
  await expect(page.getByRole("menu")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
}

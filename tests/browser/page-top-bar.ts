import type { Page } from "@playwright/test";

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
    const menu = await openPageMenu(page);
    // Back to writing is on the first level.
    if (name === "Lesemodus") await menuLevel(page);
    await menu.getByRole("menuitem", { name, exact: true }).click();
  }
  else await page.getByRole("button", { name, exact: true }).click();
}

// The page's menus are sheets with levels on phones (components/page-menu.tsx):
// what is rarer lies behind "Mehr …" or "Darstellung …". On wider screens
// all of it is in the list ("Darstellung" a submenu), so nothing happens.
export async function menuLevel(page: Page, level = "Mehr") {
  if ((page.viewportSize()?.width ?? 1440) > 600) return;
  await page.getByRole("menuitem", { name: `${level} …`, exact: true }).click();
}

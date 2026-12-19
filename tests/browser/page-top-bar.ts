import type { Page } from "@playwright/test";

// The top bar of an open page (modules/app-shell/ui/workspace-app.tsx): on phones
// (≤ 767 px) it holds the sidebar button, the title and ⋯; follow,
// favourite, share and reading mode are at the top of the ⋯ menu there.
export const phoneTopBar = (page: Page) => (page.viewportSize()?.width ?? 1440) <= 767;

export async function openPageMenu(page: Page) {
  await page.getByRole("button", { name: "Seitenaktionen", exact: true }).click();
  return page.getByRole("menu");
}

// Narrows the open page menu to the entries named `text` (desktop: the search
// field of modules/documents/ui/page-menu.tsx; most actions sit in the "Mehr"
// submenu, a search lists them flat). Phones show the whole sheet, nothing to do.
export async function searchPageMenu(page: Page, text: string) {
  if (phoneTopBar(page)) return;
  await page.getByRole("searchbox", { name: "Aktionen suchen", exact: true }).fill(text);
}

// The comments panel: the top bar's button shows only while there are open
// comments; the page menu always has "Kommentare" (with their count).
export async function openCommentsPanel(page: Page) {
  const button = page.getByTitle("Kommentare", { exact: true });
  if (!phoneTopBar(page) && (await button.isVisible())) {
    await button.click();
    // Wide windows: the button opens "Diskussionen" first, whose "Alle anzeigen" opens the panel.
    if ((await button.getAttribute("aria-haspopup")) === "menu") await page.getByRole("menuitem", { name: "Alle anzeigen" }).click();
    return;
  }
  await openPageMenu(page);
  await page.getByRole("menuitem", { name: /^Kommentare( \(\d+\))?$/ }).click();
}

// "Teilen" from the top bar, or from the ⋯ menu on phones.
export async function openShare(page: Page) {
  if (phoneTopBar(page)) await (await openPageMenu(page)).getByRole("menuitem", { name: "Teilen", exact: true }).click();
  else await page.getByRole("button", { name: "Teilen", exact: true }).click();
}

// Reading mode on or off ("Lesemodus" / "Bearbeiten"): a switch in the menu
// ("Darstellung & Layout"); while it is on, "Bearbeiten" in the top bar turns it off.
export async function toggleReadingMode(page: Page, name: "Lesemodus" | "Bearbeiten" = "Lesemodus") {
  if (name === "Bearbeiten" && !phoneTopBar(page)) {
    await page.getByRole("button", { name, exact: true }).click();
    return;
  }
  const menu = await openPageMenu(page);
  await searchPageMenu(page, "Lesemodus");
  await menu.getByRole("menuitemcheckbox", { name: "Lesemodus", exact: true }).click();
  // A switch keeps the menu open.
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
}

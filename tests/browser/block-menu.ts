import { expect, type Page } from "@playwright/test";

// The levels of a block's menu (components/document-block-controls.tsx):
// with a mouse a flyout beside the entry, on phones a level of the same
// sheet. "Mehr" holds the rarer entries.
export async function blockMenuLevel(page: Page, level = "Mehr") {
  await page.locator(".block-menu, .block-menu-sheet").getByRole("menuitem", { name: level, exact: true }).click();
}

// Escape steps back out of a level first, then closes the menu.
export async function closeBlockMenu(page: Page) {
  const menu = page.locator(".block-menu, .block-menu-sheet");
  for (let i = 0; i < 4 && (await menu.count()); i++) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
  }
  await expect(menu).toHaveCount(0);
}

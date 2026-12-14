import { expect, type Locator, type Page } from "@playwright/test";

// The phone's compact drawer (#1082): on a phone in the hand a page's drag
// handle and "+" in the tree show only once the page was held – the long
// press opens its menu (with "Unterseite hinzufügen" and "Verschieben"),
// and after the menu closes the handle and "+" of that row stay. Specs that
// drag by the handle or tap the "+" hold the row first.
export async function holdToShowHandles(page: Page, row: Locator) {
  await expect(row.locator(".nav-drag")).toBeHidden();
  const box = (await row.locator(".page-nav-title").boundingBox())!;
  const x = box.x + Math.min(40, box.width / 2),
    y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 7 }] });
  await page.waitForTimeout(650);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
  const menu = page.getByRole("menu", { name: /^Aktionen für/ });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Unterseite hinzufügen" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Verschieben" })).toBeVisible();
  // Escape closes the menu, not the drawer.
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(page.locator(".app-shell.nav-open")).toHaveCount(1);
  await expect(row.locator(".nav-drag")).toBeVisible();
  await expect(row.locator(".nav-add")).toBeVisible();
}
// The same, unless the row's handle already shows (held before).
export async function ensureHandles(page: Page, row: Locator) {
  if (await row.locator(".nav-drag").isVisible()) return;
  await holdToShowHandles(page, row);
}

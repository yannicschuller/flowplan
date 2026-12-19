import { expect, type Locator, type Page } from "@playwright/test";

// The pages filter above the tree stays folded on wide screens until "Seiten
// filtern" in a space's "…" menu opens it (modules/app-shell/ui/sidebar/
// pages-filter.ts); the phone's drawer shows it all the time.
export async function showPagesFilter(page: Page): Promise<Locator> {
  const sidebar = page.locator(".sidebar");
  const box = sidebar.getByRole("searchbox", { name: "Seiten filtern" });
  if (await box.isVisible()) return box;
  await sidebar.getByRole("button", { name: /^Bereich .* verwalten$/ }).first().click();
  await page.getByRole("menuitem", { name: "Seiten filtern" }).click();
  await expect(box).toBeVisible();
  return box;
}

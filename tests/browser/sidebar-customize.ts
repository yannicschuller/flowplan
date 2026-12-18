import { expect, type Page } from "@playwright/test";

// The sidebar's edit mode ("Seitenleiste anpassen" … "Fertig",
// modules/app-shell/ui/sidebar/sidebar-customize.ts): the inline tools exist
// only in it, the sections' content only outside it.
export async function customizeSidebar(page: Page) {
  const sidebar = page.locator("aside.sidebar");
  await sidebar.getByRole("button", { name: "Seitenleiste anpassen" }).filter({ visible: true }).click();
  await expect(sidebar.getByRole("button", { name: "Fertig" })).toBeVisible();
}

export async function doneCustomizing(page: Page) {
  const sidebar = page.locator("aside.sidebar");
  await sidebar.getByRole("button", { name: "Fertig" }).click();
  await expect(sidebar.getByRole("button", { name: "Fertig" })).toHaveCount(0);
}

import { expect, type Page } from "@playwright/test";

// Settings stays in the footer. The other tools open above it, or in a sheet on phones.
export async function showSidebarTools(page: Page) {
  const toggle = page.locator("aside.sidebar .sidebar-tools-toggle");
  const popup = page.locator(".sidebar-tools-popup");
  // A click before hydration leaves the trigger collapsed.
  await expect(async () => {
    if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
    await expect(popup).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  return popup;
}

export async function openSidebarTool(page: Page, name: string, { tap = false } = {}) {
  const press = async (target: ReturnType<Page["locator"]>) => (tap ? target.tap() : target.click());
  // Until hydration the hidden footer makes even pinned Settings look like a popup item.
  await expect(page.locator("aside.sidebar:not([inert])")).toBeVisible();
  const more = page.locator("aside.sidebar .sidebar-more");
  if (await more.isVisible()) {
    await press(more);
    await press(page.getByRole("dialog", { name: "Mehr" }).getByRole("button", { name, exact: true }));
  } else {
    const pinned = page.locator("aside.sidebar .sidebar-tools").getByRole("button", { name, exact: true });
    if (await pinned.isVisible()) await press(pinned);
    else await press((await showSidebarTools(page)).getByRole("button", { name, exact: true }));
    // On wide screens the trash is a popover; its full page is one link away.
    if (name === "Papierkorb") await press(page.getByRole("dialog", { name: "Papierkorb" }).getByRole("button", { name: "Alles öffnen", exact: true }));
  }
}

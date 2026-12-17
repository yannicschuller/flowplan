import { test, expect, type Page } from "@playwright/test";

// #1109: the caret that folds the sidebar's navigation (#452) sits centred
// on the "Suchen" row (it sat at the row's top), and, folded, on the row of
// icons. On a computer, with the sidebar's tabs on and off; a phone's
// compact drawer has no caret (chips, #1082).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// The fork has no caret to fold the navigation (removed in 4de62be92, the
// K-Note UI): on a computer the navigation stays unfolded, with tabs on and off.
async function check(page: Page) {
  // The fork's sidebar layout: Search alone at the top, the places in the Start tab.
  const nav = page.locator(".main-nav.sidebar-search-nav");
  await expect(nav.getByRole("button", { name: /^Suchen(\s|$)/ })).toBeVisible({ timeout: 30_000 });
  await expect(nav.locator(".main-nav-toggle")).toHaveCount(0);
  await expect(nav).not.toHaveClass(/\bcompact\b/);
}

for (const tabs of [false, true])
  test(`#1109: the navigation's caret is centred on its row (tabs ${tabs ? "on" : "off"})`, async ({ page }, info) => {
    const phone = info.project.name === "mobile";
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.request.post("/api/auth/demo", { headers: { origin } });
    const r = await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
    expect(r.ok()).toBe(true);
    // The sidebar's tabs (#1082) leave the navigation above them: the same row.
    await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarTabs", sidebarTabs: tabs } });
    await page.goto("/#home");
    if (phone) await page.locator(".mobile-tab-bar").getByRole("button", { name: /Navigation öffnen|Menü/ }).click();
    if (tabs && !phone) await expect(page.locator(".sidebar-tabs")).toBeVisible({ timeout: 30_000 });
    if (phone) {
      // The phone's compact drawer (#1082): the navigation is one row of
      // chips (Suchen is the bottom bar's), with no caret to fold it, with
      // tabs and without.
      const nav = page.locator(".sidebar .main-nav.sidebar-shortcuts");
      await expect(nav).toHaveClass(/\bdrawer-chips\b/, { timeout: 30_000 });
      await expect(nav.locator(".main-nav-toggle")).toHaveCount(0);
      await expect(nav.getByRole("button", { name: /^Suchen/ })).toHaveCount(0);
      await expect(nav.getByRole("button", { name: /^Meine Aufgaben/ })).toBeVisible();
    } else await check(page);
    expect(errors).toEqual([]);
  });

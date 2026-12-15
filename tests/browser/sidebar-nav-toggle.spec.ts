import { test, expect, type Locator, type Page } from "@playwright/test";

// #1109: the caret that folds the sidebar's navigation (#452) sits centred
// on the "Suchen" row (it sat at the row's top), and, folded, on the row of
// icons. On a computer, with the sidebar's tabs on and off; a phone's
// compact drawer has no caret (chips, #1082).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const centre = async (l: Locator) => {
  const b = (await l.boundingBox())!;
  return { y: b.y + b.height / 2, right: b.x + b.width };
};

async function check(page: Page, phone: boolean) {
  const nav = page.locator(".main-nav");
  // Its name carries the shortcut ("Suchen Ctrl + K") where the hint shows,
  // and not while it is hidden (on touch, or under the caret on hover).
  const search = nav.getByRole("button", { name: /^Suchen(\s|$)/ });
  const toggle = nav.locator(".main-nav-toggle");
  await expect(search).toBeVisible({ timeout: 30_000 });
  if (!(await nav.evaluate((el) => !el.classList.contains("compact")))) await toggle.click();
  await expect(nav).not.toHaveClass(/\bcompact\b/);
  await search.hover();
  await expect(toggle).toHaveCSS("opacity", "1");
  const row = await centre(search),
    caret = await centre(toggle);
  expect(Math.abs(row.y - caret.y)).toBeLessThanOrEqual(1);
  // Inside the row, at its right end (where the shortcut sits otherwise).
  expect(caret.right).toBeLessThanOrEqual(row.right + 0.5);
  expect(row.right - caret.right).toBeLessThanOrEqual(phone ? 1 : 6);

  // Folded: centred on the row of icons.
  await toggle.click();
  await expect(nav).toHaveClass(/\bcompact\b/);
  const icons = await centre(search),
    folded = await centre(toggle);
  expect(Math.abs(icons.y - folded.y)).toBeLessThanOrEqual(1);
  await toggle.click();
  await expect(nav).not.toHaveClass(/\bcompact\b/);
}

for (const tabs of [false, true])
  test(`#1109: the navigation's caret is centred on its row (tabs ${tabs ? "on" : "off"})`, async ({ page }, info) => {
    test.setTimeout(120_000);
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
      const nav = page.locator(".sidebar .main-nav");
      await expect(nav).toHaveClass(/\bdrawer-chips\b/, { timeout: 30_000 });
      await expect(nav.locator(".main-nav-toggle")).toHaveCount(0);
      await expect(nav.getByRole("button", { name: /^Suchen/ })).toHaveCount(0);
      await expect(nav.getByRole("button", { name: /^Meine Aufgaben/ })).toBeVisible();
    } else await check(page, phone);
    expect(errors).toEqual([]);
  });

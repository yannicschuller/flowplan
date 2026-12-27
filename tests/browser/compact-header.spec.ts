import { test, expect, type Page } from "@playwright/test";
import { menuLevel } from "./page-top-bar";

// "Kompakter Kopf" (#1078, lib/compact-header.ts): switched on in the page
// menu, a database page shows its title small in the row of the view tabs,
// without icon and cover, and its first record moves up by well over 100 px.
// The title stays editable; switched off, icon and cover are back.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function createDatabase(page: Page, name: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const post = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { id } = await post({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Kopf ${name} ${Date.now()}`, kind: "database" });
  await post({ action: "page.update", pageId: id, patch: { cover: "#336699" } });
  await post({ action: "row.create", pageId: id, cells: { title: "Erster Eintrag" } });
  return { id, post };
}

const firstRecordTop = (page: Page) => page.getByText("Erster Eintrag", { exact: true }).first().evaluate((el) => el.getBoundingClientRect().top + window.scrollY);

test("the compact header puts the title beside the view tabs and saves room (#1078)", async ({ page }, info) => {
  const phone = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { id, post } = await createDatabase(page, info.project.name);
  await page.goto(`/#page=${id}`);
  await expect(page.locator(".page-cover")).toBeVisible();
  await expect(page.locator(".large-page-icon")).toBeVisible();
  const before = await firstRecordTop(page);

  // The switch in the page menu → Darstellung.
  const welcome = page.getByRole("dialog", { name: /Willkommen bei Flowplan/ });
  if (await welcome.isVisible().catch(() => false)) await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
  await menuLevel(page, "Darstellung");
  // In the submenu "Darstellung"; on phones a level of the sheet
  // (components/page-menu.tsx Sub).
  if (!phone) await page.getByRole("menuitem", { name: "Darstellung", exact: true }).click();
  const compact = page.getByRole("menuitemcheckbox", { name: /Kompakter Kopf/ });
  if (!phone) {
    // Over to the submenu the way a hand moves: a jump leaves the
    // submenu's pointer grace area and closes it.
    const box = (await compact.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  }
  await compact.click();

  await expect(page.locator("article.compact-header")).toBeVisible();
  await expect(page.locator(".page-cover")).toHaveCount(0);
  await expect(page.locator(".large-page-icon")).toHaveCount(0);
  const title = page.locator(".database-compact-head .compact-page-title");
  await expect(title).toBeVisible();
  // One line, smaller than the page title.
  const size = await title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(size).toBeLessThan(20);
  if (!phone) {
    // In the same row as the view tabs.
    const titleBox = (await title.boundingBox())!;
    const tabs = (await page.locator(".database-compact-head .database-tabs").boundingBox())!;
    expect(Math.abs(titleBox.y + titleBox.height / 2 - (tabs.y + tabs.height / 2))).toBeLessThan(8);
  }
  const after = await firstRecordTop(page);
  expect(before - after).toBeGreaterThan(phone ? 100 : 120);

  // Still editable.
  await title.fill("Kompakt umbenannt");
  await title.press("Enter");
  await expect.poll(async () => (await (await page.request.get(`/api/pages/${id}`)).json()).page?.title).toBe("Kompakt umbenannt");

  // No page wider than the window.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  // Off again: cover and icon are back.
  await post({ action: "database.settings", pageId: id, settings: { compactHeader: null } });
  await page.reload();
  await expect(page.locator(".page-cover")).toBeVisible();
  await expect(page.locator(".large-page-icon")).toBeVisible();
  expect(errors).toEqual([]);
});

import { test, expect, type Page } from "@playwright/test";
import { z } from "zod";
import type { JsonMembers } from "../../modules/shared/json-value";
import { menuLevel, openPageMenu } from "./page-top-bar";
import { onPhone } from "./phone-record";

// The browser's back (modules/settings-kit/phone-back.ts): on phones it closes what lies on
// top – a sheet, a level of a menu, the navigation, the search and its
// options – and the page under it stays; a dialog on a computer stays as it
// was. The plain address (no "#") is the start page, reached again by back.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;
const created = z.object({ id: z.string() });

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.setItem("flowplan-offline-offer", "never");
    } catch {}
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: JsonMembers) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const create = async (title: string) => created.parse(await command({ action: "page.create", spaceId: boot.spaces[0].id, title, kind: "document" })).id;
  return { command, create };
}
const title = (page: Page) => page.getByLabel("Seitentitel", { exact: true });
const goTo = (page: Page, id: string) =>
  page.evaluate((to) => {
    location.hash = `page=${to}`;
  }, id);

test("the plain address is the start page: back from a page leads there", async ({ page }) => {
  const { create } = await setup(page);
  const id = await create("Von der Startseite");
  await page.goto("/");
  await expect(page.locator(".home-grid, .home-screen").first()).toBeVisible({ timeout: LOAD });
  // (A hash changed while the page still hydrates is undone by Next.js.)
  await page.waitForTimeout(2_000);
  await goTo(page, id);
  await expect(title(page)).toHaveValue("Von der Startseite", { timeout: LOAD });
  await page.goBack();
  await expect(page.locator(".home-grid, .home-screen").first()).toBeVisible({ timeout: LOAD });
  await expect(title(page)).toHaveCount(0);
  await page.goForward();
  await expect(title(page)).toHaveValue("Von der Startseite", { timeout: LOAD });
});

test("phones: back closes the topmost thing first, the page stays; then it goes on", async ({ page }) => {
  test.skip(!onPhone(page), "Phones only.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { create } = await setup(page);
  const a = await create("Zurück A");
  const b = await create("Zurück B");
  await page.goto(`/#page=${a}`);
  await expect(title(page)).toHaveValue("Zurück A", { timeout: LOAD });
  await page.waitForTimeout(1_000);
  await goTo(page, b);
  await expect(title(page)).toHaveValue("Zurück B", { timeout: LOAD });

  // The page's menu: its level first, then the sheet.
  const menu = await openPageMenu(page);
  await menuLevel(page);
  await expect(menu.getByRole("menuitem", { name: "Zurück", exact: true })).toBeVisible();
  await page.goBack();
  await expect(menu.getByRole("menuitem", { name: "Mehr …" })).toBeVisible();
  await page.goBack();
  await expect(menu).toHaveCount(0);
  await expect(title(page)).toHaveValue("Zurück B");

  // The navigation.
  await page.locator(".mobile-tab-bar").getByRole("button", { name: /Navigation öffnen|Menü|Navigation/ }).first().tap();
  await expect(page.locator(".app-shell.nav-open")).toHaveCount(1);
  await page.goBack();
  await expect(page.locator(".app-shell.nav-open")).toHaveCount(0);
  await expect(title(page)).toHaveValue("Zurück B");

  // The search over the whole screen, a filter's panel above it (K-Note's
  // filter chips; upstream's "Suchoptionen" sheet).
  await page.locator(".mobile-tab-bar").getByRole("button", { name: "Suchen", exact: true }).tap();
  const search = page.getByRole("dialog", { name: "Schnellsuche", exact: true });
  await expect(search).toBeVisible();
  await search.getByRole("button", { name: "Erstellt von" }).tap();
  const options = search.getByRole("dialog", { name: "Erstellt von" });
  await expect(options).toBeVisible();
  await page.goBack();
  await expect(options).toHaveCount(0);
  await expect(search).toBeVisible();
  await page.goBack();
  await expect(search).toHaveCount(0);
  await expect(title(page)).toHaveValue("Zurück B");

  // Closed by its own button: the step left behind is passed over.
  await openPageMenu(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.goBack();
  await expect(title(page)).toHaveValue("Zurück A", { timeout: LOAD });
  expect(errors).toEqual([]);
});

// In the apps the same layers close through their own back (modules/settings-kit/app-back.ts).
test("the app's back closes the search's options, then the search", async ({ page }) => {
  test.skip(!onPhone(page), "Phones only.");
  await page.addInitScript(() => {
    Object.assign(window, { FlowplanApp: { platform: "android", version: "1.0.0", refresh: () => {}, haptic: () => {}, backState: () => {} } });
  });
  const { create } = await setup(page);
  await page.goto(`/#page=${await create("Zurück App")}`);
  await expect(title(page)).toHaveValue("Zurück App", { timeout: LOAD });
  const search = page.getByRole("dialog", { name: "Schnellsuche", exact: true });
  const options = search.getByRole("dialog", { name: "Erstellt von" });
  await page.locator(".mobile-tab-bar").getByRole("button", { name: "Suchen", exact: true }).tap();
  await search.getByRole("button", { name: "Erstellt von" }).tap();
  await expect(options).toBeVisible();
  const appBack = () =>
    page.evaluate(() => {
      const host: Window & { FlowplanNavigation?: { back: () => boolean } } = window;
      return host.FlowplanNavigation?.back();
    });
  expect(await appBack()).toBe(true);
  await expect(options).toHaveCount(0);
  await expect(search).toBeVisible();
  expect(await appBack()).toBe(true);
  await expect(search).toHaveCount(0);
  await expect(title(page)).toHaveValue("Zurück App");
});

test("desktop: a dialog stays as it was, back changes the page", async ({ page }) => {
  test.skip(onPhone(page), "Wider screens.");
  const { create } = await setup(page);
  const a = await create("Zurück A");
  const b = await create("Zurück B");
  await page.goto(`/#page=${a}`);
  await expect(title(page)).toHaveValue("Zurück A", { timeout: LOAD });
  await page.waitForTimeout(1_000);
  await goTo(page, b);
  await expect(title(page)).toHaveValue("Zurück B", { timeout: LOAD });
  const steps = await page.evaluate(() => history.length);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog", { name: "Schnellsuche", exact: true })).toBeVisible();
  // No step of its own.
  expect(await page.evaluate(() => history.length)).toBe(steps);
  await page.keyboard.press("Escape");
  await page.goBack();
  await expect(title(page)).toHaveValue("Zurück A", { timeout: LOAD });
});

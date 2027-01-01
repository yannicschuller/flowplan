import { test, expect, type Page } from "@playwright/test";
import { menuLevel, openPageMenu } from "./page-top-bar";
import { onPhone } from "./phone-record";
import { switchOn } from "./workspace-modules";

// The browser's back (lib/phone-back.ts): on phones it closes what lies on
// top – a sheet, a level of a menu, the navigation, the search and its
// options – and the page under it stays; a dialog on a computer stays as it
// was. The plain address (no "#") is the start page, reached again by back.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.setItem("flowplan-offline-offer", "never");
    } catch {}
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const create = async (title: string) => (await command({ action: "page.create", spaceId: boot.spaces[0].id, title, kind: "document" })).id as string;
  return { boot, command, create };
}
const title = (page: Page) => page.getByLabel("Seitentitel", { exact: true });
const goTo = (page: Page, id: string) => page.evaluate((to) => void (location.hash = `page=${to}`), id);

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
  test.setTimeout(120_000);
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

  // The search over the whole screen, its options above it.
  await page.locator(".mobile-tab-bar").getByRole("button", { name: "Suchen", exact: true }).tap();
  const search = page.getByRole("dialog", { name: "Schnellsuche", exact: true });
  await expect(search).toBeVisible();
  await search.getByRole("button", { name: "Suchoptionen" }).tap();
  const options = page.getByRole("dialog", { name: "Suchoptionen" });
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

let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restore?.();
  restore = null;
});
test("phones: back closes the card that announces a call, the conversation stays", async ({ page }) => {
  test.skip(!onPhone(page), "Phones only.");
  const { boot, command } = await setup(page);
  restore = await switchOn(page.request, boot.workspace.id, ["chat", "calls"]);
  const space = (boot.spaces as { id: string; deleted_at?: string | null; private?: number }[]).find((s) => !s.deleted_at && !s.private)!;
  const channelId = (await command({ action: "chat.channel.create", spaceId: space.id, name: `rueckruf-${Date.now()}` })).id as string;
  await page.goto(`/#chat/${channelId}`);
  const start = page.locator(".chat-header").getByRole("button", { name: "Anruf starten" });
  await start.tap({ timeout: LOAD });
  const card = page.getByRole("dialog", { name: "Anruf im Kanal starten" });
  await expect(card).toBeVisible();
  await page.goBack();
  await expect(card).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`#chat/${channelId}`));
  await expect(start).toBeVisible();
});

// In the apps the same layers close through their own back (lib/app-back.ts).
test("the app's back closes the search's options, then the search", async ({ page }) => {
  test.skip(!onPhone(page), "Phones only.");
  await page.addInitScript(() => {
    (window as unknown as { FlowplanApp: unknown }).FlowplanApp = { platform: "android", version: "1.0.0", refresh: () => {}, haptic: () => {}, backState: () => {} };
  });
  const { create } = await setup(page);
  await page.goto(`/#page=${await create("Zurück App")}`);
  await expect(title(page)).toHaveValue("Zurück App", { timeout: LOAD });
  const search = page.getByRole("dialog", { name: "Schnellsuche", exact: true });
  const options = page.getByRole("dialog", { name: "Suchoptionen" });
  await page.locator(".mobile-tab-bar").getByRole("button", { name: "Suchen", exact: true }).tap();
  await search.getByRole("button", { name: "Suchoptionen" }).tap();
  await expect(options).toBeVisible();
  const appBack = () => page.evaluate(() => (window as unknown as { FlowplanNavigation: { back: () => boolean } }).FlowplanNavigation.back());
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

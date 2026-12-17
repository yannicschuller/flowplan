import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { switchOn } from "./workspace-modules";

// Editing the rows of a sidebar tab (modules/app-shell/ui/sidebar/sidebar-rows.tsx):
// adding a shortcut (a place and a page), removing one, moving rows by
// Alt + ↑/↓ and by dragging, Show N of a section and moving a section to the
// Meetings tab – each saved in the person's layout and there after a reload.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const rowSchema = z.looseObject({ id: z.string(), kind: z.string(), action: z.string().optional(), pageId: z.string().optional(), limit: z.number().optional() });
const tabSchema = z.looseObject({ id: z.string(), kind: z.string(), shortcuts: z.array(rowSchema), sections: z.array(rowSchema) });
const layoutSchema = z.looseObject({ v: z.literal(1), tabs: z.array(tabSchema) });
let restore: (() => Promise<void>) | null = null;

type CommandData = NonNullable<Parameters<Page["request"]["post"]>[1]>["data"];
const command = async (page: Page, data: CommandData) => {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
};
const layoutNow = async (page: Page) => layoutSchema.parse((await command(page, { action: "profile.sidebarLayoutState" })).sidebarLayout);
const homeTab = async (page: Page) => (await layoutNow(page)).tabs.find((tab) => tab.id === "home")!;

test.afterEach(async ({ page }) => {
  if (!restore) return;
  await command(page, { action: "profile.sidebarLayout", sidebarLayout: null, base: await layoutNow(page) });
  await command(page, { action: "profile.sidebarTabs", sidebarTabs: true });
  await restore();
  restore = null;
});

async function setUp(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, z.string().parse(boot.workspace.id), ["scheduling"]);
  await page.addInitScript(() => {
    try {
      localStorage.removeItem("flowplan.sidebar-tab");
      localStorage.removeItem("flowplan.sidebar-tab-id");
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  return boot;
}

test("shortcuts: add a place and a page, remove one, move by Alt + arrows and by dragging; kept after a reload", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  const boot = await setUp(page);
  const title = `Kurzweg ${Date.now().toString(36)}`;
  await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" });
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  const shortcuts = sidebar.locator("[data-sidebar-shortcuts]");
  await expect(shortcuts.locator('[data-shortcut="inbox"]')).toBeVisible({ timeout: 30_000 });

  // A place.
  await sidebar.getByRole("button", { name: "Verknüpfung hinzufügen" }).click();
  const dialog = page.getByRole("dialog", { name: "Verknüpfung hinzufügen" });
  await dialog.getByRole("searchbox", { name: "Suchen" }).fill("Graph");
  await dialog.locator('[data-add-choice="graph"]').click();
  await expect(shortcuts.locator('[data-shortcut="graph"]')).toBeVisible();
  await expect.poll(async () => (await homeTab(page)).shortcuts.at(-1)?.action).toBe("graph");

  // A page, through the page picker.
  await sidebar.getByRole("button", { name: "Verknüpfung hinzufügen" }).click();
  await dialog.locator('[data-add-choice="page"]').click();
  const picker = page.getByRole("dialog", { name: "Seite als Verknüpfung" });
  await picker.getByRole("combobox", { name: "Seite suchen" }).fill(title);
  await picker.getByRole("option", { name: title }).click();
  await picker.getByRole("button", { name: "Hinzufügen" }).click();
  const pageRow = shortcuts.locator('[data-shortcut="page"]', { hasText: title });
  await expect(pageRow).toBeVisible();
  await expect.poll(async () => (await homeTab(page)).shortcuts.some((row) => row.kind === "page")).toBe(true);
  await pageRow.click();
  await expect(page).toHaveURL(/page=/);

  // Removed by × on hover.
  await shortcuts.locator('[data-shortcut="newPage"]').hover();
  await sidebar.getByRole("button", { name: "Neue Seite aus der Seitenleiste entfernen" }).click();
  await expect(shortcuts.locator('[data-shortcut="newPage"]')).toHaveCount(0);
  await expect.poll(async () => (await homeTab(page)).shortcuts.some((row) => row.action === "newPage")).toBe(false);

  // Alt + ↑ moves the focused row up.
  await shortcuts.locator('[data-shortcut="tasks"]').focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect
    .poll(async () => (await homeTab(page)).shortcuts.map((row) => row.action ?? row.kind).slice(0, 4))
    .toEqual(["home", "meetings", "tasks", "inbox"]);

  // Dragging Home by its handle below Inbox.
  await shortcuts.locator('[data-shortcut="home"]').hover();
  const handle = sidebar.getByRole("button", { name: "Startseite ziehen, um es zu verschieben" });
  const from = (await handle.boundingBox())!;
  const to = (await shortcuts.locator('[data-shortcut="inbox"]').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.move(from.x + from.width / 2, to.y + to.height * 0.7, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(async () => (await homeTab(page)).shortcuts.map((row) => row.action ?? row.kind).slice(0, 4))
    .toEqual(["meetings", "tasks", "inbox", "home"]);

  await page.reload();
  await expect(shortcuts.locator('[data-shortcut="graph"]')).toBeVisible({ timeout: 30_000 });
  await expect(shortcuts.locator('[data-shortcut="page"]', { hasText: title })).toBeVisible();
  await expect(shortcuts.locator('[data-shortcut="newPage"]')).toHaveCount(0);
  const order = await shortcuts.locator("[data-shortcut]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-shortcut")));
  expect(order.slice(0, 4)).toEqual(["meetings", "tasks", "inbox", "home"]);
});

test("sections: Show N, moved to the Meetings tab, added again; kept after a reload", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  await setUp(page);
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  const collections = sidebar.locator('[data-section-kind="collections"]');
  await expect(collections).toBeVisible({ timeout: 30_000 });

  // Show 3 for the spaces, from the row menu of their heading (right click).
  const spaces = sidebar.locator('[data-section-kind="spaces"]');
  await spaces.locator(".nav-section-title").first().click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Alle Bereiche: Menü" });
  await menu.getByRole("menuitem", { name: /Anzeigen/ }).click();
  await page.getByRole("menuitemradio", { name: "3" }).click();
  await expect.poll(async () => (await homeTab(page)).sections.find((row) => row.kind === "spaces")?.limit).toBe(3);

  // The collections to the Meetings tab, through the settings button.
  await collections.locator(".nav-section-title").hover();
  await sidebar.getByRole("button", { name: "Einstellungen für Sammlungen" }).click();
  await page.getByRole("menu", { name: "Sammlungen: Menü" }).getByRole("menuitem", { name: /In Tab verschieben/ }).click();
  await page.getByRole("menuitem", { name: "Meetings" }).click();
  await expect(collections).toHaveCount(0);
  await expect
    .poll(async () => (await layoutNow(page)).tabs.find((tab) => tab.id === "meetings")?.sections.map((row) => row.kind))
    .toEqual(["collections"]);
  await sidebar.locator('[role="tab"][data-sidebar-tab="meetings"]').click();
  await expect(sidebar.locator(".sidebar-month-grid")).toBeVisible();
  await expect(sidebar.locator('[data-section-kind="collections"]')).toBeVisible();

  // Removed there, then added again on Home.
  await sidebar.locator('[data-section-kind="collections"] .nav-section-title').hover();
  await sidebar.getByRole("button", { name: "Sammlungen aus der Seitenleiste entfernen" }).click();
  await expect(sidebar.locator('[data-section-kind="collections"]')).toHaveCount(0);
  await sidebar.locator('[role="tab"][data-sidebar-tab="home"]').click();
  await sidebar.getByRole("button", { name: "Abschnitt hinzufügen" }).filter({ visible: true }).click();
  await page.getByRole("dialog", { name: "Abschnitt hinzufügen" }).locator('[data-add-choice="collections"]').click();
  await expect.poll(async () => (await homeTab(page)).sections.at(-1)?.kind).toBe("collections");

  await page.reload();
  await expect(sidebar.locator('[data-section-kind="collections"]')).toBeVisible({ timeout: 30_000 });
  await spaces.locator(".nav-section-title").first().click({ button: "right" });
  await expect(page.getByRole("menu", { name: "Alle Bereiche: Menü" }).getByRole("menuitem", { name: /Anzeigen/ })).toContainText("3");
});

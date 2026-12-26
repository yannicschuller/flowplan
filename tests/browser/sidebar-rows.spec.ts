import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { switchOn } from "./workspace-modules";
import { customizeSidebar, doneCustomizing } from "./sidebar-customize";
import { searchPageMenu } from "./page-top-bar";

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

// The section "Sammlungen" shows only while there is a collection.
async function withCollection(page: Page, workspaceId: string) {
  const { id } = z.object({ id: z.string() }).parse(await command(page, { action: "collection.create", workspaceId, name: "Offene Kunden", query: "#Kunde" }));
  const back = restore;
  restore = async () => {
    await command(page, { action: "collection.delete", collectionId: id });
    await back?.();
  };
}

test("shortcuts: add a place and a page, remove one, move by Alt + arrows and by dragging; kept after a reload", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  const boot = await setUp(page);
  const title = `Kurzweg ${Date.now().toString(36)}`;
  await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" });
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  const shortcuts = sidebar.locator("[data-sidebar-shortcuts]");
  await expect(shortcuts.locator('[data-shortcut="tasks"]')).toBeVisible({ timeout: 30_000 });

  // Outside the edit mode: no add rows, no tools.
  await expect(sidebar.getByRole("button", { name: "Verknüpfung hinzufügen" })).toHaveCount(0);
  await expect(sidebar.getByRole("button", { name: "Abschnitt hinzufügen" })).toHaveCount(0);
  await customizeSidebar(page);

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
  // (The picker replaces the popover's list; choosing a page adds it at once.)
  const picker = page.getByRole("dialog", { name: "Verknüpfung hinzufügen" });
  await picker.getByRole("combobox", { name: "Seite suchen" }).fill(title);
  await picker.getByRole("option", { name: title }).click();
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

  // Alt + ↑ moves the focused row up (Library, only where it is on, aside).
  const shownOrder = async () => (await homeTab(page)).shortcuts.map((row) => row.action ?? row.kind).filter((row) => row !== "library");
  await shortcuts.locator('[data-shortcut="page"]', { hasText: title }).focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(shownOrder).toEqual(["tasks", "page", "graph"]);

  // Dragging My tasks by its handle below Graph.
  await shortcuts.locator('[data-shortcut="tasks"]').hover();
  const handle = sidebar.getByRole("button", { name: "Meine Aufgaben ziehen, um es zu verschieben" });
  const from = (await handle.boundingBox())!;
  const to = (await shortcuts.locator('[data-shortcut="graph"]').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.move(from.x + from.width / 2, to.y + to.height * 0.7, { steps: 4 });
  await page.mouse.up();
  await expect.poll(shownOrder).toEqual(["page", "graph", "tasks"]);

  await doneCustomizing(page);
  await page.reload();
  await expect(shortcuts.locator('[data-shortcut="graph"]')).toBeVisible({ timeout: 30_000 });
  await expect(shortcuts.locator('[data-shortcut="page"]', { hasText: title })).toBeVisible();
  await expect(shortcuts.locator('[data-shortcut="newPage"]')).toHaveCount(0);
  const order = await shortcuts.locator("[data-shortcut]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-shortcut")));
  // (Library only where it is on.)
  expect(order.filter((row) => row !== "library").slice(0, 3)).toEqual(["page", "graph", "tasks"]);
});

test("sections: Show N, moved to the Meetings tab, added again; kept after a reload", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  const boot = await setUp(page);
  await withCollection(page, boot.workspace.id);
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  const collections = sidebar.locator('[data-section-kind="collections"]');
  await expect(collections).toBeVisible({ timeout: 30_000 });

  // Outside the edit mode no section is added from the sidebar's rows.
  await expect(sidebar.getByRole("button", { name: "Abschnitt hinzufügen" })).toHaveCount(0);

  // Show 3 for the spaces, from the row menu of their heading (right click).
  const spaces = sidebar.locator('[data-section-kind="spaces"]');
  await spaces.locator(".nav-section-title").first().click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Alle Bereiche: Menü" });
  await expect(menu.getByRole("menuitem", { name: "Seitenleiste anpassen" })).toBeVisible();
  await menu.getByRole("menuitem", { name: /Anzeigen/ }).click();
  await page.getByRole("menuitemradio", { name: "3" }).click();
  await expect.poll(async () => (await homeTab(page)).sections.find((row) => row.kind === "spaces")?.limit).toBe(3);

  // The collections to the Meetings tab, through the settings button (edit mode).
  await customizeSidebar(page);
  await collections.locator(".nav-section-title").hover();
  await sidebar.getByRole("button", { name: "Einstellungen für Sammlungen" }).click();
  await page.getByRole("menu", { name: "Sammlungen: Menü" }).getByRole("menuitem", { name: /In Tab verschieben/ }).click();
  await page.getByRole("menuitem", { name: "Meetings" }).click();
  await expect(collections).toHaveCount(0);
  await expect
    .poll(async () => (await layoutNow(page)).tabs.find((tab) => tab.id === "meetings")?.sections.map((row) => row.kind))
    .toEqual(["collections"]);
  await doneCustomizing(page);
  await sidebar.locator('[role="tab"][data-sidebar-tab="meetings"]').click();
  await expect(sidebar.getByRole("group", { name: "Woche" })).toBeVisible();
  await expect(sidebar.locator('[data-section-kind="collections"]')).toBeVisible();

  // Removed there, then added again on Home.
  await customizeSidebar(page);
  await sidebar.locator('[data-section-kind="collections"] .nav-section-title').hover();
  await sidebar.getByRole("button", { name: "Sammlungen aus der Seitenleiste entfernen" }).click();
  await expect(sidebar.locator('[data-section-kind="collections"]')).toHaveCount(0);
  await sidebar.locator('[role="tab"][data-sidebar-tab="home"]').click();
  await sidebar.getByRole("button", { name: "Abschnitt hinzufügen" }).filter({ visible: true }).click();
  await page.getByRole("dialog", { name: "Abschnitt hinzufügen" }).locator('[data-add-choice="collections"]').click();
  await expect.poll(async () => (await homeTab(page)).sections.at(-1)?.kind).toBe("collections");
  await doneCustomizing(page);

  await page.reload();
  await expect(sidebar.locator('[data-section-kind="collections"]')).toBeVisible({ timeout: 30_000 });
  await spaces.locator(".nav-section-title").first().click({ button: "right" });
  await expect(page.getByRole("menu", { name: "Alle Bereiche: Menü" }).getByRole("menuitem", { name: /Anzeigen/ })).toContainText("3");
});

const saveLayout = async (page: Page, sidebarLayout: z.infer<typeof layoutSchema>) =>
  command(page, { action: "profile.sidebarLayout", sidebarLayout, base: await layoutNow(page) });
// The calendar and meetings off: the Meetings tab does not show.
async function withoutCalendar(page: Page, workspaceId: string) {
  await command(page, { action: "workspace.modules", workspaceId, turnOff: ["calendar", "scheduling"] });
  const back = restore;
  restore = async () => {
    await command(page, { action: "workspace.modules", workspaceId, turnOn: ["calendar"] });
    await back?.();
  };
}

test("the Home put in when only a hidden Meetings tab is left is read-only", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  const boot = await setUp(page);
  await withCollection(page, boot.workspace.id);
  await withoutCalendar(page, boot.workspace.id);
  const layout = await layoutNow(page);
  const meetings = layout.tabs.find((tab) => tab.kind === "meetings")!;
  await saveLayout(page, { ...layout, tabs: [{ ...meetings, sections: [{ id: "sec-collections", kind: "collections" }] }] });
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  const collections = sidebar.locator('[data-section-kind="collections"]');
  await expect(collections).toBeVisible({ timeout: 30_000 });
  await collections.locator(".nav-section-title").hover();
  await expect(sidebar.locator("[data-row-tools]")).toHaveCount(0);
  await expect(sidebar.getByRole("button", { name: "Abschnitt hinzufügen" })).toHaveCount(0);
  await expect(sidebar.getByRole("button", { name: "Verknüpfung hinzufügen" })).toHaveCount(0);
  await collections.locator(".nav-section-title").click({ button: "right" });
  await expect(page.getByRole("menu", { name: "Sammlungen: Menü" })).toHaveCount(0);
  expect((await layoutNow(page)).tabs[0].sections).toEqual([{ id: "sec-collections", kind: "collections" }]);
});

test("a section kept in the hidden Meetings tab is offered on Home and brought over with its settings", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  const boot = await setUp(page);
  await withoutCalendar(page, boot.workspace.id);
  const layout = await layoutNow(page);
  const tabs = layout.tabs.map((tab) =>
    tab.kind === "home"
      ? { ...tab, sections: tab.sections.filter((row) => row.kind !== "collections") }
      : tab.kind === "meetings"
        ? { ...tab, sections: [{ id: "sec-collections", kind: "collections", limit: 5 }] }
        : tab,
  );
  await saveLayout(page, { ...layout, tabs });
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  await expect(sidebar.locator('[data-section-kind="spaces"]')).toBeVisible({ timeout: 30_000 });
  await expect(sidebar.locator('[data-section-kind="collections"]')).toHaveCount(0);
  await customizeSidebar(page);
  await sidebar.getByRole("button", { name: "Abschnitt hinzufügen" }).click();
  await page.getByRole("dialog", { name: "Abschnitt hinzufügen" }).locator('[data-add-choice="collections"]').click();
  await expect(sidebar.locator('[data-section-kind="collections"]')).toBeVisible();
  await expect
    .poll(async () => (await layoutNow(page)).tabs.map((tab) => tab.sections.filter((row) => row.kind === "collections")))
    .toEqual([[{ id: "sec-collections", kind: "collections", limit: 5 }], []]);
});

test("a section's tools sit on its heading, with sections above it", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  const boot = await setUp(page);
  const pageMade = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Lieblingsseite", kind: "document" });
  await command(page, { action: "favorite", pageId: pageMade.id, value: true });
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  // Favourites and collections above the spaces.
  await expect(sidebar.locator('[data-section-kind="favorites"]')).toBeVisible({ timeout: 30_000 });
  await customizeSidebar(page);
  const heading = sidebar.locator('[data-section-kind="spaces"] .nav-section-title').first();
  await heading.hover();
  const settings = sidebar.getByRole("button", { name: "Einstellungen für Alle Bereiche" });
  await expect(settings).toBeVisible();
  const h = (await heading.boundingBox())!;
  const b = (await settings.boundingBox())!;
  expect(b.y).toBeGreaterThanOrEqual(h.y - 1);
  expect(b.y + b.height).toBeLessThanOrEqual(h.y + h.height + 1);
  await sidebar.locator('[data-section-kind="collections"] .nav-section-title').hover();
  const c = (await sidebar.locator('[data-section-kind="collections"] .nav-section-title').boundingBox())!;
  const s = (await sidebar.getByRole("button", { name: "Einstellungen für Sammlungen" }).boundingBox())!;
  expect(s.y).toBeGreaterThanOrEqual(c.y - 1);
  expect(s.y + s.height).toBeLessThanOrEqual(c.y + c.height + 1);
});

test("Show N of the spaces lists every space and that many top pages of each, then View all", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  const boot = await setUp(page);
  for (let i = 0; i < 5; i++) await command(page, { action: "space.create", workspaceId: boot.workspace.id, name: `Bereich ${i}` });
  const own = z.object({ id: z.string() }).parse(await command(page, { action: "space.create", workspaceId: boot.workspace.id, name: "Bereich mit Seiten" })).id;
  for (let i = 0; i < 4; i++) await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: own, title: `Oben ${i}`, kind: "document" });
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  const spaces = sidebar.locator('[data-section-kind="spaces"]');
  const names = spaces.locator(".space-name");
  const ownSpace = spaces.locator(`[data-space-id="${own}"]`);
  const top = ownSpace.locator('[role="treeitem"][aria-level="1"]');
  await expect(top).toHaveCount(4, { timeout: 30_000 });
  // The demo account is shared with other specs: at least the six made here.
  const all = await names.count();
  expect(all).toBeGreaterThanOrEqual(7);
  const show = async (n: string) => {
    await spaces.locator(".nav-section-title").first().click({ button: "right" });
    await page.getByRole("menu", { name: "Alle Bereiche: Menü" }).getByRole("menuitem", { name: /Anzeigen/ }).click();
    await page.getByRole("menuitemradio", { name: n }).click();
  };
  await show("3");
  await expect(top).toHaveCount(3);
  await expect(names).toHaveCount(all);
  await expect(ownSpace.getByRole("button", { name: /Alle anzeigen/ })).toBeVisible();
  await show("5");
  await expect(top).toHaveCount(4);
  await expect(ownSpace.getByRole("button", { name: /Alle anzeigen/ })).toHaveCount(0);
});

test("a branch focused in a space's own section shows there, with its way back, also after a reload", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  const boot = await setUp(page);
  const space = boot.spaces[0];
  const title = `Zweig ${Date.now().toString(36)}`;
  const made = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: space.id, title, kind: "document" });
  await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: space.id, title: `${title} Kind`, kind: "document", parentId: made.id });
  const layout = await layoutNow(page);
  await saveLayout(page, {
    ...layout,
    tabs: layout.tabs.map((tab) => (tab.kind === "home" ? { ...tab, sections: [...tab.sections.filter((row) => row.kind !== "spaces"), { id: "own-space", kind: "space", spaceId: space.id }] } : tab)),
  });
  await page.goto(`/#page=${made.id}`);
  const sidebar = page.locator("aside.sidebar");
  const own = sidebar.locator('[data-section-kind="space"]');
  await own.locator(`.page-nav[data-page-id="${made.id}"]`).click({ button: "right", timeout: 30_000 });
  await page.getByRole("menu", { name: `Aktionen für ${title}` }).getByRole("menuitem", { name: "Mehr" }).click();
  await page.getByRole("menuitem", { name: "Im Seitenbaum fokussieren" }).click();
  const tree = sidebar.getByRole("tree", { name: `Seiten unter ${title}` });
  await expect(tree).toBeVisible();
  await expect(own.getByRole("tree", { name: `Seiten unter ${title}` })).toBeVisible();
  await page.reload();
  await expect(tree).toBeVisible({ timeout: 30_000 });
  const end = sidebar.getByRole("button", { name: "Fokus beenden – ganzen Seitenbaum zeigen" });
  await expect(end).toBeVisible();
  await end.click();
  await expect(tree).toHaveCount(0);
  await expect(own.locator(`.page-nav[data-page-id="${made.id}"]`)).toBeVisible();
});

test("focusing a branch from the page menu shows it in the tab that is chosen, with its way back", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  const boot = await setUp(page);
  const space = boot.spaces[0];
  const title = `Ast ${Date.now().toString(36)}`;
  const made = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: space.id, title, kind: "document" });
  await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: space.id, title: `${title} Kind`, kind: "document", parentId: made.id });
  // No All spaces; the page's space as a section of the Meetings tab.
  const layout = await layoutNow(page);
  await saveLayout(page, {
    ...layout,
    tabs: layout.tabs.map((tab) =>
      tab.kind === "home"
        ? { ...tab, sections: tab.sections.filter((row) => row.kind !== "spaces") }
        : tab.kind === "meetings"
          ? { ...tab, sections: [{ id: "own-space", kind: "space", spaceId: space.id }] }
          : tab,
    ),
  });
  await page.goto(`/#page=${made.id}`);
  const sidebar = page.locator("aside.sidebar");
  await expect(sidebar.locator('[role="tab"][data-sidebar-tab="home"]')).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
  await page.getByRole("button", { name: "Seitenaktionen" }).click();
  await searchPageMenu(page, "Im Seitenbaum fokussieren");
  await page.getByRole("menuitem", { name: "Im Seitenbaum fokussieren" }).click();
  const tree = sidebar.getByRole("tree", { name: `Seiten unter ${title}` });
  await expect(tree).toBeVisible();
  await expect(sidebar.locator('[role="tabpanel"]:not([hidden])').getByRole("tree", { name: `Seiten unter ${title}` })).toBeVisible();
  const end = sidebar.getByRole("button", { name: "Fokus beenden – ganzen Seitenbaum zeigen" });
  await expect(end).toBeVisible();
  // In the Meetings tab it shows in the space's own section.
  await sidebar.locator('[role="tab"][data-sidebar-tab="meetings"]').click();
  await expect(sidebar.locator('[data-section-kind="space"]').getByRole("tree", { name: `Seiten unter ${title}` })).toBeVisible();
  await end.click();
  await expect(tree).toHaveCount(0);
  await expect(sidebar.locator(`[data-section-kind="space"] .page-nav[data-page-id="${made.id}"]`)).toBeVisible();
});

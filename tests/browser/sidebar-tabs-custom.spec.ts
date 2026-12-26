import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { switchOn } from "./workspace-modules";
import { customizeSidebar, doneCustomizing } from "./sidebar-customize";

// Tabs of one's own in the sidebar (modules/app-shell/ui/sidebar-tabs.tsx,
// modules/app-shell/ui/sidebar/sidebar-tab-add.tsx): a blank tab from the
// "+", named in place, a section added to it, kept after a reload and
// chosen by Alt + 3; deleted from its menu, its neighbour shows and its
// section is offered again; a deleted Meetings tab is offered by the "+".
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const rowSchema = z.looseObject({ id: z.string(), kind: z.string() });
const tabSchema = z.looseObject({ id: z.string(), kind: z.string(), name: z.string().optional(), shortcuts: z.array(rowSchema), sections: z.array(rowSchema) });
const layoutSchema = z.looseObject({ v: z.literal(1), tabs: z.array(tabSchema) });
let restore: (() => Promise<void>) | null = null;

type CommandData = NonNullable<Parameters<Page["request"]["post"]>[1]>["data"];
const command = async (page: Page, data: CommandData) => {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
};
const layoutNow = async (page: Page) => layoutSchema.parse((await command(page, { action: "profile.sidebarLayoutState" })).sidebarLayout);

test.afterEach(async ({ page }) => {
  if (!restore) return;
  await command(page, { action: "profile.sidebarLayout", sidebarLayout: null, base: await layoutNow(page) });
  await command(page, { action: "profile.sidebarTabs", sidebarTabs: true });
  await restore();
  restore = null;
});

test("a blank tab: named in place, a section added, kept after a reload, Alt + 3; deleted, its neighbour shows and the section is offered again", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, z.string().parse(boot.workspace.id), ["scheduling"]);
  // Without a collection the section draws nothing.
  await command(page, { action: "collection.create", workspaceId: boot.workspace.id, name: "Offene Punkte", query: "Punkte" });
  await page.addInitScript(() => {
    try {
      // Once: a reload keeps the tab chosen.
      if (sessionStorage.getItem("tabs-cleared")) return;
      sessionStorage.setItem("tabs-cleared", "1");
      localStorage.removeItem("flowplan.sidebar-tab");
      localStorage.removeItem("flowplan.sidebar-tab-id");
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  // Collections off Home, so the new tab can take them.
  const start = await layoutNow(page);
  await command(page, {
    action: "profile.sidebarLayout",
    sidebarLayout: { ...start, tabs: start.tabs.map((tab) => (tab.id === "home" ? { ...tab, sections: tab.sections.filter((row) => row.kind !== "collections") } : tab)) },
    base: start,
  });
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  const tablist = sidebar.getByRole("tablist", { name: "Seitenleiste" });
  await expect(tablist.getByRole("tab")).toHaveCount(2, { timeout: 30_000 });

  // + → Blank tab: chosen, its name in a field.
  await sidebar.getByRole("button", { name: "Tab hinzufügen" }).click();
  const add = page.getByRole("dialog", { name: "Tab hinzufügen" });
  // A short list: no search field, the list itself takes the keys.
  await expect(add.getByRole("searchbox")).toHaveCount(0);
  await expect(add.getByRole("listbox", { name: "Tabs" })).toBeFocused();
  await expect(add.getByRole("option", { name: "Meetings" })).toHaveCount(0);
  await add.getByRole("option", { name: "Leerer Tab" }).click();
  const field = sidebar.getByRole("textbox", { name: "Name des Tabs" });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Neuer Tab");
  await field.fill("Projekte");
  await field.press("Enter");
  const own = tablist.getByRole("tab", { name: /^Projekte/ });
  await expect(own).toHaveAttribute("aria-selected", "true");
  await expect.poll(async () => (await layoutNow(page)).tabs.map((tab) => tab.name ?? tab.id)).toEqual(["home", "meetings", "Projekte"]);
  const ownId = (await layoutNow(page)).tabs[2].id;

  // A section added to it (edit mode).
  await customizeSidebar(page);
  await sidebar.getByRole("button", { name: "Abschnitt hinzufügen" }).filter({ visible: true }).click();
  await page.getByRole("dialog", { name: "Abschnitt hinzufügen" }).locator('[data-add-choice="collections"]').click();
  await expect.poll(async () => (await layoutNow(page)).tabs[2].sections.map((row) => row.kind)).toEqual(["collections"]);
  await doneCustomizing(page);

  // Kept after a reload, still chosen; Alt + 3 chooses it from Home.
  await page.reload();
  await expect(own).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
  await expect(sidebar.locator('[data-section-kind="collections"]').filter({ visible: true })).toHaveCount(1);
  await tablist.getByRole("tab", { name: /^Start/ }).click();
  await expect(own).toHaveAttribute("aria-selected", "false");
  await page.locator("body").press("Alt+3");
  await expect(own).toHaveAttribute("aria-selected", "true");

  // Deleted from its menu: Meetings (its neighbour) shows, the collections
  // are offered again on Home.
  await own.click({ button: "right" });
  await page.getByRole("menu", { name: "Tabs der Seitenleiste" }).getByRole("menuitem", { name: "Tab löschen" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Löschen" }).click();
  await expect(tablist.getByRole("tab")).toHaveCount(2);
  await expect(tablist.getByRole("tab", { name: /^Meetings/ })).toHaveAttribute("aria-selected", "true");
  await expect.poll(async () => (await layoutNow(page)).tabs.map((tab) => tab.id)).toEqual(["home", "meetings"]);
  expect(ownId).not.toBe("meetings");
  await tablist.getByRole("tab", { name: /^Start/ }).click();
  await customizeSidebar(page);
  await sidebar.getByRole("button", { name: "Abschnitt hinzufügen" }).filter({ visible: true }).click();
  await expect(page.getByRole("dialog", { name: "Abschnitt hinzufügen" }).locator('[data-add-choice="collections"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await doneCustomizing(page);

  // Meetings deleted: only the "+" is left beside Home, and it offers Meetings again.
  await tablist.getByRole("tab", { name: /^Meetings/ }).click({ button: "right" });
  await page.getByRole("menu", { name: "Tabs der Seitenleiste" }).getByRole("menuitem", { name: "Tab löschen" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Löschen" }).click();
  await expect(sidebar.getByRole("tablist")).toHaveCount(0);
  await expect.poll(async () => (await layoutNow(page)).tabs.map((tab) => tab.id)).toEqual(["home"]);
  await sidebar.getByRole("button", { name: "Tab hinzufügen" }).click();
  const options = page.getByRole("dialog", { name: "Tab hinzufügen" }).getByRole("listbox", { name: "Tabs" });
  await options.press("ArrowDown");
  await expect(options.getByRole("option", { name: "Meetings" })).toHaveAttribute("aria-selected", "true");
  await options.press("Enter");
  await expect(tablist.getByRole("tab", { name: /^Meetings/ })).toHaveAttribute("aria-selected", "true");
  await expect.poll(async () => (await layoutNow(page)).tabs.map((tab) => tab.id)).toEqual(["home", "meetings"]);
});

test("the tab menu: Escape keeps the name, Enter saves it, empty takes the default again; an icon chosen", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, z.string().parse(boot.workspace.id), ["scheduling"]);
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  const tablist = sidebar.getByRole("tablist", { name: "Seitenleiste" });
  const home = tablist.getByRole("tab", { name: /^Start/ });
  await expect(home).toBeVisible({ timeout: 30_000 });
  const menu = page.getByRole("menu", { name: "Tabs der Seitenleiste" });

  await home.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Umbenennen" }).click();
  const field = sidebar.getByRole("textbox", { name: "Name des Tabs" });
  await field.fill("Schreibtisch");
  await field.press("Escape");
  await expect(home).toBeVisible();
  expect((await layoutNow(page)).tabs[0].name).toBeUndefined();
  await home.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Umbenennen" }).click();
  await field.fill("Schreibtisch");
  await field.press("Enter");
  await expect(tablist.getByRole("tab", { name: /^Schreibtisch/ })).toBeVisible();
  await expect.poll(async () => (await layoutNow(page)).tabs[0].name).toBe("Schreibtisch");
  await tablist.getByRole("tab", { name: /^Schreibtisch/ }).click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Umbenennen" }).click();
  await field.fill("");
  await field.press("Enter");
  await expect(home).toBeVisible();
  await expect.poll(async () => (await layoutNow(page)).tabs[0].name).toBeUndefined();

  await home.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Symbol ändern" }).click();
  await menu.getByRole("menuitemradio", { name: "Stern" }).click();
  await expect.poll(async () => (await layoutNow(page)).tabs[0].icon).toBe("star");

  await expect(home.locator("svg").first()).toBeVisible();
});

async function setUp(page: Page, modules: string[]) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, z.string().parse(boot.workspace.id), modules);
  await page.addInitScript(() => {
    try {
      if (sessionStorage.getItem("tabs-cleared")) return;
      sessionStorage.setItem("tabs-cleared", "1");
      localStorage.removeItem("flowplan.sidebar-tab");
      localStorage.removeItem("flowplan.sidebar-tab-id");
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  return boot;
}
const saveLayout = async (page: Page, change: (layout: z.infer<typeof layoutSchema>) => z.infer<typeof layoutSchema>) => {
  const base = await layoutNow(page);
  await command(page, { action: "profile.sidebarLayout", sidebarLayout: change(base), base });
};

test("a blank tab added from the Home put in for a hidden Meetings tab is named in place", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  const boot = await setUp(page, ["scheduling"]);
  const workspaceId = z.string().parse(boot.workspace.id);
  await command(page, { action: "workspace.modules", workspaceId, turnOff: ["calendar", "scheduling"] });
  const back = restore;
  restore = async () => {
    await command(page, { action: "workspace.modules", workspaceId, turnOn: ["calendar"] });
    await back?.();
  };
  await saveLayout(page, (layout) => ({ ...layout, tabs: layout.tabs.filter((tab) => tab.kind === "meetings") }));
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  await sidebar.getByRole("button", { name: "Tab hinzufügen" }).click({ timeout: 30_000 });
  await page.getByRole("dialog", { name: "Tab hinzufügen" }).getByRole("option", { name: "Leerer Tab" }).click();
  const field = sidebar.getByRole("textbox", { name: "Name des Tabs" });
  await expect(field).toBeFocused();
  await field.fill("Notizen");
  await field.press("Enter");
  await expect.poll(async () => (await layoutNow(page)).tabs.map((tab) => tab.name ?? tab.id)).toEqual(["meetings", "Notizen"]);
  await expect(sidebar.getByRole("tablist")).toHaveCount(0);
});

test("a preset whose fixed id another tab has is not offered", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  await setUp(page, ["scheduling"]);
  await saveLayout(page, (layout) => ({ ...layout, tabs: [layout.tabs[0], { id: "meetings", kind: "custom", name: "Eigene", shortcuts: [], sections: [] }] }));
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  await expect(sidebar.getByRole("tab", { name: /^Eigene/ })).toBeVisible({ timeout: 30_000 });
  await sidebar.getByRole("button", { name: "Tab hinzufügen" }).click();
  const add = page.getByRole("dialog", { name: "Tab hinzufügen" });
  await expect(add.getByRole("option", { name: "Leerer Tab" })).toBeVisible();
  await expect(add.getByRole("option", { name: "Meetings" })).toHaveCount(0);
});

test("opening a conversation shows the tab holding the chat section, not an empty Chat tab", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  const boot = await setUp(page, ["scheduling", "chat"]);
  await saveLayout(page, (layout) => {
    const home = layout.tabs.find((tab) => tab.id === "home")!;
    const chat = home.sections.find((row) => row.kind === "chat")!;
    return {
      ...layout,
      tabs: [
        { ...home, sections: home.sections.filter((row) => row.kind !== "chat") },
        { id: "chat", kind: "chat", shortcuts: [], sections: [] },
        { id: "later", kind: "custom", name: "Später", shortcuts: [], sections: [chat] },
      ],
    };
  });
  const created = await command(page, { action: "chat.channel.create", spaceId: boot.spaces[0].id, name: `tabs-${Date.now().toString(36)}` });
  const channelId = z.string().parse(created.id ?? created.result?.id);
  await page.goto("/#home");
  const tablist = page.locator("aside.sidebar").getByRole("tablist", { name: "Seitenleiste" });
  await expect(tablist.getByRole("tab", { name: /^Start/ })).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
  await page.evaluate((id) => (location.hash = `#chat/${id}`), channelId);
  await expect(tablist.getByRole("tab", { name: /^Später/ })).toHaveAttribute("aria-selected", "true");
  await expect(tablist.getByRole("tab", { name: /^Chat/ })).toHaveAttribute("aria-selected", "false");
});

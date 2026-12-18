import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { showPagesFilter } from "./sidebar-filter";

// Show N of the favourites, Recents and a space (modules/app-shell/ui/sidebar/sidebar-section-preview.tsx):
// the first N entries, the open page past them, and "View all", which opens the
// page browser on that tab or space (#browse/favorites, #browse/recents,
// #browse/all/<space>). The filter shows every match of a space.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const rowSchema = z.looseObject({ id: z.string(), kind: z.string(), limit: z.number().optional(), spaceId: z.string().optional() });
const tabSchema = z.looseObject({ id: z.string(), kind: z.string(), shortcuts: z.array(z.unknown()), sections: z.array(rowSchema) });
const layoutSchema = z.looseObject({ v: z.literal(1), tabs: z.array(tabSchema) });
const created = z.object({ id: z.string() });

type CommandData = NonNullable<Parameters<Page["request"]["post"]>[1]>["data"];
const command = async (page: Page, data: CommandData) => {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
};
const layoutNow = async (page: Page) => layoutSchema.parse((await command(page, { action: "profile.sidebarLayoutState" })).sidebarLayout);

let signedIn: Page | null = null;
// Favourites a test took away from the shared demo account, given back after it.
let restoreFavorites: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  if (restoreFavorites) await restoreFavorites();
  restoreFavorites = null;
  if (!signedIn) return;
  await command(signedIn, { action: "profile.sidebarLayout", sidebarLayout: null, base: await layoutNow(signedIn) });
  signedIn = null;
});

// The demo account; the Home tab's sections become `sections`.
async function setUp(page: Page, sections: (spaceId: string) => z.infer<typeof rowSchema>[]) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  signedIn = page;
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = z.string().parse(boot.workspace.id);
  // A space of its own: only the pages made here.
  const spaceId = created.parse(await command(page, { action: "space.create", workspaceId, name: `Vorschau ${Date.now().toString(36)}` })).id;
  const layout = await layoutNow(page);
  await command(page, {
    action: "profile.sidebarLayout",
    sidebarLayout: { ...layout, tabs: layout.tabs.map((tab) => (tab.kind === "home" ? { ...tab, sections: sections(spaceId) } : tab)) },
    base: layout,
  });
  await page.addInitScript(() => {
    try {
      localStorage.removeItem("flowplan.sidebar-tab");
      localStorage.removeItem("flowplan.sidebar-tab-id");
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  const makePages = async (prefix: string, count: number, parentId?: string) => {
    const ids: string[] = [];
    for (let i = 1; i <= count; i++)
      ids.push(created.parse(await command(page, { action: "page.create", workspaceId, spaceId, title: `${prefix} ${i}`, kind: "document", ...(parentId && { parentId }) })).id);
    return ids;
  };
  return { workspaceId, spaceId, makePages };
}

test("favourites: Show 3 lists three, the open fifth one and a journal's Heute link too, and View all opens the favourites", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar; the drawer is covered by the space test.");
  const prefix = `Fav ${Date.now().toString(36)}`;
  const { makePages, workspaceId, spaceId } = await setUp(page, () => [{ id: "sec-favorites", kind: "favorites", limit: 3 }]);
  // Only the favourites made here (the demo account is shared with other specs).
  const before = z.looseObject({ favorites: z.array(z.string()), todayFavorites: z.array(z.string()).optional() }).parse(await (await page.request.get("/api/bootstrap")).json());
  // A favourite whose page another spec trashed answers 404: nothing to clear.
  const clear = (data: CommandData) => page.request.post("/api/command", { headers: { origin }, data });
  for (const id of before.favorites) await clear({ action: "favorite", pageId: id, value: false });
  for (const id of before.todayFavorites ?? []) await clear({ action: "favorite.today", pageId: id, value: false });
  const mine: string[] = [];
  let myToday: string | null = null;
  restoreFavorites = async () => {
    for (const id of mine) await clear({ action: "favorite", pageId: id, value: false });
    if (myToday) await clear({ action: "favorite.today", pageId: myToday, value: false });
    for (const id of before.favorites) await clear({ action: "favorite", pageId: id, value: true });
    for (const id of before.todayFavorites ?? []) await clear({ action: "favorite.today", pageId: id, value: true });
  };
  const ids = await makePages(prefix, 5);
  mine.push(...ids);
  for (const id of ids) await command(page, { action: "favorite", pageId: id, value: true });
  // A journal's "Heute" link, after the five pages: past the limit, still listed
  // (the page browser lists page favourites only).
  const journal = created.parse(await command(page, { action: "page.create", workspaceId, spaceId, title: `${prefix} Journal`, kind: "journal" })).id;
  myToday = journal;
  await command(page, { action: "favorite.today", pageId: journal, value: true });
  await page.goto("/#home");
  const list = page.locator("aside.sidebar #favorites-list");
  const rows = list.locator("[data-section-preview] > li:not(:has([data-view-all]))");
  await expect(list.getByRole("button", { name: "Alle anzeigen" })).toBeVisible({ timeout: 30_000 });
  await expect(rows).toHaveCount(4);
  await expect(list.locator(`[data-today-favorite="${journal}"]`)).toBeVisible();
  await expect(list.locator(`[data-prefetch-page="${ids[3]}"]`)).toHaveCount(0);

  await page.goto(`/#page=${ids[4]}`);
  await expect(list.locator(`[data-prefetch-page="${ids[4]}"]`)).toHaveClass(/selected/, { timeout: 30_000 });
  await expect(rows).toHaveCount(5);

  await list.getByRole("button", { name: "Alle anzeigen" }).click();
  await expect(page).toHaveURL(/#browse\/favorites$/);
});

test("recents: Show 3 lists three and View all opens the recent pages", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar; the drawer is covered by the space test.");
  const prefix = `Recent ${Date.now().toString(36)}`;
  const { makePages } = await setUp(page, () => [{ id: "sec-recents", kind: "recents", limit: 3 }]);
  const ids = await makePages(prefix, 5);
  for (const id of ids) expect((await page.request.get(`/api/pages/${id}`, { headers: { "x-flowplan-visit": "1" } })).ok()).toBe(true);
  await page.goto("/#home");
  const section = page.locator('aside.sidebar [data-section-kind="recents"]');
  await expect(section.locator("[data-recent-page]")).toHaveCount(3, { timeout: 30_000 });
  // Newest first: the last page visited heads the list.
  await expect(section.locator("[data-recent-page]").first()).toHaveAttribute("data-recent-page", ids[4]);
  await section.getByRole("button", { name: "Alle anzeigen" }).click();
  await expect(page).toHaveURL(/#browse\/recents$/);
});

test("a space: Show 3 of its top pages, the open page past them, every match while filtering, View all opens the space", async ({ page }, info) => {
  const prefix = `Top ${Date.now().toString(36)}`;
  const { spaceId, makePages } = await setUp(page, (space) => [
    { id: "sec-space", kind: "space", spaceId: space, limit: 3 },
    // All spaces (without this one) bring the filter.
    { id: "sec-spaces", kind: "spaces" },
  ]);
  const ids = await makePages(prefix, 5);
  const [sub] = await makePages(`${prefix} unter`, 1, ids[0]);
  const mobile = info.project.name === "mobile";
  const openDrawer = async () => {
    if (!mobile) return;
    await page.getByRole("navigation", { name: "Schnellnavigation" }).getByRole("button", { name: /^Navigation öffnen/ }).tap();
    await expect(page.locator(".app-shell.nav-open")).toBeVisible();
  };
  await page.goto("/#home");
  await openDrawer();
  const section = page.locator('aside.sidebar [data-section-kind="space"]');
  const tree = section.locator('[role="tree"]');
  const topLevel = tree.locator('[role="treeitem"][aria-level="1"]');
  const viewAll = section.getByRole("button", { name: /Alle anzeigen/ });
  await expect(viewAll).toBeVisible({ timeout: 30_000 });
  await expect(topLevel).toHaveCount(3);

  // The open page past the limit stays listed; an unfolded page keeps its sub-pages.
  await page.goto(`/#page=${sub}`);
  await openDrawer();
  await expect(tree.locator(`[data-page-id="${sub}"]`)).toBeVisible({ timeout: 30_000 });
  await page.goto(`/#page=${ids[4]}`);
  await openDrawer();
  await expect(tree.locator(`[data-page-id="${ids[4]}"]`)).toBeVisible({ timeout: 30_000 });
  await expect(topLevel).toHaveCount(4);

  // A Shift range across the hidden fourth page selects only the pages shown.
  if (!mobile) {
    await section.getByRole("button", { name: /^Bereich .* verwalten$/ }).click();
    await page.getByRole("menuitem", { name: "Seiten auswählen" }).click();
    await tree.locator(`[data-page-id="${ids[1]}"] .page-nav-title`).first().click();
    await tree.locator(`[data-page-id="${ids[4]}"] .page-nav-title`).first().click({ modifiers: ["Shift"] });
    await expect(page.getByText("3 ausgewählt")).toBeVisible();
    await expect(tree.locator(".multi-selected")).toHaveCount(3);
    await section.getByRole("button", { name: /^Bereich .* verwalten$/ }).click();
    await page.getByRole("menuitem", { name: "Auswahl beenden" }).click();
  }

  // While filtering every match shows, without View all.
  const filter = await showPagesFilter(page);
  await filter.fill(prefix);
  for (const id of ids) await expect(tree.locator(`[data-page-id="${id}"]`)).toBeVisible();
  await expect(viewAll).toHaveCount(0);
  await filter.fill("");

  await viewAll.click();
  await expect(page).toHaveURL(new RegExp(`#browse/all/${spaceId}$`));
  if (mobile) await expect(page.locator(".app-shell.nav-open")).toHaveCount(0);
});

test("a previewed space of 200 top pages: its sub-space counts among the rows shown, not the 200", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  const { workspaceId, spaceId } = await setUp(page, (space) => [{ id: "sec-space", kind: "space", spaceId: space, limit: 2 }]);
  const titles = Array.from({ length: 200 }, (_, i) => `Import ${String(i).padStart(3, "0")}`);
  for (let at = 0; at < titles.length; at += 25)
    await Promise.all(titles.slice(at, at + 25).map((title) => command(page, { action: "page.create", workspaceId, spaceId, title, kind: "document" })));
  await command(page, { action: "space.create", workspaceId, name: "Unterbereich", parentId: spaceId });
  await page.goto("/#home");
  const tree = page.locator('aside.sidebar [data-section-kind="space"] [role="tree"]');
  await expect(tree.locator('.subspace-row[aria-level="1"]')).toBeVisible({ timeout: 30_000 });
  // Two pages, then the sub-space: no row claims a place past the rows shown.
  const places = await tree.locator('[role="treeitem"][aria-level="1"]').evaluateAll((items) => items.map((item) => item.getAttribute("aria-posinset")));
  expect(places.filter((at) => at !== null && Number(at) > places.length)).toEqual([]);
  await expect(page.locator('aside.sidebar [data-section-kind="space"]').getByRole("button", { name: /Alle anzeigen/ })).toBeVisible();
});

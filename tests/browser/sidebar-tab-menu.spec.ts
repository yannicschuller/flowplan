import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";

// Round 3 of the sidebar (modules/app-shell/ui/sidebar-tabs.tsx,
// sidebar/sidebar-rows.tsx, sidebar/favorites-section.tsx): the tab menu's
// "Tabnamen ausblenden" and "Tab zurücksetzen", the "+" beside the tabs
// shown only with the pointer or focus on the row, the favourites' Sort and
// their heading's way to the page browser, and Help pinned in the footer.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const rowSchema = z.looseObject({ id: z.string(), kind: z.string(), action: z.string().optional(), sort: z.string().optional() });
const tabSchema = z.looseObject({ id: z.string(), kind: z.string(), shortcuts: z.array(rowSchema), sections: z.array(rowSchema) });
const layoutSchema = z.looseObject({ v: z.literal(1), tabs: z.array(tabSchema), hideTabNames: z.boolean().optional() });
type CommandData = NonNullable<Parameters<Page["request"]["post"]>[1]>["data"];
const command = async (page: Page, data: CommandData) => {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
};
const layoutNow = async (page: Page) => layoutSchema.parse((await command(page, { action: "profile.sidebarLayoutState" })).sidebarLayout);
let signedIn = false;
test.afterEach(async ({ page }) => {
  if (!signedIn) return;
  signedIn = false;
  await command(page, { action: "profile.sidebarLayout", sidebarLayout: null, base: await layoutNow(page) });
});
async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  signedIn = true;
  await command(page, { action: "profile.onboarded" });
  await page.addInitScript(() => {
    try {
      localStorage.removeItem("flowplan.sidebar-tab-id");
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
}
const tabMenu = (page: Page) => page.getByRole("menu", { name: "Tabs der Seitenleiste" });

test("the tab menu hides the tabs' names and resets Home to its starting rows", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  await signIn(page);
  // Home with one row more than it starts with.
  const start = await layoutNow(page);
  await command(page, {
    action: "profile.sidebarLayout",
    sidebarLayout: { ...start, tabs: start.tabs.map((tab) => (tab.id === "home" ? { ...tab, shortcuts: [...tab.shortcuts, { id: "rgraph1", kind: "action", action: "graph" }] } : tab)) },
    base: start,
  });
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  const list = sidebar.locator(".sidebar-tab-list");
  const home = list.getByRole("tab", { name: /^Start/ });
  await expect(home).toBeVisible({ timeout: 30_000 });
  await expect(list).not.toHaveAttribute("data-icons-only");

  // Hide tab names: icons only, the name stays the tab's name; saved.
  await home.click({ button: "right" });
  const hide = tabMenu(page).getByRole("menuitemcheckbox", { name: "Tabnamen ausblenden" });
  await expect(hide).toHaveAttribute("aria-checked", "false");
  await hide.click();
  await expect(list).toHaveAttribute("data-icons-only", "");
  await expect(home).toHaveAttribute("title", /^Start/);
  await expect.poll(async () => (await layoutNow(page)).hideTabNames).toBe(true);
  await page.reload();
  await expect(list).toHaveAttribute("data-icons-only", "", { timeout: 30_000 });
  await home.click({ button: "right" });
  await expect(tabMenu(page).getByRole("menuitemcheckbox", { name: "Tabnamen ausblenden" })).toHaveAttribute("aria-checked", "true");
  await tabMenu(page).getByRole("menuitemcheckbox", { name: "Tabnamen ausblenden" }).click();
  await expect(list).not.toHaveAttribute("data-icons-only");

  // Reset tab: asked first; Escape keeps the row, confirmed it goes.
  await expect(sidebar.locator('[data-shortcut="graph"]')).toBeVisible();
  await home.click({ button: "right" });
  await tabMenu(page).getByRole("menuitem", { name: "Tab zurücksetzen" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sidebar.locator('[data-shortcut="graph"]')).toBeVisible();
  await home.click({ button: "right" });
  await tabMenu(page).getByRole("menuitem", { name: "Tab zurücksetzen" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Zurücksetzen" }).click();
  await expect(sidebar.locator('[data-shortcut="graph"]')).toHaveCount(0);
  await expect.poll(async () => (await layoutNow(page)).tabs[0].shortcuts.map((row) => row.action)).toEqual(["tasks", "library", "newPage"]);
  // As it started: nothing to reset; a tab of one's own has no entry.
  await home.click({ button: "right" });
  await expect(tabMenu(page).getByRole("menuitem", { name: "Tab zurücksetzen" })).toBeDisabled();
  await page.keyboard.press("Escape");
});

test("the + beside the tabs shows with the pointer or focus on the row; its short list takes the keys", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  await signIn(page);
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  const add = sidebar.getByRole("button", { name: "Tab hinzufügen" });
  await expect(add).toBeAttached({ timeout: 30_000 });
  await page.mouse.move(900, 500);
  await expect(add).toHaveCSS("opacity", "0");
  await sidebar.locator(".sidebar-tabs").hover();
  await expect(add).toHaveCSS("opacity", "1");
  await page.mouse.move(900, 500);
  // By keyboard: the focused tab shows it, Tab reaches it.
  await sidebar.getByRole("tab", { name: /^Start/ }).focus();
  await expect(add).toHaveCSS("opacity", "1");
  await add.focus();
  await page.keyboard.press("Enter");
  const options = page.getByRole("dialog", { name: "Tab hinzufügen" }).getByRole("listbox", { name: "Tabs" });
  await expect(options).toBeFocused();
  await expect(page.getByRole("dialog", { name: "Tab hinzufügen" }).getByRole("searchbox")).toHaveCount(0);
  await expect(options.getByRole("option", { name: "Leerer Tab" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(options).toHaveCount(0);
  await expect(add).toBeFocused();
});

test("favourites: Sort by last edited and back; the heading opens them in the page browser", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  await signIn(page);
  // Two pages of its own: other specs on the same account trash pages of theirs.
  const boot = z.looseObject({ workspace: z.looseObject({ id: z.string() }), spaces: z.array(z.looseObject({ id: z.string() })) }).parse(await (await page.request.get("/api/bootstrap")).json());
  const stamp = Date.now();
  const edited = `Zuletzt geändert ${stamp}`;
  const docs: { id: string; title: string }[] = [];
  for (const title of [`Favorit A ${stamp}`, `Favorit B ${stamp}`]) {
    const { id } = z.object({ id: z.string() }).parse(await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title }));
    docs.push({ id, title });
  }
  for (const p of docs) await command(page, { action: "favorite", pageId: p.id, value: true });
  // The second one edited last.
  await page.waitForTimeout(1100);
  await command(page, { action: "page.update", pageId: docs[1].id, patch: { title: edited } });
  await page.goto("/#home");
  // Only these two (other specs on the same account may add favourites).
  const titles = async () => (await section.locator(".favorite-nav > span").allTextContents()).filter((title) => title === docs[0].title || title === edited);
  const section = page.locator("aside.sidebar .favorites-section");
  const heading = section.locator(".nav-section-title");
  await expect(heading).toBeVisible({ timeout: 30_000 });
  await heading.hover();
  await heading.getByRole("button", { name: "Menü des Abschnitts" }).click();
  await page.getByRole("menuitem", { name: /^Sortieren/ }).click();
  await expect(page.getByRole("menuitemradio", { name: "Manuell" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: "Zuletzt bearbeitet" }).click();
  await expect.poll(async () => (await layoutNow(page)).tabs[0].sections.find((row) => row.kind === "favorites")?.sort).toBe("edited");
  await expect.poll(titles).toEqual([edited, docs[0].title]);
  await heading.hover();
  await heading.getByRole("button", { name: "Menü des Abschnitts" }).click();
  await expect(page.getByRole("menuitem", { name: /^Sortieren/ })).toContainText("Zuletzt bearbeitet");
  await page.getByRole("menuitem", { name: /^Sortieren/ }).click();
  await page.getByRole("menuitemradio", { name: "Manuell" }).click();
  await expect.poll(async () => "sort" in ((await layoutNow(page)).tabs[0].sections.find((row) => row.kind === "favorites") ?? {})).toBe(false);
  await expect.poll(titles).toEqual([docs[0].title, edited]);

  await heading.hover();
  await heading.getByRole("button", { name: "Favoriten im Seitenbrowser öffnen" }).click();
  await expect(page).toHaveURL(/#browse\/favorites$/);
  for (const p of docs) await command(page, { action: "page.delete", pageId: p.id });
});

test("Help is its own button in the footer, beside Settings", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The phone's drawer has More.");
  await signIn(page);
  await page.goto("/#home");
  const tools = page.locator("aside.sidebar .sidebar-account");
  await expect(tools.getByRole("button", { name: "Einstellungen", exact: true })).toBeVisible({ timeout: 30_000 });
  await tools.getByRole("button", { name: "Hilfe & Feedback", exact: true }).click();
  await expect(page.getByRole("menu").getByRole("menuitem", { name: /Tastenkürzel/ })).toBeVisible();
});

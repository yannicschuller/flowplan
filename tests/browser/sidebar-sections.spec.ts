import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { switchOn } from "./workspace-modules";
import { customizeSidebar, doneCustomizing } from "./sidebar-customize";

// The sections of P4 (modules/app-shell/ui/sidebar/): Recents lists a page
// once it was opened, Upcoming the next meeting, a database view its
// records, Private and Shared the person's own private spaces and the
// others – each added through "+ Add section" and kept in the layout.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const rowSchema = z.looseObject({ id: z.string(), kind: z.string(), pageId: z.string().optional(), viewId: z.string().optional() });
const layoutSchema = z.looseObject({ v: z.literal(1), tabs: z.array(z.looseObject({ id: z.string(), sections: z.array(rowSchema) })) });
const created = z.looseObject({ id: z.string() });
let restore: (() => Promise<void>) | null = null;

type CommandData = NonNullable<Parameters<Page["request"]["post"]>[1]>["data"];
const command = async (page: Page, data: CommandData) => {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
};
const layoutNow = async (page: Page) => layoutSchema.parse((await command(page, { action: "profile.sidebarLayoutState" })).sidebarLayout);
const homeKinds = async (page: Page) => (await layoutNow(page)).tabs.find((tab) => tab.id === "home")!.sections.map((row) => row.kind);

test.afterEach(async ({ page }) => {
  if (!restore) return;
  await command(page, { action: "profile.sidebarLayout", sidebarLayout: null, base: await layoutNow(page) });
  await restore();
  restore = null;
});

test("P4 sections: Recents, Upcoming, a database view, Private and Shared", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const wid = z.string().parse(boot.workspace.id);
  const team = z.string().parse(boot.spaces.find((s: { visibility: string }) => s.visibility === "team")?.id);
  restore = await switchOn(page.request, wid, ["scheduling"]);
  await page.addInitScript(() => {
    try {
      localStorage.removeItem("flowplan.sidebar-tab");
      localStorage.removeItem("flowplan.sidebar-tab-id");
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  const stamp = Date.now().toString(36);
  const opened = created.parse(await command(page, { action: "page.create", workspaceId: wid, spaceId: team, title: `Zuletzt ${stamp}`, kind: "document" })).id;
  const db = created.parse(await command(page, { action: "page.create", workspaceId: wid, spaceId: team, title: `Projekte ${stamp}`, kind: "database", databaseKind: "empty" })).id;
  await command(page, { action: "row.create", pageId: db, cells: { title: `Erster ${stamp}` } });
  await command(page, { action: "row.create", pageId: db, cells: { title: `Zweiter ${stamp}` } });
  const mine = created.parse(await command(page, { action: "space.create", workspaceId: wid, name: `Meins ${stamp}`, private: true })).id;
  const pad = (n: number) => String(n).padStart(2, "0");
  const at = new Date(Date.now() + 2 * 3600_000);
  const start = `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}T${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}`;
  await command(page, { action: "scheduling.create", workspaceId: wid, spaceId: team, title: `Abstimmung ${stamp}`, start, duration: 30, timeZone: "UTC", agenda: "" });

  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  const dialog = page.getByRole("dialog", { name: "Abschnitt hinzufügen" });
  // "+ Add section" exists in the sidebar's edit mode only; the sections'
  // content shows outside it.
  const addSection = async (key: string) => {
    await customizeSidebar(page);
    await sidebar.getByRole("button", { name: "Abschnitt hinzufügen" }).first().click();
    await dialog.locator(`[data-add-choice="${key}"]`).click();
    await doneCustomizing(page);
  };
  const section = (kind: string) => sidebar.locator(`[data-section-kind="${kind}"]`);

  // Recents: the page shows once it was opened, and opens from there.
  await addSection("recents");
  await expect(section("recents").getByRole("heading", { name: "Zuletzt geöffnet" })).toBeVisible();
  await expect.poll(() => homeKinds(page)).toContain("recents");
  await page.evaluate((id) => (location.hash = `page=${id}`), opened);
  const recent = section("recents").locator(`[data-recent-page="${opened}"]`);
  await expect(recent).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => (location.hash = "home"));
  await recent.click();
  await expect(page).toHaveURL(new RegExp(`page=${opened}`));

  // Upcoming: the meeting in two hours.
  await addSection("upcoming");
  await expect(section("upcoming").locator('[data-upcoming="meeting"]', { hasText: `Abstimmung ${stamp}` })).toBeVisible({ timeout: 15_000 });

  // A database view: the database, then its view; its records link to them.
  await customizeSidebar(page);
  await sidebar.getByRole("button", { name: "Abschnitt hinzufügen" }).first().click();
  await dialog.locator('[data-add-choice="databaseView"]').click();
  // (The databases and their views replace the popover's list.)
  const views = dialog;
  await views.locator(`[data-add-database="${db}"]`).click();
  await views.locator("[data-add-view]").first().click();
  await doneCustomizing(page);
  const rows = section("databaseView").locator("[data-database-view-row]");
  await expect(rows).toHaveCount(2, { timeout: 15_000 });
  await expect(rows.first()).toContainText(`Erster ${stamp}`);
  await expect(rows.first()).toHaveAttribute("href", new RegExp(`page=${db}.*row=`));
  const stored = (await layoutNow(page)).tabs.flatMap((tab) => tab.sections).find((row) => row.kind === "databaseView");
  expect(stored?.pageId).toBe(db);
  expect(stored?.viewId).toBeTruthy();
  // The same view is not offered again.
  await customizeSidebar(page);
  await sidebar.getByRole("button", { name: "Abschnitt hinzufügen" }).first().click();
  await dialog.locator('[data-add-choice="databaseView"]').click();
  await views.locator(`[data-add-database="${db}"]`).click();
  await expect(views.locator("[data-add-view]").first()).toBeDisabled();
  await views.locator(".sidebar-add-back").click();
  await page.keyboard.press("Escape");
  await doneCustomizing(page);

  // Private and Shared: the own private space in one, the team's in the other,
  // neither twice in All spaces.
  await addSection("private");
  await addSection("shared");
  await expect(section("private").locator(`[data-space-id="${mine}"]`)).toBeVisible();
  await expect(section("shared").locator(`[data-space-id="${team}"]`)).toBeVisible();
  await expect(section("private").locator(`[data-space-id="${team}"]`)).toHaveCount(0);
  await expect(sidebar.locator(`[data-space-id="${mine}"]`)).toHaveCount(1);
  await expect.poll(() => homeKinds(page)).toEqual(expect.arrayContaining(["recents", "upcoming", "databaseView", "private", "shared"]));
  // Each is offered once.
  await customizeSidebar(page);
  await sidebar.getByRole("button", { name: "Abschnitt hinzufügen" }).first().click();
  for (const key of ["recents", "upcoming", "private", "shared"]) await expect(dialog.locator(`[data-add-choice="${key}"]`)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await doneCustomizing(page);

  // Kept after a reload.
  await page.reload();
  for (const kind of ["recents", "upcoming", "databaseView", "private", "shared"]) await expect(section(kind)).toBeVisible({ timeout: 30_000 });
});

// Opened from the keyboard, Escape closes the popover and gives the focus
// back to the "+" row that opened it, not to the page's body.
test("Escape in “Add section” and “Add shortcut” returns the focus to the row", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop popover; the phone's sheet restores the focus itself.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  await customizeSidebar(page);
  for (const name of ["Abschnitt hinzufügen", "Verknüpfung hinzufügen"]) {
    const add = sidebar.getByRole("button", { name }).first();
    await add.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name });
    await expect(dialog.getByRole("searchbox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(add).toBeFocused();
    // A mouse click in Safari leaves the focus where it was (a clicked
    // button takes none): the click as an event alone, the focus elsewhere.
    await sidebar.getByRole("button", { name: "Fertig" }).focus();
    await add.dispatchEvent("click");
    await expect(dialog.getByRole("searchbox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(add).toBeFocused();
  }
  await doneCustomizing(page);
});

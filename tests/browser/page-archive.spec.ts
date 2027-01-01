import { test, expect, type Page } from "@playwright/test";
import { menuLevel } from "./page-top-bar";
import { movesWithArrows } from "./bar-keys";

// #806: archiving a page from its menu, finding it in the space's archive
// and restoring it; the content manager archiving several pages at once;
// the "Geprüft bis …" badge once the owner marks the review. Desktop and
// phone.
async function setup(page: Page, tag: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const create = async (title: string, parentId?: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, ...(parentId ? { parentId } : {}) })).id as string;
  const stored = async (id: string) => (await (await page.request.get(`/api/pages/${id}`)).json()).page;
  const search = async (q: string) =>
    ((await (await page.request.get(`/api/search?${new URLSearchParams({ workspace: boot.workspace.id, q })}`)).json()) as { id: string }[]).map((r) => r.id);
  return { boot, command, create, stored, search, tag };
}
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

test("archive a page from its menu, find it in the space's archive, restore it", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const tag = `${testInfo.project.name}${Date.now()}`;
  const { boot, create, stored, search } = await setup(page, tag);
  const mobile = testInfo.project.name === "mobile";
  const parent = await create(`Leitfaden ${tag}`);
  const child = await create(`Anhang ${tag}`, parent);
  const nav = page.locator(".sidebar");
  const openNav = async () => {
    if (mobile && !(await page.locator(".app-shell.nav-open").count()))
      await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen" }).click();
  };
  const treeRow = nav.locator(`.page-nav[data-page-id="${parent}"]`);
  await page.goto(`/#page=${parent}`);
  await expect(page.locator(".tiptap")).toBeVisible({ timeout: 30_000 });
  await openNav();
  await expect(treeRow).toHaveCount(1);
  if (mobile) await page.keyboard.press("Escape");

  // From the page menu: the page stays open with the banner, the tree and
  // the search no longer have it (nor its sub-page).
  await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
  await menuLevel(page);
  await page.getByRole("menuitem", { name: "Archivieren", exact: true }).click();
  const banner = page.locator(".page-archived-banner");
  await expect(banner).toContainText("Archiviert am", { timeout: 15_000 });
  await expect.poll(async () => !!(await stored(parent)).archived_at).toBe(true);
  expect((await stored(child)).archived_at).toBeTruthy();
  // "Rückgängig" brings both back; archived once more for the rest.
  await page.locator(".toast", { hasText: `„Leitfaden ${tag}“ archiviert` }).getByRole("button", { name: "Rückgängig" }).click();
  await expect(banner).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(async () => (await stored(child)).archived_at).toBeNull();
  await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
  await menuLevel(page);
  await page.getByRole("menuitem", { name: "Archivieren", exact: true }).click();
  await expect(banner).toContainText("Archiviert am", { timeout: 15_000 });
  await openNav();
  await expect(treeRow).toHaveCount(0);
  await expect.poll(() => search(tag)).toEqual([]);
  // Still readable and linkable.
  await page.goto(`/#page=${child}`);
  await expect(page.locator(".page-archived-banner")).toBeVisible({ timeout: 30_000 });

  // The space's archive lists it once, with its sub-page.
  await openNav();
  await page.getByRole("button", { name: `Bereich ${boot.spaces[0].name} verwalten` }).click();
  await menuLevel(page);
  await page.getByRole("menuitem", { name: "Archiv", exact: true }).click();
  const archive = page.getByRole("dialog", { name: "Archiv" });
  const row = archive.locator(".content-manager-item", { hasText: `Leitfaden ${tag}` });
  await expect(row).toContainText("mit 1 Unterseite", { timeout: 15_000 });
  await expect(archive.locator(".content-manager-item", { hasText: `Anhang ${tag}` })).toHaveCount(0);
  await page.screenshot({ path: `test-results/page-archive/${testInfo.project.name}-archive.png` });
  await row.getByRole("button", { name: "Wiederherstellen" }).click();
  await expect(archive.getByRole("status")).toContainText("1 Seite wiederhergestellt.");
  await expect(row).toHaveCount(0);
  expect((await stored(parent)).archived_at).toBeNull();
  expect((await stored(child)).archived_at).toBeNull();
  await archive.getByRole("button", { name: "Schließen" }).first().click();
  await openNav();
  await expect(treeRow).toHaveCount(1, { timeout: 15_000 });
  await expect.poll(() => search(`Leitfaden ${tag}`)).toContain(parent);
  expect(errors).toEqual([]);
});

test("the content manager archives several overdue pages at once", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const tag = `${testInfo.project.name}${Date.now()}`;
  const { boot, command, create, stored } = await setup(page, tag);
  const mobile = testInfo.project.name === "mobile";
  const a = await create(`Altlast A ${tag}`),
    b = await create(`Altlast B ${tag}`);
  for (const id of [a, b]) await command({ action: "page.review", pageId: id, reviewAt: day(-3) });
  await page.goto(`/#page=${a}`);
  await expect(page.locator(".tiptap")).toBeVisible({ timeout: 30_000 });
  if (mobile) await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen" }).click();
  await page.getByRole("button", { name: `Bereich ${boot.spaces[0].name} verwalten` }).click();
  await menuLevel(page);
  await page.getByRole("menuitem", { name: "Inhaltspflege …" }).click();
  const manager = page.getByRole("dialog", { name: "Inhaltspflege" });
  await manager.getByRole("tab", { name: "Prüfung überfällig" }).click();
  for (const name of [`Altlast A ${tag}`, `Altlast B ${tag}`]) {
    await expect(manager.locator(".content-manager-item", { hasText: name })).toContainText("Prüfung fällig seit", { timeout: 15_000 });
    await manager.getByRole("checkbox", { name: `„${name}“ auswählen` }).check();
  }
  const bar = manager.getByRole("toolbar");
  await expect(bar).toContainText("2 ausgewählt");
  // The date beside them keeps the arrow keys for itself.
  await bar.getByLabel("Prüfdatum", { exact: true }).fill(day(30));
  await movesWithArrows(bar, "Archivieren", "Prüfdatum festlegen");
  await page.screenshot({ path: `test-results/page-archive/${testInfo.project.name}-content-manager.png` });
  await manager.getByRole("button", { name: "Archivieren" }).click();
  await expect(manager.getByRole("status")).toContainText("2 Seiten archiviert.");
  await expect(manager.locator(".content-manager-item", { hasText: tag })).toHaveCount(0);
  for (const id of [a, b]) expect((await stored(id)).archived_at).toBeTruthy();
  // Under "Archiviert" both are listed.
  await manager.getByRole("tab", { name: "Archiviert", exact: true }).click();
  await expect(manager.locator(".content-manager-item", { hasText: tag })).toHaveCount(2, { timeout: 15_000 });
  expect(errors).toEqual([]);
});

test("the owner marks the review and readers see “Geprüft bis …”", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const tag = `${testInfo.project.name}${Date.now()}`;
  const { boot, command, create, stored } = await setup(page, tag);
  const id = await create(`Richtlinie ${tag}`);
  await command({ action: "page.owner", pageId: id, ownerId: boot.user.id });
  await command({ action: "page.review", pageId: id, reviewAt: day(-1), everyDays: 30 });
  await page.goto(`/#page=${id}`);
  await expect(page.locator(".tiptap")).toBeVisible({ timeout: 30_000 });
  const due = page.locator(".page-review-banner");
  await expect(due).toContainText("wartet auf eine Prüfung");
  await due.getByRole("button", { name: "Als geprüft markieren" }).click();
  const badge = page.locator(".page-verified-badge");
  await expect(badge).toContainText("Geprüft bis", { timeout: 15_000 });
  await expect(due).toHaveCount(0);
  const page2 = await stored(id);
  expect(page2.verified_at).toBe(day(0));
  expect(page2.review_at).toBe(day(30));
  await page.screenshot({ path: `test-results/page-archive/${testInfo.project.name}-verified.png` });
  expect(errors).toEqual([]);
});

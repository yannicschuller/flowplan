import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Protected pages (#950): a space's protection password, "Seite schützen"
// in the page menu, the lock in the sidebar, "Jetzt sperren", the lock
// screen with a wrong and the right password.
async function dismissWelcome(page: Page) {
  const welcome = page.getByRole("dialog", { name: /Willkommen bei Flowplan/ });
  if (await welcome.isVisible().catch(() => false)) await page.keyboard.press("Escape");
}

test("protect a page and unlock it with the space's password", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const spaceId = boot.spaces[0].id;
  const title = `Gehaltsliste ${info.project.name} ${Date.now()}`;
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId, title });
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.prepare("UPDATE documents SET html=?,state=NULL WHERE page_id=?").run("<p>Geheimer Inhalt der Seite</p>", id);
  db.close();
  // The space's protection password (also in "Bereich verwalten").
  await command({ action: "protection.set", spaceId, password: "geheim-und-lang", current: "geheim-und-lang" });

  await page.goto(`/#page=${id}`);
  await dismissWelcome(page);
  const content = page.locator(".split-primary .ProseMirror");
  await expect(content).toContainText("Geheimer Inhalt der Seite", { timeout: 30_000 });
  // "Seite schützen" in the page menu: the sidebar shows the lock.
  await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
  await page.getByRole("menuitem", { name: "Seite schützen" }).click();
  // (On phones the sidebar is closed.)
  if (info.project.name === "desktop")
    await expect(page.locator(".page-nav-title").filter({ hasText: title }).first().locator(".tree-protected")).toBeVisible({ timeout: 15_000 });
  // Who set the password has the space open in this session: "Jetzt sperren".
  await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
  await page.getByRole("menuitem", { name: "Jetzt sperren" }).click();
  await expect(page.getByRole("heading", { name: "Diese Seite ist geschützt" })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".split-primary .ProseMirror")).toHaveCount(0);
  // The server holds the content back while locked.
  const locked = await (await page.request.get(`/api/pages/${id}`)).json();
  expect(JSON.stringify(locked)).not.toContain("Geheimer Inhalt");
  expect(locked.locked.protected.spaceId).toBe(spaceId);

  // A wrong password, then the right one.
  const password = page.getByLabel("Schutzpasswort", { exact: true });
  await password.fill("ganz-falsch-123");
  await page.getByRole("button", { name: "Entsperren", exact: true }).click();
  await expect(page.locator(".protected-lock .journal-lock-error")).toContainText("stimmt nicht");
  await password.fill("geheim-und-lang");
  await page.getByRole("button", { name: "Entsperren", exact: true }).click();
  await expect(page.locator(".split-primary .ProseMirror")).toContainText("Geheimer Inhalt der Seite", { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Diese Seite ist geschützt" })).toHaveCount(0);
  expect(errors, info.project.name).toEqual([]);
});

// An open tab switches to the lock screen without a reload when the space
// is locked elsewhere – through the API (its live channel is closed) or
// with "Jetzt sperren" in a second tab (BroadcastChannel) – and what was
// typed right before is not lost (components/unlock-watch.ts).
test("an open tab shows the lock screen when another tab or the API locks", async ({ page, context }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const spaceId = boot.spaces[0].id;
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId, title: `Personalakte ${info.project.name} ${Date.now()}` });
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.prepare("UPDATE documents SET html=?,state=NULL WHERE page_id=?").run("<p>Vertraulicher Inhalt</p>", id);
  db.close();
  await command({ action: "protection.set", spaceId, password: "geheim-und-lang", current: "geheim-und-lang" });
  await command({ action: "protection.page", pageId: id, protected: true });
  await command({ action: "protection.unlock", spaceId, password: "geheim-und-lang" });
  const heading = (tab: Page) => tab.getByRole("heading", { name: "Diese Seite ist geschützt" });
  const editor = (tab: Page) => tab.locator(".split-primary .ProseMirror");
  const unlock = async (tab: Page) => {
    await tab.getByLabel("Schutzpasswort", { exact: true }).fill("geheim-und-lang");
    await tab.getByRole("button", { name: "Entsperren", exact: true }).click();
    await expect(editor(tab)).toContainText("Vertraulicher Inhalt", { timeout: 30_000 });
  };

  await page.goto(`/#page=${id}`);
  await dismissWelcome(page);
  await expect(editor(page)).toContainText("Vertraulicher Inhalt", { timeout: 30_000 });
  // Typed right before the lock, before the save goes out.
  await editor(page).locator("p").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Kurz vor dem Sperren");
  // Locked through the API (another request of the same session): no reload.
  await command({ action: "protection.lock", spaceId });
  await expect(heading(page)).toBeVisible({ timeout: 8_000 });
  await expect(editor(page)).toHaveCount(0);
  await expect(page.getByText("Kurz vor dem Sperren")).toHaveCount(0);
  // Unlocked again: the text typed before is there (saved or sent now).
  await unlock(page);
  await expect(editor(page)).toContainText("Kurz vor dem Sperren", { timeout: 15_000 });
  await expect
    .poll(async () => JSON.stringify(await (await page.request.get(`/api/pages/${id}`)).json()), { timeout: 15_000 })
    .toContain("Kurz vor dem Sperren");

  // "Jetzt sperren" in a second tab: the first one follows.
  const second = await context.newPage();
  await second.goto(`/#page=${id}`);
  await dismissWelcome(second);
  await expect(editor(second)).toContainText("Vertraulicher Inhalt", { timeout: 30_000 });
  await second.getByRole("button", { name: "Seitenaktionen" }).first().click();
  await second.getByRole("menuitem", { name: "Jetzt sperren" }).click();
  await expect(heading(second)).toBeVisible({ timeout: 15_000 });
  await expect(heading(page)).toBeVisible({ timeout: 8_000 });
  await expect(editor(page)).toHaveCount(0);
  await second.close();
  expect(errors, info.project.name).toEqual([]);
});

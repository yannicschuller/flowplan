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
  await command({ action: "protection.set", spaceId, password: "geheim-und-lang" });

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

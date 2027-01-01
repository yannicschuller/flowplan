import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { menuLevel } from "./page-top-bar";

// Protected pages (#950): a space's protection password, "Mit Passwort schützen"
// in the page menu, the key in the sidebar, "Passwort wieder verlangen", the lock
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
  // The space's protection password (also in "Bereichseinstellungen").
  await command({ action: "protection.set", spaceId, password: "geheim-und-lang", current: "geheim-und-lang" });

  await page.goto(`/#page=${id}`);
  await dismissWelcome(page);
  const content = page.locator(".split-primary .ProseMirror");
  await expect(content).toContainText("Geheimer Inhalt der Seite", { timeout: 30_000 });
  // "Mit Passwort schützen" in the page menu: the sidebar shows the key.
  await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
  await menuLevel(page);
  await page.getByRole("menuitemcheckbox", { name: "Mit Passwort schützen", checked: false }).click();
  // (On phones the sidebar is closed.) The open menu hides what is behind it
  // from screen readers, and so from getByRole.
  if (info.project.name === "desktop")
    await expect(page.locator(".page-nav-title").filter({ hasText: title }).first().getByRole("img", { name: "Mit Passwort geschützt", includeHidden: true })).toBeVisible({ timeout: 15_000 });
  // Who set the password has the space open in this session: "Passwort wieder verlangen".
  // The menu is still open (#2101).
  // The entry keeps its name and shows as on (#1833), beside "Schreibgeschützt", which is off.
  await expect(page.getByRole("menuitemcheckbox", { name: "Mit Passwort schützen", checked: true })).toBeVisible();
  const readOnly = page.getByRole("menuitemcheckbox", { name: "Schreibgeschützt", checked: false });
  await expect(readOnly.locator(".menu-switch")).toBeVisible();
  await page.getByRole("menuitem", { name: "Passwort wieder verlangen" }).click();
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
// with "Passwort wieder verlangen" in a second tab (BroadcastChannel) – and what was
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

  // "Passwort wieder verlangen" in a second tab: the first one follows.
  const second = await context.newPage();
  await second.goto(`/#page=${id}`);
  await dismissWelcome(second);
  await expect(editor(second)).toContainText("Vertraulicher Inhalt", { timeout: 30_000 });
  await second.getByRole("button", { name: "Seitenaktionen" }).first().click();
  await menuLevel(second);
  await second.getByRole("menuitem", { name: "Passwort wieder verlangen" }).click();
  await expect(heading(second)).toBeVisible({ timeout: 15_000 });
  await expect(heading(page)).toBeVisible({ timeout: 8_000 });
  await expect(editor(page)).toHaveCount(0);
  await second.close();
  expect(errors, info.project.name).toEqual([]);
});

// A protected database (and a whiteboard) shows the lock screen, not the
// error screen "Etwas ist schiefgelaufen." – unlocked straight from there,
// its rows show; in the split pane too (components/split-pane.tsx).
test("a locked database and whiteboard show the lock screen and open from it", async ({ page }, info) => {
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
  const stamp = `${info.project.name} ${Date.now()}`;
  const { id: db } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId, title: `Gehälter ${stamp}`, kind: "database", databaseKind: "empty" });
  const titleField = (await (await page.request.get(`/api/pages/${db}`)).json()).database.fields[0].id;
  await command({ action: "row.create", pageId: db, cells: { [titleField]: "Vertrauliche Zeile" } });
  const { id: board } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId, title: `Tafel ${stamp}`, kind: "whiteboard" });
  const { id: other } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId, title: `Offen ${stamp}` });
  await command({ action: "protection.set", spaceId, password: "geheim-und-lang", current: "geheim-und-lang" });
  await command({ action: "protection.page", pageId: db, protected: true });
  await command({ action: "protection.page", pageId: board, protected: true });
  await command({ action: "protection.lock", spaceId });
  const heading = page.getByRole("heading", { name: "Diese Seite ist geschützt" });
  const failed = page.getByText("Etwas ist schiefgelaufen.");

  // The database: the lock screen, a wrong and the right password, the rows.
  await page.goto(`/#page=${db}`);
  await dismissWelcome(page);
  await expect(heading).toBeVisible({ timeout: 30_000 });
  await expect(failed).toHaveCount(0);
  await expect(page.getByText("Vertrauliche Zeile")).toHaveCount(0);
  const password = page.getByLabel("Schutzpasswort", { exact: true });
  await password.fill("ganz-falsch-123");
  await page.getByRole("button", { name: "Entsperren", exact: true }).click();
  await expect(page.locator(".protected-lock .journal-lock-error")).toContainText("stimmt nicht");
  await password.fill("geheim-und-lang");
  await page.getByRole("button", { name: "Entsperren", exact: true }).click();
  await expect(page.locator(".split-primary .database")).toContainText("Vertrauliche Zeile", { timeout: 30_000 });
  await expect(heading).toHaveCount(0);
  await expect(failed).toHaveCount(0);

  // Locked again while open: the database switches to the lock screen.
  await command({ action: "protection.lock", spaceId });
  await expect(heading).toBeVisible({ timeout: 15_000 });
  await expect(failed).toHaveCount(0);

  // The whiteboard: the lock screen, unlocked from there.
  await page.goto(`/#page=${board}`);
  await expect(heading).toBeVisible({ timeout: 30_000 });
  await expect(failed).toHaveCount(0);
  await page.getByLabel("Schutzpasswort", { exact: true }).fill("geheim-und-lang");
  await page.getByRole("button", { name: "Entsperren", exact: true }).click();
  await expect(page.locator(".whiteboard").first()).toBeVisible({ timeout: 30_000 });
  await expect(heading).toHaveCount(0);

  // The split pane (desktop only; phones have no second frame): the locked
  // database shows the lock screen there and opens from it.
  if (info.project.name === "desktop") {
    await command({ action: "protection.lock", spaceId });
    await page.goto(`/?split=${db}#page=${other}`);
    const pane = page.locator(".split-pane");
    await expect(pane.getByRole("heading", { name: "Diese Seite ist geschützt" })).toBeVisible({ timeout: 30_000 });
    await expect(failed).toHaveCount(0);
    await pane.getByLabel("Schutzpasswort", { exact: true }).fill("geheim-und-lang");
    await pane.getByRole("button", { name: "Entsperren", exact: true }).click();
    await expect(pane.locator(".database")).toContainText("Vertrauliche Zeile", { timeout: 30_000 });
  }
  // The demo account is shared by the specs: a whiteboard left behind makes
  // hiding whiteboards ask first (features.counts, feature-modules.spec.ts).
  await command({ action: "protection.unlock", spaceId, password: "geheim-und-lang" });
  await command({ action: "page.delete", pageId: board });
  await command({ action: "page.delete", pageId: db });
  await command({ action: "page.delete", pageId: other });
  expect(errors, info.project.name).toEqual([]);
});

// Without a protection password the message leads to setting one. On phones its
// wide button squeezed the message into a column of a few letters.
test("the message about a missing protection password is readable", async ({ page }) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const workspaceId = boot.workspace.id;
  const { id: spaceId } = await command({ action: "space.create", workspaceId, name: `Ohne Passwort ${Date.now()}` });
  const { id } = await command({ action: "page.create", workspaceId, spaceId, title: "Vertrag" });
  await page.goto(`/#page=${id}`);
  await dismissWelcome(page);
  await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
  await menuLevel(page);
  await page.getByRole("menuitemcheckbox", { name: "Mit Passwort schützen", checked: false }).click();
  const toast = page.locator(".toast").filter({ hasText: "Dieser Bereich hat noch kein Schutzpasswort." });
  await expect(toast).toBeVisible();
  // The menu made room for it (#2101).
  await expect(page.getByRole("menu")).toHaveCount(0);
  expect((await toast.locator(".toast-message").boundingBox())!.width).toBeGreaterThan(200);
  await toast.getByRole("button", { name: "Schutzpasswort festlegen" }).click();
  await expect(page.getByRole("dialog").getByLabel("Schutzpasswort", { exact: true })).toBeVisible();
});

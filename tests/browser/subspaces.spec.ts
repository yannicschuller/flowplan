import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// Sub-spaces (#818): "Unterbereich hinzufügen" in a space's menu (#1704) opens
// a dialog (inherited or own access), the new sub-space opens as its
// overview (wiki home: pinned pages, its sub-spaces with their pages,
// recently changed), the folder row in the sidebar carries a lock with own
// access, the breadcrumb shows Space / Sub-space, the overview switches to
// cards and list, and its settings offer "Wer hat Zugriff?" and the
// overview kinds.
// SUBSPACE_SHOTS=<dir> keeps screenshots of the overview and the dialog.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.SUBSPACE_SHOTS;

async function setup(page: Page, tag: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return await response.json();
  };
  const name = `Firma ${tag}`;
  const spaceId = createdResult(await command({ action: "space.create", workspaceId: boot.workspace.id, name })).id;
  return { boot, spaceId, name, command };
}

test("create a sub-space, its overview, own access and the settings", async ({ page }, info) => {
  const mobile = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const tag = `${info.project.name}${Date.now()}`;
  const f = await setup(page, tag);
  await page.goto("/#home");
  // The shell comes from the server: a click before React has taken it
  // over is lost, so the drawer and the dialog are opened until they are.
  if (mobile)
    await expect(async () => {
      await page.locator("button.mobile-menu").first().click();
      await expect(page.locator(".app-shell.nav-open")).toHaveCount(1, { timeout: 1000 });
    }).toPass();
  const section = page.locator(`[data-space-id="${f.spaceId}"]`);
  await expect(section.getByRole("treeitem", { name: "Unterbereich hinzufügen" })).toHaveCount(0);
  await section.getByRole("button", { name: `Bereich ${f.name} verwalten` }).click();
  await page.getByRole("menuitem", { name: "Unterbereich hinzufügen" }).click();
  const dialog = page.getByRole("dialog", { name: "Unterbereich hinzufügen" });
  await expect(async () => {
    if (!(await dialog.isVisible())) await section.getByRole("treeitem", { name: "Unterbereich hinzufügen" }).click({ timeout: 2000 });
    await expect(dialog).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await expect(dialog).toContainText(`In ${f.name}`, { timeout: 30_000 });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Handbuch");
  await expect(dialog.getByRole("radio", { name: new RegExp(`Wie „${f.name}“`) })).toBeChecked();
  await dialog.getByRole("button", { name: "Unterbereich erstellen" }).click();
  // The overview of the new sub-space.
  await expect(page.getByRole("heading", { name: "Handbuch", level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".subspace-eyebrow")).toHaveText(`Unterbereich in ${f.name}`);
  await expect(page.locator(".breadcrumb-path")).toContainText(f.name);
  await expect(page.locator(".breadcrumb-path")).toContainText("Handbuch");

  // Pages, a nested sub-space and a pinned page through the API.
  const boot = await (await page.request.get(`/api/bootstrap?workspace=${f.boot.workspace.id}`)).json();
  const sub = boot.spaces.find((s: { name: string; parent_id?: string }) => s.name === "Handbuch" && s.parent_id === f.spaceId);
  expect(sub).toBeTruthy();
  const onboarding = (await f.command({ action: "page.create", workspaceId: f.boot.workspace.id, spaceId: sub.id, title: "Onboarding" })).id;
  await f.command({ action: "page.create", workspaceId: f.boot.workspace.id, spaceId: sub.id, title: "Urlaub" });
  const it = (await f.command({ action: "space.create", workspaceId: f.boot.workspace.id, name: "IT & Geräte", parentId: sub.id })).id;
  await f.command({ action: "page.create", workspaceId: f.boot.workspace.id, spaceId: it, title: "VPN einrichten" });
  await f.command({ action: "space.overview", spaceId: sub.id, pinned: [onboarding], description: "Alles für neue Kolleg:innen" });
  // The same address as now: reload for the pages made through the API.
  await page.goto(`/#space/${sub.id}`);
  await page.reload();
  await expect(page.getByText("Alles für neue Kolleg:innen")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Angeheftet" })).toBeVisible();
  await expect(page.locator(".subspace-card")).toContainText("IT & Geräte");
  await expect(page.locator(".subspace-card")).toContainText("VPN einrichten");
  await expect(page.getByRole("heading", { name: "Zuletzt geändert" })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/${info.project.name}-wiki.png` });
  // Cards and list.
  await page.getByRole("button", { name: "Karten", exact: true }).click();
  await expect(page.locator(".subspace-tile")).toHaveCount(3);
  await page.getByRole("button", { name: "Liste", exact: true }).click();
  await expect(page.getByRole("table")).toContainText("Onboarding");
  await expect(page.getByRole("table")).toContainText("Unterbereich");
  if (shots) await page.screenshot({ path: `${shots}/${info.project.name}-list.png` });

  // Own access in the settings: the lock in the sidebar.
  await page.getByRole("button", { name: "Unterbereich bearbeiten …" }).click();
  const settings = page.getByRole("dialog", { name: "Unterbereich „Handbuch“" });
  await expect(settings.getByRole("button", { name: "Wiki-Startseite" })).toBeVisible({ timeout: 30_000 });
  await settings.getByRole("tab", { name: "Zugriff" }).click();
  await expect(settings.getByText("Wer hat Zugriff?")).toBeVisible();
  await settings.getByRole("radio", { name: /Eigene Rechte/ }).check();
  if (shots) await page.screenshot({ path: `${shots}/${info.project.name}-settings.png` });
  await settings.getByRole("button", { name: "Speichern" }).click();
  await expect(settings).toBeHidden();
  if (mobile) await page.locator("button.mobile-menu").first().click();
  await expect(page.locator(".subspace-row").filter({ hasText: "Handbuch" }).first().getByLabel("Eigene Rechte")).toBeVisible();
  expect(errors).toEqual([]);
});

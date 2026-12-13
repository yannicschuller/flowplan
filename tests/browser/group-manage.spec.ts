import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// Rename and delete a group (Settings → Gruppen & Rechte) with the
// confirmation that lists where it is used, and "Wer hat Zugriff" in the
// space dialog (#816).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const settings = async () => (await page.request.get(`/api/settings?workspace=${boot.workspace.id}`)).json();
  const removeSpace = async (spaceId: string, name: string) => {
    const b = await (await page.request.get("/api/bootstrap")).json();
    const s = b.managedSpaces.find((x: { id: string }) => x.id === spaceId);
    if (s) await command({ action: "space.delete", spaceId, version: s.version, confirmName: name });
    const after = await (await page.request.get("/api/bootstrap")).json();
    const trashed = after.trashedSpaces.find((x: { id: string }) => x.id === spaceId);
    if (trashed) await command({ action: "space.purge", spaceId, version: trashed.version, confirmName: name });
  };
  return { boot, command, settings, removeSpace, errors };
}

test("rename a group and delete it after the confirmation lists where it is used", async ({ page }, info) => {
  const f = await setup(page);
  const stamp = `${info.project.name} ${Date.now()}`,
    name = `Gruppe ${stamp}`,
    renamed = `Umbenannt ${stamp}`,
    spaceName = `Zugriff ${stamp}`;
  const gid = createdResult(await f.command({ action: "group.create", name })).id;
  const sid = createdResult(await f.command({ action: "space.create", name: spaceName, private: true })).id;
  try {
    await f.command({ action: "grant.set", resourceId: sid, groupId: gid, role: "editor" });
    await page.goto("/#settings/groups");
    await page.getByRole("button", { name: `Mitglieder von ${name} verwalten`, exact: true }).click();
    let dialog = page.getByRole("dialog", { name, exact: true });
    await expect(dialog).toBeVisible();
    // Rename: the dialog and the list follow, the grant stays (by id).
    const field = dialog.getByLabel("Name der Gruppe", { exact: true });
    await expect(field).toHaveValue(name);
    await field.fill(renamed);
    await dialog.getByRole("button", { name: "Umbenennen", exact: true }).click();
    dialog = page.getByRole("dialog", { name: renamed, exact: true });
    await expect(dialog).toBeVisible();
    await expect.poll(async () => (await f.settings()).groups.find((g: { id: string }) => g.id === gid)?.name).toBe(renamed);
    expect((await f.settings()).grants.some((g: { group_id: string; resource_id: string }) => g.group_id === gid && g.resource_id === sid)).toBe(true);
    // Delete: first cancelled, then confirmed.
    await dialog.getByRole("button", { name: "Gruppe löschen …", exact: true }).click();
    const confirm = page.getByRole("dialog", { name: `Gruppe „${renamed}“ löschen?`, exact: true });
    await expect(confirm).toBeVisible();
    await expect(confirm.getByRole("list", { name: "Verwendung der Gruppe" })).toContainText(`Zugriff auf Bereiche: ${spaceName} (Bearbeiten)`);
    await confirm.getByRole("button", { name: "Abbrechen", exact: true }).click();
    await expect(confirm).toHaveCount(0);
    expect((await f.settings()).groups.some((g: { id: string }) => g.id === gid)).toBe(true);
    await dialog.getByRole("button", { name: "Gruppe löschen …", exact: true }).click();
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Gruppe löschen", exact: true }).click();
    await expect(confirm).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: renamed, exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: `Mitglieder von ${renamed} verwalten`, exact: true })).toHaveCount(0);
    const after = await f.settings();
    expect(after.groups.some((g: { id: string }) => g.id === gid)).toBe(false);
    expect(after.grants.some((g: { group_id: string }) => g.group_id === gid)).toBe(false);
    expect(f.errors).toEqual([]);
  } finally {
    const left = (await f.settings()).groups.find((g: { id: string }) => g.id === gid);
    if (left) await f.command({ action: "group.delete", groupId: gid });
    await f.removeSpace(sid, spaceName);
  }
});

test("the space dialog lists who has access and adds, changes and removes groups", async ({ page }, info) => {
  const f = await setup(page);
  const stamp = `${info.project.name} ${Date.now()}`,
    group = `Leser ${stamp}`,
    spaceName = `Bereich ${stamp}`;
  const gid = createdResult(await f.command({ action: "group.create", name: group })).id;
  const sid = createdResult(await f.command({ action: "space.create", name: spaceName, private: true })).id;
  const role = async () => (await f.settings()).grants.find((g: { group_id: string; resource_id: string }) => g.group_id === gid && g.resource_id === sid)?.role ?? null;
  try {
    await page.goto("/");
    if (info.project.name === "mobile" && !(await page.locator(".app-shell").getAttribute("class"))?.includes("nav-open"))
      await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen", exact: true }).click();
    await page.getByRole("button", { name: `Bereich ${spaceName} verwalten`, exact: true }).click();
    await page.getByRole("menuitem", { name: "Bereich bearbeiten …" }).click();
    const dialog = page.getByRole("dialog", { name: "Bereich verwalten", exact: true });
    await dialog.getByRole("tab", { name: "Zugriff" }).click();
    const access = dialog.getByRole("region", { name: "Wer hat Zugriff" });
    await expect(access).toBeVisible();
    await expect(access).toContainText("Nur wer hier steht, sieht den Bereich.");
    await expect(access).toContainText("Noch keine Gruppen oder Personen mit eigenen Rechten.");
    // Add the group with "Ansehen".
    await access.getByRole("combobox", { name: "Gruppe oder Person hinzufügen" }).selectOption(`g:${gid}`);
    await access.getByRole("combobox", { name: "Rechte der Hinzugefügten" }).selectOption("viewer");
    await access.getByRole("button", { name: "Hinzufügen", exact: true }).click();
    const list = access.getByRole("list", { name: "Wer hat Zugriff" });
    await expect(list).toContainText(group);
    await expect.poll(role).toBe("viewer");
    // Change it to "Bearbeiten".
    await list.getByRole("combobox", { name: `Rechte von ${group} in ${spaceName}` }).selectOption("editor");
    await expect.poll(role).toBe("editor");
    // Remove it.
    await list.getByRole("button", { name: `${group} entfernen`, exact: true }).click();
    await expect(list).not.toContainText(group);
    await expect.poll(role).toBe(null);
    // Closing without saving keeps the space as it was.
    await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(f.errors).toEqual([]);
  } finally {
    await f.command({ action: "group.delete", groupId: gid });
    await f.removeSpace(sid, spaceName);
  }
});

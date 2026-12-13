import { test, expect, type Page } from "@playwright/test";
import { bootstrapId } from "../helpers/bootstrap-result";

// A journal as the target of "Aufgabe hinzufügen" in My tasks (#803): the
// chip lists the journals ("<Name> · heute" when there are several); a
// task then goes into today's day of the journal – made from the template
// on the way – shows in My tasks at once and in the journal's day. A test
// server may sign every test in as the same person, so the test puts the
// default back.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command<Input extends { action: string }>(page: Page, data: Input) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}

test("Aufgabe hinzufügen writes into today's journal day", async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = bootstrapId(boot.workspace);
  await command(page, { action: "task.target", workspaceId, databaseId: null });
  const name = `Logbuch ${info.project.name} ${Date.now()}`;
  const journal = await command(page, { action: "page.create", workspaceId, spaceId: boot.spaces[0].id, title: name, kind: "journal" });
  // A second journal, so the entries carry their names.
  await command(page, { action: "page.create", workspaceId, spaceId: boot.spaces[0].id, title: `Zweites ${info.project.name} ${Date.now()}`, kind: "journal" });
  await command(page, { action: "journal.settings", workspaceId, pageId: journal.id, template: "<h3>Vorlage heute</h3><p></p>" });
  try {
    await page.goto("/#tasks");
    const field = page.getByRole("combobox", { name: "Aufgabe hinzufügen" });
    await expect(field).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Ziel: Aufgaben" }).click();
    const panel = page.getByRole("dialog", { name: "Neue Aufgaben landen in" });
    const entry = panel.getByRole("radio", { name: new RegExp(`${name} · heute`) });
    await expect(entry).toBeVisible();
    await expect(panel.locator("label", { hasText: `${name} · heute` })).toContainText("Seite von heute");
    await panel.locator("label", { hasText: `${name} · heute` }).click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole("button", { name: `Ziel: ${name} · heute` })).toBeVisible();
    await expect(page.locator(".my-tasks-add-hint")).toContainText(`im heutigen Tag von „${name}“`);

    // The task: in My tasks at once, from today's day of the journal.
    const text = `Blumen ${Date.now()}`;
    await field.fill(text);
    await field.press("Enter");
    await expect(field).toHaveValue("");
    const item = page.locator(".my-tasks-group li", { hasText: text });
    await expect(item).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".my-tasks-notice")).toHaveCount(0);

    // In the journal's day, below the template.
    await page.goto(`/#page=${journal.id}`);
    const today = page.locator(".journal-today");
    await expect(today).toBeEnabled({ timeout: 30_000 });
    await today.click();
    const editor = page.getByLabel("Dokumentinhalt", { exact: true });
    await expect(editor.locator("h3", { hasText: "Vorlage heute" })).toBeVisible({ timeout: 15_000 });
    await expect(editor.locator("li p", { hasText: text })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await page.request.post("/api/command", { headers: { origin }, data: { action: "task.target", workspaceId, databaseId: null } });
  }
});

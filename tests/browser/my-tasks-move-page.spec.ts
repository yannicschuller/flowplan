import { test, expect, type Page } from "@playwright/test";
import { bootstrapId } from "../helpers/bootstrap-result";

// "In Seite verschieben …" in My tasks (#969): a click on a task's source
// label opens the picker; the chosen document gets the task and the toast's
// "Rückgängig" puts it back on its page.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command<Input extends { action: string }>(page: Page, data: Input) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}

test("a task moves to another document from its source label, and back with undo", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = bootstrapId(boot.workspace);
  await command(page, { action: "task.target", workspaceId, databaseId: null });
  const stamp = `${info.project.name} ${Date.now()}`;
  const targetTitle = `Ziel ${stamp}`;
  await command(page, { action: "page.create", workspaceId, spaceId: boot.spaces[0].id, title: targetTitle, kind: "document" });
  const today = new Date().toISOString().slice(0, 10);
  const text = `Umziehen ${stamp}`;
  await command(page, { action: "task.add", workspaceId, text, due: today, today, locale: "de" });

  await page.goto("/#tasks");
  const row = page.locator(".my-tasks-group li", { hasText: text });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.locator(".my-task-page-name")).toHaveText("Aufgaben");
  await row.locator(".my-task-page").click();
  const dialog = page.getByRole("dialog", { name: /In Seite verschieben/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("combobox").fill(targetTitle);
  await dialog.getByRole("option", { name: new RegExp(targetTitle) }).first().click();
  await dialog.getByRole("button", { name: "Verschieben", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(row.locator(".my-task-page-name")).toHaveText(targetTitle, { timeout: 15_000 });

  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect(page.locator(".my-tasks-group li", { hasText: text }).locator(".my-task-page-name")).toHaveText("Aufgaben", { timeout: 15_000 });
  expect(errors).toEqual([]);
});

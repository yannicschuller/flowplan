import { test, expect, type Page } from "@playwright/test";

// "Heute (Journal)" in "In Seite verschieben …" of My tasks (#1037): a task
// of the own page "Aufgaben" moves to today's day of a journal – the day
// made if need be – and the toast's "Rückgängig" puts it back.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command<Input extends { action: string }>(page: Page, data: Input) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}

test("a task moves from the tasks document to today's journal day, and back with undo", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId: string = boot.workspace.id;
  await command(page, { action: "task.target", workspaceId, databaseId: null });
  const stamp = `${info.project.name} ${Date.now()}`;
  const journalTitle = `Tagebuch ${stamp}`;
  const journal = await command(page, { action: "page.create", workspaceId, spaceId: boot.spaces[0].id, title: journalTitle, kind: "journal" });
  const today = new Date().toISOString().slice(0, 10);
  const text = `Ins Journal ${stamp}`;
  await command(page, { action: "task.add", workspaceId, text, today, locale: "de" });

  await page.goto("/#tasks");
  const row = page.locator(".my-tasks-group li", { hasText: text });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.locator(".my-task-page-name")).toHaveText("Aufgaben");
  await row.locator(".my-task-page").click();
  const dialog = page.getByRole("dialog", { name: /In Seite verschieben/ });
  await expect(dialog).toBeVisible();
  // Only writable journals in the tree determine the label. Bootstrap also includes trashed pages.
  const journals = dialog.locator('[role="option"][data-section="tree"][data-kind="journal"]');
  await expect(journals.first()).toBeVisible();
  const label = (await journals.count()) > 1 ? `Heute (${journalTitle})` : "Heute (Journal)";
  const option = journals.and(dialog.getByRole("option", { name: label, exact: true }));
  await expect(option).toBeVisible();
  await expect(option).not.toHaveAttribute("aria-disabled", "true");
  await option.click();
  const moved = page.waitForResponse((response) =>
    response.url().endsWith("/api/command") && response.request().method() === "POST" && response.request().postDataJSON().action === "task.move",
  );
  await dialog.getByRole("button", { name: "Verschieben", exact: true }).click();
  const response = await moved;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON().targetId).toBe(journal.id);
  const { target } = await response.json();
  expect(target.title).not.toBe("Aufgaben");
  await expect(dialog).toBeHidden();
  await expect(row.locator(".my-task-page-name")).toHaveText(target.title, { timeout: 15_000 });

  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect(page.locator(".my-tasks-group li", { hasText: text }).locator(".my-task-page-name")).toHaveText("Aufgaben", { timeout: 15_000 });
  expect(errors).toEqual([]);
});

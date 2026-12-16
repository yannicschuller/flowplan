import { test, expect, type Page } from "@playwright/test";

// "Heute (Journal)" in "In Seite verschieben …" of My tasks (#1037): a task
// of the own page "Aufgaben" moves to today's day of a journal – the day
// made if need be – and the toast's "Rückgängig" puts it back.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command(page: Page, data: Record<string, unknown>) {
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
  const workspaceId = boot.workspace.id as string;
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
  // "Heute (Journal)" – or "Heute (<Titel>)" with several journals – at the
  // top of the tree. Which of the two: as the server counts the journals one
  // may write in. The bootstrap's pages hold the trash too: its journals
  // (left there by move-list-items.spec.ts) were counted, and the spec
  // looked for "Heute (<Titel>)" where "Heute (Journal)" was shown (#1214).
  const { targets } = await command(page, { action: "task.moveTargets", workspaceId });
  const label = (targets as { value: string; label: string }[]).find((o) => o.value === `journal:${journal.id}`)?.label;
  expect(label).toMatch(new RegExp(`^Heute \\((Journal|${journalTitle})\\)$`));
  const option = dialog.getByRole("option", { name: label, exact: true });
  await expect(option).toBeVisible();
  await expect(option).not.toHaveAttribute("aria-disabled", "true");
  await option.click();
  await dialog.getByRole("button", { name: "Verschieben", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(row.locator(".my-task-page-name")).not.toHaveText("Aufgaben", { timeout: 15_000 });

  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect(page.locator(".my-tasks-group li", { hasText: text }).locator(".my-task-page-name")).toHaveText("Aufgaben", { timeout: 15_000 });
  expect(errors).toEqual([]);
});

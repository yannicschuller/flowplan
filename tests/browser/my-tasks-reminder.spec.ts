import { test, expect, type Page } from "@playwright/test";

// Reminders in My tasks (#973): "!" in "Aufgabe hinzufügen …" shows a 🔔
// chip and sets a reminder at the due time; the row's bell then shows it
// and turns it off again, then sets one "10 Min. vorher".
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command<Input extends { action: string }>(page: Page, data: Input) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}

test("'!' in the add bar sets a reminder; the bell shows it and turns it off", async ({ page }, info) => {
  test.setTimeout(120_000);
  test.skip(info.project.name !== "desktop", "the bell sits in the row on larger screens; phones use the menu");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  await command(page, { action: "task.target", workspaceId: boot.workspace.id, databaseId: null });
  const name = `Glocke ${Date.now()}`;

  await page.goto("/#tasks");
  const field = page.getByRole("combobox", { name: "Aufgabe hinzufügen" });
  await field.fill(`${name} morgen 09:00 !`);
  await expect(page.locator(".my-tasks-reminder-chip")).toContainText("09:00");
  // #1121: the chips carry icons (a bell, the date type's calendar), no emojis.
  for (const chip of [".my-tasks-reminder-chip", ".my-tasks-date-chip"]) {
    await expect(page.locator(`${chip} > svg.chip-type-icon[aria-hidden="true"]`)).toHaveCount(1);
    await expect(page.locator(chip)).not.toContainText(/📅|🔔/u);
  }
  await field.press("Enter");
  const row = page.locator(".my-tasks-group li", { hasText: name });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.locator(".my-task-text")).not.toContainText("!");
  const bell = row.locator(".my-task-bell");
  await expect(bell).toHaveClass(/\bon\b/, { timeout: 15_000 });
  await expect(bell).toHaveAttribute("title", /Erinnerung: .*09:00/);

  await bell.click();
  await page.getByRole("menuitem", { name: "Erinnerung aus" }).click();
  await expect(bell).not.toHaveClass(/\bon\b/);
  await bell.click();
  await page.getByRole("menuitem", { name: "10 Min. vorher" }).click();
  await expect(bell).toHaveClass(/\bon\b/);
  expect(errors).toEqual([]);
});

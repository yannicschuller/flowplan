import { test, expect } from "@playwright/test";

// The chips below "Aufgabe hinzufügen …" (#1024, #978, #973): what the text
// sets besides the task – its due date, its repeat and its reminder – in
// that order, before saving; none for plain text.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("Aufgabe hinzufügen shows the date, repeat and reminder it read, in that order", async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.goto("/#tasks");
  const field = page.getByRole("combobox", { name: "Aufgabe hinzufügen" });
  await expect(field).toBeVisible({ timeout: 30_000 });
  const chips = page.locator(".my-tasks-add-chips > span");

  await field.fill("Nur ein Gedanke");
  await expect(chips).toHaveCount(0);

  await field.fill("Bericht morgen");
  await expect(chips).toHaveCount(1);
  await expect(page.locator(".my-tasks-date-chip")).toContainText("Morgen, ");

  await field.fill("Bericht morgen 09:00 jeden Freitag !1h");
  await expect(chips).toHaveCount(3);
  await expect(chips.nth(0)).toHaveClass(/my-tasks-date-chip/);
  await expect(chips.nth(1)).toHaveClass(/my-tasks-repeat-chip/);
  await expect(chips.nth(2)).toHaveClass(/my-tasks-reminder-chip/);
  await expect(chips.nth(0)).toContainText("Morgen, ");
  await expect(chips.nth(0)).toContainText("09:00");

  await field.fill("");
  await expect(chips).toHaveCount(0);
  expect(errors).toEqual([]);
});

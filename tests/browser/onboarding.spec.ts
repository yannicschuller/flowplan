import { test, expect } from "@playwright/test";

// The introduction: settings, where the person comes from, pages to start
// with, what sets Flowplan apart and notifications. New accounts see it once; Settings → Account opens it
// again (used here, so any account of the test instance works).
test("the introduction walks through settings, starter pages and the tour", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  if (process.env.TEST_ADMIN_EMAIL)
    await page.request.post("/api/auth/password", { headers: { origin }, data: { email: process.env.TEST_ADMIN_EMAIL, password: process.env.TEST_ADMIN_PASSWORD } });
  else await page.request.post("/api/auth/demo", { headers: { origin } });
  // A new account would see the introduction first.
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.goto("/#settings/appearance/introduction");
  await page.getByRole("button", { name: "Einführung starten" }).click();
  const dialog = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
  await expect(dialog.getByRole("heading", { name: /^Hallo / })).toBeVisible();
  await dialog.getByRole("radiogroup", { name: "Erscheinungsbild" }).getByText("Dunkel").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({ path: `test-results/onboarding-1-${info.project.name}.png` });
  await dialog.getByRole("button", { name: "Weiter" }).click();

  // Administrators see the state of the instance first.
  await expect(dialog.getByRole("heading", { name: /^(Instanz einrichten|Woher kommst du\?)$/ })).toBeVisible();
  if (await dialog.getByRole("heading", { name: "Instanz einrichten" }).isVisible()) await dialog.getByRole("button", { name: "Weiter" }).click();
  // Where the person comes from: nothing chosen goes on without an import.
  await expect(dialog.getByRole("heading", { name: "Woher kommst du?" })).toBeVisible();
  await dialog.getByRole("button", { name: "Weiter" }).click();

  await expect(dialog.getByRole("heading", { name: "Womit möchtest du starten?" })).toBeVisible();
  await dialog.getByRole("button", { name: /^Aufgaben/ }).click();
  await expect(dialog.getByRole("button", { name: /^Aufgaben/ })).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: `test-results/onboarding-2-${info.project.name}.png` });
  await dialog.getByRole("button", { name: "1 erstellen und weiter" }).click();

  // What sets Flowplan apart (#1374): five points on one screen, no tour.
  await expect(dialog.getByRole("heading", { name: "Was Flowplan anders macht" })).toBeVisible();
  const points = dialog.locator(".onboarding-points > li");
  await expect(points).toHaveCount(5);
  await expect(points.filter({ hasText: "Verschlüsselte Bereiche" })).toContainText("Ende-zu-Ende verschlüsselt");
  await expect(points.filter({ hasText: "KI nur, wenn du willst" })).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Mehr zu „Verschlüsselte Bereiche“ in der Dokumentation" })).toHaveAttribute("href", /\/encrypted-spaces$/);
  await page.screenshot({ path: `test-results/onboarding-3-${info.project.name}.png` });
  await dialog.getByRole("button", { name: "Weiter" }).click();

  await expect(dialog.getByRole("heading", { name: "Wie möchtest du benachrichtigt werden?" })).toBeVisible();
  await dialog.getByRole("button", { name: "Weiter" }).click();
  // Offline use on this device (#295), where the browser can: asked later.
  await expect(dialog.getByRole("heading", { name: /^(Auch ohne Verbindung arbeiten\?|Alles bereit!)$/ })).toBeVisible();
  if (await dialog.getByRole("heading", { name: "Auch ohne Verbindung arbeiten?" }).isVisible()) await dialog.getByRole("button", { name: "Später" }).click();
  await expect(dialog.getByRole("heading", { name: "Alles bereit!" })).toBeVisible();
  await expect(dialog).toContainText("Erstellt: Aufgaben");
  await page.screenshot({ path: `test-results/onboarding-4-${info.project.name}.png` });
  await dialog.getByRole("button", { name: "Los geht's" }).click();
  await expect(dialog).toBeHidden();
  // The task database is in the sidebar.
  await expect(page.locator(".sidebar").getByText("Aufgaben").first()).toBeVisible();
  expect(errors).toEqual([]);
});

// "Einführung überspringen" ends the whole introduction (#1374): on the
// first screen at once, later only after asking – "Weitermachen" stays.
test("skipping the introduction asks first after the first screen", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  if (process.env.TEST_ADMIN_EMAIL)
    await page.request.post("/api/auth/password", { headers: { origin }, data: { email: process.env.TEST_ADMIN_EMAIL, password: process.env.TEST_ADMIN_PASSWORD } });
  else await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.goto("/#settings/appearance/introduction");
  await page.getByRole("button", { name: "Einführung starten" }).click();
  const dialog = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
  await expect(dialog.getByRole("heading", { name: /^Hallo / })).toBeVisible();
  await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: /^(Instanz einrichten|Woher kommst du\?)$/ })).toBeVisible();
  const heading = await dialog.getByRole("heading", { level: 2 }).textContent();
  const ask = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: "Einführung überspringen" }).click();
  await expect(ask).toContainText("Einführung beenden?");
  await expect(ask).toContainText("Einführung ansehen");
  await ask.getByRole("button", { name: "Weitermachen" }).click();
  await expect(ask).toBeHidden();
  await expect(dialog.getByRole("heading", { level: 2 })).toHaveText(heading!);
  await dialog.getByRole("button", { name: "Einführung überspringen" }).click();
  await ask.getByRole("button", { name: "Einführung beenden" }).click();
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

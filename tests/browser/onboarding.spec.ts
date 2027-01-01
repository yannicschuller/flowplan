import { test, expect } from "@playwright/test";

// The introduction: language, appearance and theme, where the person comes from,
// what they use Flowplan for (with pages to start with, folded) and done –
// four steps. New accounts see it once; Settings → Account opens it again
// (used here, so any account of the test instance works).
test("the introduction: four steps, with a starter page on request", async ({ page }, info) => {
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
  // The themes: chosen at once, and the way back to Flowplan's own look.
  const themes = dialog.getByRole("radiogroup", { name: "Theme" });
  await expect(themes.getByRole("radio")).toHaveCount(4);
  await expect(themes.getByRole("radio", { name: "Flowplan" })).toBeChecked();
  const background = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--bg").trim());
  const before = await background();
  await themes.getByRole("radio", { name: "Lagune" }).check();
  await expect(themes.getByRole("radio", { name: "Lagune" })).toBeChecked();
  await expect.poll(background).not.toBe(before);
  await themes.getByRole("radio", { name: "Flowplan" }).check();
  await expect.poll(background).toBe(before);
  await expect(dialog.getByText(/dein eigenes Theme zusammenstellen/)).toBeVisible();
  await page.screenshot({ path: `test-results/onboarding-1-${info.project.name}.png` });
  await dialog.getByRole("button", { name: "Weiter" }).click();

  // Opened again: no step for administrators, four in all.
  await expect(dialog.getByRole("list", { name: "Schritte" }).getByRole("listitem")).toHaveCount(4);
  // Where the person comes from: nothing chosen goes on without an import.
  await expect(dialog.getByRole("heading", { name: "Woher kommst du?" })).toBeVisible();
  await dialog.getByRole("button", { name: "Weiter" }).click();

  await expect(dialog.getByRole("heading", { name: "Wofür nutzt du Flowplan vor allem?" })).toBeVisible();
  await expect(dialog.getByRole("radio")).toHaveCount(5);
  await expect(dialog.getByRole("button", { name: /^Aufgaben/ })).toBeHidden();
  await dialog.getByText("Gleich Seiten erstellen (optional)").click();
  await dialog.getByRole("button", { name: /^Aufgaben/ }).click();
  await expect(dialog.getByRole("button", { name: /^Aufgaben/ })).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: `test-results/onboarding-2-${info.project.name}.png` });
  await dialog.getByRole("button", { name: "1 erstellen und weiter" }).click();

  await expect(dialog.getByRole("heading", { name: "Alles bereit!" })).toBeVisible();
  await expect(dialog).toContainText("Erstellt: Aufgaben");
  await page.screenshot({ path: `test-results/onboarding-3-${info.project.name}.png` });
  await dialog.getByRole("button", { name: "Los geht's" }).click();
  await expect(dialog).toBeHidden();
  // The task database is in the sidebar.
  await expect(page.locator(".sidebar").getByText("Aufgaben").first()).toBeVisible();
  expect(errors).toEqual([]);
});

// "Einführung überspringen" ends the whole introduction (#1374): on the
// first screen at once, later only after asking – "Weitermachen" stays. So do
// Escape and the X.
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
  const step = dialog.getByRole("heading", { name: "Woher kommst du?" });
  await expect(step).toBeVisible();
  const ask = page.getByRole("alertdialog");
  await page.keyboard.press("Escape");
  await expect(ask).toContainText("Einführung beenden?");
  await ask.getByRole("button", { name: "Weitermachen" }).click();
  await expect(ask).toBeHidden();
  await dialog.getByRole("button", { name: "Einführung überspringen" }).click();
  await expect(ask).toContainText("Einführung beenden?");
  await expect(ask).toContainText("Einführung ansehen");
  await ask.getByRole("button", { name: "Weitermachen" }).click();
  await expect(ask).toBeHidden();
  await expect(step).toBeVisible();
  await dialog.getByRole("button", { name: "Einführung überspringen" }).click();
  await ask.getByRole("button", { name: "Einführung beenden" }).click();
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

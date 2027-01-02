import { test, expect } from "@playwright/test";
import { menuLevel } from "./page-top-bar";
import { readFileSync } from "node:fs";

// Issue #33: a whole space as one Markdown ZIP, from the sidebar – through
// the space's … menu since #674, not an icon of its own in the header.
test("a space is exported as Markdown from the sidebar's … menu", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "One run covers it.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  if (process.env.TEST_ADMIN_EMAIL)
    await page.request.post("/api/auth/password", { headers: { origin }, data: { email: process.env.TEST_ADMIN_EMAIL, password: process.env.TEST_ADMIN_PASSWORD } });
  else await page.request.post("/api/auth/demo", { headers: { origin } });
  // A new account would see the introduction first.
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const space = boot.spaces[0];
  await page.goto("/");
  const header = page.locator(`.sidebar .nav-section[data-space-id="${space.id}"] > .nav-section-title`);
  await expect(header).toBeVisible({ timeout: 30_000 });
  // Three tools in the header: …, Seiten auswählen, Seite hinzufügen.
  await expect(header.locator(".nav-section-tools > button")).toHaveCount(3);
  await expect(page.getByRole("button", { name: `${space.name} als Markdown exportieren` })).toHaveCount(0);
  // With the keyboard: the menu opens with Enter, the entry is reached with the arrows in "Mehr".
  const menuButton = page.getByRole("button", { name: `Bereich ${space.name} verwalten`, exact: true });
  await menuButton.focus();
  await page.keyboard.press("Enter");
  await menuLevel(page);
  const item = page.getByRole("menuitem", { name: "Als Markdown exportieren …" });
  await expect(item).toBeVisible();
  for (let i = 0; i < 10 && !(await item.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("ArrowDown");
  await expect(item).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Bereich exportieren" });
  await expect(dialog).toContainText(`"spaceId":"${space.id}"`);
  await dialog.getByLabel("Kommentare und frühere Versionen einschließen").check();
  await page.screenshot({ path: "test-results/space-export.png" });
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Herunterladen" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.zip$/);
  const bytes = readFileSync((await file.path())!);
  expect(bytes.subarray(0, 2).toString()).toBe("PK");
  expect(bytes.includes(Buffer.from("index.md"))).toBe(true);
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

test("a large export says which page it is at; cancelled it stays in the dialog, closed it goes on and hands the file over", async ({ page }) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  // The server's own exports, held at a page of many until released: a
  // download cannot be answered by page.route.
  let held = true;
  const jobs: string[] = [];
  const cancelled: string[] = [];
  await page.route("**/api/markdown-export?background=1", async (route) => {
    const response = await route.fetch();
    jobs.push(((await response.json()) as { job: string }).job);
    return route.fulfill({ response });
  });
  await page.route("**/api/import/source/job**", (route) => {
    if (route.request().method() === "POST") cancelled.push(route.request().postDataJSON().id);
    else if (held) return route.fulfill({ json: { status: "running", progress: 0.36, step: { phase: "prepare", done: 120, total: 300 }, cancellable: true } });
    return route.continue();
  });
  await page.goto("/#settings/data");
  const open = page.getByRole("button", { name: "Bereich exportieren …" });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Bereich exportieren" });
  const start = dialog.getByRole("button", { name: "Herunterladen", exact: true });
  await start.click();
  await expect(dialog).toContainText("Seite 120 von 300 wird vorbereitet … 36 %");
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(start).toBeEnabled();
  await expect(dialog.getByRole("progressbar")).toHaveCount(0);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect.poll(() => cancelled).toEqual([jobs[0]]);

  await start.click();
  await expect(dialog.getByRole("progressbar")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Der Export läuft im Hintergrund weiter.")).toBeVisible();
  held = false;
  await expect(page.getByText("Der Export ist fertig.")).toBeVisible({ timeout: 30_000 });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Herunterladen", exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/\.zip$/);
  expect(cancelled).toHaveLength(1);
});

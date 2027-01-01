import { test, expect, type Page } from "@playwright/test";
import { menuLevel } from "./page-top-bar";

// "Duplizieren" of a page that takes a while: it is said, chosen again it
// does not make a second copy, and the message goes when the copy opens. A
// large one runs as a job of the server: the message counts its pages, is
// back after a reload, and cancels it.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function start(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: string };
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: "Vorlage zum Kopieren" });
  return { id, boot };
}
async function duplicate(page: Page) {
  await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
  const entry = page.getByRole("menuitem", { name: "Duplizieren", exact: true });
  await page.getByRole("menuitem").first().waitFor();
  if (!(await entry.count())) await menuLevel(page);
  await entry.click();
}

test("duplicating says that it is running and makes one copy", async ({ page }) => {
  const { id } = await start(page);
  let release!: () => void;
  const held = new Promise<void>((done) => (release = done));
  let asked = 0;
  await page.route("**/api/command?*", async (route) => {
    if ((route.request().postDataJSON() as { action?: string } | null)?.action !== "page.duplicate") return route.continue();
    asked++;
    await held;
    await route.continue();
  });
  await page.goto(`/#page=${id}`);
  await page.locator(".ProseMirror").first().waitFor();
  await duplicate(page);
  const toast = page.getByRole("status").filter({ hasText: "Wird dupliziert …" });
  await expect(toast).toBeVisible();
  await duplicate(page);
  await page.waitForTimeout(300);
  expect(asked).toBe(1);
  release();
  await expect.poll(() => new URL(page.url()).hash, { timeout: 20_000 }).not.toContain(id);
  await expect(page).toHaveURL(/#page=/);
  await expect(toast).toHaveCount(0);
});

const JOB = "0b8f2f0e-6a55-4d3c-9d0a-3f2f5a3f1f00";
// The server's answers to a large copy: `state` is where its job is.
async function largeCopy(page: Page, action: string, state: { now: Record<string, unknown> }) {
  await page.route("**/api/command?*", async (route) => {
    if ((route.request().postDataJSON() as { action?: string } | null)?.action !== action) return route.continue();
    await route.fulfill({ status: 202, json: { job: JOB } });
  });
  await page.route("**/api/import/source/job**", async (route) => {
    if (route.request().method() === "POST") {
      state.now = { status: "failed", code: 499, error: "Abgebrochen." };
      return route.fulfill({ json: { cancelled: true } });
    }
    await route.fulfill({ json: state.now });
  });
}
const running = (phase: string, done: number, total: number, cancellable = true) => ({ status: "running", progress: 0.3, step: { phase, done, total }, ...(cancellable ? { cancellable } : {}) });

test("a large copy counts its pages, goes on after a reload and is confirmed", async ({ page }) => {
  const { id } = await start(page);
  const state = { now: running("prepare", 312, 1240) as Record<string, unknown> };
  await largeCopy(page, "page.duplicate", state);
  await page.goto(`/#page=${id}`);
  await page.locator(".ProseMirror").first().waitFor();
  await duplicate(page);
  const toast = page.getByRole("status").filter({ hasText: "Wird dupliziert …" });
  await expect(toast).toContainText("312 von 1.240 Seiten");
  await page.reload();
  await page.locator(".ProseMirror").first().waitFor();
  await expect(toast).toContainText("312 von 1.240 Seiten");
  state.now = running("files", 12, 80, false);
  await expect(toast).toContainText("12 von 80 Dateien");
  await expect(toast.getByRole("button", { name: "Abbrechen" })).toHaveCount(0);
  state.now = { status: "done", result: { id, pages: 1240 } };
  await expect(page.getByRole("status").filter({ hasText: "Kopie erstellt." })).toBeVisible();
  await expect(toast).toHaveCount(0);
  await page.reload();
  await page.locator(".ProseMirror").first().waitFor();
  await page.waitForTimeout(1000);
  await expect(toast).toHaveCount(0);
});

test("a large copy is cancelled from its message, and a space's from its dialog", async ({ page }, info) => {
  const { id, boot } = await start(page);
  const state = { now: running("prepare", 3, 40) as Record<string, unknown> };
  await largeCopy(page, "page.duplicate", state);
  await page.goto(`/#page=${id}`);
  await page.locator(".ProseMirror").first().waitFor();
  await duplicate(page);
  const toast = page.getByRole("status").filter({ hasText: "Wird dupliziert …" });
  await toast.getByRole("button", { name: "Abbrechen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Duplizieren abgebrochen." })).toBeVisible();
  expect(new URL(page.url()).hash).toContain(id);

  // The space: its settings keep the form, so it can be sent again.
  await page.unrouteAll();
  state.now = running("files", 5, 9);
  await largeCopy(page, "space.duplicate", state);
  const menu = page.getByRole("button", { name: `Bereich ${boot.spaces[0].name} verwalten`, exact: true }).first();
  if (info.project.name === "mobile") await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen", exact: true }).click();
  await menu.click();
  await page.getByRole("menuitem", { name: "Bereichseinstellungen …", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^Bereich(seinstellungen| duplizieren)$/ });
  await dialog.getByRole("button", { name: "Bereich duplizieren", exact: true }).click();
  await dialog.getByRole("button", { name: "Kopie erstellen", exact: true }).click();
  await expect(dialog.getByText("5 von 9 Dateien · 30 %")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Wird dupliziert …" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Kopie erstellen", exact: true })).toBeEnabled();
  await expect(dialog.getByRole("progressbar")).toHaveCount(0);
});

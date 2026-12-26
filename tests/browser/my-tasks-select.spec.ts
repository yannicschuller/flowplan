import { test, expect, type Page } from "@playwright/test";
import { bootstrapId } from "../helpers/bootstrap-result";

// Several tasks at once in My tasks (#971): Ctrl+click and Shift+click
// select three rows, dragging one of them takes all three to "Nächste 7
// Tage" (tomorrow), and one "Rückgängig" puts all three back to today.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command<Input extends { action: string }>(page: Page, data: Input) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}
const group = (page: Page, name: string) => page.locator(`.my-tasks-group[data-group="${name}"]`);
const row = (page: Page, name: string, text: string) => group(page, name).locator("li", { hasText: text });

test("Shift-select three tasks, drag them to tomorrow, undo all at once", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "mouse selection and dragging");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = bootstrapId(boot.workspace);
  await command(page, { action: "task.target", workspaceId, databaseId: null });
  const today = new Date().toISOString().slice(0, 10);
  const stamp = `${Date.now()}`;
  const texts = ["Auswahl A", "Auswahl B", "Auswahl C"].map((t) => `${t} ${stamp}`);
  for (const text of texts) await command(page, { action: "task.add", workspaceId, text, due: today, today, locale: "de" });

  await page.goto("/#tasks");
  for (const text of texts) await expect(row(page, "Heute", text)).toBeVisible({ timeout: 30_000 });
  await row(page, "Heute", texts[0]).locator(".my-task-text").click({ modifiers: ["ControlOrMeta"] });
  await row(page, "Heute", texts[2]).locator(".my-task-text").click({ modifiers: ["Shift"] });
  const bar = page.getByRole("toolbar", { name: "Ausgewählte Aufgaben" });
  await expect(bar).toBeVisible();
  await expect(bar.getByRole("status")).toContainText(/\d+ ausgewählt/);
  for (const text of texts) await expect(row(page, "Heute", text)).toHaveClass(/\bselected\b/);

  // Drag one of them: all selected go.
  const from = row(page, "Heute", texts[1]);
  const box = (await from.locator(".my-task-text").boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 30, box.y + box.height / 2 + 12, { steps: 4 });
  const to = group(page, "Nächste 7 Tage");
  await expect(to).toBeVisible();
  await to.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const target = (await to.locator("h2").boundingBox())!;
  await page.mouse.move(target.x + 60, target.y + target.height + 8, { steps: 6 });
  await page.mouse.move(target.x + 64, target.y + target.height + 10, { steps: 2 });
  await page.mouse.up();
  for (const text of texts) await expect(row(page, "Nächste 7 Tage", text)).toBeVisible({ timeout: 15_000 });
  await expect(bar).toBeHidden();

  await page.getByRole("button", { name: "Rückgängig" }).click();
  for (const text of texts) await expect(row(page, "Heute", text)).toBeVisible({ timeout: 15_000 });
  expect(errors).toEqual([]);
});

// #1772: with a long list the bar stays in sight while scrolling.
test("the selection bar stays at the bottom edge of a long list", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "mouse selection");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = bootstrapId(boot.workspace);
  await command(page, { action: "task.target", workspaceId, databaseId: null });
  const today = new Date().toISOString().slice(0, 10);
  const stamp = `${Date.now()}`;
  await Promise.all(Array.from({ length: 25 }, (_, i) => command(page, { action: "task.add", workspaceId, text: `Lange Liste ${i} ${stamp}`, due: today, today, locale: "de" })));
  await page.goto("/#tasks");
  const first = row(page, "Heute", `Lange Liste 0 ${stamp}`);
  await expect(first).toBeVisible();
  await first.locator(".my-task-text").click({ modifiers: ["ControlOrMeta"] });
  const bar = page.locator(".my-tasks-bulk");
  await expect(bar).toBeInViewport({ ratio: 1 });
  await row(page, "Heute", `Lange Liste 12 ${stamp}`).scrollIntoViewIfNeeded();
  await expect(bar).toBeInViewport({ ratio: 1 });
  await page.locator(".main-scroll").first().evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(bar).toBeInViewport({ ratio: 1 });
});

import { test, expect, type Page } from "@playwright/test";
import { bootstrapId } from "../helpers/bootstrap-result";

// My tasks: a due group folds with its header and stays folded after a
// reload (#961, kept on the server); a double click on a task's text edits
// it in place – Enter saves into the document, Escape keeps the old text
// (#962). A test server may sign every test in as the same person, so the
// test unfolds the groups again at the end.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command<Input extends { action: string }>(page: Page, data: Input) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}

test.afterEach(async ({ page }) => {
  await page.request.post("/api/command", { headers: { origin }, data: { action: "tasks.folded", folded: [] } });
});

async function setUp(page: Page, name: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = bootstrapId(boot.workspace);
  await command(page, { action: "task.target", workspaceId, databaseId: null });
  const today = new Date().toISOString().slice(0, 10);
  const text = `${name} ${Date.now()}`;
  await command(page, { action: "task.add", workspaceId, text, due: today, today, locale: "de" });
  return { text, workspaceId };
}

test("a folded group stays folded after a reload; the header shows its count", async ({ page }, info) => {
  test.setTimeout(120_000);
  const { text } = await setUp(page, `Falten ${info.project.name}`);
  await page.goto("/#tasks");
  const row = page.locator(".my-tasks-group li", { hasText: text });
  await expect(row).toBeVisible({ timeout: 30_000 });
  const header = page.locator('.my-tasks-group[data-group="Heute"] .my-tasks-group-toggle');
  await expect(header).toHaveAttribute("aria-expanded", "true");
  // From the keyboard.
  await header.focus();
  await page.keyboard.press("Enter");
  await expect(header).toHaveAttribute("aria-expanded", "false");
  await expect(row).toBeHidden();
  await expect(header.locator("small")).toHaveText(/\d+/);
  await expect
    .poll(async () => (await (await page.request.get("/api/bootstrap")).json()).myTasksFolded)
    .toContain("Heute");
  await page.reload();
  const again = page.locator('.my-tasks-group[data-group="Heute"] .my-tasks-group-toggle');
  await expect(again).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
  await expect(page.locator(".my-tasks-group li", { hasText: text })).toBeHidden();
  await again.click();
  await expect(again).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".my-tasks-group li", { hasText: text })).toBeVisible();
});

test("a double click edits a task's text: Enter saves, Escape cancels", async ({ page }, info) => {
  test.setTimeout(120_000);
  test.skip(info.project.name.includes("mobile") || info.project.name.includes("phone"), "double click is for mouse and pen");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { text } = await setUp(page, `Umbenennen ${info.project.name}`);
  await page.goto("/#tasks");
  const row = page.locator(".my-tasks-group li", { hasText: text });
  await expect(row).toBeVisible({ timeout: 30_000 });
  const url = page.url();

  // Escape: the old text stays, nothing opened, the box untouched.
  await row.locator(".my-task-text").dblclick();
  const field = row.locator("textarea.my-task-title-edit");
  await expect(field).toBeFocused();
  await field.fill(`${text} verworfen`);
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(row.locator(".my-task-text")).toContainText(text);
  await expect(page.locator(".my-tasks-group li", { hasText: "verworfen" })).toHaveCount(0);
  await expect(row.getByRole("checkbox")).not.toBeChecked();
  expect(page.url()).toBe(url);

  // Enter: saved into the document, still there after a reload.
  await row.locator(".my-task-text").dblclick();
  await expect(field).toBeFocused();
  await field.fill(`${text} neu`);
  await field.press("Enter");
  await expect(page.locator(".my-tasks-group li", { hasText: `${text} neu` })).toBeVisible();
  await page.reload();
  await expect(page.locator(".my-tasks-group li", { hasText: `${text} neu` })).toBeVisible({ timeout: 30_000 });
  expect(errors).toEqual([]);
});

// #1115: a search shows every group with hits unfolded – the stored folds
// stay as they are and are back once the search is cleared; a group folded
// by hand during the search is folded only for that search.
test("a search unfolds the groups with hits; clearing it restores the stored folds", async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = boot.workspace.id as string;
  await command(page, { action: "task.target", workspaceId, databaseId: null });
  const word = `Suchfalte${Date.now()}${info.project.name.replace(/[^a-z]/gi, "")}`;
  const today = new Date().toISOString().slice(0, 10);
  await command(page, { action: "task.add", workspaceId, text: `${word} ohne Datum`, today, locale: "de" });
  await command(page, { action: "tasks.folded", folded: ["Heute", "Ohne Datum"] });

  await page.goto("/#tasks");
  const header = page.locator('.my-tasks-group[data-group="Ohne Datum"] .my-tasks-group-toggle');
  await expect(header).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
  const row = page.locator(".my-tasks-group li", { hasText: word });
  await expect(row).toBeHidden();

  const field = page.getByRole("searchbox", { name: /Aufgaben durchsuchen|Search tasks/ });
  const toggle = page.locator(".my-tasks-search-toggle");
  const openSearch = async () => {
    if (await toggle.isVisible()) await toggle.click();
    await field.fill(word.slice(0, 14));
  };
  await openSearch();
  // Unfolded while searching; the group without hits is not listed.
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await expect(row).toBeVisible();
  await expect(page.locator('.my-tasks-group[data-group="Heute"]')).toHaveCount(0);

  // Folded by hand during the search: only for this search, not stored.
  await header.click();
  await expect(header).toHaveAttribute("aria-expanded", "false");
  await expect(row).toBeHidden();
  await header.click();
  await expect(row).toBeVisible();
  await header.click();
  await expect(header).toHaveAttribute("aria-expanded", "false");

  // Cleared: the stored folds again.
  await field.press("Escape");
  await expect(header).toHaveAttribute("aria-expanded", "false");
  await expect(row).toBeHidden();
  await expect(page.locator('.my-tasks-group[data-group="Heute"] .my-tasks-group-toggle')).toHaveAttribute("aria-expanded", "false");

  // A new search starts with every group with hits open again.
  await openSearch();
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await expect(row).toBeVisible();

  // Nothing of the search's folding was stored.
  expect((await (await page.request.get("/api/bootstrap")).json()).myTasksFolded).toEqual(["Heute", "Ohne Datum"]);
  await page.reload();
  await expect(page.locator('.my-tasks-group[data-group="Ohne Datum"] .my-tasks-group-toggle')).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
  await expect(page.locator(".my-tasks-group li", { hasText: word })).toBeHidden();
});

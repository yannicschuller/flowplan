import { test, expect, type Page } from "@playwright/test";

// The page title saves while one types (#1408, modules/documents/ui/title-save.ts):
// a reload a moment after typing keeps it, also without leaving the field,
// and the top bar says "Speichern …" only while the change waits.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function createPage(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const response = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const created: { id: string } = await response.json();
  return created.id;
}
const storedTitle = async (page: Page, id: string) => (await (await page.request.get(`/api/pages/${id}`)).json()).page?.title;

test("a typed title is saved without leaving the field (#1408)", async ({ page }, info) => {
  const id = await createPage(page, `Alt ${info.project.name} ${Date.now()}`);
  await page.goto(`/#page=${id}`);
  const welcome = page.getByRole("dialog", { name: /Willkommen bei Flowplan/ });
  if (await welcome.isVisible().catch(() => false)) await page.keyboard.press("Escape");
  const field = page.locator("textarea.page-title");
  await expect(field).toBeVisible();
  const title = `Neu ${info.project.name} ${Date.now()}`;
  await field.click();
  await field.press("ControlOrMeta+a");
  await field.pressSequentially(title, { delay: 10 });
  // Still in the field: the pause after the last key saves it.
  await expect(field).toBeFocused();
  await expect.poll(() => storedTitle(page, id), { timeout: 10_000 }).toBe(title);
  await page.reload();
  await expect(page.locator("textarea.page-title")).toHaveValue(title);
});

test("a title typed just before the tab goes is flushed (#1408)", async ({ page }, info) => {
  const id = await createPage(page, `Alt ${info.project.name} ${Date.now()}`);
  await page.goto(`/#page=${id}`);
  const welcome = page.getByRole("dialog", { name: /Willkommen bei Flowplan/ });
  if (await welcome.isVisible().catch(() => false)) await page.keyboard.press("Escape");
  const field = page.locator("textarea.page-title");
  await expect(field).toBeVisible();
  const title = `Sofort ${info.project.name} ${Date.now()}`;
  await field.click();
  await field.press("ControlOrMeta+a");
  await field.fill(title);
  // At once, within the pause: the page goes (pagehide sends it along).
  await page.goto("about:blank");
  await expect.poll(() => storedTitle(page, id), { timeout: 10_000 }).toBe(title);
});

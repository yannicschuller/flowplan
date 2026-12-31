import { test, expect, type Page } from "@playwright/test";

// The page title saves while one types (#1408, components/title-save.ts):
// a reload a moment after typing keeps it, also without leaving the field,
// and the top bar says "Speichern …" only while the change waits.
// One test answers a save itself: in WebKit the requests of a page with a
// service worker pass page.route by, and the server took the title (#1999).
test.use({ serviceWorkers: "block" });
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function createPage(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const response = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).id as string;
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

test("a page without a name: an empty title field, and Enter goes on to the text", async ({ page }, info) => {
  const id = await createPage(page, "Ohne Titel");
  await page.goto(`/#page=${id}`);
  const welcome = page.getByRole("dialog", { name: /Willkommen bei Flowplan/ });
  if (await welcome.isVisible().catch(() => false)) await page.keyboard.press("Escape");
  const field = page.locator("textarea.page-title");
  await expect(field).toHaveValue("");
  await expect(field).toHaveAttribute("placeholder", "Ohne Titel");
  const text = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(text).toBeVisible();
  const title = `Mein Titel ${info.project.name}`;
  await field.click();
  await field.pressSequentially(title);
  // The text loads a moment after the title; Enter waits for it.
  await expect(async () => {
    await field.press("Enter");
    await expect(text).toBeFocused({ timeout: 500 });
  }).toPass({ timeout: 20_000 });
  await page.keyboard.type("Der erste Satz.");
  await expect(text).toContainText("Der erste Satz.");
  await expect(field).toHaveValue(title);
  await expect.poll(() => storedTitle(page, id), { timeout: 10_000 }).toBe(title);
  // Emptied, the page has no name again: here and on the server.
  await field.click();
  await field.fill("");
  await text.click();
  await expect.poll(() => storedTitle(page, id), { timeout: 10_000 }).toBe("Ohne Titel");
  await page.reload();
  await expect(page.locator("textarea.page-title")).toHaveValue("");
});

test("a title emptied just before leaving the page stays empty on the way back", async ({ page }, info) => {
  const old = `Alt ${info.project.name} ${Date.now()}`;
  const id = await createPage(page, old);
  const other = await createPage(page, `Andere ${info.project.name} ${Date.now()}`);
  await page.goto(`/#page=${id}`);
  const welcome = page.getByRole("dialog", { name: /Willkommen bei Flowplan/ });
  if (await welcome.isVisible().catch(() => false)) await page.keyboard.press("Escape");
  const field = page.locator("textarea.page-title");
  await expect(field).toHaveValue(old);
  await field.fill("");
  await page.evaluate((to) => void (location.hash = `page=${to}`), other);
  await expect(field).toHaveValue(/^Andere/);
  await expect.poll(() => storedTitle(page, id), { timeout: 10_000 }).toBe("Ohne Titel");
  await page.evaluate((to) => void (location.hash = `page=${to}`), id);
  // The kept copy of the page still has the old title; the fresh one follows.
  await expect(field).toHaveValue("", { timeout: 15_000 });
});

test("a title typed while the server cannot be reached stays and is sent later", async ({ page, context }, info) => {
  const id = await createPage(page, `Alt ${info.project.name} ${Date.now()}`);
  await page.goto(`/#page=${id}`);
  const welcome = page.getByRole("dialog", { name: /Willkommen bei Flowplan/ });
  if (await welcome.isVisible().catch(() => false)) await page.keyboard.press("Escape");
  const field = page.locator("textarea.page-title");
  await expect(field).toBeVisible();
  const offline = `Offline ${info.project.name} ${Date.now()}`;
  await context.setOffline(true);
  await field.click();
  await field.fill(offline);
  await field.press("Tab");
  await page.waitForTimeout(1000);
  await expect(field).toHaveValue(offline);
  await context.setOffline(false);
  await expect.poll(() => storedTitle(page, id), { timeout: 20_000 }).toBe(offline);
  // An error of the server: kept on the device, sent with the next page load.
  const refused = `Fehler ${info.project.name} ${Date.now()}`;
  const title = (route: import("@playwright/test").Route) =>
    route.request().postDataJSON()?.patch?.title ? route.fulfill({ status: 500, json: { error: "Fehler" } }) : route.continue();
  await page.route("**/api/command", title);
  await field.click();
  await field.fill(refused);
  await field.press("Tab");
  await page.waitForTimeout(1000);
  await expect(field).toHaveValue(refused);
  expect(await storedTitle(page, id)).toBe(offline);
  await page.unroute("**/api/command", title);
  await page.reload();
  await expect(field).toHaveValue(refused);
  await expect.poll(() => storedTitle(page, id), { timeout: 20_000 }).toBe(refused);
});

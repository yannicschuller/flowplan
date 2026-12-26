import { test, expect, type Browser, type Locator, type Page } from "@playwright/test";

// The presentation editor (#1664): a presentation made in a folder opens in
// Flowplan's own editor, takes a title and a second slide, keeps both after a
// reload, somebody else sees and changes it at the same time, and presenting
// shows the slides without the notes.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const room = (tab: Page) => tab.locator(".os-room");
const title = (tab: Page) => room(tab).locator('.os-el[data-el]').first();
const editor = (tab: Page) => tab.getByRole("textbox", { name: "Text der Folie" });

async function ready(tab: Page) {
  await expect(room(tab).locator(".os-slide")).toBeVisible({ timeout: 30_000 });
}
async function write(tab: Page, into: Locator, text: string) {
  await into.click();
  // An empty title opens with the first click, a written one with the second
  // (into the frame that then lies over it).
  if (!(await editor(tab).isVisible())) await into.click({ force: true });
  await expect(editor(tab)).toBeFocused();
  await tab.keyboard.press("End");
  await tab.keyboard.type(text);
  await tab.keyboard.press("Escape");
}
// The same account in a browser of its own.
async function visitor(browser: Browser, page: Page) {
  const context = await browser.newContext({ baseURL: origin, locale: "de-DE", viewport: page.viewportSize() });
  await context.request.post("/api/auth/demo", { headers: { origin } });
  return await context.newPage();
}

test("a presentation: made in a folder, written by two people, presented", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  page.context().setDefaultTimeout(15_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind: "folder", title: `Folien ${info.project.name}${Date.now()}` });
  const errors: string[] = [];
  page.context().on("weberror", (e) => errors.push(e.error().message));
  const outside: string[] = [];
  page.context().on("request", (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(origin)) outside.push(r.url());
  });

  await page.goto(`/#page=${id}`);
  await page.getByRole("button", { name: "Neue Office-Datei" }).click();
  await page.getByRole("menuitem", { name: "Präsentation" }).click();
  await page.getByRole("dialog").getByRole("textbox").fill("Planung");
  await page.getByRole("dialog").getByRole("button", { name: "Erstellen" }).click();
  // It opens in the area next to the sidebar.
  const tab = page;
  await expect(tab).toHaveURL(/#office\//);
  await expect(tab.getByRole("heading", { name: "Planung.pptx" })).toBeVisible();
  await ready(tab);

  await write(tab, title(tab), "Unser Plan");
  await tab.getByRole("button", { name: "Neue Folie" }).click();
  await tab.getByRole("menuitem", { name: "Titel und Inhalt" }).click();
  await expect(tab.locator(".os-slide-button")).toHaveCount(2);
  await write(tab, title(tab), "Zweite Folie");
  await tab.getByLabel("Notizen zu dieser Folie").fill("Nur für mich");
  await tab.screenshot({ path: `test-results/office-slides/editor-${info.project.name}.png` });
  expect(await tab.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(tab.getByText("Gespeichert", { exact: true })).toBeAttached({ timeout: 30_000 });

  await tab.reload();
  await ready(tab);
  await expect(room(tab)).toContainText("Unser Plan");
  await tab.locator(".os-slide-button").nth(1).click();
  await expect(room(tab)).toContainText("Zweite Folie");
  await expect(tab.getByLabel("Notizen zu dieser Folie")).toHaveValue("Nur für mich");

  // Somebody else has it open too: each sees what the other writes.
  const other = await visitor(browser, page);
  await other.goto(tab.url());
  await ready(other);
  await expect(room(other)).toContainText("Unser Plan");
  await write(other, title(other), " für alle");
  await tab.locator(".os-slide-button").first().click();
  await expect(room(tab)).toContainText("Unser Plan für alle");
  await other.context().close();

  await tab.getByRole("button", { name: "Präsentieren" }).click();
  const show = tab.locator(".os-present");
  await expect(show).toContainText("Unser Plan für alle");
  await tab.keyboard.press("ArrowRight");
  await expect(show).toContainText("Zweite Folie");
  await expect(show).not.toContainText("Nur für mich");
  await tab.keyboard.press("Escape");
  await expect(show).toHaveCount(0);

  expect(errors).toEqual([]);
  expect(outside).toEqual([]);
  await command({ action: "page.delete", pageId: id });
});

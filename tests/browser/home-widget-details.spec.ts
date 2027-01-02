import { expect, test, type Page } from "@playwright/test";

// Two widgets of the start page (#2121): "In deinem Arbeitsbereich" shows the
// page property chosen in its settings below each page's name, and "Schnell
// erfassen" takes a text below the title.

// This spec answers a request itself: in WebKit those of a page with a service
// worker pass Playwright's routes by.
test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LONG = "Welten, Kontinente, Inseln und alles, was davor schon da war, bevor die ersten Siedler kamen und jedem Ort einen eigenen Namen gaben, der bis heute auf den Karten steht und den kaum noch jemand ausspricht".repeat(2);
let workspaceId = "";
let spaceId = "";

async function command(page: Page, data: Record<string, unknown>) {
  const response = await page.request.post("/api/command", { headers: { origin }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return await response.json();
}
async function setup(page: Page, widgets: (ids: { space: string }) => object[]) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  workspaceId = boot.workspace.id;
  const tag = Math.random().toString(36).slice(2, 7);
  spaceId = (await command(page, { action: "space.create", workspaceId, name: `Die Welt ${tag}`, parentId: boot.spaces[0].id })).id;
  await command(page, {
    action: "home.save",
    workspaceId,
    layout: {
      version: 1,
      widgets: widgets({ space: spaceId }),
      appearance: { header: { type: "none", value: "", position: 50 }, density: "comfortable", background: "none", icon: "", width: "normal" },
    },
  });
  return { tag };
}
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test.afterEach(async ({ page }) => {
  if (!workspaceId) return;
  for (let i = 0; i < 2; i++) await page.request.post("/api/command", { headers: { origin }, data: { action: "home.reset", workspaceId, scope: "personal" } });
  if (spaceId) {
    const space = (await (await page.request.get("/api/bootstrap")).json()).spaces.find((s: { id: string }) => s.id === spaceId);
    if (space) await page.request.post("/api/command", { headers: { origin }, data: { action: "space.delete", spaceId, version: space.version } });
  }
});

test("In deinem Arbeitsbereich: a property chosen in the settings shows below the names", async ({ page }) => {
  const { tag } = await setup(page, ({ space }) => [{ id: "pages", kind: "pages", size: "s", config: { title: "Die Welt", spaceId: space } }]);
  const property = (await command(page, { action: "property.save", workspaceId, name: `Beschreibung ${tag}`, type: "text", spaceId })).id as string;
  const create = async (title: string, text?: string) => {
    const id = (await command(page, { action: "page.create", workspaceId, spaceId, title, kind: "database" })).id as string;
    if (text) await command(page, { action: "page.properties", pageId: id, values: { [property]: text } });
    return id;
  };
  const short = await create(`Geografie ${tag}`, "Welten, Kontinente");
  const long = await create(`Regionen ${tag}`, LONG);
  const none = await create(`Natur ${tag}`);
  await page.goto("/#home");
  const row = (id: string) => page.locator(`[data-widget-id="pages"] button[data-prefetch-page="${id}"]`);
  await expect(row(none)).toBeVisible({ timeout: 30_000 });
  // Nobody's start page changes by itself.
  await expect(page.locator(".home-page-value")).toHaveCount(0);

  await page.getByRole("button", { name: "Anpassen", exact: true }).click();
  await page.getByRole("button", { name: "Die Welt einstellen" }).click();
  const settings = page.getByRole("dialog", { name: "„In deinem Arbeitsbereich“ einstellen" });
  const choice = settings.getByRole("combobox", { name: "Eigenschaft unter dem Namen" });
  await expect(choice).toHaveValue("");
  await choice.selectOption(property);
  await settings.getByRole("button", { name: "Übernehmen" }).click();
  await expect(settings).toHaveCount(0);
  await page.getByRole("toolbar", { name: "Startseite anpassen" }).getByRole("button", { name: "Fertig" }).click();

  await expect(row(short).locator(".home-page-value")).toHaveText("Welten, Kontinente");
  // Without a value: the name alone, in a row as high as ever.
  await expect(row(none).locator(".home-page-value")).toHaveCount(0);
  const height = async (id: string) => (await row(id).boundingBox())!.height;
  expect(await height(none)).toBeLessThan(await height(short));
  // A long one ends after two lines, inside its row.
  const value = row(long).locator(".home-page-value");
  const size = await value.evaluate((el) => ({ cut: el.scrollHeight > el.clientHeight, lines: el.clientHeight / parseFloat(getComputedStyle(el).fontSize) }));
  expect(size.cut).toBe(true);
  expect(size.lines).toBeLessThan(4);
  const [inner, outer] = [(await value.boundingBox())!, (await row(long).boundingBox())!];
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
  await noSideways(page);

  // Kept after a reload; a deleted property falls back to the names.
  await page.reload();
  await expect(row(short).locator(".home-page-value")).toHaveText("Welten, Kontinente", { timeout: 30_000 });
  await command(page, { action: "property.delete", workspaceId, propertyId: property });
  await page.reload();
  await expect(row(short)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".home-page-value")).toHaveCount(0);
});

test("Schnell erfassen: a text below the title", async ({ page }, info) => {
  await setup(page, () => [
    { id: "capture", kind: "capture", size: "s", config: {} },
    { id: "notes", kind: "notes", size: "s", config: {} },
  ]);
  const inbox = (await command(page, { action: "page.create", workspaceId, spaceId, title: "Eingang", kind: "database" })).id as string;
  await command(page, { action: "capture.target", workspaceId, pageId: inbox });
  // With a second database there is a choice beside the title, whatever else
  // the account holds.
  await command(page, { action: "page.create", workspaceId, spaceId, title: "Ideen", kind: "database" });
  const sent: { title: string; text: string; pageId: string }[] = [];
  let refuse = false;
  await page.route("**/api/command", async (route) => {
    const body = route.request().postDataJSON();
    if (body?.action !== "capture.record") return route.continue();
    if (refuse) return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Keine Berechtigung" }) });
    sent.push(body);
    return route.continue();
  });
  await page.goto("/#home");
  const widget = page.locator('[data-widget-id="capture"]');
  const title = widget.getByRole("textbox", { name: "Neuer Eintrag" });
  const text = widget.getByRole("textbox", { name: "Text", exact: true });
  const button = widget.getByRole("button", { name: "Erfassen" });
  await expect(title).toBeVisible({ timeout: 30_000 });
  await expect(text).toHaveCount(0);
  // The choice beside the title is there once the databases are known; the
  // title is narrower from then on.
  await expect(widget.getByLabel("Datenbank")).toBeVisible();

  // The choice takes its place once the databases are known; measured after.
  await expect(widget.getByRole("combobox", { name: "Datenbank" })).toBeVisible();

  // The choice takes its place once the databases are known; measured after.
  await expect(widget.getByRole("combobox", { name: "Datenbank" })).toBeVisible();

  // The field comes with the title, below it, and is next with the keyboard.
  const before = (await title.boundingBox())!;
  await title.click();
  await title.pressSequentially("Fluss");
  await expect(text).toBeVisible();
  const [above, below] = [(await title.boundingBox())!, (await text.boundingBox())!];
  expect(Math.abs(above.width - before.width)).toBeLessThan(1);
  expect(below.y).toBeGreaterThanOrEqual(above.y + above.height);
  await expect(title).toBeFocused();
  if (info.project.name !== "mobile") {
    await page.keyboard.press("Tab");
    await expect(text).toBeFocused();
  } else {
    await text.click();
    for (const field of [title, text, button]) expect((await field.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await noSideways(page);
  }
  // Enter makes a new line there.
  await page.keyboard.type("Nur nachts.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Wer hat es gemerkt?");
  await expect(text).toHaveValue("Nur nachts.\nWer hat es gemerkt?");
  expect(sent).toHaveLength(0);

  // The title emptied: the text stays.
  await title.fill("");
  await expect(text).toHaveValue("Nur nachts.\nWer hat es gemerkt?");
  await title.fill("Fluss bergauf");

  // Refused: both stay.
  refuse = true;
  await expect(button).toBeEnabled();
  await button.click();
  await expect(page.getByRole("alert").filter({ hasText: "Keine Berechtigung" })).toBeVisible();
  await expect(title).toHaveValue("Fluss bergauf");
  await expect(text).toHaveValue("Nur nachts.\nWer hat es gemerkt?");

  // Ctrl + Enter in the text captures; both are empty, the caret in the title.
  refuse = false;
  await text.focus();
  await page.keyboard.press("Control+Enter");
  await expect(title).toHaveValue("");
  await expect(text).toHaveCount(0);
  await expect(title).toBeFocused();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ pageId: inbox, title: "Fluss bergauf", text: "Nur nachts.\nWer hat es gemerkt?" });

  // Enter in the title captures as before, without a text.
  await title.fill("Nur ein Titel");
  await title.press("Enter");
  await expect(title).toHaveValue("");
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ title: "Nur ein Titel", text: "" });
});

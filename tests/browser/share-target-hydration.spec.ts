import { expect, test, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

test.use({ screenshot: "off" });

const link = "/share-target?url=https%3A%2F%2Fexample.org";

async function captureInto(page: Page, origin: string, saved: boolean) {
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const inbox = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Eingang ${Date.now()}`, kind: "database" })).id;
  await command({ action: "capture.target", workspaceId: boot.workspace.id, pageId: saved ? inbox : null });
  return inbox;
}

async function holdTargets(page: Page) {
  const targets = Promise.withResolvers<void>();
  await page.route("**/api/capture?*", async (route) => {
    await targets.promise;
    await route.continue();
  });
  return targets;
}

test.beforeEach(async ({ page, baseURL }) => {
  await expect(await page.request.post("/api/auth/demo", { headers: { origin: baseURL! } })).toBeOK();
});

test("share choices wait for hydration and a bookmark wins over a late saved default", async ({ page, baseURL }) => {
  await captureInto(page, baseURL!, true);
  const scripts = Promise.withResolvers<void>();
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "script") await scripts.promise;
    await route.continue();
  });
  const targets = await holdTargets(page);

  const bookmark = page.getByRole("radio", { name: "Als Lesezeichen" });
  const record = page.getByRole("radio", { name: "Als Eintrag" });
  try {
    await page.goto(link, { waitUntil: "commit" });
    await expect(bookmark).toBeDisabled();
    await expect(page.getByRole("textbox", { name: "Titel" })).toBeDisabled();
    await expect(page.getByRole("checkbox", { name: "Artikeltext übernehmen" })).toBeDisabled();
    await expect(page.getByRole("radio", { name: "Als Seite" })).toBeDisabled();
    scripts.resolve();
    await bookmark.click();
    await expect(bookmark).toBeChecked();
    targets.resolve();
    await expect(record).toBeVisible();
    await expect(bookmark).toBeChecked();
    await expect(page.getByRole("button", { name: "Als Lesezeichen speichern" })).toBeEnabled();
  } finally {
    scripts.resolve();
    targets.resolve();
  }
});

test("the bookmark stays under the pointer while the record option appears", async ({ page, baseURL }) => {
  await captureInto(page, baseURL!, true);
  const targets = await holdTargets(page);
  const bookmark = page.getByRole("radio", { name: "Als Lesezeichen" });
  try {
    await page.goto(link);
    await expect(bookmark).toBeEnabled();
    await bookmark.hover();
    await page.mouse.down();
    targets.resolve();
    await expect(page.getByRole("radio", { name: "Als Eintrag" })).toBeChecked();
    await page.mouse.up();
    await expect(bookmark).toBeChecked();
  } finally {
    targets.resolve();
  }
});

test("a saved capture database is selected until the user chooses with the keyboard", async ({ page, baseURL }) => {
  const inbox = await captureInto(page, baseURL!, true);
  await page.goto(link);
  await expect(page.getByRole("radio", { name: "Als Eintrag" })).toBeChecked();
  await expect(page.getByLabel("Datenbank")).toHaveValue(inbox);
  const asPage = page.getByRole("radio", { name: "Als Seite" });
  await asPage.press("Space");
  await expect(asPage).toBeChecked();
  await expect(page.getByRole("button", { name: "Als Seite speichern" })).toBeEnabled();
});

test("without a saved database, sharing still defaults to a page", async ({ page, baseURL }) => {
  await captureInto(page, baseURL!, false);
  await page.goto(link);
  await expect(page.getByRole("radio", { name: "Als Eintrag" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Als Seite" })).toBeChecked();
  await expect(page.getByRole("button", { name: "Als Seite speichern" })).toBeEnabled();
});

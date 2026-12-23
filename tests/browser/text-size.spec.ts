import { test, expect, type Locator, type Page } from "@playwright/test";

// "Textgröße" (#857, lib/text-size-pref.ts): Settings → Darstellung &
// Sprache → "Sehr groß" makes the text of documents larger right away and
// after a reload (saved for the person), and the interface with it.
// A test server may sign every test in as the same person, so the test puts
// the default back.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command(page: Page, data: Record<string, unknown>) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}
const fontSize = (el: Locator) => el.evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
async function dismissWelcome(page: Page) {
  const welcome = page.getByRole("dialog", { name: /Willkommen bei Flowplan/ });
  if (await welcome.isVisible().catch(() => false)) await page.keyboard.press("Escape");
}
// The size of an item of the page's actions menu, closed again afterwards.
async function menuSize(page: Page) {
  await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
  const item = page.getByRole("menuitem").first();
  await expect(item).toBeVisible();
  const size = await fontSize(item);
  await page.keyboard.press("Escape");
  await expect(item).toBeHidden();
  return size;
}

test.afterEach(async ({ page }) => {
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.textSize", textSize: "normal" } });
});

test("Sehr groß enlarges the document text and the interface, and survives a reload", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  await command(page, { action: "profile.textSize", textSize: "normal" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  expect(boot.textSize).toBe("normal");
  const created = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Textgröße ${info.project.name} ${Date.now()}`, kind: "document" });

  // Normal: today's sizes.
  await page.goto(`/#page=${created.id}`);
  await dismissWelcome(page);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.click();
  await page.keyboard.type("Gut lesbarer Text");
  const paragraph = editor.locator("p", { hasText: "Gut lesbarer Text" });
  await expect(paragraph).toBeVisible();
  const before = { text: await fontSize(paragraph), menu: await menuSize(page) };
  expect(before.text).toBe(info.project.name === "mobile" ? 16 : 15);
  await expect(page.locator("style[data-text-size]")).toHaveCount(0);

  // "Sehr groß" in the settings: saved for the person.
  await page.goto("/#settings/appearance");
  const choices = page.getByRole("radiogroup", { name: "Textgröße" });
  await expect(choices).toBeVisible({ timeout: 30_000 });
  await expect(choices.getByRole("radio", { name: "Normal" })).toBeChecked();
  await choices.getByText("Sehr groß").click();
  await expect(choices.getByRole("radio", { name: "Sehr groß" })).toBeChecked();
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).textSize).toBe("x-large");

  // After a reload: the document's text 25 % larger, the interface too (on phones one step).
  await page.goto(`/#page=${created.id}`);
  await page.reload();
  await expect(paragraph).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("style[data-text-size]")).toHaveCount(1);
  expect(await fontSize(paragraph)).toBeCloseTo(before.text * 1.25, 1);
  const larger = await menuSize(page);
  expect(larger).toBeGreaterThan(before.menu);
  expect(larger).toBeLessThanOrEqual(before.menu * (info.project.name === "mobile" ? 1.13 : 1.26));
  // Nothing wider than the window (phones).
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Pictures for the review (attached to the report).
  const picture = async (name: string) => info.attach(name, { body: await page.screenshot({ animations: "disabled" }), contentType: "image/png" });
  await picture("page");
  for (const [name, hash] of [["home", "#home"], ["settings", "#settings/appearance"], ["tasks", "#tasks"], ["inbox", "#inbox"]] as const) {
    await page.goto(`/${hash}`);
    await page.waitForTimeout(1500);
    await picture(name);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), name).toBe(true);
  }

  // Back to Normal: today's sizes again, without a reload.
  await page.goto("/#settings/appearance");
  await expect(choices).toBeVisible({ timeout: 30_000 });
  await choices.getByText("Normal", { exact: true }).click();
  await expect(choices.getByRole("radio", { name: "Normal" })).toBeChecked();
  await expect(page.locator("style[data-text-size]")).toHaveCount(0);
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).textSize).toBe("normal");
  await page.goto(`/#page=${created.id}`);
  await expect(paragraph).toBeVisible({ timeout: 30_000 });
  expect(await fontSize(paragraph)).toBe(before.text);
  expect(errors).toEqual([]);
});

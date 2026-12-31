import { test, expect, type Locator, type Page } from "@playwright/test";
import { fakeIosKeyboard, keyboard } from "./ios-keyboard";

// #648: on a phone the formatting toolbar of a record's content docks at the
// bottom of the screen like a document's – not between "Inhalt" and the
// text –, while one writes in it. A document is the control.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.TOOLBAR648_SHOTS;

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "mobile", "The toolbar of a touch phone.");
});

async function command(page: Page, data: Record<string, unknown>) {
  const response = await page.request.post("/api/command", { headers: { origin }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  return (await page.request.get("/api/bootstrap")).json();
}
const box = async (locator: Locator) => (await locator.boundingBox())!;
const bottomOf = async (locator: Locator) => {
  const b = await box(locator);
  return Math.round(b.y + b.height);
};
const focusIn = (page: Page, selector: string) => page.evaluate((s) => !!document.activeElement?.closest(s), selector);
const blur = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

// A database with one record whose document has a few lines of text.
async function recordWithContent(page: Page) {
  const boot = await signIn(page);
  const db = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Projekte ${Date.now()}`, kind: "database" });
  const row = await command(page, { action: "row.create", pageId: db.id, cells: { title: "Umzug" } });
  await page.goto(`/#page=${db.id}&row=${row.id}`);
  const dialog = page.getByRole("dialog", { name: /^Eintrag „/ });
  const editor = dialog.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible();
  await editor.scrollIntoViewIfNeeded();
  await editor.tap();
  await page.keyboard.type("Kartons besorgen");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Nachsendeauftrag stellen");
  // Saved before the record is opened elsewhere.
  await page.waitForTimeout(1500);
  await blur(page);
  await expect.poll(() => focusIn(page, ".ProseMirror")).toBe(false);
  return { db, row, dialog, editor };
}

test("a document's toolbar shows while one writes, at the bottom edge (control)", async ({ page }) => {
  test.setTimeout(120_000);
  const boot = await signIn(page);
  const doc = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Notiz ${Date.now()}`, kind: "document" });
  await page.goto(`/#page=${doc.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible();
  const toolbar = page.getByRole("toolbar", { name: "Textformatierung" });
  await expect(toolbar).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/document.png` });
  await editor.tap();
  await page.keyboard.type("Hallo");
  await expect.poll(() => bottomOf(toolbar)).toBe(844);
});

test("a record's toolbar docks at the bottom of the screen while one writes, and only then", async ({ page }) => {
  test.setTimeout(120_000);
  const { dialog, editor } = await recordWithContent(page);
  const toolbar = dialog.getByRole("toolbar", { name: "Textformatierung" });
  const heading = dialog.getByRole("heading", { name: "Inhalt", exact: true });
  await expect(dialog).toHaveClass(/record-dialog-phone/);
  // Reading: no bar.
  await expect(toolbar).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/record-reading.png` });

  // Writing: at the bottom edge, across the whole width – not in the text's
  // flow under "Inhalt" –, with "Tastatur ausblenden" at its end.
  await editor.tap();
  await expect.poll(() => focusIn(page, ".row-document .ProseMirror")).toBe(true);
  await page.keyboard.type(" – ");
  await expect(dialog.getByRole("button", { name: "Tastatur ausblenden" })).toBeVisible();
  await expect.poll(() => bottomOf(toolbar)).toBe(844);
  expect(await toolbar.evaluate((el) => getComputedStyle(el).position)).toBe("fixed");
  const bar = await box(toolbar);
  expect(bar.x).toBeLessThanOrEqual(1);
  expect(bar.width).toBeGreaterThanOrEqual(388);
  // Nothing between "Inhalt" and the text.
  const head = await box(heading);
  const text = await box(editor);
  expect(text.y).toBeGreaterThan(head.y);
  if (shots) await page.screenshot({ path: `${shots}/record-typing.png` });

  // The end of the record scrolls above the bar.
  await dialog.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect.poll(async () => (await bottomOf(dialog.locator(".row-detail"))) <= Math.round((await box(toolbar)).y) + 1).toBe(true);

  await dialog.getByRole("button", { name: "Tastatur ausblenden" }).tap();
  await expect.poll(() => focusIn(page, ".ProseMirror")).toBe(false);
  await expect(toolbar).toHaveCount(0);
});

// iOS moves the visible area down the page to show the caret: the record's bar
// went out of view and its content lay under the clock.
test("a record's bar stays at the top of what is visible while one writes on an iPhone", async ({ page }) => {
  test.setTimeout(120_000);
  await fakeIosKeyboard(page);
  const { dialog, editor } = await recordWithContent(page);
  await editor.tap();
  await keyboard(page, 336, 300);
  const bar = dialog.locator(":scope > .modal-heading");
  await expect.poll(async () => Math.round((await box(bar)).y)).toBeGreaterThanOrEqual(299);
  await expect.poll(async () => Math.round((await box(bar)).y)).toBeLessThanOrEqual(302);
  await page.keyboard.type("Noch etwas");
  // The line one writes in lies between the bar and the toolbar.
  await expect
    .poll(async () => {
      const line = await editor.evaluate((el) => {
        const node = window.getSelection()!.focusNode!;
        const at = (node.nodeType === 1 ? (node as Element) : node.parentElement!).closest("p") ?? el;
        const r = at.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom };
      });
      const top = await box(bar);
      const tools = await box(dialog.getByRole("toolbar", { name: "Textformatierung" }));
      return line.top >= top.y + top.height - 1 && line.bottom <= tools.y + 1;
    })
    .toBe(true);
});

test("the page's bar stays over the comments while one writes one on an iPhone", async ({ page }) => {
  test.setTimeout(120_000);
  await fakeIosKeyboard(page);
  const boot = await signIn(page);
  const doc = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Notiz ${Date.now()}`, kind: "document" });
  await page.goto(`/#page=${doc.id}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible();
  // The rule, on a panel of the same class: how it is opened is not the point.
  await page.evaluate(() => {
    const panel = document.createElement("aside");
    panel.className = "comments-panel";
    const field = document.createElement("textarea");
    panel.append(field);
    document.querySelector(".page-layout")!.append(panel);
    field.focus();
  });
  await keyboard(page, 336, 300);
  const bar = page.locator(".main > .topbar");
  await expect.poll(async () => Math.round((await box(bar)).y)).toBe(300);
  expect(
    await bar.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }),
  ).toBe(true);
});

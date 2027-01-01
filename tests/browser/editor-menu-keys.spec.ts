import { test, expect, type Page } from "@playwright/test";

// The editor's toolbar, text menu and suggestion lists with the keyboard
// alone (#2023).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = (kind: string) => command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Tasten ${Date.now()}`, kind });
  return { command, create };
}

test("toolbar and text menu work with the keyboard", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "A keyboard.");
  const { create } = await setup(page);
  await page.goto(`/#page=${(await create("document")).id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  await page.keyboard.type("Alpha Bravo");

  // One Tab stop; the arrows move it, the button in use says so.
  const bar = page.getByRole("toolbar", { name: "Textformatierung" });
  const stop = bar.locator('button:not([tabindex="-1"])');
  await expect(stop).toHaveCount(1);
  const bold = bar.getByRole("button", { name: /^Fett/ });
  await expect(bold).toHaveAttribute("aria-pressed", "false");
  await bold.focus();
  await page.keyboard.press("ArrowRight");
  await expect(bar.getByRole("button", { name: /^Kursiv/ })).toBeFocused();
  await expect(stop).toHaveCount(1);
  await page.keyboard.press("ArrowLeft");
  await expect(bold).toBeFocused();
  // Escape in one of its menus goes back to the button.
  const list = bar.getByRole("button", { name: /^Liste/ });
  await list.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(list).toBeFocused();

  // The text menu: Alt + F10 goes in, Escape back to the text.
  await editor.click();
  await page.keyboard.press("End");
  const menu = page.getByRole("menu", { name: "Textmenü" });
  await page.keyboard.press("Alt+F10");
  await expect(menu.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(editor).toBeFocused();
  // ProseMirror puts its selection back 20 ms after the focus; a key pressed
  // before that is lost.
  await page.waitForTimeout(100);
  for (let i = 0; i < 5; i++) await page.keyboard.press("Shift+ArrowLeft");
  await expect(menu).toBeVisible();
  await expect(editor).toBeFocused();
  await page.keyboard.press("Alt+F10");
  await expect(menu.locator(":focus")).toHaveCount(1);
  const entry = menu.getByRole("menuitemcheckbox", { name: "Fett" });
  for (let i = 0; i < 40 && !(await entry.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(editor.locator("strong")).toHaveText("Bravo");
  await expect(bold).toHaveAttribute("aria-pressed", "true");
});

test("Escape closes a menu in a record's text, not the record", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "A keyboard.");
  test.setTimeout(120_000);
  const { command, create } = await setup(page);
  const db = await create("database");
  const row = await command({ action: "row.create", pageId: db.id, cells: { title: "Eintrag" } });
  const { database } = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: database.version,
    fields: [{ id: "title", name: "Name", type: "text" }],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], recordOpen: "center" }],
  });
  await page.goto(`/#page=${db.id}&row=${row.id}`);
  const record = page.locator(".modal.record-dialog");
  const editor = record.locator(".ProseMirror");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.click();
  for (const [typed, open] of [
    ["/", page.locator(".slash-menu")],
    [" :rak", page.getByRole("listbox", { name: "Emoji-Vorschläge" })],
    [" #qzx", page.getByRole("listbox", { name: "Passende Tags" })],
  ] as const) {
    await page.keyboard.type(typed);
    await expect(open).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("Escape");
    await expect(open).toHaveCount(0);
    await expect(record).toBeVisible();
    await expect(editor).toBeFocused();
  }
  // The menu over a selection, with the focus in the text and in the menu.
  const menu = page.getByRole("menu", { name: "Textmenü" });
  for (const inside of [false, true]) {
    await page.keyboard.press("End");
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(menu).toBeVisible();
    if (inside) {
      await page.keyboard.press("Alt+F10");
      await expect(menu.locator(":focus")).toHaveCount(1);
    }
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(record).toBeVisible();
    await expect(editor).toBeFocused();
  }
  // Without a menu, Escape closes the record as before.
  await page.keyboard.press("Escape");
  await expect(record).toHaveCount(0);
});

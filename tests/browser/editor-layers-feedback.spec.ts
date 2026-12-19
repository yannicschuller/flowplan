import { test, expect, type Page, type Route } from "@playwright/test";

// Editor chrome (#705 #706 #707 #709): the rectangle that chooses blocks
// shows inside a record's dialog, the find bar sits below the top bar also
// under a banner, copying a code block or text says so on screen, and
// Escape that closes a menu leaves focus mode on.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
type Tiptap = { commands: { insertContent: (html: string) => boolean } };

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { command, boot };
}

async function documentWith(page: Page, title: string, html: string) {
  const { command, boot } = await setup(page);
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title });
  const read = async () => (await page.request.get(`/api/pages/${doc.id}`)).json();
  const { htmlState } = await import("../../modules/document-model/document-server");
  await command({ action: "document.sync", pageId: doc.id, generation: (await read()).generation, update: Buffer.from(htmlState(html)).toString("base64") });
  await page.goto(`/#page=${doc.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible({ timeout: 20_000 });
  return { editor, command };
}

test("the block rectangle shows inside a record dialog (#705)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A mouse drag.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, boot } = await setup(page);
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Einträge ${Date.now()}`, kind: "database" });
  const row = await command({ action: "row.create", pageId: db.id, cells: { title: "Eintrag" } });
  await page.goto(`/#page=${db.id}&row=${row.id}`);
  const dialog = page.locator(".modal.record-dialog");
  const editor = dialog.locator(".ProseMirror");
  await expect(editor).toBeVisible();
  await editor.evaluate((el) => {
    const { editor }: Element & { editor?: Tiptap } = el;
    if (!editor) throw new Error("Missing ProseMirror editor");
    return editor.commands.insertContent("<p>Alpha</p><p>Bravo</p><p>Charlie</p><p>Delta</p>");
  });
  await page.waitForTimeout(300); // the dialog's opening animation
  const bravo = (await editor.locator(":scope > p", { hasText: "Bravo" }).boundingBox())!;
  const delta = (await editor.locator(":scope > p", { hasText: "Delta" }).boundingBox())!;
  const box = (await dialog.boundingBox())!;
  // From the dialog's edge left of the text (clear of the handles and the
  // "+" that show on hover).
  const startX = box.x + 4;
  await page.mouse.move(startX, bravo.y + 4);
  await page.mouse.down();
  await page.mouse.move(startX + 30, bravo.y + 20, { steps: 4 });
  await page.mouse.move(bravo.x + 40, delta.y + 6, { steps: 8 });
  const band = page.locator(".block-select-band");
  await expect(band).toBeVisible();
  // In the dialog's layer, so it draws above the dialog, not below it.
  expect(await band.evaluate((el) => !!el.closest(".record-dialog, [role='dialog']"))).toBe(true);
  const bandBox = (await band.boundingBox())!;
  const onTop = await page.evaluate(({ x, y }) => {
    const band = document.querySelector<HTMLElement>(".block-select-band")!;
    band.style.pointerEvents = "auto";
    const hit = document.elementFromPoint(x, y);
    band.style.pointerEvents = "";
    return hit === band;
  }, { x: bandBox.x + bandBox.width / 2, y: bandBox.y + bandBox.height / 2 });
  expect(onTop).toBe(true);
  await page.screenshot({ path: "test-results/record-dialog-band.png" });
  await page.mouse.up();
  await expect(band).toHaveCount(0);
  await expect(dialog.locator(".document-block-marked")).not.toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the find bar sits below the top bar, also when a banner pushes it down (#706)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The keyboard shortcut.");
  const { editor } = await documentWith(page, `Finden ${Date.now()}`, "<p>Ein Wort und noch ein Wort.</p>");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+f");
  const bar = page.getByRole("search", { name: "Auf der Seite suchen" });
  await expect(bar).toBeVisible();
  await bar.getByRole("searchbox").fill("Wort");
  await expect(bar.locator(".find-count")).toHaveText("1/2");
  const topbar = page.locator(".app-shell .topbar");
  const below = async () => {
    const top = (await topbar.boundingBox())!;
    const own = (await bar.boundingBox())!;
    return own.y - (top.y + top.height);
  };
  await expect.poll(below).toBeGreaterThanOrEqual(0);
  // A banner above the top bar (like the demo, announcement and offline
  // banners, which sit in the flow before it) moves both down.
  const before = (await topbar.boundingBox())!.y;
  await page.evaluate(() => {
    const top = document.querySelector(".app-shell .topbar")!;
    const banner = document.createElement("div");
    banner.className = "offline-banner test-banner";
    banner.textContent = "Banner";
    banner.style.minHeight = "40px";
    top.before(banner);
  });
  await expect.poll(async () => (await topbar.boundingBox())!.y).toBeGreaterThan(before + 20);
  await expect.poll(below).toBeGreaterThanOrEqual(0);
  await expect.poll(below).toBeLessThan(20);
  // The current match: themed (a custom property, also in dark mode).
  const colours = await page.evaluate(() => {
    const read = () => getComputedStyle(document.documentElement).getPropertyValue("--find-current-bg").trim();
    const light = read();
    const theme = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = "dark";
    const dark = read();
    if (theme) document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
    return { light, dark };
  });
  expect(colours.light).not.toBe("");
  expect(colours.dark).not.toBe("");
  expect(colours.dark).not.toBe(colours.light);
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
});

test("copying a code block and text shows that it worked or failed (#707)", async ({ page, context, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "Mouse and keyboard.");
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL });
  const { editor, command } = await documentWith(page, `Kopieren ${Date.now()}`, "<pre><code>const a = 1;</code></pre><p>Zum Kopieren</p>");
  const copy = page.locator(".code-block-actions").getByRole("button", { name: /^(Kopieren|Kopiert)$/ }).first();
  await editor.locator("pre").first().hover();
  await copy.click();
  await expect(copy).toHaveAccessibleName("Kopiert");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("const a = 1;");
  await expect(copy).toHaveAccessibleName("Kopieren", { timeout: 5000 });
  // A denied clipboard: an error on screen.
  const denyClipboard = async (route: Route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), "permissions-policy": `${response.headers()["permissions-policy"]}, clipboard-write=()` } });
  };
  const appPage = (url: URL) => url.pathname === "/";
  await page.route(appPage, denyClipboard);
  await page.reload();
  await editor.locator("pre").first().hover();
  await copy.click();
  await expect(page.getByText("Kopieren fehlgeschlagen. Bitte den Code markieren und kopieren.").first()).toBeVisible();
  await expect(copy).toHaveAccessibleName("Kopieren");
  await page.unroute(appPage, denyClipboard);

  // The text menu's "Kopieren": a toast for success and failure.
  await command({ action: "profile.textMenu", textMenu: "computer" });
  await page.reload();
  await expect(editor).toBeVisible({ timeout: 20_000 });
  await editor.getByText("Zum Kopieren").click();
  await page.keyboard.press("End");
  for (let i = 0; i < 8; i++) await page.keyboard.press("Shift+ArrowLeft");
  const menu = page.locator(".text-menu.selection");
  await expect(menu).toBeVisible();
  // The compact panel's "…" opens the block menu; copying sits in its "Formatieren" level.
  await menu.getByRole("button", { name: "Weitere Formatierungen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Formatieren" }).click();
  await page.getByRole("menuitem", { name: "Kopieren", exact: true }).click();
  await expect(page.getByText("Kopiert", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Kopieren");
});

test("Escape that closes a menu keeps focus mode on (#709)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Keyboard.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { editor } = await documentWith(page, `Fokus ${Date.now()}`, "<p>Eins zwei drei</p><p></p>");
  await editor.locator("p").last().click();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Suchen oder Befehl").fill(">fokus");
  await page.getByLabel("Suchen oder Befehl").press("Enter");
  const bar = page.getByRole("status", { name: "Fokusmodus" });
  await expect(bar).toBeVisible();
  await expect(page.locator(".sidebar")).toBeHidden();

  // The "/" menu: Escape closes it, focus mode stays.
  await editor.locator("p").last().click();
  await page.keyboard.type("/");
  const slash = page.locator(".slash-menu");
  await expect(slash).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(slash).toHaveCount(0);
  await expect(bar).toBeVisible();

  // The progress towards a goal is a labelled progress bar.
  await bar.getByLabel("Wortziel").fill("100");
  await expect(bar.getByRole("progressbar", { name: "Fortschritt zum Wortziel" })).toHaveAttribute("aria-valuenow", "3");

  // Without a menu, Escape ends focus mode as before.
  await editor.locator("p").first().click();
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  expect(errors).toEqual([]);
});

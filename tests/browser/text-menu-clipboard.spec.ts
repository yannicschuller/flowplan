import { test, expect, type Page } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// The right-click text menu's clipboard row (lib/text-menu-clipboard.ts):
// cut, copy and paste as small icons with the keys in their tooltips. Copy
// puts the editor's rich content on the clipboard (as the keys do), paste
// brings it back through the editor's paste handling, cut takes it out.
async function wordAt(page: Page, word: string) {
  return page.evaluate((word) => {
    const walker = document.createTreeWalker(document.querySelector(".ProseMirror")!, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const i = node.textContent!.indexOf(word);
      if (i < 0) continue;
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + word.length);
      const r = range.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, end: r.right };
    }
    throw new Error(`no ${word}`);
  }, word);
}

// A document with this HTML, opened; `locked` makes it read-only.
async function documentWith(page: Page, html: string, locked = false) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const res = await page.request.post("/api/command", { headers: { origin }, data });
    expect(res.ok(), await res.text()).toBe(true);
    return res.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Zwischenablage ${Date.now()}`, kind: "document" });
  const read = async () => (await page.request.get(`/api/pages/${created.id}`)).json();
  const { htmlState } = await import("../../lib/document-server");
  await command({ action: "document.sync", pageId: created.id, generation: (await read()).generation, update: Buffer.from(htmlState(html)).toString("base64") });
  if (locked) await command({ action: "page.update", pageId: created.id, patch: { locked: true } });
  await page.goto(`/#page=${created.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible({ timeout: 20_000 });
  const welcome = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
  if (await welcome.isVisible()) {
    await page.keyboard.press("Escape");
    await expect(welcome).toBeHidden();
  }
  return editor;
}

test("right click: cut, copy and paste as icons; copy and paste keep the formatting", async ({ page, context, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "A right click with the mouse.");
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL });
  const editor = await documentWith(page, "<p><strong>Erste Zeile</strong> und mehr</p>");
  await expect(editor.locator("strong")).toHaveText("Erste Zeile");

  // The selection menu has no clipboard row (it stays small).
  const erste = await wordAt(page, "Erste");
  await page.mouse.dblclick(erste.x, erste.y);
  await expect(page.locator(".text-menu.selection")).toBeVisible();
  await expect(page.locator(".text-menu.selection").getByRole("group", { name: "Zwischenablage" })).toHaveCount(0);

  // Right click on the selection: the row, icons only, keys in the tooltips.
  await page.mouse.click(erste.x, erste.y, { button: "right" });
  const menu = page.locator(".text-menu.context");
  await expect(menu).toBeVisible();
  const row = menu.getByRole("group", { name: "Zwischenablage" });
  const cut = row.getByRole("menuitem", { name: "Ausschneiden", exact: true });
  const copy = row.getByRole("menuitem", { name: "Kopieren", exact: true });
  const paste = row.getByRole("menuitem", { name: "Einfügen", exact: true });
  for (const button of [cut, copy, paste]) {
    await expect(button).toBeVisible();
    await expect(button).toHaveText("");
    await expect(button).not.toHaveAttribute("aria-disabled", "true");
  }
  await expect(cut).toHaveAttribute("title", /^Ausschneiden \((Ctrl \+ X|⌘ X)\)$/);
  await expect(copy).toHaveAttribute("title", /^Kopieren \((Ctrl \+ C|⌘ C)\)$/);
  await expect(paste).toHaveAttribute("title", /^Einfügen \((Ctrl \+ V|⌘ V)\)$/);
  // Copy only once in the menu: the icon replaces the "Kopieren" action here.
  await expect(menu.getByRole("menuitem", { name: "Kopieren", exact: true })).toHaveCount(1);

  // Copy: the editor's rich content on the clipboard, the text unchanged.
  await copy.click();
  await expect(menu).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(async () => (await navigator.clipboard.readText()).trim()))
    .toBe("Erste");
  const html = await page.evaluate(async () => {
    for (const item of await navigator.clipboard.read()) if (item.types.includes("text/html")) return (await item.getType("text/html")).text();
    return "";
  });
  expect(html).toMatch(/<strong>Erste\s?<\/strong>/);
  await expect(editor).toHaveText("Erste Zeile und mehr");

  // Paste at the end (nothing selected: cut and copy disabled, paste not).
  // (Right of the line's end: the caret goes to its end.)
  const mehr = await wordAt(page, "mehr");
  await page.mouse.click(mehr.end + 40, mehr.y);
  await page.mouse.click(mehr.end + 40, mehr.y, { button: "right" });
  await expect(menu).toBeVisible();
  await expect(cut).toHaveAttribute("aria-disabled", "true");
  await expect(copy).toHaveAttribute("aria-disabled", "true");
  await expect(paste).not.toHaveAttribute("aria-disabled", "true");
  await paste.click();
  await expect(editor.locator("p").first()).toHaveText(/^Erste Zeile und mehrErste\s?$/);
  // The formatting came along.
  await expect(editor.locator("strong")).toHaveCount(2);
  await expect(editor.locator("strong").nth(1)).toHaveText(/^Erste\s?$/);

  // Cut: out of the text, onto the clipboard.
  const zeile = await wordAt(page, "Zeile");
  await page.mouse.dblclick(zeile.x, zeile.y);
  await expect(page.locator(".text-menu.selection")).toBeVisible();
  await page.mouse.click(zeile.x, zeile.y, { button: "right" });
  await expect(menu).toBeVisible();
  await cut.click();
  await expect(editor.locator("p").first()).not.toContainText("Zeile");
  await expect
    .poll(() => page.evaluate(async () => (await navigator.clipboard.readText()).trim()))
    .toBe("Zeile");
});

test("right click on a read-only page: copy, but no cut or paste", async ({ page, context, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "A right click with the mouse.");
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL });
  const editor = await documentWith(page, "<p>Nur zum Lesen</p>", true);
  await expect(editor).toHaveText("Nur zum Lesen");
  const at = await wordAt(page, "Lesen");
  await page.mouse.dblclick(at.x, at.y);
  // The browser reports the word to the page a moment later: a right click
  // within that moment, as no hand does it, would put the caret there.
  const chosen = () =>
    editor.evaluate((el) => {
      const { from, to } = (el as unknown as { editor: { state: { selection: { from: number; to: number } } } }).editor.state.selection;
      return to - from;
    });
  await expect.poll(chosen).toBe("Lesen".length);
  await page.mouse.click(at.x, at.y, { button: "right" });
  const row = page.locator(".text-menu.context").getByRole("group", { name: "Zwischenablage" });
  await expect(row).toBeVisible();
  await expect(row.getByRole("menuitem", { name: "Ausschneiden", exact: true })).toHaveAttribute("aria-disabled", "true");
  await expect(row.getByRole("menuitem", { name: "Einfügen", exact: true })).toHaveAttribute("aria-disabled", "true");
  await row.getByRole("menuitem", { name: "Kopieren", exact: true }).click();
  await expect
    .poll(() => page.evaluate(async () => (await navigator.clipboard.readText()).trim()))
    .toBe("Lesen");
});

// The browser's spelling suggestions are only in its own menu (#1689).
test("a right click right after a double click on a busy page keeps the word selected", async ({ page, context, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "A right click with the mouse.");
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL });
  const editor = await documentWith(page, "<p>Nur zum Lesen</p>", true);
  await expect(editor).toHaveText("Nur zum Lesen");
  const { x, y } = await wordAt(page, "Lesen");
  await page.mouse.move(x, y);
  // The page is busy from the first press on, and all the clicks wait: they
  // are worked off in one go, before the browser reports the new selection.
  await page.evaluate(() =>
    document.addEventListener(
      "pointerdown",
      () => {
        const until = performance.now() + 500;
        while (performance.now() < until);
      },
      { capture: true, once: true },
    ),
  );
  const mouse = await context.newCDPSession(page);
  const press = (button: "left" | "right", clickCount: number) =>
    (["mousePressed", "mouseReleased"] as const).map((type) => mouse.send("Input.dispatchMouseEvent", { type, x, y, button, clickCount }));
  await Promise.all([...press("left", 1), ...press("left", 2), ...press("right", 1)]);
  const copy = page.locator(".text-menu.context").getByRole("menuitem", { name: "Kopieren", exact: true });
  await expect(copy).toBeVisible();
  // The menu for the selection does not take its place either (40 ms later).
  await page.waitForTimeout(200);
  await expect(copy).not.toHaveAttribute("aria-disabled", "true");
  await copy.click();
  await expect.poll(() => page.evaluate(async () => (await navigator.clipboard.readText()).trim())).toBe("Lesen");
});

test("right click twice on the same spot: the browser's menu", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A right click with the mouse.");
  await documentWith(page, "<p>Ein Wrot mit Fehler</p>");
  // Bubbles to the window last: who prevented the browser's menu.
  await page.evaluate(() => {
    const seen: boolean[] = [];
    (window as unknown as { seen: boolean[] }).seen = seen;
    window.addEventListener("contextmenu", (e) => seen.push(e.defaultPrevented));
  });
  const seen = () => page.evaluate(() => (window as unknown as { seen: boolean[] }).seen);
  const menu = page.locator(".text-menu.context");
  const word = await wordAt(page, "Wrot");
  await page.mouse.click(word.x, word.y, { button: "right" });
  await expect(menu).toBeVisible();
  await expect(menu.getByText("Rechtschreibvorschläge: noch einmal rechtsklicken")).toBeVisible();
  await page.mouse.click(word.x + 3, word.y + 1, { button: "right" });
  await expect(menu).toHaveCount(0);
  await expect.poll(seen).toEqual([true, false]);
  // Then the text menu again; elsewhere it moves there.
  await page.mouse.click(word.x, word.y, { button: "right" });
  await expect(menu).toBeVisible();
  const other = await wordAt(page, "Fehler");
  await page.mouse.click(other.x, other.y, { button: "right" });
  await expect(menu).toBeVisible();
  await expect.poll(seen).toEqual([true, false, true, true]);
});

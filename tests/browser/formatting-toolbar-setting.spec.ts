import { test, expect, type Page, type Locator } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function selectWord(page: Page, paragraph: Locator, word: string) {
  const at = await paragraph.evaluate((p, word) => {
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const i = node.textContent!.indexOf(word);
      if (i < 0) continue;
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + word.length);
      const r = range.getBoundingClientRect();
      return { left: r.left + 1, right: r.right - 1, y: r.top + r.height / 2 };
    }
    throw new Error(`no ${word}`);
  }, word);
  // Repeated double-clicks at the same position become a paragraph
  // selection in ProseMirror. Drag across the exact word instead.
  await page.mouse.move(at.left, at.y);
  await page.mouse.down();
  await page.mouse.move(at.right, at.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => document.getSelection()?.toString())).toBe(word);
}

async function setup(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const host = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${Date.now()}`, kind: "document" });
  const { htmlState } = await import("../../modules/document-model/document-server");
  const html = "<p>Erster Absatz mit Wort darin.</p><p>Zweiter Absatz zum Umwandeln.</p>";
  const generation = (await (await page.request.get(`/api/pages/${host.id}`)).json()).generation;
  await command({ action: "document.sync", pageId: host.id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  return { command, host };
}

// #235: "Formatierungsleiste: Ausblenden" – no fixed toolbar on pages and
// records; the text menu over a selection carries the whole set.
test("hiding the formatting toolbar: no toolbar, the text menu offers every format", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "selecting with a mouse; on a phone the keyboard row stays");
  const { command, host } = await setup(page, "Leiste ausblenden");
  try {
    // Explicitly pin first so the setting is exercised with either default.
    await command({ action: "profile.formattingToolbar", formattingToolbar: "show" });
    await page.goto(`/#settings/appearance/formatting-toolbar`);
    const row = page.getByRole("radiogroup", { name: "Formatierungsleiste" });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row.getByRole("radio", { name: "Anzeigen" })).toBeChecked();
    await row.getByText("Ausblenden").click();
    await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).formattingToolbar).toBe("hide");

    await page.goto(`/#page=${host.id}`);
    const editor = page.getByLabel("Dokumentinhalt", { exact: true });
    await expect(editor).toBeVisible({ timeout: 30_000 });
    const first = editor.locator("p", { hasText: "Erster" });
    const second = editor.locator("p", { hasText: "Zweiter" });
    await expect(first).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("toolbar", { name: "Textformatierung" })).toHaveCount(0);

    // Selecting with the mouse: the full menu, Notion's compact panel below the end of the selection.
    await selectWord(page, first, "Wort");
    const menu = page.locator(".text-menu.selection");
    await expect(menu).toBeVisible();
    const format = menu;
    await expect(format.getByRole("button", { name: "Umwandeln in: Text" })).toBeVisible();
    for (const name of ["Fett", "Kursiv", "Unterstrichen", "Durchgestrichen", "Code", "Text- und Hintergrundfarbe", "Link", "Inline-Formel", "Formatierung entfernen", "Weitere Formatierungen"])
      await expect(format.getByLabel(name, { exact: true }), name).toHaveCount(1);
    // Comment, the reaction and suggesting form the last row; footnote, copy and highlight sit in "Weitere Formatierungen".
    await expect(menu.getByRole("menuitem", { name: "Kommentieren" })).toBeVisible();
    for (const name of ["Fußnote", "Kopieren", "Markieren"]) await expect(menu.getByRole("menuitem", { name })).toHaveCount(0);
    const box = (await menu.boundingBox())!;
    const selected = (await first.boundingBox())!;
    expect(box.width, "a narrow panel").toBeLessThanOrEqual(240);
    expect(box.height, "several rows").toBeGreaterThanOrEqual(120);
    expect(box.y, "below the selection").toBeGreaterThanOrEqual(selected.y + selected.height - 2);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);

    // Underline, then a colour from the menu's colour list.
    await format.getByLabel("Unterstrichen", { exact: true }).click();
    await expect(first.locator("u")).toHaveText("Wort");
    await format.getByLabel("Text- und Hintergrundfarbe", { exact: true }).click();
    await page.getByRole("menuitem", { name: "Textfarbe Rot" }).click();
    await expect(first.locator("span[style*='color']")).toHaveText("Wort");
    // The colour action can leave the word selected. Collapse it first so
    // dragging selects text instead of starting a drag of the marked word.
    await first.click({ position: { x: 10, y: 8 } });
    await expect.poll(() => page.evaluate(() => document.getSelection()?.isCollapsed)).toBe(true);
    await selectWord(page, first, "Wort");
    await expect(menu).toBeVisible();
    await format.getByLabel("Formatierung entfernen", { exact: true }).click();
    await expect(first.locator("u")).toHaveCount(0);
    await expect(first.locator("span[style*='color']")).toHaveCount(0);

    // "Turn into": the second paragraph becomes a heading.
    await selectWord(page, second, "Umwandeln");
    await expect(menu).toBeVisible();
    await menu.getByRole("button", { name: "Umwandeln in: Text" }).click();
    await page.getByRole("menuitemradio", { name: "Überschrift 2", exact: true }).click();
    await expect(editor.locator("h2")).toHaveText("Zweiter Absatz zum Umwandeln.");

    // A selection made with Shift + arrows shows it too.
    await editor.locator("h2").click();
    await page.keyboard.press("End");
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("button", { name: "Umwandeln in: Überschrift 2" })).toBeVisible();

    // Shown again: the toolbar is back; what only the menu had is in it.
    await command({ action: "profile.formattingToolbar", formattingToolbar: "show" });
    await page.reload();
    await expect(page.getByRole("toolbar", { name: "Textformatierung" })).toBeVisible({ timeout: 30_000 });
    await selectWord(page, first, "Wort");
    await expect(menu).toBeVisible();
    await expect(format.getByLabel("Unterstrichen", { exact: true })).toHaveCount(1);
    await expect(format.getByLabel("Weitere Formatierungen", { exact: true })).toHaveCount(0);
  } finally {
    await command({ action: "profile.formattingToolbar", formattingToolbar: "hide" });
  }
});

// On a phone the row docked on the keyboard stays even when hidden.
test("hidden, a phone keeps the formatting row on the keyboard", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "phone only");
  const { command, host } = await setup(page, "Leiste Handy");
  try {
    await command({ action: "profile.formattingToolbar", formattingToolbar: "hide" });
    await page.goto(`/#page=${host.id}`);
    const editor = page.getByLabel("Dokumentinhalt", { exact: true });
    await expect(editor).toBeVisible({ timeout: 30_000 });
    // While one writes; reading, it is out of the way.
    await expect(page.getByRole("toolbar", { name: "Textformatierung" })).toHaveCount(0);
    await editor.tap();
    await expect(page.getByRole("toolbar", { name: "Textformatierung" })).toHaveCount(1);
  } finally {
    await command({ action: "profile.formattingToolbar", formattingToolbar: "hide" });
  }
});

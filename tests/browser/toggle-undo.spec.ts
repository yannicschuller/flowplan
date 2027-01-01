import { test, expect, type Page } from "@playwright/test";

// ⌘Z / Ctrl+Z with the caret in a toggle's title is the document's undo.
// WebKit's own reached into the text around the title and cut it down to
// its first letters, and that was saved.
async function fixture(page: Page, title: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const host = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title });
  const read = async () => (await page.request.get(`/api/pages/${host.id}`)).json();
  const { htmlState } = await import("../../lib/document-server");
  await command({
    action: "document.sync",
    pageId: host.id,
    generation: (await read()).generation,
    update: Buffer.from(
      htmlState("<p>Intro</p><details><summary>Mehr</summary><div><p>Geheim</p><p>Zweite Zeile</p></div></details><p>Ende</p>"),
    ).toString("base64"),
  });
  return { host, command, read };
}

// Read in the page: the locator's allTextContents() crashes the tab of
// Playwright's Firefox here, on an untouched page too.
const paragraphs = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.ProseMirror[aria-label="Dokumentinhalt"] p')].map((p) => p.textContent));

test("undo in a toggle's title takes back the title, not the text around it", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Keys of a computer.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await fixture(page, `Toggle zurück ${Date.now()}`);
  await page.goto(`/#page=${f.host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const title = editor.locator("details .toggle-title");
  await expect(title).toHaveText("Mehr", { timeout: 30_000 });

  // Typed in the document first: the browser has something of its own to undo.
  await editor.getByText("Ende", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" gut, alles gut", { delay: 20 });
  await editor.getByText("Geheim", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" und lang", { delay: 20 });
  const texts = () => paragraphs(page);
  const typed = ["Intro", "Geheim und lang", "Zweite Zeile", "Ende gut, alles gut"];
  await expect.poll(texts).toEqual(typed);
  // A step of its own in the history.
  await page.waitForTimeout(800);

  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Infos", { delay: 20 });
  await expect(title).toHaveText("Mehr Infos");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(title).toHaveText("Mehr");
  expect(await texts()).toEqual(typed);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(title).toHaveText("Mehr Infos");
  expect(await texts()).toEqual(typed);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(title).toHaveText("Mehr");

  // Further back: whole steps of the document, never single letters left.
  await page.keyboard.press("ControlOrMeta+z");
  await page.waitForTimeout(500);
  for (const [i, text] of (await texts()).entries()) expect([typed[i], ["Intro", "Geheim", "Zweite Zeile", "Ende"][i]]).toContain(text);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(texts).toEqual(typed);
  await editor.getByText("Intro", { exact: true }).click();
  await expect.poll(async () => (await f.read()).html as string, { timeout: 20_000 }).toMatch(/<summary>Mehr<\/summary><div><p[^>]*>Geheim und lang<\/p><p[^>]*>Zweite Zeile<\/p><\/div>[\s\S]*Ende gut, alles gut/);
  expect(errors).toEqual([]);
});

// "Bearbeiten → Widerrufen / Wiederholen": the browser's own commands, no
// keys. Chromium has a redo only for what it undid itself; with the undo
// taken over by the editor there was none, and the menu did nothing.
test("the menu's undo and redo work in the text and in a toggle's title", async ({ page }, info) => {
  test.skip(info.project.name === "mobile" || info.project.use.browserName !== "chromium", "The Edit menu of Chromium and the desktop app.");
  test.setTimeout(120_000);
  const f = await fixture(page, `Menü zurück ${Date.now()}`);
  await page.goto(`/#page=${f.host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const title = editor.locator("details .toggle-title");
  await expect(title).toHaveText("Mehr", { timeout: 30_000 });
  const session = await page.context().newCDPSession(page);
  const menu = async (command: "undo" | "redo") => {
    await session.send("Input.dispatchKeyEvent", { type: "keyDown", key: "F13", commands: [command] });
    await session.send("Input.dispatchKeyEvent", { type: "keyUp", key: "F13" });
  };
  const texts = () => paragraphs(page);

  await editor.getByText("Ende", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" gut", { delay: 20 });
  await page.waitForTimeout(800);
  await page.keyboard.type(", alles gut", { delay: 20 });
  const at = (end: string) => ["Intro", "Geheim", "Zweite Zeile", end];
  await expect.poll(texts).toEqual(at("Ende gut, alles gut"));
  await menu("undo");
  await expect.poll(texts).toEqual(at("Ende gut"));
  await menu("undo");
  await expect.poll(texts).toEqual(at("Ende"));
  await menu("redo");
  await expect.poll(texts).toEqual(at("Ende gut"));
  await menu("redo");
  await expect.poll(texts).toEqual(at("Ende gut, alles gut"));
  // The caret is still where one writes.
  await page.keyboard.type("!");
  await expect.poll(texts).toEqual(at("Ende gut, alles gut!"));
  await page.waitForTimeout(800);

  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Infos", { delay: 20 });
  await menu("undo");
  await expect(title).toHaveText("Mehr");
  await menu("redo");
  await expect(title).toHaveText("Mehr Infos");
  expect(await texts()).toEqual(at("Ende gut, alles gut!"));

  // Undone with the keyboard, redone from the menu (#1987): the menu has its
  // step once the keys rest.
  const canRedo = () => page.evaluate(() => document.queryCommandEnabled("redo"));
  await page.waitForTimeout(800);
  await page.keyboard.type(" hier", { delay: 20 });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(title).toHaveText("Mehr Infos");
  await expect.poll(canRedo).toBe(true);
  await menu("redo");
  await expect(title).toHaveText("Mehr Infos hier");
  await editor.getByText("Ende gut, alles gut!", { exact: true }).click();
  await page.keyboard.press("End");
  await page.waitForTimeout(800);
  await page.keyboard.type(" Punkt", { delay: 20 });
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(texts).toEqual(at("Ende gut, alles gut!"));
  await expect.poll(canRedo).toBe(true);
  await menu("redo");
  await expect.poll(texts).toEqual(at("Ende gut, alles gut! Punkt"));
  await page.keyboard.type(".");
  await expect.poll(texts).toEqual(at("Ende gut, alles gut! Punkt."));
});

// iOS and Android: ↵ of the on-screen keyboard need not come as a key.
test("Enter of an on-screen keyboard leaves the title for the content", async ({ page }, info) => {
  test.skip(info.project.use.browserName !== "chromium", "Needs the DevTools protocol.");
  test.setTimeout(90_000);
  const f = await fixture(page, `Titel Enter ${Date.now()}`);
  await page.goto(`/#page=${f.host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const title = editor.locator("details .toggle-title");
  await expect(title).toHaveText("Mehr", { timeout: 30_000 });
  await title.click();
  await page.keyboard.press("End");
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Unidentified", windowsVirtualKeyCode: 229, commands: ["insertParagraph"] });
  await session.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Unidentified", windowsVirtualKeyCode: 229 });
  await page.keyboard.type("Ganz ");
  await expect(editor.locator("details p").first()).toHaveText("Ganz Geheim");
  await expect(title).toHaveText("Mehr");
  await expect.poll(async () => (await f.read()).html as string, { timeout: 20_000 }).toMatch(/<summary>Mehr<\/summary><div><p[^>]*>Ganz Geheim/);
});

test("the toolbar's undo leaves the caret in the title", async ({ page }) => {
  test.setTimeout(90_000);
  const f = await fixture(page, `Titel Leiste ${Date.now()}`);
  await page.goto(`/#page=${f.host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const title = editor.locator("details .toggle-title");
  await expect(title).toHaveText("Mehr", { timeout: 30_000 });
  await page.waitForTimeout(800);
  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" ab", { delay: 20 });
  await page.getByRole("toolbar", { name: "Textformatierung" }).getByRole("button", { name: "Rückgängig" }).click();
  await expect(title).toHaveText("Mehr");
  await page.keyboard.type(" neu");
  await expect(title).toHaveText("Mehr neu");
  expect(await paragraphs(page)).toEqual(["Intro", "Geheim", "Zweite Zeile", "Ende"]);
});

// Android's keyboards keep the last word open (underlined) while one stops.
test("a word still being composed in a title is saved, and Enter then leads into the content", async ({ page }, info) => {
  test.skip(info.project.use.browserName !== "chromium", "Needs the DevTools protocol.");
  test.setTimeout(90_000);
  const f = await fixture(page, `Titel Wort ${Date.now()}`);
  await page.goto(`/#page=${f.host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const title = editor.locator("details .toggle-title");
  await expect(title).toHaveText("Mehr", { timeout: 30_000 });
  await title.click();
  await page.keyboard.press("End");
  const session = await page.context().newCDPSession(page);
  const compose = (text: string) => session.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
  await page.keyboard.type(" ");
  await compose("Wo");
  await compose("Wort");
  await expect(title).toHaveText("Mehr Wort");
  await expect.poll(async () => (await f.read()).html as string, { timeout: 20_000 }).toContain("<summary>Mehr Wort</summary>");
  // Going on with the same word: it was not broken off.
  await compose("Worte");
  await expect(title).toHaveText("Mehr Worte");
  await session.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Unidentified", windowsVirtualKeyCode: 229, commands: ["insertLineBreak"] });
  await session.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Unidentified", windowsVirtualKeyCode: 229 });
  await page.keyboard.type("Ganz ");
  await expect(editor.locator("details p").first()).toHaveText("Ganz Geheim");
  await expect(title).toHaveText("Mehr Worte");
  await expect.poll(async () => (await f.read()).html as string, { timeout: 20_000 }).toMatch(/<summary>Mehr Worte<\/summary><div><p[^>]*>Ganz Geheim/);
});

// On a phone "Wiederholen" is only in the toolbar's "Mehr", which takes the focus.
test("redo from the toolbar's menu goes on in the title", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The bar of a phone.");
  test.setTimeout(90_000);
  const f = await fixture(page, `Titel Mehr ${Date.now()}`);
  await page.goto(`/#page=${f.host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const title = editor.locator("details .toggle-title");
  await expect(title).toHaveText("Mehr", { timeout: 30_000 });
  await page.waitForTimeout(800);
  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" ab", { delay: 20 });
  const bar = page.getByRole("toolbar", { name: "Textformatierung" });
  await bar.getByRole("button", { name: "Rückgängig" }).click();
  await expect(title).toHaveText("Mehr");
  await bar.getByRole("button", { name: "Mehr Formatierung" }).click();
  await page.getByRole("menuitem", { name: "Wiederholen" }).click();
  await expect(title).toHaveText("Mehr ab");
  await expect(title).toBeFocused();
  await page.keyboard.type("c");
  await expect(title).toHaveText("Mehr abc");
  expect(await paragraphs(page)).toEqual(["Intro", "Geheim", "Zweite Zeile", "Ende"]);
});

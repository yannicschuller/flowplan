import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";

// The editor's small popovers and bars: "/callout" as a plain box whose emoji
// opens the symbol picker, the link popover under the selection, "@" at the
// caret, the code block's hover bar, the slash hint and the table's switches.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function newPage(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = z
    .object({ workspace: z.object({ id: z.string() }), spaces: z.array(z.object({ id: z.string() })) })
    .parse(await (await page.request.get("/api/bootstrap")).json());
  const created = z
    .object({ id: z.string() })
    .parse(
      await (
        await page.request.post("/api/command", {
          headers: { origin },
          data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${Date.now()}`, kind: "document" },
        })
      ).json(),
    );
  await page.goto(`/#page=${created.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  return { id: created.id, editor };
}

const storedHtml = async (page: Page, id: string) => z.object({ html: z.string() }).parse(await (await page.request.get(`/api/pages/${id}`)).json()).html;

test("callout is a plain box; its emoji opens the symbol picker", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  const { id, editor } = await newPage(page, "Kasten");
  await page.keyboard.type("/callout");
  await page.keyboard.press("Enter");
  const callout = editor.locator("aside[data-callout]");
  await expect(callout).toHaveAttribute("data-callout-icon", "💡");
  // No title line of a kind.
  expect(await callout.evaluate((el) => getComputedStyle(el, "::before").content)).toBe("none");
  await page.keyboard.type("Wichtig");
  const box = await callout.boundingBox();
  if (!box) throw new Error("callout has no box");
  await page.mouse.click(box.x + 22, box.y + 26);
  const dialog = page.getByRole("dialog", { name: "Symbol des Hinweises" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Symbol entfernen" }).click();
  await expect(callout).not.toHaveAttribute("data-callout-icon", /./);
  await expect.poll(() => storedHtml(page, id), { timeout: 15_000 }).toContain("Wichtig");
});

test("link popover sits under the selection and links a URL", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Phones get a sheet.");
  const { id, editor } = await newPage(page, "Link");
  await page.keyboard.type("Flowplan Seite");
  await page.keyboard.down("Shift");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.up("Shift");
  await page.getByRole("button", { name: "Link", exact: true }).click();
  const field = page.getByRole("combobox", { name: "Link einfügen oder Seiten suchen" });
  await expect(field).toBeFocused();
  const popover = page.getByRole("dialog", { name: "Link einfügen" });
  const popBox = await popover.boundingBox();
  const text = await editor.locator("p").first().boundingBox();
  if (!popBox || !text) throw new Error("no boxes");
  // Under the line, not a centred dialog.
  expect(popBox.y).toBeGreaterThan(text.y);
  expect(popBox.width).toBeLessThan(500);
  // Not a link: a message, and the popover stays.
  await field.fill("kein link");
  await page.keyboard.press("Enter");
  await expect(popover.getByText("Bitte eine gültige URL eingeben oder eine Seite wählen.")).toBeVisible();
  await field.fill("https://example.org/x");
  await page.keyboard.press("Enter");
  await expect(popover).toBeHidden();
  await expect(editor.locator('a[href="https://example.org/x"]')).toHaveText("Seite");
  await expect.poll(() => storedHtml(page, id), { timeout: 15_000 }).toContain('href="https://example.org/x"');
  // Escape closes the popover and leaves the link as it is.
  await editor.locator("a").click();
  await page.keyboard.press("End");
  await page.keyboard.down("Shift");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.up("Shift");
  await page.getByRole("button", { name: "Link", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Link bearbeiten" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Link bearbeiten" })).toBeHidden();
  await expect(editor.locator('a[href="https://example.org/x"]')).toHaveCount(1);
});

test("@ opens a popover at the caret with dates and New page", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Phones get a sheet.");
  const { editor } = await newPage(page, "Erwähnen");
  await page.keyboard.type("Termin @");
  const field = page.getByPlaceholder("Seite, Person oder Datum …");
  await expect(field).toBeFocused();
  const list = page.getByRole("listbox", { name: "Seite, Eintrag oder Person erwähnen" });
  await expect(list.getByRole("group", { name: "Datum einfügen" })).toBeVisible();
  await expect(list.getByText("Neue Seite")).toBeVisible();
  // Backspace on the empty field closes it.
  await page.keyboard.press("Backspace");
  await expect(field).toBeHidden();
  await expect(editor).toBeFocused();
  await page.keyboard.type("@");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(field).toBeHidden();
  await expect(editor).toBeFocused();
});

test("code block shows its bar on hover, copies and wraps", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Hover is a desktop thing; touch shows the bar always.");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { editor } = await newPage(page, "Code");
  await page.keyboard.type("```");
  await page.keyboard.press("Space");
  await page.keyboard.type("const a = 1;");
  const block = editor.locator(".code-block-view").first();
  const copy = block.getByRole("button", { name: "Kopieren" });
  // Away from the block the bar is not shown.
  await page.mouse.move(2, 2);
  await page.keyboard.press("Escape");
  await editor.evaluate((el) => (el as HTMLElement).blur());
  await expect.poll(() => copy.evaluate((el) => getComputedStyle(el.closest(".code-block-toolbar") ?? el).opacity)).toBe("0");
  await block.hover();
  await expect.poll(() => copy.evaluate((el) => getComputedStyle(el.closest(".code-block-toolbar") ?? el).opacity)).toBe("1");
  await copy.click();
  await expect(block.getByRole("button", { name: "Kopiert" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("const a = 1;");
  await block.getByRole("button", { name: "Zeilenumbruch" }).click();
  await expect(block.getByRole("button", { name: "Zeilenumbruch" })).toHaveAttribute("aria-pressed", "true");
  await expect(block.locator("[data-code-wrap]")).toHaveAttribute("data-code-wrap", "true");
});

test("slash hint shows after a typed slash and goes with the first letter", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  const { editor } = await newPage(page, "Hinweis");
  await page.keyboard.type("/");
  // In the line, right after the "/".
  await expect(editor.locator("p .slash-hint")).toHaveText("Tippen zum Suchen …");
  await page.keyboard.type("t");
  await expect(editor.locator(".slash-hint")).toHaveCount(0);
  await page.keyboard.press("Escape");
});

test("table block menu switches the header row", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  const { editor } = await newPage(page, "Tabelle");
  await page.keyboard.type("/Tabelle");
  await page.keyboard.press("Enter");
  const table = editor.locator("table").first();
  await expect(table).toBeVisible();
  // A new table starts plain.
  await expect(table.locator("th")).toHaveCount(0);
  await table.locator("td").first().hover();
  await page.getByRole("button", { name: /^Blockaktionen: Tabelle/ }).first().click();
  const menu = page.getByRole("menu");
  await menu.getByRole("menuitemcheckbox", { name: "Kopfzeile" }).click();
  await expect(table.locator("th")).not.toHaveCount(0);
  await expect(menu.getByRole("menuitemcheckbox", { name: "Kopfzeile" })).toHaveAttribute("aria-checked", "true");
  await expect(menu.getByRole("menuitem", { name: "In Datenbank umwandeln" })).toBeVisible();
  await page.keyboard.press("Escape");
});

test("Enter that ends an IME composition stays in the link fields", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Phones get a sheet.");
  const { editor } = await newPage(page, "Link IME");
  await page.keyboard.type("Flowplan Seite");
  await page.keyboard.down("Shift");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.up("Shift");
  await page.getByRole("button", { name: "Link", exact: true }).click();
  const popover = page.getByRole("dialog", { name: "Link einfügen" });
  const field = popover.getByRole("combobox", { name: "Link einfügen oder Seiten suchen" });
  await field.fill("https://example.org/ime");
  // The Enter that confirms a composition (isComposing) is the IME's.
  const composingEnter = (el: HTMLElement | SVGElement) =>
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", isComposing: true, bubbles: true, cancelable: true }));
  await field.evaluate(composingEnter);
  await expect(popover).toBeVisible();
  const title = popover.getByRole("textbox", { name: "Linktext" });
  await title.evaluate(composingEnter);
  await expect(popover).toBeVisible();
  await expect(editor.locator("a")).toHaveCount(0);
  // Safari can clear isComposing before dispatching the IME keydown.
  for (const input of [field, title]) {
    await input.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true })));
    await expect(popover).toBeVisible();
  }
  // A plain Enter links.
  await field.press("Enter");
  await expect(popover).toBeHidden();
  await expect(editor.locator('a[href="https://example.org/ime"]')).toHaveCount(1);
});

test("in a short window the link popover and the @ picker keep their last rows on screen", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Phones get a sheet.");
  await page.setViewportSize({ width: 1280, height: 600 });
  const { editor } = await newPage(page, "Kurz");
  // Enough recent pages to fill the link popover's list.
  const boot = z.object({ workspace: z.object({ id: z.string() }), spaces: z.array(z.object({ id: z.string() })) }).parse(await (await page.request.get("/api/bootstrap")).json());
  for (let i = 0; i < 8; i++)
    await page.request.post("/api/command", { headers: { origin }, data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Füllseite ${i}`, kind: "document" } });
  // The caret about in the middle of the window.
  for (let i = 0; i < 30; i++) {
    const box = await editor.locator("p").last().boundingBox();
    if (box && box.y > 260) break;
    await page.keyboard.press("Enter");
  }
  const inWindow = async (name: string) => {
    const box = await page.getByRole("dialog", { name }).boundingBox();
    if (!box) throw new Error(`no ${name}`);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(600);
  };
  await page.keyboard.type("Seite");
  await page.keyboard.down("Shift");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.up("Shift");
  await page.getByRole("button", { name: "Link", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Link einfügen" }).getByRole("option")).not.toHaveCount(0);
  await inWindow("Link einfügen");
  await page.keyboard.press("Escape");
  await page.keyboard.press("End");
  await page.keyboard.type(" @");
  await expect(page.getByPlaceholder("Seite, Person oder Datum …")).toBeFocused();
  await expect(page.getByRole("dialog", { name: "Seite, Eintrag oder Person erwähnen" }).getByText("Neue Seite")).toBeAttached();
  await inWindow("Seite, Eintrag oder Person erwähnen");
  await page.keyboard.press("Escape");
});

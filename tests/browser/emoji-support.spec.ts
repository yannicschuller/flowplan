import { test, expect, type Page } from "@playwright/test";

// Only emojis the device can draw are offered (#786, modules/ui/emoji-support.ts):
// the canvas is stubbed as a device whose font stops at Emoji 16.0 (as
// iOS 18) – the Emoji 17.0 "verzerrtes Gesicht" 🫪 draws as a box in the
// fill colour, every other text as one colour glyph. Then 🫪 is neither in
// the page icon picker nor in the suggestions after ":", while 🫩 (16.0)
// is. With a font that knows everything both are offered.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function stubFont(page: Page, missing: string[]) {
  await page.addInitScript((missing: string[]) => {
    const proto = CanvasRenderingContext2D.prototype;
    const fillRect = proto.fillRect;
    const measureText = proto.measureText;
    proto.measureText = function (text) {
      const metrics = measureText.call(this, text);
      Object.defineProperty(metrics, "width", { value: 16 });
      return metrics;
    };
    proto.fillText = function (text: string, x: number, y: number) {
      if (missing.includes(text)) {
        // A missing glyph: a box in the fill colour.
        fillRect.call(this, x + 2, y + 2, 8, 8);
        return;
      }
      // A colour glyph: the same whatever the fill colour.
      const fill = this.fillStyle;
      this.fillStyle = "#fc0";
      fillRect.call(this, x, y, 12, 12);
      this.fillStyle = fill;
    };
  }, missing);
}

async function newDocument(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Emoji-Schrift ${Date.now()}`, kind: "document" },
  });
  expect(created.ok(), await created.text()).toBe(true);
  await page.goto(`/#page=${(await created.json()).id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible();
  return editor;
}

async function offered(page: Page) {
  await page.locator(".split-primary .document-header .large-page-icon").click();
  const dialog = page.getByRole("dialog", { name: "Seitensymbol" });
  const search = dialog.getByRole("searchbox", { name: "Emoji suchen" });
  await expect(dialog.getByRole("status")).toContainText("Emojis gefunden", { timeout: 15000 });
  const has = async (emoji: string) => {
    await search.fill(emoji);
    // One emoji searched by itself: one hit or none.
    await expect(dialog.getByRole("status")).toHaveText(/^[01] Emojis gefunden$/);
    return dialog.locator(".emoji-grid button", { hasText: emoji }).count();
  };
  const result = { distorted: await has("🫪"), bags: await has("🫩"), cracking: await has("🫫") };
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  return result;
}

// The emojis suggested after ":" for `query` (the data is loaded already).
async function suggests(page: Page, query: string) {
  await page.getByLabel("Dokumentinhalt", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(` :${query}`);
  await page.waitForTimeout(400);
  const row = page.getByRole("listbox", { name: "Emoji-Vorschläge" });
  const texts = (await row.count()) ? await row.getByRole("option").allTextContents() : [];
  await page.keyboard.press("Escape");
  return texts.join("");
}

test("a device whose font stops at Emoji 16.0 is not offered the newer emojis, in the picker and after “:”", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // The probes of Emoji 18.0 and 17.0 (modules/ui/emoji-support.ts) and 🫪 itself.
  await stubFont(page, ["🫫", "🫪"]);
  const editor = await newDocument(page);
  const shown = await offered(page);
  expect(shown).toMatchObject({ distorted: 0, bags: 1, cracking: 0 });
  // "Gesicht mit Augenringen" (16.0) is suggested, "verzerrtes Gesicht"
  // (17.0) is not, and its shortcode with a closing colon stays text.
  await editor.click();
  await page.keyboard.type(" :augenringe");
  const row = page.getByRole("listbox", { name: "Emoji-Vorschläge" });
  await expect(row).toBeVisible({ timeout: 15000 });
  await expect(row.getByRole("option").first()).toHaveText("🫩");
  await page.keyboard.press("Escape");
  expect(await suggests(page, "verzerrt")).not.toContain("🫪");
  await editor.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" :verzerrtes_gesicht:");
  await expect(editor.locator("p").first()).toContainText(":verzerrtes_gesicht:");
  await expect(editor).not.toContainText("🫪");
  expect(errors).toEqual([]);
});

test("a font that knows every emoji is offered all of them", async ({ page }) => {
  await stubFont(page, []);
  const editor = await newDocument(page);
  const shown = await offered(page);
  expect(shown).toMatchObject({ distorted: 1, bags: 1, cracking: 1 });
  await editor.click();
  await page.keyboard.type(" :verzerrt");
  const row = page.getByRole("listbox", { name: "Emoji-Vorschläge" });
  await expect(row).toBeVisible({ timeout: 15000 });
  await expect(row.getByRole("option", { name: /🫪/ })).toBeVisible();
});

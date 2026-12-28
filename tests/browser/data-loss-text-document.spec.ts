import { expect, test, type Page } from "@playwright/test";
import { dataLossTests, questions, saves, withEditor } from "./data-loss";
import { officeEditor } from "./data-loss-office";

// What waits is sent again after 10 to 30 s, and a test waits for that more than once.
test.describe.configure({ timeout: 180_000 });

// The editor for Word files (modules/office/ui/document-editor.tsx). The
// shared table of disturbances: ./data-loss.ts.
const pages = (page: Page) => page.locator(".office-doc-view[data-shown]");
async function write(page: Page, text: string) {
  await pages(page).locator(".superdoc-line").first().click();
  await page.keyboard.type(text);
}

const textDocument = officeEditor("document", {
  ready: (page) => expect(pages(page).locator(".superdoc-line").first()).toBeVisible({ timeout: 45_000 }),
  type: write,
  shows: (page, text) => expect(pages(page)).toContainText(text, { timeout: 20_000 }),
  together: async (page, other) => {
    // The same line, letter by letter: every letter of both.
    await Promise.all([write(page, "qqqqqqqq"), write(other, "zzzzzzzz")]);
    await expect(async () => {
      const [mine, theirs] = await Promise.all([page, other].map(async (tab) => (await pages(tab).locator(".superdoc-line").first().innerText()).replace(/[^qz]/g, "")));
      expect([...mine].sort().join("")).toBe("qqqqqqqqzzzzzzzz");
      expect(theirs).toBe(mine);
    }).toPass({ timeout: 30_000 });
  },
});

for (const [title, run] of dataLossTests("Text document", textDocument)) test(title, run);

test("Text document: two begin at the same moment, and the second leaves the editor at once", withEditor("desktop", textDocument, async ({ page, context, editor, server }) => {
  questions(page);
  const other = await server.context.newPage();
  await Promise.all([editor.open(page), editor.open(other)]);
  // The slower line: this window's document comes second.
  let release = () => {};
  const free = new Promise<void>((done) => (release = done));
  const line = await saves(context, editor, async (route) => {
    await free;
    await route.fallback();
  });
  await editor.type(page, "Zweitens", "open");
  await line.tried();
  await editor.type(other, "Erstens", "open");
  await editor.saved(other);
  // Another page of the app: the editor is gone, the app is not.
  await page.evaluate(() => (location.hash = "home"));
  await expect(pages(page)).toHaveCount(0, { timeout: 20_000 });
  release();
  await expect(pages(other)).toContainText("Zweitens", { timeout: 40_000 });
  await expect(pages(other)).toContainText("Erstens");
  // Nothing of it is left behind in the app.
  await expect(page.locator(".office-doc-print")).toHaveCount(0, { timeout: 20_000 });
  await editor.arrived("Zweitens", 40_000);
  await editor.arrived("Erstens", 20_000);
  await line.back();
}));

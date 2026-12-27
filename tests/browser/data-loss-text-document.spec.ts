import { expect, type Page } from "@playwright/test";
import { dataLossTests } from "./data-loss";
import { officeEditor } from "./data-loss-office";

// The editor for Word files (components/office/document-editor.tsx). The
// shared table of disturbances: ./data-loss.ts.
const pages = (page: Page) => page.locator(".office-doc-view[data-shown]");
async function write(page: Page, text: string) {
  await pages(page).locator(".superdoc-line").first().click();
  await page.keyboard.type(text);
}

dataLossTests(
  "Text document",
  officeEditor("document", {
    ready: (page) => expect(pages(page).locator(".superdoc-line").first()).toBeVisible({ timeout: 45_000 }),
    type: write,
    shows: (page, text) => expect(pages(page)).toContainText(text, { timeout: 20_000 }),
    together: async (page, other) => {
      // The same line, letter by letter: every letter of both.
      await Promise.all([write(page, "AAAAAAAA"), write(other, "BBBBBBBB")]);
      await expect(async () => {
        const [mine, theirs] = await Promise.all([page, other].map(async (tab) => (await pages(tab).locator(".superdoc-line").first().innerText()).replace(/[^AB]/g, "")));
        expect([...mine].sort().join("")).toBe("AAAAAAAABBBBBBBB");
        expect(theirs).toBe(mine);
      }).toPass({ timeout: 30_000 });
    },
  }),
);

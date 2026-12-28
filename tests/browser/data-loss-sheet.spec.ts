import { expect, type Page } from "@playwright/test";
import { dataLossTests, toldOverwritten } from "./data-loss";
import { officeEditor } from "./data-loss-office";

// The spreadsheet editor (components/office/sheet-editor.tsx): one cell. The
// shared table of disturbances: ./data-loss.ts.
const name = (page: Page) => page.getByRole("textbox", { name: "Zelle, zu der es geht" });
const content = (page: Page) => page.locator(".sheet-grid .ic-formula-bar-editor-wrapper textarea");
async function goTo(page: Page, cell: string) {
  await name(page).fill(cell);
  await name(page).press("Enter");
  await expect(name(page)).not.toBeFocused();
}
const reads = (page: Page, cell: string, text: string | RegExp) =>
  expect(async () => {
    await goTo(page, cell);
    await expect(content(page)).toHaveValue(text, { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });

dataLossTests(
  "Spreadsheet",
  officeEditor("sheet", {
    ready: (page) => expect(page.locator(".office-screen[data-shown] .sheet-grid canvas")).toBeVisible({ timeout: 30_000 }),
    type: async (page, text, typed) => {
      await goTo(page, "B2");
      await page.keyboard.type(text);
      if (typed === "done") await page.keyboard.press("Enter");
    },
    shows: (page, text) => reads(page, "B2", text),
    together: async (page, other) => {
      const write = async (tab: Page, cell: string, text: string) => {
        await goTo(tab, cell);
        await tab.keyboard.type(text);
        await tab.keyboard.press("Enter");
      };
      // Two cells: both.
      await Promise.all([write(page, "A1", "links"), write(other, "C1", "rechts")]);
      for (const tab of [page, other]) {
        await reads(tab, "A1", "links");
        await reads(tab, "C1", "rechts");
      }
      // The same cell at the same moment: the later one stays, for
      // everybody, and the one whose text went is told.
      await Promise.all([goTo(page, "A3"), goTo(other, "A3")]);
      await Promise.all([page.keyboard.type("Von der einen"), other.keyboard.type("Von der anderen")]);
      await Promise.all([page.keyboard.press("Enter"), other.keyboard.press("Enter")]);
      let stayed = "";
      await expect(async () => {
        const seen: string[] = [];
        for (const tab of [page, other]) {
          await goTo(tab, "A3");
          seen.push(await content(tab).inputValue());
        }
        expect(seen[0]).toMatch(/^Von der (einen|anderen)$/);
        expect(seen[1]).toBe(seen[0]);
        stayed = seen[0];
      }).toPass({ timeout: 20_000 });
      await toldOverwritten(stayed, [[page, "Von der einen"], [other, "Von der anderen"]]);
    },
  }),
);

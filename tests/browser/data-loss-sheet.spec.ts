import { expect, test, type Page } from "@playwright/test";
import { dataLossTests } from "./data-loss";
import { officeEditor } from "./data-loss-office";

// What waits is sent again after 10 to 30 s, and a test waits for that more than once.
test.describe.configure({ timeout: 180_000 });

// The spreadsheet editor (modules/office/ui/sheet-editor.tsx): one cell. The
// shared table of disturbances: ./data-loss.ts.
const name = (page: Page) => page.getByRole("textbox", { name: "Zelle, zu der es geht" });
const content = (page: Page) => page.locator(".office-sheet-grid .ic-formula-bar-editor-wrapper textarea");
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

const disturbances = dataLossTests(
  "Spreadsheet",
  officeEditor("sheet", {
    ready: (page) => expect(page.locator(".office-screen[data-shown] .office-sheet-grid canvas")).toBeVisible({ timeout: 30_000 }),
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
      // The same cell at the same moment – today's behaviour, an open
      // question: the later one stays, for everybody, and nobody is told.
      await Promise.all([write(page, "A3", "Von der einen"), write(other, "A3", "Von der anderen")]);
      await expect(async () => {
        const seen: string[] = [];
        for (const tab of [page, other]) {
          await goTo(tab, "A3");
          seen.push(await content(tab).inputValue());
        }
        expect(seen[0]).toMatch(/^Von der (einen|anderen)$/);
        expect(seen[1]).toBe(seen[0]);
      }).toPass({ timeout: 20_000 });
    },
  }),
);
for (const [title, run] of disturbances) test(title, run);

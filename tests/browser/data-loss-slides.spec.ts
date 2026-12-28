import { expect, test, type Page } from "@playwright/test";
import { dataLossTests } from "./data-loss";
import { officeEditor } from "./data-loss-office";

// What waits is sent again after 10 to 30 s, and a test waits for that more than once.
test.describe.configure({ timeout: 180_000 });

// The presentation editor (modules/office/ui/slides-editor.tsx): the title
// of a slide. The shared table of disturbances: ./data-loss.ts.
const room = (page: Page) => page.locator(".os-room");
const field = (page: Page) => page.getByRole("textbox", { name: "Text der Folie" });
async function write(page: Page, text: string, element = 0) {
  const into = room(page).locator(".os-el[data-el]").nth(element);
  // A selected element lies under its frame, which passes the click on.
  await into.click({ force: true });
  // An empty title opens with the first click, a written one with the second.
  if (!(await field(page).isVisible())) await into.click({ force: true });
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(text);
}

const disturbances = dataLossTests(
  "Presentation",
  officeEditor("slides", {
    ready: (page) => expect(room(page).locator(".os-slide")).toBeVisible({ timeout: 30_000 }),
    type: async (page, text, typed) => {
      await write(page, text);
      if (typed === "done") await page.keyboard.press("Escape");
    },
    shows: (page, text) => expect(room(page)).toContainText(text, { timeout: 20_000 }),
    together: async (page, other) => {
      // Title and subtitle: both.
      await Promise.all([write(page, "Titel von einer", 0), write(other, "Untertitel von anderer", 1)]);
      await Promise.all([page.keyboard.press("Escape"), other.keyboard.press("Escape")]);
      for (const tab of [page, other]) for (const text of ["Titel von einer", "Untertitel von anderer"]) await expect(room(tab)).toContainText(text, { timeout: 20_000 });
      // The same title at the same moment – today's behaviour, an open
      // question: one of them stays, for everybody, and nobody is told.
      await Promise.all([write(page, " AAAA", 0), write(other, " BBBB", 0)]);
      await Promise.all([page.keyboard.press("Escape"), other.keyboard.press("Escape")]);
      await expect(async () => {
        const [mine, theirs] = await Promise.all([page, other].map((tab) => room(tab).locator(".os-el[data-el]").first().innerText()));
        expect(mine).toMatch(/A{4}|B{4}/);
        expect(theirs).toBe(mine);
      }).toPass({ timeout: 20_000 });
    },
  }),
);
for (const [title, run] of disturbances) test(title, run);

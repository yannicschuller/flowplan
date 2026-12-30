import { expect, type Page } from "@playwright/test";
import { dataLossTests, toldOverwritten, withEditor } from "./data-loss";
import { officeEditor } from "./data-loss-office";

// The presentation editor (components/office/slides-editor.tsx): the title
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

const presentation = officeEditor("slides", {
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
    // The same title at the same moment: one of them stays, for everybody,
    // and the one whose text went is told.
    let stayed = "";
    await Promise.all([write(page, " AAAA", 0), write(other, " BBBB", 0)]);
    await Promise.all([page.keyboard.press("Escape"), other.keyboard.press("Escape")]);
    await expect(async () => {
      const [mine, theirs] = await Promise.all([page, other].map((tab) => room(tab).locator(".os-el[data-el]").first().innerText()));
      expect(mine).toMatch(/A{4}|B{4}/);
      expect(theirs).toBe(mine);
      stayed = mine;
    }).toPass({ timeout: 20_000 });
    await toldOverwritten(stayed, [[page, "AAAA"], [other, "BBBB"]]);
  },
});
dataLossTests("Presentation", presentation);

// Two windows save the same state at the same moment: the slower one is
// refused, but everything is in the file. It hears of that before or after
// its own refusal.
for (const heard of ["before", "after"])
  withEditor(`Presentation: another window saved the same just ${heard} this one was refused`, "desktop", presentation, async ({ page, editor }) => {
    let refused = false;
    await page.route(/\/api\/office\/files\/[^/]+\/save\?/, async (route) => {
      if (refused) return route.continue();
      refused = true;
      const conflict = { status: 409, json: { error: "Die Datei wurde inzwischen von jemand anderem geändert. Lade sie neu und versuche es noch einmal." } };
      if (heard === "before") {
        await route.fetch();
        await page.waitForTimeout(1500);
        return route.fulfill(conflict);
      }
      const { url, headers, body } = { url: route.request().url(), headers: await route.request().allHeaders(), body: route.request().postDataBuffer()! };
      await route.fulfill(conflict);
      await expect(page.locator(".office-note[role=alert]")).toContainText("von jemand anderem geändert");
      expect((await page.request.post(url, { headers, data: body })).ok()).toBe(true);
    });
    await editor.open(page);
    await editor.type(page, "Gleichzeitig", "done");
    await expect.poll(() => refused, { timeout: 20_000 }).toBe(true);
    await editor.saved(page);
    await expect(page.locator(".office-note[role=alert]")).toHaveCount(0);
    await page.waitForTimeout(1500);
    await editor.saved(page);
    await expect(page.locator(".office-note[role=alert]")).toHaveCount(0);
  });

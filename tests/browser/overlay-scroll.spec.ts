// #1189: floating menus and popovers move with the content while the page
// scrolls, in the same frame. The app scrolls inside .main-scroll; a popover
// in window coordinates moved back to its anchor from a scroll listener was
// drawn a frame or more after the content (it trailed behind), one placed
// only when it opened stayed where it was. Now each one follows the
// containers around its anchor with a scroll-driven animation
// (modules/ui/scroll-follow.ts). So every step is measured in the first frame after
// the scroll – this frame callback was asked for before the scroll, so it
// runs before anything the page's scripts schedule for it – and the popover
// keeps its distance to its anchor: the "/" menu, a database cell's option
// list (listPlacement, as the styled selects) and a task's state menu.
import { test, expect, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  // No opening animations: the boxes are measured as placed.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  return { boot, command };
}

type Gap = { scrolled: number; anchorTop: number; gap: number; overlayHeight: number };

// Scrolls .main-scroll by `by` and measures, in the first frame after it,
// the overlay's top against its anchor's top.
function scrollAndMeasure(page: Page, by: number, overlay: string, anchor: string): Promise<Gap> {
  return page.evaluate(
    ([by, overlay, anchor]) =>
      new Promise<Gap>((resolve) => {
        const main = document.querySelector<HTMLElement>(".main-scroll")!;
        const before = main.scrollTop;
        const find = (selector: string) => {
          const element = selector === "caret" ? getSelection()?.anchorNode?.parentElement?.closest("p") : document.querySelector(selector);
          if (!element) throw new Error(`Missing anchor ${selector}`);
          return element;
        };
        main.scrollBy(0, by);
        requestAnimationFrame(() => {
          const a = find(anchor).getBoundingClientRect(),
            o = find(overlay).getBoundingClientRect();
          resolve({ scrolled: main.scrollTop - before, anchorTop: a.top, gap: o.top - a.top, overlayHeight: o.height });
        });
      }),
    [by, overlay, anchor] as const,
  );
}

// A few steps down and back up; the gap stays what it was when it opened.
async function expectAttached(page: Page, overlay: string, anchor: string) {
  // The place it opened with (and no scroll pending).
  const start = await scrollAndMeasure(page, 0, overlay, anchor);
  expect(start.overlayHeight).toBeGreaterThan(20);
  for (const by of [80, 80, -200, 120]) {
    const step = await scrollAndMeasure(page, by, overlay, anchor);
    expect(Math.abs(step.scrolled), `scrolled by ${by}`).toBeGreaterThan(40);
    expect(Math.abs(step.gap - start.gap), `after scrolling ${by}: ${JSON.stringify(step)} vs ${JSON.stringify(start)}`).toBeLessThan(1.5);
  }
}

// A document long enough to scroll, with a task in the middle.
async function longDocument(page: Page, title: string) {
  const { boot, command } = await signIn(page);
  const lines = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `<p>Absatz ${from + i}</p>`).join("");
  const html = `${lines(1, 40)}<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Mitte</p></li></ul>${lines(40, 80)}`;
  const doc = await command({ action: "page.import", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, content: html, format: "html" });
  await page.goto(`/#page=${doc.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toContainText("Absatz 79");
  return editor;
}

test("the / menu stays at the / while the page scrolls", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "scrolled with the wheel's steps: desktop");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const editor = await longDocument(page, `Menüs beim Scrollen ${Date.now()}`);
  const line = editor.locator('p:text-is("Absatz 30")');
  // The menu is up to 392 px tall: a window where it keeps its room below the
  // / at every step, so it never has a reason to turn above it.
  await page.setViewportSize({ width: 1440, height: 1100 });
  await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await line.click();
  await line.evaluate((el) => window.getSelection()?.collapse(el, el.childNodes.length));
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await expect(page.locator(".slash-menu")).toBeVisible();
  await expectAttached(page, ".slash-menu", "caret");
  await expect(page.locator(".slash-menu")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a task's state menu moves with the task while the page scrolls", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "right click: desktop");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const editor = await longDocument(page, `Status beim Scrollen ${Date.now()}`);
  const task = editor.locator("li[data-checked]").first();
  await task.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await task.locator("> label").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Status der Aufgabe" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitemradio")).toHaveCount(5);
  // Placed (Radix places it a moment after it shows).
  await expect.poll(async () => (await scrollAndMeasure(page, 0, '[role="menu"]', 'ul[data-type="taskList"] > li > label')).gap).toBeGreaterThan(0);
  await expectAttached(page, '[role="menu"]', 'ul[data-type="taskList"] > li > label');
  await expect(menu).toBeVisible();
  expect(errors).toEqual([]);
});

test("a cell's option list moves with the row while the page scrolls", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a click on the cell opens the list beside it: desktop");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await signIn(page);
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Liste beim Scrollen ${Date.now()}`, kind: "database" });
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Erledigt"] },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  await command({ action: "rows.import", pageId: db.id, rows: Array.from({ length: 70 }, (_, i) => ({ title: `Zeile ${String(i + 1).padStart(2, "0")}` })) });
  await page.goto(`/#page=${db.id}`);
  const row = page.locator(".data-table tbody tr[data-row-id]", { hasText: "Zeile 35" });
  await expect(row).toBeVisible();
  await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await row.locator("td").nth(2).click();
  const list = page.getByRole("listbox", { name: "Optionen von Status" });
  await expect(list).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Status: Option suchen oder erstellen" })).toBeFocused();
  await expectAttached(page, ".option-picker-list", ".data-table .option-picker");
  await expect(list).toBeVisible();
  expect(errors).toEqual([]);
});

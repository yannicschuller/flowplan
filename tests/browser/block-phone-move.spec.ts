import { test, expect, type Page } from "@playwright/test";
import { blockMenuLevel } from "./block-menu";
import { menuLevel } from "./page-top-bar";

// Moving blocks on a phone (#1315): Up/Down under "Verschieben" keep the sheet
// open (several steps in a row), "Verschieben nach …" lists every place of
// the page, and "Blöcke anordnen" shows the page's blocks as rows to move
// with ↑/↓ or by holding and dragging a grip – each move one undo step.
async function fixture(page: Page, title: string, html: string) {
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
  await command({ action: "document.sync", pageId: host.id, generation: (await read()).generation, update: Buffer.from(htmlState(html)).toString("base64") });
  return { host, command };
}
const HTML = "<h2>Ziele</h2><p>Alpha</p><p>Bravo</p><p>Charlie</p><p>Delta</p>";

async function open(page: Page, title: string) {
  const f = await fixture(page, `${title} ${Date.now()}`, HTML);
  await page.goto(`/#page=${f.host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor.locator(":scope > p", { hasText: "Delta" })).toBeVisible({ timeout: 20_000 });
  const order = () => editor.locator(":scope > p, :scope > h2");
  return { f, editor, order };
}

test("phone: Up and Down keep the block menu open for the next step", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { f, editor, order } = await open(page, "Nach unten");
  await page.getByRole("button", { name: "Blockaktionen: Absatz · Alpha", exact: true }).tap();
  await blockMenuLevel(page, "Verschieben");
  const down = page.getByRole("menuitem", { name: "Nach unten", exact: true });
  await down.tap();
  await expect(order()).toHaveText(["Ziele", "Bravo", "Alpha", "Charlie", "Delta"]);
  // Still open: two more steps without opening it again.
  await down.tap();
  await expect(order()).toHaveText(["Ziele", "Bravo", "Charlie", "Alpha", "Delta"]);
  await page.getByRole("menuitem", { name: "Nach oben", exact: true }).tap();
  await expect(order()).toHaveText(["Ziele", "Bravo", "Alpha", "Charlie", "Delta"]);
  await expect(editor).not.toBeFocused();
  expect(errors).toEqual([]);
  await page.goto("/#home");
  await f.command({ action: "page.delete", pageId: f.host.id });
});

test("phone: “Move to …” lists every place of the page", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { f, order } = await open(page, "Verschieben nach");
  await page.getByRole("button", { name: "Blockaktionen: Absatz · Delta", exact: true }).tap();
  await blockMenuLevel(page, "Verschieben");
  await page.getByRole("menuitem", { name: "Verschieben nach …", exact: true }).tap();
  await expect(page.getByRole("menuitem", { name: "An den Anfang", exact: true })).toBeVisible();
  // Escape goes back one level, not out of the sheet.
  await page.keyboard.press("Escape");
  await page.getByRole("menuitem", { name: "Verschieben nach …", exact: true }).tap();
  // The top, below every other block (not below its neighbour above: that
  // is where it is), no "end" for the last block.
  await expect(page.getByRole("menuitem", { name: "An den Anfang", exact: true })).toBeVisible();
  for (const name of ["Unter „Ziele“", "Unter „Alpha“", "Unter „Bravo“"]) await expect(page.getByRole("menuitem", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Unter „Charlie“", exact: true })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Ans Ende", exact: true })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Unter „Alpha“", exact: true }).tap();
  await expect(order()).toHaveText(["Ziele", "Alpha", "Delta", "Bravo", "Charlie"]);
  await page.goto("/#home");
  await f.command({ action: "page.delete", pageId: f.host.id });
});

test("phone: “Arrange blocks” moves blocks with ↑/↓ and by dragging a grip, one undo step each", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { f, editor, order } = await open(page, "Anordnen");
  // From the page's ⋯ menu.
  await page.getByRole("button", { name: "Seitenaktionen", exact: true }).tap();
  await menuLevel(page);
  await page.getByRole("menuitem", { name: "Blöcke anordnen", exact: true }).tap();
  const sheet = page.getByRole("dialog", { name: "Blöcke anordnen", exact: true });
  await expect(sheet).toBeVisible();
  const rows = sheet.locator(".block-arrange-preview");
  await expect(rows).toHaveText(["Ziele", "Alpha", "Bravo", "Charlie", "Delta"]);
  await expect(editor).not.toBeFocused();

  // ↑ on "Charlie": one place up, in the sheet and the page.
  await sheet.getByRole("button", { name: "Nach oben: Absatz · Charlie", exact: true }).tap();
  await expect(rows).toHaveText(["Ziele", "Alpha", "Charlie", "Bravo", "Delta"]);
  await expect(order()).toHaveText(["Ziele", "Alpha", "Charlie", "Bravo", "Delta"]);

  // Held and dragged: "Delta"'s grip to above "Alpha".
  const grip = sheet.getByRole("button", { name: "Ziehen zum Verschieben: Absatz · Delta", exact: true });
  const from = (await grip.boundingBox())!;
  const target = (await sheet.locator(".block-arrange-row").nth(1).boundingBox())!;
  const x = from.x + from.width / 2,
    y0 = from.y + from.height / 2,
    y1 = target.y + 6;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0, id: 1 }] });
  await page.waitForTimeout(500);
  for (let i = 1; i <= 12; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / 12, id: 1 }] });
    await page.waitForTimeout(16);
  }
  await expect(sheet.locator(".block-arrange-drop")).toBeVisible();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(rows).toHaveText(["Ziele", "Delta", "Alpha", "Charlie", "Bravo"]);
  await expect(order()).toHaveText(["Ziele", "Delta", "Alpha", "Charlie", "Bravo"]);

  await sheet.getByRole("button", { name: "Fertig", exact: true }).tap();
  await expect(sheet).toBeHidden();
  // Each move is its own undo step.
  await page.evaluate(() => document.querySelector<HTMLElement>(".ProseMirror")?.focus());
  await page.keyboard.press("ControlOrMeta+z");
  await expect(order()).toHaveText(["Ziele", "Alpha", "Charlie", "Bravo", "Delta"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(order()).toHaveText(["Ziele", "Alpha", "Bravo", "Charlie", "Delta"]);
  expect(errors).toEqual([]);
  await page.goto("/#home");
  await f.command({ action: "page.delete", pageId: f.host.id });
});

// A finger held on a block's handle, then moved to the height of another
// block's lower edge, `drift` px to the right on the way.
async function dragHandle(page: Page, from: string, to: string, drift: number) {
  const box = async (name: string) => (await page.getByRole("button", { name: `Blockaktionen: ${name}`, exact: true }).boundingBox())!;
  // The page's column has stopped moving.
  await page.waitForTimeout(400);
  const start = await box(from),
    end = await box(to);
  const x = start.x + start.width / 2,
    y0 = start.y + start.height / 2,
    // Its lower half: a task is taller than its line of text.
    y1 = end.y + end.height / 2 + 16;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0, id: 1 }] });
  await page.waitForTimeout(500);
  for (let i = 1; i <= 12; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (drift * i) / 12, y: y0 + ((y1 - y0) * i) / 12, id: 1 }] });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test("phone: a handle held and dragged straight down, or drifting a little, moves its block below", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { f, editor, order } = await open(page, "Am Griff ziehen");
  await dragHandle(page, "Absatz · Alpha", "Absatz · Charlie", 0);
  await expect(order()).toHaveText(["Ziele", "Bravo", "Charlie", "Alpha", "Delta"]);
  // Not beside the block next to the handle: no columns.
  await dragHandle(page, "Absatz · Bravo", "Absatz · Alpha", 20);
  await expect(order()).toHaveText(["Ziele", "Charlie", "Alpha", "Bravo", "Delta"]);
  await expect(editor).not.toBeFocused();
  await page.goto("/#home");
  await f.command({ action: "page.delete", pageId: f.host.id });
});

test("phone: tasks move by their handle, and a long link in one stays inside the page", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const url = "https://www.example.com/r/a-long-address/s/abcdefghijklmnopqrstuvwxyz0123456789";
  const task = (text: string) => `<li data-type="taskItem" data-checked="false"><label><input type="checkbox"></label><div><p>${text}</p></div></li>`;
  const f = await fixture(page, `Aufgaben ${Date.now()}`, `<ul data-type="taskList">${["Eins", "Zwei", "Drei", `<a href="${url}">${url}</a>`].map(task).join("")}</ul>`);
  await page.goto(`/#page=${f.host.id}`);
  const items = page.getByLabel("Dokumentinhalt", { exact: true }).locator('ul[data-type="taskList"] > li p');
  await expect(items).toHaveText(["Eins", "Zwei", "Drei", url], { timeout: 20_000 });
  const link = (await items.last().locator("a").boundingBox())!;
  expect(link.x + link.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await dragHandle(page, "Aufgabe · Eins", "Aufgabe · Drei", 0);
  await expect(items).toHaveText(["Zwei", "Drei", "Eins", url]);
  await page.goto("/#home");
  await f.command({ action: "page.delete", pageId: f.host.id });
});

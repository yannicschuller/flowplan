import { test, expect, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import * as Y from "yjs";
import { boardView } from "./whiteboard-ui";

// #770: the whiteboard's menus – shapes, arrange, auto layout – take the
// arrow keys, Home and End, close on Escape and give the focus back to
// their button (components/menu-keys.ts).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// Two notes joined by a connector: the selection shows "Anordnen" and
// "Automatisch anordnen".
async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.onboarded", workspaceId: boot.workspace.id });
  const board = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Menütasten ${Date.now()}`, kind: "whiteboard" });
  const data = await (await page.request.get(`/api/pages/${board.id}`)).json();
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(ydoc);
  const add = (props: Record<string, unknown>) => {
    const id = randomUUID();
    const map = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(props)) map.set(k, v);
    ydoc.getMap("items").set(id, map);
    return id;
  };
  const a = add({ type: "sticky", x: -260, y: -80, w: 160, h: 160, z: 1, text: "Eins" });
  const b = add({ type: "sticky", x: 100, y: -80, w: 160, h: 160, z: 2, text: "Zwei", tags: ["Idee"] });
  add({ type: "connector", x: 0, y: 0, w: 0, h: 0, z: 3, from: { id: a, x: 0, y: 0 }, to: { id: b, x: 0, y: 0 } });
  await command({
    action: "whiteboard.sync",
    pageId: board.id,
    generation: data.whiteboard.generation,
    update: Buffer.from(Y.encodeStateAsUpdate(ydoc, before)).toString("base64"),
  });
  return board;
}

const focusedName = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent?.trim() || "");

test("whiteboard menus: arrow keys, Home, End and Escape", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Keyboard on the desktop layout");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const board = await setup(page);
  await page.goto(`/#page=${board.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  await expect(wb.locator(".wb-sticky", { hasText: "Zwei" })).toBeVisible();

  // Shapes: opened from its button, the chosen shape takes the focus.
  const shape = wb.getByRole("toolbar", { name: "Werkzeuge" }).getByRole("button", { name: "Form", exact: true });
  await expect(shape).toHaveAttribute("aria-haspopup", "menu");
  await shape.focus();
  await page.keyboard.press("Enter");
  const shapes = wb.getByRole("menu", { name: "Formen" });
  await expect(shapes).toBeVisible();
  const radios = shapes.getByRole("menuitemradio");
  await expect(radios.first()).toBeFocused();
  // A grid of two columns: Right and Down both go on, Left and Up back.
  await page.keyboard.press("ArrowDown");
  await expect(radios.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(radios.nth(2)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(radios.nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(shapes.getByRole("menuitem", { name: "Weitere Formen …" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(radios.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(shapes.getByRole("menuitem", { name: "Weitere Formen …" })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(radios.first()).toBeFocused();
  // Enter chooses a shape; the menu closes and the focus is on its button.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(shapes).toHaveCount(0);
  await expect(shape).toBeFocused();
  // Escape closes it, the shape tool stays, the focus goes back.
  await page.keyboard.press("Enter");
  await expect(shapes).toBeVisible();
  await expect(radios.nth(1)).toBeFocused();
  await expect(radios.nth(1)).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(shapes).toHaveCount(0);
  await expect(shape).toBeFocused();
  await expect(shape).toHaveAttribute("aria-pressed", "true");
  // The shortcut opens the shapes without taking the focus from the board.
  await wb.getByRole("toolbar", { name: "Werkzeuge" }).getByRole("button", { name: "Auswählen", exact: true }).click();
  await wb.focus();
  await page.keyboard.press("r");
  await expect(shapes).toBeVisible();
  await expect(wb).toBeFocused();
  await page.keyboard.press("v");
  await expect(shapes).toHaveCount(0);

  // Arrange: all selected, the menu opens from its button.
  await wb.focus();
  await page.keyboard.press("ControlOrMeta+a");
  const arrange = wb.getByRole("button", { name: "Anordnen", exact: true });
  await expect(arrange).toHaveAttribute("aria-haspopup", "menu");
  await arrange.focus();
  await page.keyboard.press("Enter");
  const arrangeMenu = wb.getByRole("menu", { name: "Anordnen" });
  await expect(arrangeMenu).toBeVisible();
  const entries = arrangeMenu.getByRole("menuitem");
  await expect(entries.first()).toBeFocused();
  await expect(entries.first()).toHaveAccessibleName("Links ausrichten");
  await page.keyboard.press("ArrowRight");
  await expect(entries.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(entries.nth(2)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowLeft");
  await expect(entries.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(entries.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(entries.first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(entries.last()).toBeFocused();
  // The notes did not move: the arrows stayed in the menu.
  const note = (await wb.locator(".wb-sticky", { hasText: "Eins" }).boundingBox())!;
  await page.keyboard.press("Escape");
  await expect(arrangeMenu).toHaveCount(0);
  await expect(arrange).toBeFocused();
  // Escape went to the menu, not to the board: the selection stays.
  await expect(wb.getByRole("toolbar", { name: "Element gestalten" })).toBeVisible();
  const still = (await wb.locator(".wb-sticky", { hasText: "Eins" }).boundingBox())!;
  expect(Math.abs(still.x - note.x) + Math.abs(still.y - note.y)).toBeLessThan(1);
  // A press elsewhere in the bar closes it too.
  await arrange.click();
  await expect(arrangeMenu).toBeVisible();
  await wb.getByRole("toolbar", { name: "Element gestalten" }).locator(".wb-sep").first().click({ force: true });
  await expect(arrangeMenu).toHaveCount(0);

  // Auto layout.
  const layout = wb.getByRole("button", { name: "Automatisch anordnen", exact: true });
  await expect(layout).toHaveAttribute("aria-haspopup", "menu");
  await layout.focus();
  await page.keyboard.press("Enter");
  const layoutMenu = wb.getByRole("menu", { name: "Automatisch anordnen" });
  await expect(layoutMenu.getByRole("menuitem", { name: "Von oben nach unten" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(layoutMenu.getByRole("menuitem", { name: "Von links nach rechts" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(layoutMenu.getByRole("menuitem", { name: "Von oben nach unten" })).toBeFocused();
  await page.keyboard.press("End");
  await expect(layoutMenu.getByRole("menuitem", { name: "Von links nach rechts" })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(layoutMenu.getByRole("menuitem", { name: "Von oben nach unten" })).toBeFocused();
  expect(await focusedName(page)).toBe("Von oben nach unten");
  await page.keyboard.press("Escape");
  await expect(layoutMenu).toHaveCount(0);
  await expect(layout).toBeFocused();

  // The popovers: focus in, Escape closes them and goes back to the button.
  const back = async (button: Locator, name: string) => {
    await button.click();
    const popover = wb.getByRole("dialog", { name, exact: true });
    await expect(popover.locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);
    await expect(button).toBeFocused();
  };
  await back(wb.getByRole("button", { name: "Ansicht und Aktionen", exact: true }), "Ansicht und Aktionen");
  // One note alone: both are still chosen.
  const bar = wb.getByRole("toolbar", { name: "Element gestalten" });
  await wb.focus();
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  await wb.locator(".wb-sticky", { hasText: "Eins" }).click();
  await back(bar.getByRole("button", { name: "Link", exact: true }), "Link");
  await back(bar.getByRole("button", { name: "Tags", exact: true }), "Tags");
  await back(bar.getByRole("button", { name: "Mehr", exact: true }), "Mehr");
  // A suggestion and a tag go with their press: the field has the focus then.
  await bar.getByRole("button", { name: "Tags", exact: true }).click();
  const tags = wb.getByRole("dialog", { name: "Tags", exact: true });
  const field = tags.getByRole("textbox", { name: "Neuer Tag" });
  const remove = tags.getByRole("button", { name: "Tag „Idee“ entfernen" });
  await tags.getByRole("button", { name: "+ Idee" }).press("Enter");
  await expect(remove).toBeVisible();
  await expect(field).toBeFocused();
  await remove.press("Enter");
  await expect(remove).toHaveCount(0);
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(tags).toHaveCount(0);
  // The note is still chosen: Escape was the popover's.
  await expect(bar).toBeVisible();
  expect(errors).toEqual([]);
});

// A dialog opened from the board is no part of it: Delete on one of its
// buttons removed the selected elements.
test("a dialog's keys stay off the board", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Keyboard on the desktop layout");
  const board = await setup(page);
  await page.goto(`/#page=${board.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  const notes = wb.locator(".wb-sticky");
  await expect(notes).toHaveCount(2);
  await wb.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await expect(wb.getByRole("button", { name: "Anordnen", exact: true })).toBeVisible();
  await boardView(wb, "Exportieren … (PNG, SVG, PDF)");
  const dialog = page.getByRole("dialog", { name: "Exportieren" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button").last().focus();
  await page.keyboard.press("Delete");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(notes).toHaveCount(2);
});

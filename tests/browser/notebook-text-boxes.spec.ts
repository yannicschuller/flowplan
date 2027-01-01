import { test, expect, type Page } from "@playwright/test";

// Text boxes on notebook sheets (#856): what was typed is there again after
// leaving the notebook and coming back (the kept copy of the page is
// brought up to date), one's own earlier save is no "someone wrote at the
// same time", and the look of a box stays.
test.use({ hasTouch: true });

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    if (!response.ok()) throw new Error(await response.text());
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const create = async (title: string, kind: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind })).id as string;
  return { create };
}
const sheetText = (page: Page) => page.locator(".notebook-sheet .ink-strokes text");
async function openNotebook(page: Page, id: string) {
  await page.goto(`/#page=${id}`);
  await expect(page.locator(".notebook-sheet")).toHaveCount(1, { timeout: 30_000 });
  return page.getByRole("toolbar", { name: "Schreibwerkzeuge" });
}
// Opening a page inside the app (no reload): the kept copy shows first.
async function go(page: Page, id: string) {
  await page.evaluate((target) => {
    location.hash = `#page=${target}`;
  }, id);
}
async function typeAt(page: Page, x: number, y: number, text: string) {
  const box = (await page.locator(".notebook-sheet .ink-layer").first().boundingBox())!;
  await page.mouse.click(box.x + x, box.y + y);
  const field = page.getByRole("textbox", { name: "Text auf der Seite" });
  await expect(field).toBeFocused();
  await field.fill(text);
  await field.press("Enter");
  await expect(field).toHaveCount(0);
}

test("notebook text: leaving at once keeps the text, coming back shows it, no conflict with oneself", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Runs on the desktop project.");
  const { create } = await setup(page);
  const notebook = await create(`Heft ${Date.now()}`, "notebook");
  const other = await create(`Andere ${Date.now()}`, "document");
  const tools = await openNotebook(page, notebook);
  await tools.getByRole("radio", { name: "Text", exact: true }).click();
  await typeAt(page, 120, 120, "Hello there");
  await expect(sheetText(page)).toHaveText(["Hello there"]);
  // Left before the save a moment later.
  await go(page, other);
  await expect(page.locator(".notebook-sheet")).toHaveCount(0);
  await expect(page.locator(".ProseMirror").first()).toBeVisible({ timeout: 30_000 });
  await go(page, notebook);
  await expect(page.locator(".notebook-sheet")).toHaveCount(1, { timeout: 30_000 });
  await expect(sheetText(page)).toHaveText(["Hello there"], { timeout: 3000 });
  // Writing on: no conflict with one's own save, and both texts stay.
  await page.getByRole("toolbar", { name: "Schreibwerkzeuge" }).getByRole("radio", { name: "Text", exact: true }).click();
  await typeAt(page, 120, 300, "Hello");
  await expect(page.getByText("Gespeichert").first()).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(2500);
  await expect(page.getByText(/gleichzeitig geschrieben/)).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".notebook-sheet")).toHaveCount(1, { timeout: 30_000 });
  await expect(sheetText(page)).toHaveText(["Hello there", "Hello"]);
});

test("notebook text: move and resize a box by its handles, also with the keyboard", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Runs on the desktop project.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { create } = await setup(page);
  const notebook = await create(`Heft ${Date.now()}`, "notebook");
  const tools = await openNotebook(page, notebook);
  await tools.getByRole("radio", { name: "Text", exact: true }).click();
  await typeAt(page, 120, 120, "Move me");
  const text = sheetText(page);
  const x0 = Number(await text.getAttribute("x"));
  const size0 = Number(await text.getAttribute("font-size"));
  // Opened again: the frame with its two handles.
  const box = (await text.boundingBox())!;
  await page.mouse.click(box.x + 4, box.y + box.height / 2);
  const field = page.getByRole("textbox", { name: "Text auf der Seite" });
  await expect(field).toBeFocused();
  const move = page.getByRole("button", { name: "Textfeld verschieben (Pfeiltasten)" });
  const resize = page.getByRole("button", { name: "Textgröße ändern (Pfeiltasten)" });
  await expect(move).toBeVisible();
  await expect(resize).toBeVisible();
  // Dragged by the move handle: the field follows and keeps the focus.
  const fieldBefore = (await field.boundingBox())!;
  const handle = (await move.boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 80, handle.y + handle.height / 2 + 60, { steps: 6 });
  await page.mouse.up();
  const fieldAfter = (await field.boundingBox())!;
  expect(fieldAfter.x - fieldBefore.x).toBeGreaterThan(70);
  expect(fieldAfter.y - fieldBefore.y).toBeGreaterThan(50);
  await expect(field).toBeFocused();
  // The corner makes the text larger.
  const corner = (await resize.boundingBox())!;
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
  await page.mouse.down();
  await page.mouse.move(corner.x + corner.width / 2 + 90, corner.y + corner.height / 2 + 20, { steps: 6 });
  await page.mouse.up();
  await expect(field).toBeFocused();
  await field.press("Enter");
  await expect(field).toHaveCount(0);
  const x1 = Number(await text.getAttribute("x"));
  const size1 = Number(await text.getAttribute("font-size"));
  expect(x1).toBeGreaterThan(x0 + 20);
  expect(size1).toBeGreaterThan(size0 * 1.3);
  // The keyboard: the handles take the arrow keys (Shift: larger steps).
  const again = (await text.boundingBox())!;
  await page.mouse.click(again.x + 4, again.y + again.height / 2);
  await expect(field).toBeFocused();
  await move.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("ArrowDown");
  await resize.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(field).toBeFocused();
  await field.press("Enter");
  await expect(Number(await text.getAttribute("x"))).toBeCloseTo(x1 + 10, 1);
  await expect(text).toHaveAttribute("font-size", String(size1 + 1));
  // Saved like any change: there after a reload.
  await expect(page.getByText("Gespeichert").first()).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(page.locator(".notebook-sheet")).toHaveCount(1, { timeout: 30_000 });
  await expect(text).toHaveText("Move me");
  await expect(Number(await text.getAttribute("x"))).toBeCloseTo(x1 + 10, 1);
  await expect(text).toHaveAttribute("font-size", String(size1 + 1));
  expect(errors).toEqual([]);
});

test("notebook text on the phone: a finger moves the box by its handle", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Touch on the phone project.");
  const { create } = await setup(page);
  const notebook = await create(`Heft ${Date.now()}`, "notebook");
  const tools = await openNotebook(page, notebook);
  await tools.getByRole("radio", { name: "Text", exact: true }).click();
  const layer = (await page.locator(".notebook-sheet .ink-layer").first().boundingBox())!;
  await page.touchscreen.tap(layer.x + 80, layer.y + 120);
  const field = page.getByRole("textbox", { name: "Text auf der Seite" });
  await expect(field).toBeFocused();
  await field.fill("Touch");
  const move = page.getByRole("button", { name: "Textfeld verschieben (Pfeiltasten)" });
  const before = (await field.boundingBox())!;
  const from = (await move.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const cx = from.x + from.width / 2,
    cy = from.y + from.height / 2;
  await touch("touchStart", cx, cy);
  for (let i = 1; i <= 6; i++) await touch("touchMove", cx + i * 10, cy + i * 12);
  await touch("touchEnd");
  const after = (await field.boundingBox())!;
  expect(after.x - before.x).toBeGreaterThan(40);
  expect(after.y - before.y).toBeGreaterThan(50);
  // Still typing: the box is not done by touching its handle.
  await expect(field).toHaveValue("Touch");
  await field.press("Enter");
  await expect(sheetText(page)).toHaveText(["Touch"]);
});

test("notebook text: the look of a box stays after leaving and coming back", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Runs on the desktop project.");
  const { create } = await setup(page);
  const notebook = await create(`Heft ${Date.now()}`, "notebook");
  const other = await create(`Andere ${Date.now()}`, "document");
  // A plain box from an earlier visit.
  const sheetId = (await (await page.request.get(`/api/pages/${notebook}`)).json()).notebook.sheets[0].id as string;
  const plain = { id: "t1", type: "text", color: "#000000", size: 14, x: 60, y: 60, text: "Styled" };
  const saved = await page.request.post(`/api/pages/${notebook}/ink?surface=${sheetId}`, {
    headers: { origin },
    data: { base: 0, doc: { format: "flowplan-ink", version: 1, unit: "pt", pages: { [sheetId]: [plain] } } },
  });
  expect(saved.ok()).toBe(true);
  const tools = await openNotebook(page, notebook);
  await tools.getByRole("radio", { name: "Text", exact: true }).click();
  await expect(sheetText(page)).toHaveText(["Styled"]);
  // Opened again and given another face.
  const box = (await sheetText(page).boundingBox())!;
  await page.mouse.click(box.x + 4, box.y + box.height / 2);
  const field = page.getByRole("textbox", { name: "Text auf der Seite" });
  await expect(field).toHaveValue("Styled");
  const bar = page.getByRole("group", { name: "Textstil" });
  await bar.getByRole("button", { name: /^Schrift:/ }).click();
  await page.getByRole("radio", { name: /^Caveat/ }).click();
  await field.press("Enter");
  await expect(sheetText(page)).toHaveAttribute("font-family", /Caveat/);
  await go(page, other);
  await expect(page.locator(".ProseMirror").first()).toBeVisible({ timeout: 30_000 });
  await go(page, notebook);
  await expect(page.locator(".notebook-sheet")).toHaveCount(1, { timeout: 30_000 });
  await expect(sheetText(page)).toHaveAttribute("font-family", /Caveat/, { timeout: 3000 });
  // Edited again: the bar shows the box's own face.
  await page.getByRole("toolbar", { name: "Schreibwerkzeuge" }).getByRole("radio", { name: "Text", exact: true }).click();
  const again = (await sheetText(page).boundingBox())!;
  await page.mouse.click(again.x + 4, again.y + again.height / 2);
  await expect(bar.getByRole("button", { name: /^Schrift:/ })).toHaveAttribute("title", /Caveat/);
});

test("notebook text on the phone: its size from the ⋯ menu of the selection", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The phone's bar.");
  const { create } = await setup(page);
  const notebook = await create(`Heft ${Date.now()}`, "notebook");
  const sheetId = (await (await page.request.get(`/api/pages/${notebook}`)).json()).notebook.sheets[0].id as string;
  const plain = { id: "t1", type: "text", color: "#000000", size: 20, x: 200, y: 300, text: "Zellen" };
  const saved = await page.request.post(`/api/pages/${notebook}/ink?surface=${sheetId}`, {
    headers: { origin },
    data: { base: 0, doc: { format: "flowplan-ink", version: 1, unit: "pt", pages: { [sheetId]: [plain] } } },
  });
  expect(saved.ok()).toBe(true);
  await openNotebook(page, notebook);
  await expect(sheetText(page)).toHaveText(["Zellen"]);
  await page.locator(".notebook-sheet").focus();
  await page.keyboard.press("l");
  await page.keyboard.press("Enter");
  await page.getByRole("toolbar", { name: "Auswahl" }).getByRole("button", { name: "Mehr", exact: true }).click();
  const entry = page.getByRole("menuitem", { name: "Größe …" });
  expect((await entry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await entry.click();
  const size = page.getByRole("dialog", { name: "Größe", exact: true });
  await size.getByLabel("Drehung").fill("90");
  await size.getByRole("button", { name: "Speichern" }).click();
  await expect(size).toHaveCount(0);
  await expect(sheetText(page)).toHaveAttribute("transform", /^rotate\(90 /);
});

test("on a phone Delete of a lasso selection is in view beside the scrolling tools", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { create } = await setup(page);
  const tools = await openNotebook(page, await create(`Heft ${Date.now()}`, "notebook"));
  await tools.getByRole("radio", { name: "Text", exact: true }).click();
  await typeAt(page, 80, 120, "Weg damit");
  const text = (await sheetText(page).boundingBox())!;
  await tools.getByRole("radio", { name: "Lasso", exact: true }).click();
  // Around the text.
  const left = text.x - 15,
    right = text.x + text.width + 15,
    top = text.y - 15,
    bottom = text.y + text.height + 15;
  await page.mouse.move(left, top);
  await page.mouse.down();
  for (const [x, y] of [[right, top], [right, bottom], [left, bottom], [left, top + 1]]) await page.mouse.move(x, y, { steps: 5 });
  await page.mouse.up();
  const bar = page.getByRole("toolbar", { name: "Auswahl" });
  const remove = bar.getByRole("button", { name: "Auswahl löschen" });
  await expect(remove).toBeInViewport({ ratio: 1 });
  // Its pickers are bottom sheets: a tap beside closes them, the selection stays.
  await bar.getByRole("button", { name: "Farbe und Stärke" }).click();
  const style = page.getByRole("dialog", { name: "Farbe und Stärke" });
  await expect(style).toBeVisible();
  await page.touchscreen.tap(195, 30);
  await expect(style).toHaveCount(0);
  await remove.click();
  await expect(sheetText(page)).toHaveCount(0);
});

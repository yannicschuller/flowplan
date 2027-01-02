import { test, expect, type Page } from "@playwright/test";
import { pageErrors } from "./engines";

// A notebook with a real mouse, which the other notebook specs do not have.
//
// Sheets in a notebook's strip and overview are opened by a click on their
// picture. The button beside the picture covers it with an ::after; pressed
// by a mouse, a button gives a little (`scale`), and a scaled button holds
// its own ::after, which then covered only the caption. The other notebook
// specs emulate touch, where nothing scales.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function notebook(page: Page, title: string, more = 0) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${Date.now()}`, kind: "notebook" });
  if (more) await command({ action: "notebook.sheet.add", pageId: id, count: more });
  return { id: id as string };
}
// A heart, a stroke and a rectangle on the first sheet.
async function drawn(page: Page, title: string) {
  const { id } = await notebook(page, title);
  const surface = (await (await page.request.get(`/api/pages/${id}`)).json()).notebook.sheets[0].id as string;
  const doc = {
    format: "flowplan-ink", version: 1, unit: "pt",
    pages: {
      [surface]: [
        { id: "heart", type: "image", sticker: "heart", x: 60, y: 120, w: 80, h: 40 },
        { id: "line", type: "pen", color: "#1f1f1f", width: 2, points: [60, 240, 0.5, 120, 240, 0.5, 180, 240, 0.5] },
        { id: "box", type: "pen", color: "#1f1f1f", width: 2, shape: { kind: "rect", box: [300, 400, 200, 100, 0] }, points: [200, 350, 0.5, 400, 350, 0.5, 400, 450, 0.5, 200, 450, 0.5, 200, 350, 0.5] },
      ],
    },
  };
  expect((await page.request.post(`/api/pages/${id}/ink?surface=${surface}`, { headers: { origin }, data: { base: 0, doc } })).ok()).toBe(true);
  await page.goto(`/#page=${id}`);
  const sheet = page.locator(".notebook-sheet").first();
  await expect(sheet.locator('.ink-strokes [data-image="heart"]')).toHaveCount(1, { timeout: 30_000 });
  // Where a point of the sheet is in the window.
  const at = async (x: number, y: number) => {
    const box = (await sheet.locator(".ink-layer").boundingBox())!;
    const width = await sheet.locator(".ink-layer svg").first().evaluate((svg) => (svg as SVGSVGElement).viewBox.baseVal.width);
    return { x: box.x + (x / width) * box.width, y: box.y + (y / width) * box.width };
  };
  const ink = async (item: string) => (await (await page.request.get(`/api/pages/${id}`)).json()).notebook.sheets[0].ink.pages[surface].find((i: { id: string }) => i.id === item);
  return { id, sheet, at, ink, tools: page.getByRole("toolbar", { name: "Schreibwerkzeuge" }) };
}

test("a click on a sheet's picture opens or selects the sheet", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Presses with a mouse.");
  const errors = pageErrors(page);
  const { id } = await notebook(page, "Mit der Maus", 4);
  await page.goto(`/#page=${id}`);
  await expect(page.locator(".notebook-sheet")).toHaveCount(5, { timeout: 30_000 });
  expect(await page.evaluate(() => matchMedia("(hover: hover) and (pointer: fine)").matches)).toBe(true);

  const controls = page.getByRole("toolbar", { name: "Notizbuch" });
  const strip = page.getByRole("navigation", { name: "Blattübersicht" });
  // It opens by itself in a window this wide, a moment after the sheets.
  await expect(strip).toBeVisible();
  // Held a moment, as a hand does.
  const picture = { position: { x: 50, y: 50 }, delay: 80 };
  await strip.locator(".notebook-thumb").nth(1).click(picture);
  await expect(controls.getByText("Blatt 2 von 5")).toBeVisible();

  await page.getByRole("button", { name: "Alle Blätter und Inhalt" }).click();
  const overview = page.getByRole("dialog", { name: "Blattübersicht" });
  await overview.locator('.notebook-cell[data-index="3"]').click(picture);
  await expect(overview).toHaveCount(0);
  await expect(controls.getByText("Blatt 4 von 5")).toBeVisible();

  await page.getByRole("button", { name: "Alle Blätter und Inhalt" }).click();
  await overview.getByRole("button", { name: "Auswählen" }).click();
  await overview.locator('.notebook-cell[data-index="0"]').click(picture);
  await overview.locator('.notebook-cell[data-index="2"]').click({ ...picture, modifiers: ["Shift"] });
  await expect(overview.getByText("3 ausgewählt")).toBeVisible();
  expect(errors).toEqual([]);
});

test("after a click on a tool the arrow keys move the selection, in a presentation they turn the sheet", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A tool clicked with a mouse.");
  const { at, ink, tools } = await drawn(page, "Pfeiltasten");
  const lasso = tools.getByRole("radio", { name: "Lasso" });
  await lasso.click();
  // Round the line.
  const ring = [[40, 220], [200, 220], [200, 262], [40, 262], [40, 222]] as const;
  for (const [i, [x, y]] of ring.entries()) {
    const point = await at(x, y);
    await page.mouse.move(point.x, point.y, { steps: 5 });
    if (!i) await page.mouse.down();
  }
  await page.mouse.up();
  await expect(page.getByRole("toolbar", { name: "Auswahl" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(lasso).toHaveAttribute("aria-checked", "true");
  await expect.poll(async () => (await ink("line")).points[0], { timeout: 15_000 }).toBe(61);
  await page.keyboard.press("Delete");
  await expect.poll(async () => await ink("line"), { timeout: 15_000 }).toBeUndefined();
  // By keyboard they are the bar's: Right goes on, Down chooses the next tool.
  await page.keyboard.press("Tab");
  await lasso.focus();
  await page.keyboard.press("ArrowRight");
  await expect(tools.getByRole("radio", { name: "Formen" })).toBeFocused();
  await expect(lasso).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(lasso).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(lasso).toHaveAttribute("aria-checked", "false");
});

test("a presentation goes on by key after its tools and arrows were clicked", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A bar clicked with a mouse.");
  const { id } = await notebook(page, "Vorgetragen", 4);
  await page.goto(`/#page=${id}`);
  await expect(page.locator(".notebook-sheet")).toHaveCount(5, { timeout: 30_000 });
  await page.getByRole("button", { name: "Präsentieren" }).click();
  const show = page.locator(".notebook-presentation"),
    count = show.locator(".notebook-presentation-count");
  await expect(show).toBeVisible();
  await page.keyboard.press("Home");
  await expect(count).toHaveText("1 / 5");
  const laser = show.getByRole("radio", { name: /Laser/ });
  await laser.click();
  await page.keyboard.press("ArrowRight");
  await expect(count).toHaveText("2 / 5");
  await expect(laser).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Space");
  await expect(count).toHaveText("3 / 5");
  await show.getByRole("button", { name: "Vorheriges Blatt" }).click();
  await expect(count).toHaveText("2 / 5");
  await page.keyboard.press("Space");
  await expect(count).toHaveText("3 / 5");
  // On the last sheet "Nächstes Blatt" is off but keeps the focus: one more
  // press pressed "Präsentation beenden" beside it.
  const next = show.getByRole("button", { name: "Nächstes Blatt" });
  await next.click();
  await expect(count).toHaveText("4 / 5");
  await page.keyboard.press("Space");
  await expect(count).toHaveText("5 / 5");
  await expect(next).toHaveAttribute("aria-disabled", "true");
  await expect(next).toBeFocused();
  await page.keyboard.press("Space");
  await expect(count).toHaveText("5 / 5");
  await page.keyboard.press("ArrowLeft");
  await expect(count).toHaveText("4 / 5");
  // By keyboard alone as well.
  await page.keyboard.press("Tab");
  await next.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Enter");
  await expect(count).toHaveText("5 / 5");
  await expect(next).toBeFocused();
});

test("a press beside the size dialog of a picture and a shape closes it", async ({ page }, info) => {
  const phone = info.project.name === "mobile";
  const { at, tools } = await drawn(page, "Daneben");
  const size = page.getByRole("dialog", { name: "Größe", exact: true });
  const press = async (x: number, y: number) => (phone ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  for (const [name, x, y] of [["Sticker", 100, 140], ["Form bearbeiten", 300, 350]] as const) {
    await tools.getByRole("radio", { name: "Lasso" }).click();
    const point = await at(x, y);
    await press(point.x, point.y);
    const bar = page.getByRole("toolbar", { name });
    await expect(bar).toBeVisible();
    // What a finger needs stays in the bar and on the screen (the colours scroll).
    const frame = (await bar.boundingBox())!;
    expect(frame.x).toBeGreaterThanOrEqual(0);
    expect(frame.x + frame.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    for (const button of [bar.getByRole("button", { name: "Mehr", exact: true }), bar.locator(".ink-bar-delete")]) {
      const box = (await button.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
    }
    await bar.getByRole("button", { name: "Mehr", exact: true }).click();
    // On a phone a sheet, as the other menus of the bar.
    await expect(page.getByRole("dialog", { name: "Mehr" })).toHaveCount(phone ? 1 : 0);
    await page.getByRole("menuitem", { name: "Größe …" }).click();
    await expect(size).toBeVisible();
    await press(12, 12);
    await expect(size).toHaveCount(0);
    await expect(bar).toBeVisible();
  }
});

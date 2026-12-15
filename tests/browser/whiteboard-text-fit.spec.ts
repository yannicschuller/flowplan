// Text that fits its element (#1017): a shape that grows with its text when
// it is resized smaller, text that shrinks to fit, the mark on text that is
// cut in "fixed" (and on elements from before), and 6 px fonts.
import { test, expect, type Page } from "@playwright/test";
import * as Y from "yjs";
import type { JsonValue } from "../../modules/shared/json-value";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// Screenshots for the issue, when asked for (SHOTS=<folder>, SHOTS_SCHEME=dark).
const shots = process.env.SHOTS || "";
const scheme = process.env.SHOTS_SCHEME === "dark" ? "dark" : "light";
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}-${scheme}.png` });
};

type Seed = Record<string, JsonValue | undefined> & { id: string };
async function setup(page: Page, title: string, items: Seed[]) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.onboarded" });
  const board = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "whiteboard" });
  const data = await (await page.request.get(`/api/pages/${board.id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  const map = doc.getMap<Y.Map<unknown>>("items");
  items.forEach((item, z) => {
    const entry = new Y.Map<unknown>();
    for (const [key, value] of Object.entries({ z, ...item })) if (key !== "id") entry.set(key, value);
    map.set(item.id, entry);
  });
  await command({ action: "whiteboard.sync", pageId: board.id, generation: data.whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
  return board;
}
const LONG = "I have so much to say and I don't know what else to say but I hope I can say it all in this little box before it ends.";
const rect = (id: string, x: number, extra: Record<string, JsonValue | undefined> = {}): Seed => ({
  id,
  type: "shape",
  shape: "rectangle",
  x,
  y: 0,
  w: 300,
  h: 160,
  text: LONG,
  fontSize: 16,
  fill: "#ffffff",
  stroke: "#1f2937",
  strokeWidth: 2,
  ...extra,
});
// The text box of an element as laid out: its height, the height of its
// text, the font size and whether the board marks it as cut.
const textOf = (page: Page, id: string) =>
  page.locator(`[data-item="${id}"] .wb-text`).evaluate((el: HTMLElement) => ({
    box: el.clientHeight,
    text: el.scrollHeight,
    font: parseFloat(getComputedStyle(el).fontSize),
    cut: el.hasAttribute("data-text-cut"),
    height: Number(el.closest("foreignObject")!.getAttribute("height")),
    width: Number(el.closest("foreignObject")!.getAttribute("width")),
  }));

async function resize(page: Page, dx: number, dy: number) {
  const handle = (await page.locator(".wb-handle.wb-handle-se").first().boundingBox())!;
  const x = handle.x + handle.width / 2,
    y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}

test("resized smaller, text is never cut: grow, shrink, the mark in fixed, 6 px fonts (#1017)", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Desktop pointer gestures");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // "r" grows with its text (the default of new shapes); "old" has no mode
  // (from before #1017) and is already too small for its text.
  const board = await setup(page, `Textanpassung ${Date.now()}`, [rect("r", 0, { textFit: "grow" }), rect("old", 420, { w: 160, h: 60 })]);
  if (shots) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
  }
  await page.goto(`/#page=${board.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  await expect(wb.locator(".wb-toolbar")).toBeVisible();
  // Elements from before keep their size; the cut is marked, not hidden.
  await expect.poll(async () => (await textOf(page, "old")).cut).toBe(true);
  expect((await textOf(page, "old")).height).toBe(60);
  await expect(page.locator('[data-item="old"] .wb-text-overflow')).toHaveCount(1);
  await expect(page.locator('[data-item="r"] .wb-text-overflow')).toHaveCount(0);
  await shot(page, "before");

  // Grow: much narrower and lower – the text wraps and the shape keeps the
  // height it needs.
  const shape = page.locator('[data-item="r"]');
  await shape.click();
  const zoom = (await shape.boundingBox())!.width / 300;
  await resize(page, -170 * zoom, -140 * zoom);
  await expect.poll(async () => (await textOf(page, "r")).width).toBeLessThan(160);
  const grown = await textOf(page, "r");
  expect(grown.text).toBeLessThanOrEqual(grown.box + 1);
  expect(grown.cut).toBe(false);
  expect(grown.height).toBeGreaterThan(20);
  expect(grown.font).toBe(16);
  await shot(page, "after-grow");

  // Shrink: the font gets smaller until everything fits the box.
  await wb.getByLabel("Text anpassen", { exact: true }).selectOption({ label: "Text passt sich an" });
  await resize(page, 0, -grown.height * zoom * 0.5);
  await expect.poll(async () => (await textOf(page, "r")).font).toBeLessThan(16);
  const shrunk = await textOf(page, "r");
  expect(shrunk.height).toBeLessThan(grown.height);
  expect(shrunk.text).toBeLessThanOrEqual(shrunk.box + 1);
  expect(shrunk.cut).toBe(false);
  await shot(page, "after-shrink");

  // Fixed: the size stays, the text is cut and marked (a step of its own).
  await page.waitForTimeout(500);
  await wb.getByLabel("Text anpassen", { exact: true }).selectOption({ label: "Feste Größe" });
  await expect.poll(async () => (await textOf(page, "r")).cut).toBe(true);
  expect((await textOf(page, "r")).font).toBe(16);
  await expect(page.locator('[data-item="r"] .wb-text-overflow')).toHaveCount(1);
  await shot(page, "after-fixed");
  // Undo: shrinking again.
  await wb.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await textOf(page, "r")).font).toBeLessThan(16);

  // 6 px from the font size picker.
  await shape.click();
  await wb.getByLabel("Schriftgröße", { exact: true }).selectOption("6");
  await expect.poll(async () => (await textOf(page, "r")).font).toBe(6);
  expect(errors).toEqual([]);
});

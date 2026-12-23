import { parsedJson } from "../../modules/shared/json-value";
import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import * as Y from "yjs";
import { boardView } from "./whiteboard-ui";
import type { JsonValue } from "../../modules/shared/json-value";

// #942 on the whiteboard: snapping can be switched off in the view menu
// (remembered) and Alt turns it off for one gesture; resizing snaps too; a
// connector end being drawn shows the element it will attach to and where.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

type Item = Record<string, JsonValue | undefined> & { id: string };
async function setup(page: Page, title: string, items: Item[]) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.whiteboardCanvas", whiteboardCanvas: "theme" });
  const board = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "whiteboard" });
  const data = await (await page.request.get(`/api/pages/${board.id}`)).json();
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(ydoc);
  for (const { id, ...props } of items) {
    const map = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(props)) map.set(k, v);
    ydoc.getMap("items").set(id, map);
  }
  await command({
    action: "whiteboard.sync",
    pageId: board.id,
    generation: data.whiteboard.generation,
    update: Buffer.from(Y.encodeStateAsUpdate(ydoc, before)).toString("base64"),
  });
  return board;
}
async function stored(page: Page, boardId: string, id: string): Promise<Item | undefined> {
  const data = await (await page.request.get(`/api/pages/${boardId}`)).json();
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, Buffer.from(data.whiteboard.state, "base64"));
  const value = ydoc.getMap<Y.Map<unknown>>("items").get(id);
  return value ? { ...z.record(z.string(), parsedJson.optional()).parse(value.toJSON()), id } : undefined;
}
// Opens the board with world (0, 0) at the canvas's top left corner.
async function open(page: Page, boardId: string) {
  await page.addInitScript(([key, value]) => {
    try {
      localStorage.setItem(key, value);
    } catch {}
  }, [`flowplan-board-view:${boardId}`, JSON.stringify({ x: 0, y: 0, zoom: 1 })] as const);
  await page.goto(`/#page=${boardId}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  const canvas = wb.locator(".wb-canvas");
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  const at = async (x: number, y: number) => {
    const box = (await canvas.boundingBox())!;
    return { x: box.x + x, y: box.y + y };
  };
  return { wb, at };
}
async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number, alt = false) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  if (alt) await page.keyboard.down("Alt");
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 10 });
  await page.mouse.up();
  if (alt) await page.keyboard.up("Alt");
}

test("snapping: on by default, off with Alt for one drag, switched off in the view menu, while resizing", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Desktop pointer gestures");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const a = "a-" + randomUUID(),
    b = "b-" + randomUUID();
  const board = await setup(page, `Einrasten ${Date.now()}`, [
    { id: a, type: "shape", shape: "rectangle", x: 100, y: 100, w: 100, h: 100, z: 1, fill: "#ffffff", stroke: "#1f2937", strokeWidth: 2 },
    { id: b, type: "shape", shape: "rectangle", x: 400, y: 300, w: 100, h: 100, z: 2, fill: "#ffffff", stroke: "#1f2937", strokeWidth: 2 },
  ]);
  const { wb, at } = await open(page, board.id);
  // Top edge 300 → 103: snaps onto the other's top edge 100.
  await drag(page, await at(450, 350), 0, -197);
  await expect.poll(async () => (await stored(page, board.id, b))?.y).toBe(100);
  // With Alt held the same kind of drag stays where it is let go.
  await drag(page, await at(450, 150), 0, 3, true);
  await expect.poll(async () => (await stored(page, board.id, b))?.y).toBe(103);

  // Switched off in the view menu: no snapping, remembered after a reload.
  await boardView(wb, "Einrasten");
  await page.keyboard.press("Escape");
  await drag(page, await at(450, 153), 0, -4);
  await expect.poll(async () => (await stored(page, board.id, b))?.y).toBe(99);
  expect(await page.evaluate(() => localStorage.getItem("flowplan-board-snapping"))).toBe("0");
  await page.reload();
  await expect(wb.locator(".wb-canvas")).toBeVisible({ timeout: 20_000 });
  await wb.getByRole("button", { name: "Ansicht und Aktionen", exact: true }).click();
  await expect(wb.getByRole("dialog", { name: "Ansicht und Aktionen" }).getByRole("button", { name: "Einrasten", exact: true })).toHaveAttribute("aria-pressed", "false");
  // On again for the resize.
  await wb.getByRole("dialog", { name: "Ansicht und Aktionen" }).getByRole("button", { name: "Einrasten", exact: true }).click();
  await page.keyboard.press("Escape");

  // Resizing: the west edge 400 → 203 snaps onto the other's right edge 200,
  // the east edge stays.
  const inside = await at(450, 150);
  await page.mouse.click(inside.x, inside.y);
  const handle = wb.locator(".wb-handle-w");
  await expect(handle).toBeVisible();
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 100, box.y + box.height / 2, { steps: 5 });
  await page.mouse.move(box.x + box.width / 2 - 197, box.y + box.height / 2, { steps: 5 });
  await expect(wb.locator(".wb-guide")).not.toHaveCount(0);
  await page.mouse.up();
  await expect(wb.locator(".wb-guide")).toHaveCount(0);
  await expect.poll(async () => (await stored(page, board.id, b))).toMatchObject({ x: 200, w: 300 });
  expect(errors).toEqual([]);
});

test("drawing a connector end shows the element it will attach to and the anchor", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Desktop pointer gestures");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const circle = "circle-" + randomUUID(),
    line = "line-" + randomUUID();
  const board = await setup(page, `Verbinder ${Date.now()}`, [
    { id: circle, type: "shape", shape: "ellipse", x: 300, y: 300, w: 100, h: 100, z: 1, fill: "#ffffff", stroke: "#1f2937", strokeWidth: 2 },
    { id: line, type: "connector", x: 0, y: 0, w: 0, h: 0, z: 2, from: { x: 50, y: 400 }, to: { x: 150, y: 400 }, stroke: "#1f2937", strokeWidth: 2, endArrow: true, route: "straight" },
  ]);
  const { wb, at } = await open(page, board.id);
  const mid = await at(100, 400);
  await page.mouse.click(mid.x, mid.y);
  const handle = wb.locator(".wb-handle-to");
  await expect(handle).toBeVisible();
  const box = (await handle.boundingBox())!;
  const indicator = wb.locator(".wb-connect-target");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // Over the circle: it is outlined, the dot sits on its curve.
  const over = await at(330, 350);
  await page.mouse.move(over.x, over.y, { steps: 8 });
  await expect(indicator).toHaveAttribute("data-connect-target", circle);
  const anchor = indicator.locator(".wb-connect-anchor");
  const cx = Number(await anchor.getAttribute("cx")),
    cy = Number(await anchor.getAttribute("cy"));
  expect(Math.abs(Math.hypot(cx - 350, cy - 350) - 50)).toBeLessThan(0.5);
  // Over the empty board: nothing would attach, nothing is shown.
  const empty = await at(700, 600);
  await page.mouse.move(empty.x, empty.y, { steps: 5 });
  await expect(indicator).toHaveCount(0);
  // Back over the circle and let go: attached, the indicator gone.
  await page.mouse.move(over.x, over.y, { steps: 5 });
  await expect(indicator).toHaveCount(1);
  await page.mouse.up();
  await expect(indicator).toHaveCount(0);
  await expect.poll(async () => z.looseObject({ id: z.string().optional() }).optional().parse((await stored(page, board.id, line))?.to)?.id).toBe(circle);
  expect(errors).toEqual([]);
});

test("100 % keeps the middle of the canvas instead of sliding to the side (#1544)", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The zoom bar's percentage is a desktop control");
  const middle = () => page.getByLabel("Whiteboard", { exact: true }).locator('[data-item="one"]').boundingBox();
  const board = await setup(page, "Zoom zurück", [{ id: "one", type: "shape", shape: "rectangle", x: 300, y: 200, w: 200, h: 120, z: 1, fill: "#ffd43b" }]);
  const { wb } = await open(page, board.id);
  const canvas = (await wb.locator(".wb-canvas").boundingBox())!;
  const centred = () =>
    expect
      .poll(async () => {
        const box = (await middle())!;
        return Math.abs(box.x + box.width / 2 - canvas.x - canvas.width / 2);
      })
      .toBeLessThan(12);
  // The element in the middle of the canvas, closer than 100 %. The camera
  // glides there: a click on the way would keep the middle of that moment.
  await boardView(wb, "Alles anzeigen");
  const reset = wb.getByRole("button", { name: "Zoom zurücksetzen" });
  await expect(reset).toHaveText("200 %");
  await centred();
  await reset.click();
  await expect(reset).toHaveText("100 %");
  await centred();
});

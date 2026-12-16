import { parsedJson } from "../../modules/shared/json-value";
import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import * as Y from "yjs";
import type { JsonValue } from "../../modules/shared/json-value";

// #942, second round: the arrow handles around a selected shape create a
// connected shape (click), connect to another one (drag) or offer shapes
// where the line ends on the empty board; fixed connector ends keep their
// place on the side when the shapes move.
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
async function storedItems(page: Page, boardId: string): Promise<Item[]> {
  const data = await (await page.request.get(`/api/pages/${boardId}`)).json();
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, Buffer.from(data.whiteboard.state, "base64"));
  return [...ydoc.getMap<Y.Map<unknown>>("items").entries()].map(([id, value]) => ({ ...z.record(z.string(), parsedJson.optional()).parse(value.toJSON()), id }));
}
// Opens the board with world (0, 0) at the canvas's left edge, TOP px
// below its top: clear of the page's title card, collapsed (#994).
const TOP = 80;
async function open(page: Page, boardId: string) {
  await page.addInitScript(([key, value]) => {
    try {
      localStorage.setItem(key, value);
      localStorage.setItem("flowplan-whiteboard-title-card", "collapsed");
    } catch {}
  }, [`flowplan-board-view:${boardId}`, JSON.stringify({ x: 0, y: -TOP, zoom: 1 })] as const);
  await page.goto(`/#page=${boardId}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  const canvas = wb.locator(".wb-canvas");
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  const at = async (x: number, y: number) => {
    const box = (await canvas.boundingBox())!;
    return { x: box.x + x, y: box.y + y + TOP };
  };
  return { wb, at };
}
const task = (id: string, x: number, y: number, z = 1): Item => ({ id, type: "shape", shape: "rounded", lib: "bpmn:task", x, y, w: 160, h: 80, z, fill: "#ffffff", stroke: "#1f2937", strokeWidth: 2, text: "Aufgabe", fontSize: 14 });
async function middleOf(handle: ReturnType<Page["locator"]>) {
  const box = (await handle.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width };
}

test("arrow handles: a click adds a connected shape, a drag connects to a shape or offers shapes", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Desktop pointer gestures");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const a = "a-" + randomUUID(),
    b = "b-" + randomUUID();
  const board = await setup(page, `Verbunden ${Date.now()}`, [task(a, 100, 100), task(b, 200, 400, 2)]);
  const { wb, at } = await open(page, board.id);
  const inside = await at(180, 140);
  await page.mouse.click(inside.x, inside.y);
  const handles = wb.locator(".wb-connect-handle");
  await expect(handles).toHaveCount(4);
  // Big enough for a finger.
  expect((await middleOf(wb.locator(".wb-connect-handle[data-connect-handle='right'] .wb-connect-hit"))).width).toBeGreaterThanOrEqual(32);

  // Click on the right handle: a task right of it, connected side to side,
  // open for typing.
  const right = await middleOf(wb.locator(".wb-connect-handle[data-connect-handle='right']"));
  await page.mouse.click(right.x, right.y);
  await expect(wb.locator("textarea, [contenteditable=true]").first()).toBeFocused();
  let items = await storedItems(page, board.id);
  await expect
    .poll(async () => (items = await storedItems(page, board.id)).filter((i) => i.lib === "bpmn:task").length)
    .toBe(3);
  const created = items.find((i) => i.lib === "bpmn:task" && i.id !== a && i.id !== b)!;
  expect(created).toMatchObject({ x: 320, y: 100, w: 160, h: 80 });
  const line = items.find((i) => i.type === "connector")!;
  expect(line).toMatchObject({
    from: { id: a, anchor: { x: 1, y: 0.5, side: "right" } },
    to: { id: created.id, anchor: { x: 0, y: 0.5, side: "left" } },
    route: "elbow",
  });
  // One step to undo: shape and connector go together.
  await page.keyboard.press("Escape");
  const away = await at(700, 40);
  await page.mouse.click(away.x, away.y);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await storedItems(page, board.id)).length).toBe(2);

  // Drag from the bottom handle onto the other task: connected to it.
  await page.mouse.click(inside.x, inside.y);
  const bottom = await middleOf(wb.locator(".wb-connect-handle[data-connect-handle='bottom']"));
  await page.mouse.move(bottom.x, bottom.y);
  await page.mouse.down();
  const onB = await at(280, 405);
  await page.mouse.move(onB.x, onB.y, { steps: 8 });
  await expect(wb.locator(".wb-connect-target")).toHaveAttribute("data-connect-target", b);
  await page.mouse.up();
  await expect
    .poll(async () => (await storedItems(page, board.id)).find((i) => i.type === "connector"))
    .toMatchObject({ from: { id: a, anchor: { side: "bottom" } }, to: { id: b, anchor: { x: 0.5, y: 0, side: "top" } } });

  // Drag from the left handle to the empty board: the BPMN shapes to add.
  // The new connector is selected now and its style bar sits above it – on
  // the task's lower half – so let go of it on the empty board first.
  await page.mouse.click(away.x, away.y);
  await expect(wb.locator(".wb-connect-handle")).toHaveCount(0);
  await page.mouse.click(inside.x, inside.y);
  await expect(handles).toHaveCount(4);
  const left = await middleOf(wb.locator(".wb-connect-handle[data-connect-handle='left']"));
  await page.mouse.move(left.x, left.y);
  await page.mouse.down();
  const empty = await at(40, 300);
  await page.mouse.move(empty.x, empty.y, { steps: 8 });
  await page.mouse.up();
  const picker = wb.getByRole("menu", { name: "Verbundene Form wählen" });
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("menuitem")).toHaveCount(4);
  await picker.getByRole("menuitem", { name: "Exklusives Gateway" }).click();
  await expect(picker).toHaveCount(0);
  await expect.poll(async () => (await storedItems(page, board.id)).some((i) => i.lib === "bpmn:gateway-x")).toBe(true);
  items = await storedItems(page, board.id);
  const gateway = items.find((i) => i.lib === "bpmn:gateway-x")!;
  const toGateway = items.find((i) => i.type === "connector" && z.looseObject({ id: z.string().optional() }).parse(i.to).id === gateway.id)!;
  expect(toGateway).toMatchObject({ from: { id: a, anchor: { side: "left" } }, to: { anchor: { side: "top" } } });
  expect(errors).toEqual([]);
});

test("Alt+Arrow adds a connected shape; fixed ends keep their place on the side when shapes move", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Desktop pointer gestures");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const a = "a-" + randomUUID(),
    b = "b-" + randomUUID(),
    c = "c-" + randomUUID();
  const board = await setup(page, `Andocken ${Date.now()}`, [
    { id: a, type: "shape", shape: "rectangle", x: 100, y: 100, w: 160, h: 80, z: 1, fill: "#ffffff", stroke: "#1f2937", strokeWidth: 2 },
    { id: b, type: "shape", shape: "rectangle", x: 500, y: 300, w: 160, h: 80, z: 2, fill: "#ffffff", stroke: "#1f2937", strokeWidth: 2 },
    {
      id: c,
      type: "connector",
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      z: 3,
      from: { id: a, x: 260, y: 120, anchor: { x: 1, y: 0.25, side: "right" } },
      to: { id: b, x: 500, y: 340, anchor: { x: 0, y: 0.5, side: "left" } },
      stroke: "#1f2937",
      strokeWidth: 2,
      endArrow: true,
      route: "straight",
    },
  ]);
  const { wb, at } = await open(page, board.id);
  const path = wb.locator(`[data-item="${c}"] path`).first();
  await expect(path).toHaveAttribute("d", /^M 260 120 L 500 340/);
  // Moving the target: the start stays at its point of the right side, the
  // end on the middle of the left side.
  const onB = await at(580, 340);
  await page.mouse.move(onB.x, onB.y);
  await page.mouse.down();
  await page.keyboard.down("Alt");
  await page.mouse.move(onB.x - 100, onB.y + 50, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect(path).toHaveAttribute("d", /^M 260 120 L 400 390/);
  // Moving the source: the start moves with it, still a quarter down its right side.
  const onA = await at(180, 140);
  await page.mouse.move(onA.x, onA.y);
  await page.mouse.down();
  await page.keyboard.down("Alt");
  await page.mouse.move(onA.x - 50, onA.y - 40, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect(path).toHaveAttribute("d", /^M 210 80 L 400 390/);

  // Alt+Arrow down on the selected source: a rectangle below it, connected.
  await page.keyboard.press("Alt+ArrowDown");
  await expect
    .poll(async () => (await storedItems(page, board.id)).filter((i) => i.type === "shape").length)
    .toBe(3);
  const items = await storedItems(page, board.id);
  const below = items.find((i) => i.type === "shape" && i.id !== a && i.id !== b)!;
  expect(below).toMatchObject({ shape: "rectangle", x: 50, y: 200, w: 160, h: 80 });
  expect(items.find((i) => i.type === "connector" && i.id !== c)).toMatchObject({
    from: { id: a, anchor: { side: "bottom" } },
    to: { id: below.id, anchor: { side: "top" } },
  });
  expect(errors).toEqual([]);
});

test("with the connector tool, hovering and pressing on a shape shows where the start attaches", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Desktop pointer gestures");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const a = "a-" + randomUUID();
  const board = await setup(page, `Start ${Date.now()}`, [task(a, 100, 100)]);
  const { wb, at } = await open(page, board.id);
  const empty = await at(600, 500);
  await page.mouse.click(empty.x, empty.y);
  await page.keyboard.press("l");
  const indicator = wb.locator(".wb-connect-target");
  const anchor = indicator.locator(".wb-connect-anchor");
  const anchorAt = async () => ({ x: Number(await anchor.getAttribute("cx")), y: Number(await anchor.getAttribute("cy")) });
  // In the middle: the shape outlined, the start floats (hollow dot in the middle).
  const middle = await at(180, 140);
  await page.mouse.move(middle.x, middle.y, { steps: 4 });
  await expect(indicator).toHaveAttribute("data-connect-target", a);
  await expect(indicator).toHaveAttribute("data-connect-start", "");
  await expect(indicator).not.toHaveAttribute("data-connect-fixed");
  expect(await anchorAt()).toEqual({ x: 180, y: 140 });
  // Near the right side: fixed on its midpoint (filled dot).
  const nearRight = await at(256, 138);
  await page.mouse.move(nearRight.x, nearRight.y, { steps: 4 });
  await expect(indicator).toHaveAttribute("data-connect-fixed", "");
  expect(await anchorAt()).toEqual({ x: 260, y: 140 });
  // Over the empty board: nothing.
  await page.mouse.move(empty.x, empty.y, { steps: 4 });
  await expect(indicator).toHaveCount(0);
  // Pressed near the side: still shown before the pointer moves, then the
  // connector is drawn and starts there.
  await page.mouse.move(nearRight.x, nearRight.y, { steps: 4 });
  await expect(indicator).toHaveCount(1);
  await page.mouse.down();
  await expect(indicator).not.toHaveAttribute("data-connect-start");
  await expect(indicator).toHaveAttribute("data-connect-fixed", "");
  expect(await anchorAt()).toEqual({ x: 260, y: 140 });
  await page.mouse.move(empty.x, empty.y, { steps: 8 });
  await expect(indicator).toHaveCount(0);
  await page.mouse.up();
  await expect
    .poll(async () => (await storedItems(page, board.id)).find((i) => i.type === "connector"))
    .toMatchObject({ from: { id: a, anchor: { x: 1, y: 0.5, side: "right" } } });
  expect(errors).toEqual([]);
});

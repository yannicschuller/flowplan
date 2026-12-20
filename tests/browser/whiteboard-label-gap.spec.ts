import { test, expect, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import * as Y from "yjs";
import { boardView } from "./whiteboard-ui";
import type { JsonValue } from "../../modules/shared/json-value";

// #1053: a connector's label never touches its line. The reporter's board –
// two tall boxes, a straight arrow between them labelled "Wird gelesen von"
// – plus an elbow and a curved connector with a two-line label: each label
// sits centred on its line on a pill of the canvas colour that covers the
// line behind the text, with room around the letters; in light and dark
// mode, zoomed in and out, in the editing field and in the SVG export.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.whiteboardCanvas", whiteboardCanvas: "theme" });
  const board = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Beschriftung ${Date.now()}`, kind: "whiteboard" });
  const data = await (await page.request.get(`/api/pages/${board.id}`)).json();
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(ydoc);
  const add = (props: Record<string, JsonValue | undefined>) => {
    const id = randomUUID();
    const map = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(props)) map.set(k, v);
    ydoc.getMap("items").set(id, map);
    return id;
  };
  const a = add({ type: "shape", shape: "rectangle", x: 0, y: 0, w: 120, h: 300, z: 1, fill: "#ffffff", stroke: "#1f2937" });
  const b = add({ type: "shape", shape: "rectangle", x: 400, y: 0, w: 120, h: 300, z: 2, fill: "#ffffff", stroke: "#1f2937" });
  const c = add({ type: "shape", shape: "rectangle", x: 400, y: 450, w: 120, h: 80, z: 3, fill: "#ffffff", stroke: "#1f2937" });
  add({ type: "connector", x: 0, y: 0, w: 0, h: 0, z: 4, from: { id: a, x: 120, y: 150 }, to: { id: b, x: 400, y: 150 }, text: "Wird gelesen von" });
  // The elbow leaves the left box at the bottom: out of its right side it
  // would run along the straight arrow and draw over that arrow's label.
  add({ type: "connector", x: 0, y: 0, w: 0, h: 0, z: 5, route: "elbow", from: { id: a, x: 60, y: 300, anchor: { x: 0.5, y: 1, side: "bottom" } }, to: { id: c, x: 400, y: 490 }, text: "ja" });
  add({ type: "connector", x: 0, y: 0, w: 0, h: 0, z: 6, route: "curved", from: { id: c, x: 413, y: 450 }, to: { id: a, x: 120, y: 201 }, text: "zurück\nzur Prüfung" });
  await command({
    action: "whiteboard.sync",
    pageId: board.id,
    generation: data.whiteboard.generation,
    update: Buffer.from(Y.encodeStateAsUpdate(ydoc, before)).toString("base64"),
  });
  return { board, command };
}

// Per label: the pill, the text inside it and where the line crosses the
// label's middle, in screen pixels; the pill's colour against the canvas.
async function labels(wb: Locator) {
  return await wb.evaluate((root) =>
    [...root.querySelectorAll<SVGGElement>("g.wb-item.wb-connector")]
      .map((g) => {
        const pill = g.querySelector<HTMLElement>(".wb-connector-pill");
        if (!pill) return null;
        const range = document.createRange();
        range.selectNodeContents(pill);
        const text = range.getBoundingClientRect();
        const box = pill.getBoundingClientRect();
        const frame = g.querySelector("foreignObject")!.getBoundingClientRect();
        return {
          text: pill.textContent,
          pill: { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
          glyphs: { left: text.left, top: text.top, right: text.right, bottom: text.bottom },
          frame: { left: frame.left, top: frame.top, width: frame.width, height: frame.height },
          background: getComputedStyle(pill).backgroundColor,
          canvas: getComputedStyle(root).backgroundColor,
        };
      })
      .filter((x) => x !== null),
  );
}

async function checkLabels(wb: Locator, where: string) {
  const list = await labels(wb);
  expect(list.map((l) => l.text).sort(), where).toEqual(["Wird gelesen von", "ja", "zurück\nzur Prüfung"].sort());
  for (const l of list) {
    // The pill has the canvas colour (opaque), so the line behind it is hidden.
    expect(l.background, `${where}: ${l.text}`).toBe(l.canvas);
    // Room between the letters and the pill's edges, where the line stops.
    // The pill scales with the zoom, so the room is measured relative to its
    // height (about 21 px at 100 %: at least 1 px beside, 0.5 px above/below).
    const unit = (l.pill.bottom - l.pill.top) / 21;
    expect(l.glyphs.left - l.pill.left, `${where}: ${l.text} left`).toBeGreaterThanOrEqual(unit);
    expect(l.pill.right - l.glyphs.right, `${where}: ${l.text} right`).toBeGreaterThanOrEqual(unit);
    expect(l.glyphs.top - l.pill.top, `${where}: ${l.text} top`).toBeGreaterThanOrEqual(0.5 * unit);
    expect(l.pill.bottom - l.glyphs.bottom, `${where}: ${l.text} bottom`).toBeGreaterThanOrEqual(0.5 * unit);
    // The pill is centred in its box, which is centred on the line.
    const pillMid = (l.pill.top + l.pill.bottom) / 2,
      frameMid = l.frame.top + l.frame.height / 2;
    expect(Math.abs(pillMid - frameMid), `${where}: ${l.text} centred`).toBeLessThan(1.5);
    // Not cut by its box.
    expect(l.pill.top).toBeGreaterThanOrEqual(l.frame.top - 0.5);
    expect(l.pill.bottom).toBeLessThanOrEqual(l.frame.top + l.frame.height + 0.5);
  }
  // The reporter's straight arrow: its line runs through the pill's middle.
  const straight = list.find((l) => l.text === "Wird gelesen von")!;
  const lineY = await wb.evaluate((root) => {
    const g = [...root.querySelectorAll<SVGGElement>("g.wb-item.wb-connector")].find((x) => x.textContent?.includes("Wird gelesen von"))!;
    const path = g.querySelectorAll("path")[1];
    return path.getBoundingClientRect().top + path.getBoundingClientRect().height / 2;
  });
  expect(lineY).toBeGreaterThan(straight.pill.top);
  expect(lineY).toBeLessThan(straight.pill.bottom);
}

test("connector labels keep clear of their lines: light, dark, zoomed, editing, exported", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { board, command } = await setup(page);
  try {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`/#page=${board.id}`);
    const wb = page.getByLabel("Whiteboard", { exact: true });
    await expect(wb.locator(".wb-connector-pill", { hasText: "Wird gelesen von" })).toBeVisible();
    await expect(wb).toHaveClass(/wb-dark-canvas/);
    await boardView(wb, "Alles anzeigen");
    await page.waitForTimeout(600);
    await checkLabels(wb, "dark");

    // Zoomed in and out: the pill is part of the drawing and scales with it.
    const box = (await wb.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -600);
    await page.keyboard.up("Control");
    await page.waitForTimeout(400);
    await checkLabels(wb, "zoomed in");
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 1600);
    await page.keyboard.up("Control");
    await page.waitForTimeout(400);
    await checkLabels(wb, "zoomed out");

    // Light mode: the pill takes the light canvas's colour.
    await page.emulateMedia({ colorScheme: "light" });
    await expect(wb).not.toHaveClass(/wb-dark-canvas/);
    await boardView(wb, "Alles anzeigen");
    await page.waitForTimeout(600);
    await checkLabels(wb, "light");

    // Editing: the field lies where the label is drawn.
    // (`has` takes a locator relative to the connector: one that starts
    // from the board matched nothing inside it, and boundingBox waited for
    // the rest of the test's time.)
    const pill = page.locator(".wb-connector-pill", { hasText: "Wird gelesen von" });
    const label = wb.locator(".wb-connector-pill", { hasText: "Wird gelesen von" });
    const frame = (await wb.locator("g.wb-item.wb-connector", { has: pill }).locator("foreignObject").boundingBox())!;
    await label.dblclick();
    const field = wb.locator("textarea.wb-editor-connector");
    await expect(field).toBeVisible();
    const edit = (await field.boundingBox())!;
    expect(Math.abs(edit.x - frame.x)).toBeLessThan(2);
    // It starts where the label's box starts: a textarea is at least 100 px
    // high (app/globals.css, room for more lines while typing), so it can
    // reach below the box, and its first line lies where the label's is.
    expect(Math.abs(edit.y - frame.y)).toBeLessThan(2);
    expect(edit.height).toBeGreaterThanOrEqual(frame.height - 2);
    expect(Math.abs(edit.width - frame.width)).toBeLessThan(2);
    await page.keyboard.press("Escape");

    // The SVG export: white pills on the white sheet.
    await boardView(wb, "Exportieren … (PNG, SVG, PDF)");
    const exporting = page.getByRole("dialog", { name: "Exportieren" });
    await exporting.getByRole("radio", { name: "SVG" }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), exporting.getByRole("button", { name: "Exportieren" }).click()]);
    const svg = await readFile((await download.path())!, "utf8");
    expect(svg).toContain('class="wb-connector-pill"');
    expect(svg).toMatch(/\.wb-connector-pill\{[^}]*background:#ffffff/);
    expect(errors).toEqual([]);
  } finally {
    await command({ action: "profile.whiteboardCanvas", whiteboardCanvas: "theme" });
  }
});

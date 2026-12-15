import { test, expect, type Page } from "@playwright/test";
import { nextFrame } from "./frame-signals";

// #777: dragging stuttered on phones because every pointer event did the
// work of a whole frame – a hit test that forces the layout, a new drop
// hint in React state (a render of the whole view, and after it the FLIP
// census of every record), and in the editor a ProseMirror transaction per
// drop candidate. Now the pointer is sampled per event but looked up once
// per frame, hints render only when the target changes, the records' boxes
// are measured once per drag and the block drag remembers which boundaries
// fit. Measured without timings: the page counts its own work (hit tests,
// box reads, frames) while bursts of pointer events arrive, several per
// frame, and the drag must still land where it was let go.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  return { boot, command };
}

// Counters the page keeps for the test: animation frames, hit tests, box
// reads of records (rowDropAt and the FLIP census both read them) and of
// anything (the block drag), long tasks.
async function instrument(page: Page) {
  await page.evaluate(() => {
    const w = Object.assign(window, { __drag: { frames: 0, hits: 0, rowRects: 0, rects: 0, longTasks: 0 }, __dragOn: false });
    const tick = () => {
      if (w.__dragOn) w.__drag.frames++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    const hit = document.elementFromPoint.bind(document);
    document.elementFromPoint = (x: number, y: number) => {
      if (w.__dragOn) w.__drag.hits++;
      return hit(x, y);
    };
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (w.__dragOn) {
        w.__drag.rects++;
        if (this.getAttribute("data-row-id")) w.__drag.rowRects++;
      }
      return rect.call(this);
    };
    try {
      new PerformanceObserver((list) => {
        if (w.__dragOn) w.__drag.longTasks += list.getEntries().length;
      }).observe({ type: "longtask", buffered: false });
    } catch {}
  });
}

// `frames` animation frames with `perFrame` pointer moves each, from `from`
// to `to`, dispatched to `target` (a selector; the window when none):
// several events per frame, as a phone's touch screen sends them.
async function burst(
  page: Page,
  options: { pointerId: number; pointerType: string; from: { x: number; y: number }; to: { x: number; y: number }; frames: number; perFrame: number; target?: string },
) {
  return page.evaluate(async ({ pointerId, pointerType, from, to, frames, perFrame, target }) => {
    const w: Window & { __drag?: { frames: number; hits: number; rowRects: number; rects: number; longTasks: number }; __dragOn?: boolean } = window;
    const el = target ? document.querySelector(target) : null;
    const next = () => new Promise((done) => requestAnimationFrame(done));
    await next();
    if (!w.__drag) throw new Error("Missing drag counters");
    for (const key of Object.keys(w.__drag)) Object.assign(w.__drag, { [key]: 0 });
    w.__dragOn = true;
    const steps = frames * perFrame;
    let n = 0;
    for (let f = 0; f < frames; f++) {
      for (let i = 0; i < perFrame; i++) {
        n++;
        const event = new PointerEvent("pointermove", {
          pointerId,
          pointerType,
          isPrimary: true,
          bubbles: true,
          cancelable: true,
          clientX: from.x + ((to.x - from.x) * n) / steps,
          clientY: from.y + ((to.y - from.y) * n) / steps,
          buttons: 1,
        });
        (el || window).dispatchEvent(event);
      }
      await next();
    }
    await next();
    w.__dragOn = false;
    return { ...w.__drag, events: steps };
  }, options);
}

const pointerAt = (page: Page, selector: string, type: string, x: number, y: number, pointerType: string) =>
  page.locator(selector).evaluate(
    (el, { type, x, y, pointerType }) =>
      el.dispatchEvent(
        new PointerEvent(type, { pointerId: 7, pointerType, isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1 }),
      ),
    { type, x, y, pointerType },
  );

test("a record dragged across a 200-row table: once per frame, boxes measured once, lands where dropped", async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await signIn(page);
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Viele ${Date.now()}`, kind: "database" });
  const { database } = await (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: database.version,
    fields: [{ id: "title", name: "Name", type: "text" }],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const ids: string[] = [];
  for (let i = 0; i < 200; i++) ids.push((await command({ action: "row.create", pageId: p.id, cells: { title: `Zeile ${String(i + 1).padStart(3, "0")}` } })).id);
  await page.goto(`/#page=${p.id}`);
  const rows = ".data-table tbody tr[data-row-id]";
  await expect(page.locator(rows).first()).toBeVisible();
  expect(await page.locator(rows).count()).toBeGreaterThanOrEqual(100);
  await page.waitForTimeout(500);
  await instrument(page);
  const touch = info.project.name === "mobile";
  const pointerType = touch ? "touch" : "mouse";
  // Row 3 by its handle, onto row 6 (above its middle).
  const handle = `tr[data-row-id="${ids[2]}"] .row-order-handle`;
  // From the top of the table, so the target is on screen (not under the
  // phone's tab bar, where the page would scroll): on a phone the table
  // starts below the view's chips and tools.
  await page.locator(".main-scroll").evaluate((el) => {
    const table = el.querySelector(".data-table")!;
    const top = table.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    el.scrollTo({ top: Math.max(0, top), behavior: "instant" });
  });
  await page.waitForTimeout(200);
  const h = (await page.locator(handle).boundingBox())!;
  const start = { x: h.x + h.width / 2, y: h.y + h.height / 2 };
  await pointerAt(page, handle, "pointerdown", start.x, start.y, pointerType);
  // A finger holds first (#166); the mouse moves past its threshold.
  if (touch) await page.waitForTimeout(450);
  await page.evaluate(({ x, y, pointerType }) => window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 7, pointerType, bubbles: true, cancelable: true, clientX: x, clientY: y + 12, buttons: 1 })), { ...start, pointerType });
  await expect(page.locator(".pointer-drag-preview")).toHaveCount(1);
  const target = (await page.locator(`tr[data-row-id="${ids[5]}"]`).boundingBox())!;
  const end = { x: start.x + 30, y: target.y + 4 };
  const counts = await burst(page, { pointerId: 7, pointerType, from: { x: start.x, y: start.y + 12 }, to: end, frames: 30, perFrame: 6 });
  console.log(`[${info.project.name}] row drag`, JSON.stringify(counts));
  await expect(page.locator(`tr[data-row-id="${ids[5]}"]`)).toHaveClass(/order-drop-before/);
  // One hit test per frame (not per event), and no census of all records
  // per move: a few box reads per frame at most.
  expect(counts.hits).toBeLessThanOrEqual(counts.frames + 2);
  expect(counts.hits).toBeLessThan(counts.events / 3);
  expect(counts.rowRects).toBeLessThanOrEqual(2 * counts.frames + 2);
  await page.evaluate(({ x, y, pointerType }) => window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 7, pointerType, bubbles: true, cancelable: true, clientX: x, clientY: y })), { ...end, pointerType });
  await expect(page.locator(".pointer-drag-preview")).toHaveCount(0);
  // Before row 6.
  const expected = [ids[0], ids[1], ids[3], ids[4], ids[2], ids[5], ids[6]];
  const shown = () => page.locator(rows).evaluateAll((els) => els.slice(0, 7).map((e) => e.dataset.rowId));
  await expect.poll(shown).toEqual(expected);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await expect.poll(shown).toEqual(expected);
  expect(errors).toEqual([]);
});

test("a block dragged in a long document: one lookup per frame, lands where dropped", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await signIn(page);
  const paragraphs = Array.from({ length: 300 }, (_, i) => `<p>Absatz ${i + 1}</p>`).join("");
  const p = await command({ action: "page.import", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Lang ${Date.now()}`, content: paragraphs, format: "html" });
  await page.goto(`/#page=${p.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toContainText("Absatz 300");
  await page.waitForTimeout(500);
  const touch = info.project.name === "mobile";
  const first = editor.getByText("Absatz 2", { exact: true });
  await first.scrollIntoViewIfNeeded();
  const handle = page.getByRole("button", { name: /Blockaktionen: .*Absatz 2$/ });
  if (!touch) await first.hover();
  else await first.tap();
  await expect(handle).toBeVisible();
  const h = (await handle.boundingBox())!;
  const start = { x: h.x + h.width / 2, y: h.y + h.height / 2 };
  const nine = (await editor.getByText("Absatz 9", { exact: true }).boundingBox())!;
  const ten = (await editor.getByText("Absatz 10", { exact: true }).boundingBox())!;
  // In the gap between "Absatz 9" and "Absatz 10".
  const end = { x: nine.x + 20, y: (nine.y + nine.height + ten.y) / 2 };
  await instrument(page);
  // Real input for the press (pointer capture), then bursts of moves to
  // the handle that holds the pointer.
  await page.evaluate(() => {
    const w: Window & { __pid?: number } = window;
    return window.addEventListener("pointerdown", (e) => (w.__pid = e.pointerId), { capture: true, once: true });
  });
  const cdp = touch ? await page.context().newCDPSession(page) : null;
  if (cdp) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...start, id: 1 }] });
    await page.waitForTimeout(450);
  } else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
  }
  const pointerId = await page.evaluate(() => {
    const w: Window & { __pid?: number } = window;
    if (w.__pid === undefined) throw new Error("Missing __pid");
    return w.__pid;
  });
  const marker = await handle.evaluate((el) => {
    el.setAttribute("data-burst-target", "");
    return "[data-burst-target]";
  });
  const counts = await burst(page, { pointerId, pointerType: touch ? "touch" : "mouse", from: start, to: end, frames: 30, perFrame: 6, target: marker });
  console.log(`[${info.project.name}] block drag`, JSON.stringify(counts));
  await expect(page.locator(".document-block-drop")).toBeVisible();
  // The lookup measures the surface and the receiving block: two or three
  // box reads per frame, not per event (before #777: over 200 here).
  expect(counts.rects).toBeLessThanOrEqual(3 * counts.frames + 10);
  expect(counts.rects).toBeLessThan(counts.events);
  if (cdp) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...end, id: 1 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else {
    await page.mouse.move(end.x, end.y);
    await page.mouse.up();
  }
  await expect(editor.locator("p").nth(8)).toHaveText("Absatz 2");
  await expect(editor.locator("p").nth(7)).toHaveText("Absatz 9");
  expect(errors).toEqual([]);
});

test("a home widget held near the bottom edge keeps the page scrolling while the finger rests", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "A finger on a phone.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot } = await signIn(page);
  for (let i = 0; i < 2; i++)
    await page.request.post("/api/command", { headers: { origin }, data: { action: "home.reset", workspaceId: boot.workspace.id, scope: "personal" } });
  await page.goto("/#home");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Anpassen" }).click();
  const handle = page.getByRole("button", { name: "Begrüßung verschieben" });
  await expect(handle).toBeVisible();
  const main = page.locator(".main-scroll");
  await main.evaluate((el) => el.scrollTo({ top: 0, behavior: "instant" }));
  const room = await main.evaluate((el) => el.scrollHeight - el.clientHeight);
  test.skip(room < 200, "The start page does not scroll on this screen.");
  const box = (await main.boundingBox())!;
  const h = (await handle.boundingBox())!;
  const start = { x: h.x + h.width / 2, y: h.y + h.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...start, id: 1 }] });
  await page.waitForTimeout(450);
  // Down to just above the bottom edge in a few moves, then the finger rests.
  const edge = { x: start.x, y: box.y + box.height - 12 };
  for (let i = 1; i <= 6; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: start.x, y: start.y + ((edge.y - start.y) * i) / 6, id: 1 }] });
    await nextFrame(page);
  }
  const resting = await main.evaluate((el) => el.scrollTop);
  await page.waitForTimeout(400);
  const later = await main.evaluate((el) => el.scrollTop);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  // Not a single move meanwhile, and still the page went on scrolling.
  expect(later - resting).toBeGreaterThan(40);
  // The widget moved in the DOM before release. The drag must still end.
  await expect(page.locator(".home-grid")).not.toHaveClass(/\bdragging\b/);
  expect(errors).toEqual([]);
});

import { z } from "zod";
import { test, expect, type CDPSession, type Locator, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { nextFrame } from "./frame-signals";
import type { JsonValue } from "../../modules/shared/json-value";

// Handwriting on flashcards (#812): a drawing block in a record's document
// (drawn with the mouse on a desktop, a finger on a phone) is the card's
// answer and shows as a picture in the focus mode; the "Notizzettel" over
// the card takes a pen or a finger without moving the card, is cleared by
// "Leeren" and with the next card, and Escape closes it before the session.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
type Point = { x: number; y: number };
const strokes = (scope: Locator) => scope.locator(".ink-strokes > g[clip-path] > path:not(.ink-draft):not(.ink-lasso)");

async function deck(page: Page, name: string, back: Record<string, JsonValue | undefined>, rows: Record<string, string>[]) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const pageId = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: name, kind: "database", databaseKind: "empty" })).id;
  const db = (await (await page.request.get(`/api/pages/${pageId}`)).json()).database;
  await command({
    action: "database.update",
    pageId,
    version: db.version,
    fields: [
      { id: "title", name: "Wort", type: "text" },
      { id: "answer", name: "Übersetzung", type: "text" },
    ],
    views: [
      { id: "study", name: "Lernen", type: "study", filters: [], sorts: [], default: true },
      { id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] },
    ],
  });
  await command({ action: "study.settings", pageId, settings: { version: 1, front: { field: "title" }, back } });
  const ids: string[] = [];
  for (const cells of rows) ids.push(createdResult(await command({ action: "row.create", pageId, cells })).id);
  return { pageId, ids };
}
const line = (from: Point, to: Point, steps = 10) => Array.from({ length: steps + 1 }, (_, i) => ({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }));
// A stroke with the mouse, or with a finger through CDP touch events.
async function stroke(page: Page, cdp: CDPSession | null, points: Point[]) {
  if (!cdp) {
    await page.mouse.move(points[0].x, points[0].y);
    await page.mouse.down();
    for (const p of points.slice(1)) await page.mouse.move(p.x, p.y);
    await page.mouse.up();
    return;
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...points[0], id: 1 }] });
  for (const p of points.slice(1)) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...p, id: 1 }] });
    await nextFrame(page);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
async function startStudy(page: Page, pageId: string) {
  await page.goto(`/#page=${pageId}`);
  // Fresh counts (the deck was open behind the record).
  await page.reload();
  await page.getByRole("button", { name: "Lernen starten" }).click();
  const focus = page.getByRole("dialog", { name: /^Lernen: / });
  await expect(focus.locator(".study-front")).toBeVisible();
  return focus;
}

test("a drawing in a record's document is the card's answer in the focus mode", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mobile = info.project.name === "mobile";
  // The whole document is the answer (no rule in it).
  const { pageId, ids } = await deck(page, `Kanji ${info.project.name} ${Date.now()}`, { document: "below" }, [{ title: "水" }]);
  await page.goto(`/#page=${pageId}&row=${ids[0]}`);
  const record = page.getByRole("dialog", { name: "Eintrag" });
  const editor = record.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible({ timeout: 30_000 });
  if (mobile) await editor.tap();
  else await editor.click();
  await page.keyboard.type("/zeichnen");
  await expect(page.getByRole("option", { name: /Zeichnen/ }).first()).toBeVisible();
  await page.keyboard.press("Enter");
  const block = record.locator(".ink-block");
  await expect(block.locator(".ink-layer")).toHaveCount(1, { timeout: 15_000 });
  await expect(block).toHaveClass(/is-active/);
  const box = (await block.locator(".ink-block-surface").boundingBox())!;
  const cdp = mobile ? await page.context().newCDPSession(page) : null;
  await stroke(page, cdp, line({ x: box.x + 40, y: box.y + 40 }, { x: box.x + Math.min(260, box.width - 40), y: box.y + 90 }));
  await expect(strokes(block)).toHaveCount(1);
  // Saved as the record's ink, and the block is in the record's document.
  await expect
    .poll(async () => Object.keys(z.record(z.string(), z.number()).parse((await (await page.request.get(`/api/pages/${pageId}/ink?row=${ids[0]}`)).json()).versions || {})).length, { timeout: 20_000 })
    .toBe(1);
  await expect
    .poll(async () => z.string().optional().parse((await (await page.request.get(`/api/pages/${pageId}/rows/${ids[0]}`)).json()).html)?.includes("data-ink-block"), { timeout: 20_000 })
    .toBe(true);

  const focus = await startStudy(page, pageId);
  await expect(focus.locator(".study-front")).toContainText("水");
  if (mobile) await focus.getByRole("button", { name: /Antwort zeigen/ }).tap();
  else await page.keyboard.press("Space");
  const picture = focus.locator(".study-back .ink-block-static svg.ink-block-picture");
  await expect(picture).toBeVisible();
  await expect(picture.locator("path").first()).toBeAttached();
  await page.screenshot({ path: `test-results/study-handwriting-${info.project.name}.png` });
  expect(errors).toEqual([]);
});

test("the scratchpad over the card: write, clear, blank with the next card, Escape closes it first", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mobile = info.project.name === "mobile";
  const { pageId } = await deck(page, `Notizzettel ${info.project.name} ${Date.now()}`, { field: "answer" }, [
    { title: "一", answer: "eins" },
    { title: "二", answer: "zwei" },
  ]);
  const focus = await startStudy(page, pageId);
  const toggle = focus.getByRole("button", { name: "Notizzettel", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  if (mobile) await toggle.tap();
  else await page.keyboard.press("s");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  const pad = focus.locator(".study-scratchpad");
  await expect(pad.locator(".ink-layer")).toHaveCount(1, { timeout: 15_000 });
  const bar = pad.getByRole("toolbar", { name: "Notizzettel" });
  await expect(bar.getByRole("button", { name: "Stift" })).toHaveAttribute("aria-pressed", "true");
  await expect(bar.getByRole("button", { name: "Notizzettel leeren" })).toBeDisabled();

  const scroller = focus.locator(".study-focus-main");
  const scrollBefore = await scroller.evaluate((el) => el.scrollTop);
  const box = (await pad.boundingBox())!;
  const cdp = mobile ? await page.context().newCDPSession(page) : null;
  // Writing neither reveals the card nor moves it.
  await stroke(page, cdp, line({ x: box.x + 30, y: box.y + box.height / 2 }, { x: box.x + box.width / 2, y: box.y + box.height / 2 + 60 }));
  await expect(strokes(pad)).toHaveCount(1);
  await expect(focus.locator(".study-card")).not.toHaveClass(/revealed/);
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(scrollBefore);
  await page.screenshot({ path: `test-results/study-scratchpad-${info.project.name}.png` });
  // Eraser: a stroke across it takes it away.
  await bar.getByRole("button", { name: "Radierer" }).click();
  await expect(bar.getByRole("button", { name: "Radierer" })).toHaveAttribute("aria-pressed", "true");
  await stroke(page, cdp, line({ x: box.x + box.width / 4, y: box.y + box.height / 2 - 40 }, { x: box.x + box.width / 4 + 10, y: box.y + box.height / 2 + 120 }, 20));
  await expect(strokes(pad)).toHaveCount(0);
  await bar.getByRole("button", { name: "Stift" }).click();
  await stroke(page, cdp, line({ x: box.x + 40, y: box.y + 60 }, { x: box.x + 200, y: box.y + 120 }));
  await expect(strokes(pad)).toHaveCount(1);
  await bar.getByRole("button", { name: "Notizzettel leeren" }).click();
  await expect(strokes(pad)).toHaveCount(0);
  await stroke(page, cdp, line({ x: box.x + 40, y: box.y + 60 }, { x: box.x + 200, y: box.y + 120 }));
  await expect(strokes(pad)).toHaveCount(1);

  // The next card: the scratchpad stays open, blank.
  await focus.getByRole("button", { name: /Antwort zeigen/ }).click();
  await expect(focus.locator(".study-back")).toContainText("eins");
  await focus.getByRole("button", { name: /^Gut/ }).click();
  await expect(focus.locator(".study-front")).toContainText("二");
  await expect(pad.locator(".ink-layer")).toHaveCount(1);
  await expect(strokes(pad)).toHaveCount(0);

  // Escape closes the scratchpad, then the session.
  await page.keyboard.press("Escape");
  await expect(pad).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(focus).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(focus).toBeHidden();
  expect(errors).toEqual([]);
});

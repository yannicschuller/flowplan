import { test, expect, type Locator, type Page } from "@playwright/test";
import * as Y from "yjs";
import { boardInsert } from "./whiteboard-ui";

// On phones what the board opens beside an element is a sheet from the bottom
// (components/whiteboard/board-sheet.tsx, #2069): the menus of the style bar,
// a comment's thread, the timeline's editor. Its keys are not the board's.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, title: string, items: Record<string, Record<string, unknown>> = {}) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.onboarded", workspaceId: boot.workspace.id });
  const board = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "whiteboard" });
  const data = await (await page.request.get(`/api/pages/${board.id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  for (const [id, props] of Object.entries(items)) {
    const map = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(props)) map.set(k, v);
    doc.getMap("items").set(id, map);
  }
  await command({ action: "whiteboard.sync", pageId: board.id, generation: data.whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64") });
  await page.addInitScript(([key, value]) => {
    if (location.protocol !== "about:") localStorage.setItem(key, value);
  }, [`flowplan-board-view:${board.id}`, JSON.stringify({ x: -40, y: -240, zoom: 1 })] as const);
  await page.goto(`/#page=${board.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  await expect(wb.locator(".wb-canvas")).toBeVisible();
  return { wb, close: () => command({ action: "page.delete", pageId: board.id }) };
}

// A titled sheet on the bottom edge, as wide as the phone.
async function expectSheet(page: Page, sheet: Locator, title: string) {
  await expect(sheet).toHaveClass(/modal-sheet/);
  await expect(sheet.getByRole("heading", { name: title })).toBeVisible();
  const phone = page.viewportSize()!;
  await expect(async () => {
    const box = (await sheet.boundingBox())!;
    expect(box.x).toBeLessThanOrEqual(1);
    expect(box.x + box.width).toBeGreaterThanOrEqual(phone.width - 1);
    expect(Math.abs(box.y + box.height - phone.height)).toBeLessThanOrEqual(1);
  }).toPass({ timeout: 5000 });
  expect(await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
}

test("phones: the style bar's menus and a comment are sheets, their keys not the board's", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { wb, close } = await setup(page, `Blätter ${Date.now()}`, {
    note: { type: "sticky", x: 0, y: 0, w: 160, h: 160, z: 1, text: "Zettel" },
    pin: { type: "comment", x: 240, y: 20, w: 32, h: 32, z: 2, messages: [{ id: "m1", author: "jonas", name: "Jonas Weber", at: Date.UTC(2026, 0, 5, 9), text: "Passt das so?" }] },
  });
  const note = wb.locator(".wb-sticky", { hasText: "Zettel" });
  await note.tap();
  const bar = wb.getByRole("toolbar", { name: "Element gestalten" });
  for (const [button, title] of [["Mehr", "Mehr"], ["Tags", "Tags"]]) {
    await bar.getByRole("button", { name: button, exact: true }).tap();
    const sheet = page.getByRole("dialog", { name: title, exact: true });
    await expectSheet(page, sheet, title);
    // Delete on a button of the sheet left the board without its note.
    await sheet.getByRole("button", { name: "Schließen", exact: true }).focus();
    await page.keyboard.press("Delete");
    await expect(note).toBeVisible();
    // A tap beside it closes it; the note stays selected.
    await page.locator(".modal-overlay").tap({ position: { x: 180, y: 40 } });
    await expect(sheet).toHaveCount(0);
    await expect(bar).toBeVisible();
  }
  // The colour picker's hue is as easy to hit here as in the pen's panel.
  await bar.getByRole("button", { name: "Eigene Zettelfarbe", exact: true }).tap();
  const colour = page.getByRole("dialog", { name: "Eigene Zettelfarbe", exact: true });
  await expectSheet(page, colour, "Eigene Zettelfarbe");
  expect(Math.round((await colour.getByRole("slider", { name: "Farbton" }).boundingBox())!.height)).toBeGreaterThanOrEqual(44);
  await page.locator(".modal-overlay").tap({ position: { x: 180, y: 40 } });
  await expect(colour).toHaveCount(0);
  const height = async () => Math.round((await wb.boundingBox())!.height);
  const full = await height();
  await wb.locator('[data-item="pin"]').tap();
  const comment = page.getByRole("dialog", { name: "Kommentar", exact: true });
  await expectSheet(page, comment, "Kommentar");
  await expect(comment).toContainText("Passt das so?");
  // The thread's field shrank the board to its upper half.
  expect(await height()).toBeGreaterThanOrEqual(full);
  await comment.getByRole("button", { name: "Schließen", exact: true }).tap();
  await expect(comment).toHaveCount(0);
  await expect(wb.locator('[data-item="pin"]')).toBeVisible();
  await close();
});

test("phones: a timeline's bar in the editor, its bin beside the title, equal heights", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { wb, close } = await setup(page, `Zeitleiste ${Date.now()}`);
  await boardInsert(wb, "Zeitleiste");
  await expect(wb.locator(".wb-item.wb-timeline")).toHaveCount(1);
  await wb.getByRole("button", { name: "Zeitleiste bearbeiten" }).tap();
  const editor = page.getByRole("dialog", { name: "Zeitleiste bearbeiten" });
  await expectSheet(page, editor, "Zeitleiste bearbeiten");
  const row = editor.getByRole("list", { name: "Balken" }).getByRole("listitem").first();
  const box = async (el: Locator) => (await el.boundingBox())!;
  const title = await box(row.getByLabel("Titel des Balkens")),
    bin = await box(row.getByRole("button", { name: "Balken löschen" })),
    colours = await box(row.getByRole("radiogroup", { name: "Farbe" }));
  expect(bin.x).toBeGreaterThanOrEqual(title.x + title.width);
  expect(Math.abs(bin.y + bin.height / 2 - title.y - title.height / 2)).toBeLessThanOrEqual(1);
  const fields = [title, await box(row.locator(".fp-select")), await box(row.getByLabel("Beginn")), await box(row.getByLabel("Ende"))];
  for (const field of fields) expect(Math.abs(field.height - title.height)).toBeLessThanOrEqual(1);
  expect(title.height).toBeGreaterThanOrEqual(44);
  // The colours have a line of their own below all of it.
  for (const above of [...fields, bin]) expect(colours.y).toBeGreaterThanOrEqual(above.y + above.height);
  await close();
});

import { z } from "zod";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
// sharp is loaded inside the tests (playwright.config.ts: CommonJS modules).
const load = async () => (await import("sharp")).default;

// #804: pictures are cropped (handles, keyboard), turned and mirrored in the
// image tools, kept as settings of the block (the file stays as it is) and
// reset; covers get the same.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// Four colours: red top left, green top right, blue bottom left, white
// bottom right (480 × 240).
const COLOURS = { red: [224, 49, 49], green: [47, 158, 68], blue: [28, 126, 214], white: [255, 255, 255] } as const;
type Colour = keyof typeof COLOURS;
async function quadrants() {
  const raw = Buffer.alloc(480 * 240 * 3);
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 480; x++) raw.set(COLOURS[y < 120 ? (x < 240 ? "red" : "green") : x < 240 ? "blue" : "white"], (y * 480 + x) * 3);
  return await (await load())(raw, { raw: { width: 480, height: 240, channels: 3 } }).png().toBuffer();
}
// The colour shown at (u, v) of an element (shares of its box).
async function colourAt(element: Locator, u: number, v: number): Promise<Colour> {
  const shot = await element.screenshot({ animations: "disabled" });
  const { data, info } = await (await load())(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const x = Math.floor(u * info.width),
    y = Math.floor(v * info.height);
  const pixel = data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3);
  let best: Colour = "red",
    distance = Infinity;
  for (const name of ["red", "green", "blue", "white"] as const) {
    const c = COLOURS[name];
    const d = (pixel[0] - c[0]) ** 2 + (pixel[1] - c[1]) ** 2 + (pixel[2] - c[2]) ** 2;
    if (d < distance) [best, distance] = [name, d];
  }
  return best;
}
// Every running animation of the page finished (a dialog sliding in).
async function settled(page: Page) {
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
}
async function drag(page: Page, handle: Locator, toX: number, toY: number) {
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move((box.x + box.width / 2 + toX) / 2, (box.y + box.height / 2 + toY) / 2, { steps: 4 });
  await page.mouse.move(toX, toY, { steps: 4 });
  await page.mouse.up();
}

async function setup(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${Date.now()}`, kind: "document" },
  });
  const pageId = createdResult(await created.json()).id;
  const upload = async (purpose?: string) => {
    const response = await page.request.post("/api/upload", {
      headers: { origin },
      multipart: { pageId, ...(!!purpose && { purpose }), file: { name: "farben.png", mimeType: "image/png", buffer: await quadrants() } },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return z.string().parse((await response.json()).url);
  };
  return { pageId, upload };
}

test("images: crop by dragging and by keyboard, turn, mirror, keep after a reload and reset (#804)", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { pageId, upload } = await setup(page, "Zuschneiden");
  const src = await upload();
  const { htmlState } = await import("../../modules/document-model/document-server");
  const generation = (await (await page.request.get(`/api/pages/${pageId}`)).json()).generation;
  const sync = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "document.sync", pageId, generation, update: Buffer.from(htmlState(`<p>Vorher.</p><img src="${src}" alt="farben.png" width="320"><p>Danach.</p>`)).toString("base64") },
  });
  expect(sync.ok()).toBe(true);
  await page.goto(`/#page=${pageId}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const image = editor.locator("img").first();
  await expect(image).toBeVisible({ timeout: 30_000 });
  const toolbar = page.getByRole("toolbar", { name: "Bild", exact: true });
  const shown = editor.locator(".fp-view").first();
  const showToolbar = async (target: Locator = image) => {
    if (info.project.name !== "mobile") return target.hover();
    if (await toolbar.isVisible()) return;
    await page.waitForTimeout(600);
    await target.tap();
  };

  // Crop and rotate: buttons in the bar, or in "…" on narrow images (phones).
  const more = () => toolbar.getByRole("button", { name: "Weitere Bildaktionen", exact: true });
  const sheet = page.getByRole("menu").or(page.locator(".block-menu-sheet"));
  const openCrop = async () => {
    const button = toolbar.getByRole("button", { name: "Zuschneiden", exact: true });
    if (await button.isVisible()) return button.click();
    await more().click();
    await sheet.getByRole("menuitem", { name: "Zuschneiden", exact: true }).click();
  };
  const rotateBy = async (item: string) => {
    const button = toolbar.getByRole("button", { name: "Drehen", exact: true });
    if (await button.isVisible()) await button.click();
    else await more().click();
    await sheet.getByRole("menuitem", { name: item, exact: true }).click();
  };

  // Cropping by dragging: the right edge to the middle keeps the left half.
  await showToolbar();
  await openCrop();
  const dialog = page.getByRole("dialog", { name: "Bild zuschneiden", exact: true });
  await expect(dialog).toBeVisible();
  const stage = dialog.locator(".image-crop-box");
  await expect(stage).toBeVisible();
  // On a phone the dialog slides in: measured once it rests.
  await settled(page);
  const area = (await stage.boundingBox())!;
  await expect(dialog.getByText("Ausschnitt: 480 × 240 Pixel")).toBeVisible();
  await drag(page, dialog.getByRole("button", { name: "Rechter Rand", exact: true }), area.x + area.width / 2, area.y + area.height / 2);
  await expect(dialog.getByText(/^Ausschnitt: 2(3[6-9]|4[0-4]) × 240 Pixel$/)).toBeVisible();
  await page.screenshot({ path: `test-results/image-crop/${info.project.name}-dialog.png` });
  await dialog.getByRole("button", { name: "Fertig", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(editor.locator("img[data-crop]")).toHaveCount(1);
  await expect(shown).toBeVisible();
  const half = (await shown.boundingBox())!;
  expect(Math.abs(half.width / half.height - 1)).toBeLessThan(0.03);
  expect(await colourAt(shown, 0.5, 0.25)).toBe("red");
  expect(await colourAt(shown, 0.5, 0.75)).toBe("blue");

  // Turned a quarter to the right: blue comes left, red right.
  await showToolbar(shown);
  await rotateBy("90° nach rechts drehen");
  await expect(editor.locator("img[data-rotate='90']")).toHaveCount(1);
  expect(await colourAt(shown, 0.25, 0.5)).toBe("blue");
  expect(await colourAt(shown, 0.75, 0.5)).toBe("red");
  // Mirrored: red left again, blue right.
  await showToolbar(shown);
  await rotateBy("Horizontal spiegeln");
  await expect(editor.locator("img[data-flip='h']")).toHaveCount(1);
  expect(await colourAt(shown, 0.25, 0.5)).toBe("red");
  expect(await colourAt(shown, 0.75, 0.5)).toBe("blue");
  await page.screenshot({ path: `test-results/image-crop/${info.project.name}-turned.png` });

  // Kept after a reload (block settings in the document).
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(shown).toBeVisible({ timeout: 30_000 });
  await expect(editor.locator("img[data-crop][data-rotate='90'][data-flip='h']")).toHaveCount(1);
  expect(await colourAt(shown, 0.25, 0.5)).toBe("red");
  expect(await colourAt(shown, 0.75, 0.5)).toBe("blue");
  // The file itself is the original.
  const file = await (await load())(Buffer.from(await (await page.request.get(src)).body())).metadata();
  expect([file.width, file.height]).toEqual([480, 240]);

  // Cropping by keyboard: a handle moves with the arrow keys (Shift: bigger
  // steps), the size is announced, Enter applies.
  await showToolbar(shown);
  await openCrop();
  await expect(dialog).toBeVisible();
  const size = dialog.locator(".image-crop-size");
  await expect(size).toHaveText(/^Ausschnitt: 240 × 2(3[6-9]|4[0-4]) Pixel$/);
  const start = await size.textContent();
  const left = dialog.getByRole("button", { name: "Linker Rand", exact: true });
  await left.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("ArrowRight");
  // 11 % less wide: announced once it rests.
  await expect(size).toHaveText(/^Ausschnitt: 21[0-9] × 2(3[6-9]|4[0-4]) Pixel$/);
  expect(await size.textContent()).not.toBe(start);
  await expect(left).toBeFocused();
  const before = await editor.locator("img[data-crop]").getAttribute("data-crop");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => await editor.locator("img[data-crop]").getAttribute("data-crop")).not.toBe(before);
  const narrower = (await shown.boundingBox())!;
  expect(narrower.width).toBeLessThan(narrower.height);

  // Escape cancels.
  await showToolbar(shown);
  await openCrop();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "1:1", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect((await shown.boundingBox())!.width).toBeCloseTo(narrower.width, 0);

  // Reset: the whole picture again.
  await showToolbar(shown);
  await rotateBy("Zurücksetzen");
  await expect(editor.locator("img[data-crop], img[data-rotate], img[data-flip]")).toHaveCount(0);
  await expect(editor.locator(".fp-view")).toHaveCount(0);
  // Below the image's bar: on a phone it lies over the picture's top edge
  // (its background is opaque).
  expect(await colourAt(image, 0.25, 0.4)).toBe("red");
  expect(await colourAt(image, 0.75, 0.4)).toBe("green");
  expect(errors).toEqual([]);
});

test("covers: crop and turn in the cover dialog, kept with the page (#804)", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { pageId, upload } = await setup(page, "Cover zuschneiden");
  const src = await upload("cover");
  await page.request.post("/api/command", { headers: { origin }, data: { action: "page.update", pageId, patch: { cover: src } } });
  const read = async () => z.string().parse((await (await page.request.get(`/api/pages/${pageId}`)).json()).page.cover);
  await page.goto(`/#page=${pageId}`);
  await expect(page.getByAltText("Seiten-Cover")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Cover ändern", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Cover auswählen", exact: true });
  await picker.getByRole("button", { name: "Zuschneiden", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Bild zuschneiden", exact: true });
  const stage = dialog.locator(".image-crop-box");
  await expect(stage).toBeVisible();
  // On a phone the dialog slides in: measured once it rests.
  await settled(page);
  const area = (await stage.boundingBox())!;
  // The right half only: green over white.
  await drag(page, dialog.getByRole("button", { name: "Linker Rand", exact: true }), area.x + area.width / 2, area.y + area.height / 2);
  await expect(dialog.getByText(/^Ausschnitt: 2(3[6-9]|4[0-4]) × 240 Pixel$/)).toBeVisible();
  await dialog.getByRole("button", { name: "Fertig", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(picker.locator(".cover-preview .fp-cover-view")).toBeVisible();
  await picker.getByRole("button", { name: "90° nach rechts drehen", exact: true }).click();
  await picker.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(picker).toHaveCount(0);
  // The right half (to a pixel or two), turned with the picture – the crop
  // is kept in the turned picture: its lower half.
  await expect.poll(read).toMatch(/#crop=0,0\.(49\d*|5|50\d*),1,0\.(49\d*|5|50\d*)&rotate=90$/);
  expect((await read()).startsWith(`${src}#`)).toBe(true);
  // Turned right, the right half shows white on the left, green on the right.
  const cover = page.locator(".page-cover .fp-cover-view .fp-view");
  await expect(cover).toBeVisible();
  const frame = page.locator(".page-cover");
  expect(await colourAt(frame, 0.1, 0.5)).toBe("white");
  expect(await colourAt(frame, 0.9, 0.5)).toBe("green");
  await page.screenshot({ path: `test-results/image-crop/${info.project.name}-cover.png` });
  await page.reload();
  await expect(cover).toBeVisible({ timeout: 30_000 });
  // Reset in the dialog.
  await page.getByRole("button", { name: "Cover ändern", exact: true }).click();
  await picker.getByRole("button", { name: "Zurücksetzen", exact: true }).click();
  await picker.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect.poll(read).toBe(src);
  await expect(page.locator(".page-cover .fp-cover-view")).toHaveCount(0);
  expect(errors).toEqual([]);
});

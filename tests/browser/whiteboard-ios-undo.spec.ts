// The system's undo and redo on iPhone and iPad in whiteboards (#1465,
// modules/whiteboards/ui/system-undo.tsx): a hidden field without keyboard
// takes the focus after a tap on the board, and the gestures' beforeinput
// (historyUndo / historyRedo) undoes and redoes the board's steps. The
// gesture itself cannot be made here; its event is dispatched instead.
import { test, expect, type Page } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

async function setup(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.onboarded" });
  const board = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "whiteboard" });
  return { command, board };
}

const gesture = (page: Page, inputType: "historyUndo" | "historyRedo") =>
  page.evaluate((inputType) => {
    const field = document.querySelector(".wb-undo-sink")!;
    field.dispatchEvent(new InputEvent("beforeinput", { inputType, bubbles: true, cancelable: true }));
  }, inputType);

test.describe("iPhone", () => {
  test.use({ userAgent: IPHONE });
  test.beforeEach(async ({ page }) => {
    // Chromium keeps its own platform in the client hints; as on an iPhone,
    // only the user agent speaks. Past the hint that Flowplan is also an
    // app (modules/mobile/ui/app-promo.tsx).
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "userAgentData", { value: undefined });
      localStorage.setItem("flowplan-app-promo", "1");
    });
  });

  test("system undo and redo gestures undo and redo the board's steps", async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "Touch");
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const { command, board } = await setup(page, `iOS-Undo ${Date.now()}`);
    await page.goto(`/#page=${board.id}`);
    const wb = page.getByLabel("Whiteboard", { exact: true });
    await expect(wb).toBeVisible();
    const skip = page.getByRole("button", { name: "Überspringen" });
    if (await skip.isVisible()) await skip.click();
    const dock = wb.getByRole("toolbar", { name: "Werkzeuge" });
    const sink = wb.locator(".wb-undo-sink");
    await expect(sink).toHaveCount(1);
    await expect(sink).toHaveAttribute("inputmode", "none");
    await expect(sink).toHaveAttribute("tabindex", "-1");
    const tapBoard = async (dx: number, dy: number) => {
      const now = (await wb.locator(".wb-canvas").boundingBox())!;
      await page.touchscreen.tap(now.x + dx, now.y + dy);
    };
    const canvas = (await wb.locator(".wb-canvas").boundingBox())!;
    // A shape, then a tap on the empty board: the field has the focus, the
    // phone's keyboard button stays away, the board's step is mirrored.
    await dock.getByRole("button", { name: "Form", exact: true }).tap();
    await wb.getByRole("menu", { name: "Formen" }).getByRole("menuitemradio").first().tap();
    await tapBoard(canvas.width / 2, canvas.height / 2);
    await expect(wb.locator(".wb-shape")).toHaveCount(1);
    await dock.getByRole("button", { name: "Auswählen", exact: true }).tap();
    await tapBoard(30, canvas.height - 120);
    await expect(sink).toBeFocused();
    await expect(page.locator(".hide-keyboard-fab")).toBeHidden();
    await expect.poll(() => sink.inputValue()).toMatch(/^·+$/);
    // Three fingers to the left, then to the right.
    await gesture(page, "historyUndo");
    await expect(wb.locator(".wb-shape")).toHaveCount(0);
    await gesture(page, "historyRedo");
    await expect(wb.locator(".wb-shape")).toHaveCount(1);
    // Typing into the field changes nothing; the keys are the board's
    // (Ctrl+Z from an iPad keyboard).
    const refused = await page.evaluate(() => {
      const event = new InputEvent("beforeinput", { inputType: "insertText", data: "x", bubbles: true, cancelable: true });
      document.querySelector(".wb-undo-sink")!.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(refused).toBe(true);
    await expect.poll(() => sink.inputValue()).toMatch(/^·+$/);
    await page.keyboard.press("Control+z");
    await expect(wb.locator(".wb-shape")).toHaveCount(0);
    await page.keyboard.press("Control+Shift+z");
    await expect(wb.locator(".wb-shape")).toHaveCount(1);
    // Editing a text: its field keeps the focus (and its own native undo),
    // the hidden one does not take it.
    await dock.getByRole("button", { name: "Text", exact: true }).tap();
    await tapBoard(canvas.width / 2, 120);
    const editor = wb.getByLabel("Text bearbeiten", { exact: true });
    await expect(editor).toBeFocused();
    await page.keyboard.type("Hallo");
    await page.waitForTimeout(300);
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue("Hallo");
    // Escape ends it: the board, and with it the field, has the focus again.
    await page.keyboard.press("Escape");
    await expect(sink).toBeFocused();
    expect(errors).toEqual([]);
    await command({ action: "page.delete", pageId: board.id });
  });
});

test("desktop and other systems: no hidden field", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Desktop");
  const { command, board } = await setup(page, `Kein iOS ${Date.now()}`);
  await page.goto(`/#page=${board.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  await expect(wb.locator(".wb-canvas")).toBeVisible();
  await expect(wb.locator(".wb-undo-sink")).toHaveCount(0);
  await command({ action: "page.delete", pageId: board.id });
});

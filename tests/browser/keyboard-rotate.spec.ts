import { test, expect, type Page } from "@playwright/test";
import { fakeIosKeyboard, keyboard } from "./ios-keyboard";
import { switchOn } from "./workspace-modules";

// A phone turned to landscape while the keyboard is open: the message field
// of a chat and the open note of a whiteboard stay above the keyboard.
test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// The chat is off in the demo's workspace, which other specs share: off again
// after each test (read-only-and-off.spec.ts reads what is off).
let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restore?.();
  restore = null;
});
async function signIn(page: Page) {
  await fakeIosKeyboard(page);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { boot, command };
}
// How far a field reaches out of the visible part, at the top or the bottom.
const hidden = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => {
    const box = el.getBoundingClientRect(),
      vv = window.visualViewport!;
    return Math.round(Math.max(0, vv.offsetTop - box.top, box.bottom - vv.offsetTop - vv.height));
  });
async function turn(page: Page, size = { width: 844, height: 390 }, height = 200) {
  await page.setViewportSize(size);
  await keyboard(page, height);
}

test("a chat's message field stays above the keyboard when the phone is turned", async ({ page }) => {
  const { boot } = await signIn(page);
  restore = await switchOn(page.request, boot.workspace.id, ["chat"]);
  const list = await (await page.request.get(`/api/chat/channels?workspace=${boot.workspace.id}`)).json();
  await page.goto(`/#chat/${list.channels.find((c: { general: boolean }) => c.general).id}`);
  const field = page.locator(".chat-composer textarea").first();
  await expect(field).toBeEnabled({ timeout: 60_000 });
  await field.tap();
  await keyboard(page, 336, 300);
  await page.keyboard.type("Hallo");
  await turn(page);
  await expect.poll(() => hidden(page, ".chat-composer textarea")).toBe(0);
  // And back: iOS moves the page for the field only with the next letter.
  await turn(page, { width: 390, height: 844 }, 336);
  await expect.poll(() => hidden(page, ".chat-composer textarea")).toBe(0);
  // Moved by iOS after all: no more room than what is still covered.
  await keyboard(page, 336, 336);
  await expect.poll(() => hidden(page, ".chat-composer textarea")).toBe(0);
  await expect.poll(() => page.locator(".chat-main").evaluate((el) => getComputedStyle(el).paddingBottom)).toBe("0px");
});

test("a tablet turned while writing in a chat, both ways", async ({ page }) => {
  await page.setViewportSize({ width: 834, height: 1194 });
  const { boot } = await signIn(page);
  restore = await switchOn(page.request, boot.workspace.id, ["chat"]);
  const list = await (await page.request.get(`/api/chat/channels?workspace=${boot.workspace.id}`)).json();
  await page.goto(`/#chat/${list.channels.find((c: { general: boolean }) => c.general).id}`);
  const field = page.locator(".chat-composer textarea").first();
  await expect(field).toBeEnabled({ timeout: 60_000 });
  await field.tap();
  await keyboard(page, 340, 340);
  await page.keyboard.type("Hallo");
  await turn(page, { width: 1194, height: 834 }, 420);
  await expect.poll(() => hidden(page, ".chat-composer textarea")).toBe(0);
  await turn(page, { width: 834, height: 1194 }, 340);
  await expect.poll(() => hidden(page, ".chat-composer textarea")).toBe(0);
  await expect(page.locator(".chat-main > .chat-header")).toBeVisible();
});

test("a whiteboard's open note stays above the keyboard when the phone is turned", async ({ page }) => {
  const { boot, command } = await signIn(page);
  const board = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Drehen ${Date.now()}`, kind: "whiteboard" });
  await page.goto(`/#page=${board.id}`);
  const canvas = page.locator(".wb-canvas");
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  const box = (await canvas.boundingBox())!;
  await canvas.dblclick({ position: { x: box.width / 2, y: box.height * 0.6 } });
  const field = page.locator("textarea.wb-editor");
  await expect(field).toBeFocused();
  await keyboard(page, 336);
  await page.keyboard.type("Notiz");
  await turn(page);
  // A note taller than what is left shows its beginning.
  const top = () =>
    field.evaluate((el) => {
      const vv = window.visualViewport!;
      const at = el.getBoundingClientRect().top;
      return at >= vv.offsetTop && at < vv.offsetTop + vv.height / 2;
    });
  await expect.poll(top, { timeout: 5_000 }).toBe(true);
  await expect(field).toHaveValue("Notiz");
});

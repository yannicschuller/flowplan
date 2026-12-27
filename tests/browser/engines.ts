// What differs between the browsers the specs run in: Chromium (browser.yml),
// WebKit and Firefox (other-browsers.yml).
import type { Page } from "@playwright/test";

type Point = { x: number; y: number };
const engine = (page: Page) => page.context().browser()!.browserType().name() as "chromium" | "webkit" | "firefox";

// Playwright's WebKit names itself a Mac in the user agent on every system,
// while "ControlOrMeta" is Control on Linux. The app reads the user agent
// (lib/device-os.ts) and expects ⌘ there, as in Safari.
export const appMod = (page: Page) => (engine(page) === "webkit" ? "Meta" : "ControlOrMeta");

// The text editor (Tiptap) goes by navigator.platform ("Linux …" there), so
// Control stays right, except on a Mac with a touch screen: that is an iPad
// to it, with ⌘.
export const editorMod = async (page: Page) =>
  engine(page) === "webkit" && (await page.evaluate(() => "ontouchend" in document)) ? "Meta" : "ControlOrMeta";

// A finger that rests on something, moves and lifts. Only Chromium takes
// real touches from a test (CDP); elsewhere the page gets the pointer events
// a finger sends, on the element it pressed.
export async function touchDrag(page: Page, from: Point, to: Point, beforeLift?: () => Promise<void>) {
  const steps = 6;
  const between = (i: number) => ({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps });
  if (engine(page) === "chromium") {
    const cdp = await page.context().newCDPSession(page);
    const send = (type: "touchStart" | "touchMove" | "touchEnd", at?: Point) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [{ ...at, id: 1 }] : [] });
    await send("touchStart", from);
    // A finger lifts what it moves once it has held it (#166).
    await page.waitForTimeout(450);
    for (let i = 1; i <= steps; i++) await send("touchMove", between(i));
    await beforeLift?.();
    await send("touchEnd");
    await cdp.detach();
    return;
  }
  const pressed = await page.evaluateHandle(({ x, y }) => document.elementFromPoint(x, y)!, from);
  const send = (type: string, at: Point) =>
    pressed.evaluate(
      (el, { type, at }) => {
        // No such pointer for the browser: capturing it would throw.
        const id = 99;
        const own = Element.prototype.setPointerCapture;
        Element.prototype.setPointerCapture = function (pointer) {
          if (pointer !== id) own.call(this, pointer);
        };
        el.dispatchEvent(
          new PointerEvent(type, { pointerId: id, pointerType: "touch", isPrimary: true, bubbles: true, cancelable: true, composed: true, clientX: at.x, clientY: at.y, button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1 }),
        );
        Element.prototype.setPointerCapture = own;
      },
      { type, at },
    );
  await send("pointerdown", from);
  await page.waitForTimeout(450);
  for (let i = 1; i <= steps; i++) await send("pointermove", between(i));
  await beforeLift?.();
  await send("pointerup", to);
  await pressed.dispose();
}

// What went wrong in the page's own scripts, into `errors` (a spec expects
// none at its end). WebKit also reports lines of its console that way, among
// them one per request that a reload or a move to another address cut off
// ("Fetch API cannot load … due to access control checks."): no script sees
// it, the page is gone. Requests to our own origin have no access control.
export function pageErrors(page: Page, errors: string[] = []) {
  const own = new URL(process.env.TEST_BASE_URL || "http://127.0.0.1:3000").host;
  page.on("pageerror", (e) => {
    if (engine(page) === "webkit" && e.message.startsWith(`/${own}/`) && e.message.endsWith(" due to access control checks.")) return;
    errors.push(e.message);
  });
  return errors;
}

// The clipboard. Only Chromium has permissions for it; the others let a page
// write, and what lies there is read by pasting it into a field.
export async function allowClipboard(page: Page, origin: string) {
  if (engine(page) === "chromium") await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
}
export async function readClipboard(page: Page) {
  if (engine(page) === "chromium") return page.evaluate(() => navigator.clipboard.readText());
  await page.evaluate(() => {
    const field = document.createElement("textarea");
    field.id = "read-clipboard";
    field.style.cssText = "position:fixed;top:0;left:0";
    document.body.append(field);
    field.focus();
  });
  await page.keyboard.press("ControlOrMeta+v");
  return page.locator("#read-clipboard").evaluate((el) => {
    el.remove();
    return (el as HTMLTextAreaElement).value;
  });
}

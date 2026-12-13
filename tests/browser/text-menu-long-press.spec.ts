import { test, expect, type Page } from "@playwright/test";

// #917: on an Android phone a long press in the text selects a word, shows
// the handles and the system's bar – and the browser reports it as a right
// click. That opened the text menu at once, at the finger, over the text,
// and cancelled the browser's selection. Now the long press is left to the
// browser and the menu follows once the selection has settled (the finger
// lifted), below the selection and its handles. Headless Chromium makes no
// long press of its own, so the spec plays Android's events: a finger down
// (pointerdown, touchstart), the word selected, the "right click"
// (contextmenu with pointerType "touch"), the finger lifted (touchend).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const android =
  "Mozilla/5.0 (Linux; Android 15; 24072PX77G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";
test.use({ userAgent: android });

async function documentWithText(page: Page) {
  // The one-time hint that Flowplan is an Android app (modules/mobile/ui/app-promo.tsx)
  // opens 1.5 s after the workspace, as a dialog: over the typing below it
  // takes the focus and the keys, and the text never arrives.
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  // The default "Menü bei Textauswahl" (#200): a long press opens the menu
  // in every mode.
  const saved = await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.textMenu", textMenu: "computer" } });
  expect(saved.ok(), await saved.text()).toBe(true);
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Lange ${Date.now()}`, kind: "document" },
  });
  await page.goto(`/#page=${(await created.json()).id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible();
  const welcome = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
  if (await welcome.isVisible()) {
    await page.keyboard.press("Escape");
    await expect(welcome).toBeHidden();
  }
  await editor.click();
  await page.keyboard.type("Erste Zeile");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Telekom SDSB und mehr");
  return editor;
}

test("a long press selects the word; the text menu follows after the finger lifts, below the selection", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Long press on a phone.");
  test.setTimeout(120_000);
  await documentWithText(page);
  const menu = page.locator(".text-menu");

  // Finger down on "Telekom", held: the browser selects the word and
  // reports the long press as a right click.
  const prevented = await page.evaluate(() => {
    const p = document.querySelectorAll(".ProseMirror p")[1];
    const text = p.firstChild!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 7);
    const box = range.getBoundingClientRect();
    const x = box.left + box.width / 2,
      y = box.top + box.height / 2;
    const touch = new Touch({ identifier: 1, target: p, clientX: x, clientY: y });
    p.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true, clientX: x, clientY: y }));
    p.dispatchEvent(new TouchEvent("touchstart", { touches: [touch], changedTouches: [touch], bubbles: true }));
    const sel = getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    const context = new PointerEvent("contextmenu", { pointerType: "touch", bubbles: true, cancelable: true, clientX: x, clientY: y });
    p.dispatchEvent(context);
    Object.assign(window, { heldTouch: touch });
    return context.defaultPrevented;
  });
  // The browser's selection, handles and bar stay.
  expect(prevented).toBe(false);
  // While the finger is down nothing covers the text.
  await page.waitForTimeout(800);
  await expect(menu).toHaveCount(0);
  expect(await page.evaluate(() => getSelection()!.toString())).toBe("Telekom");

  // The finger lifts: the selection stays, the menu follows below it.
  await page.evaluate(() => {
    const p = document.querySelectorAll(".ProseMirror p")[1];
    const w: Window & { heldTouch?: Touch } = window;
    const touch = w.heldTouch;
    if (!touch) throw new Error("Missing held touch");
    p.dispatchEvent(new TouchEvent("touchend", { touches: [], changedTouches: [touch], bubbles: true }));
  });
  await expect(menu).toBeVisible();
  expect(await page.evaluate(() => getSelection()!.toString())).toBe("Telekom");
  await page.waitForTimeout(250); // the opening animation
  const selection = await page.evaluate(() => {
    const r = getSelection()!.getRangeAt(0).getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  });
  const box = (await menu.boundingBox())!;
  // Not over the selected word, nor over the handles hanging below it.
  expect(box.y).toBeGreaterThanOrEqual(selection.bottom + 20);
  expect(box.x).toBeGreaterThanOrEqual(7);
  expect(box.x + box.width).toBeLessThanOrEqual(390 - 7);
  // The full menu of a long press, as before.
  await expect(menu.getByRole("group", { name: "Auf den Absatz reagieren" })).toBeVisible();
  // It acts on the selected word.
  await menu.getByRole("menuitemcheckbox", { name: "Fett" }).click();
  await expect(page.locator(".ProseMirror p").nth(1).locator("strong")).toHaveText("Telekom");
});

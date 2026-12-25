import { fixedToolbarTest } from "./fixed-toolbar";
import { test, expect, type CDPSession, type Locator, type Page } from "@playwright/test";
import { wholeBar } from "./phone-bar";

// #784: on a phone the formatting toolbar scrolls sideways. A swipe that
// started with the finger on the colour, alignment, text style (or list)
// button opened that menu instead of scrolling the bar: Radix opens its
// menus on pointerdown. A finger now opens them with a tap only
// (modules/documents/ui/format-menus.tsx `ToolbarDropdown`); a mouse and the keys as
// before. Real touches through the DevTools protocol: a drag that scrolls
// the bar opens nothing, a tap still opens the menu.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function openDocument(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Wischen ${Date.now()}`, kind: "document" });
  const { htmlState } = await import("../../modules/document-model/document-server");
  const generation = (await (await page.request.get(`/api/pages/${doc.id}`)).json()).generation;
  await command({ action: "document.sync", pageId: doc.id, generation, update: Buffer.from(htmlState("<p>Ein Absatz zum Formatieren.</p>")).toString("base64") });
  await wholeBar(page, true);
  await page.goto(`/#page=${doc.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const paragraph = editor.locator("p", { hasText: "Ein Absatz" });
  await expect(paragraph).toBeVisible({ timeout: 30_000 });
  return { command, doc, paragraph };
}

const scrollLeft = (bar: Locator) => bar.evaluate((el) => Math.round(el.scrollLeft));

// A finger down on the button, dragged sideways in steps, lifted.
async function swipe(cdp: CDPSession, button: Locator, dx: number) {
  const box = (await button.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", px = 0) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: px, y }] });
  await touch("touchStart", x);
  for (let i = 1; i <= 8; i++) await touch("touchMove", x + (dx * i) / 8);
  await touch("touchEnd");
}

// Every button on the bar, on a phone too (its own default is short).
test.afterEach(({ page }) => wholeBar(page, false));

test("a swipe that starts on a menu button scrolls the toolbar, a tap opens the menu (#784)", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The toolbar scrolls sideways on a phone.");
  const { command, doc, paragraph } = await openDocument(page);
  try {
    await paragraph.tap();
    const bar = page.getByRole("toolbar", { name: "Textformatierung" });
    await expect(bar).toBeVisible();
    await expect.poll(() => bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(200);
    const cdp = await page.context().newCDPSession(page);
    const menus = page.getByRole("menu");
    const buttons = [
      bar.getByRole("button", { name: "Text- und Hintergrundfarbe" }),
      bar.getByRole("button", { name: /Textstil/ }),
      bar.getByRole("button", { name: /^Liste/ }),
      bar.getByRole("button", { name: /^Ausrichtung/ }),
    ];
    for (const button of buttons) {
      const name = await button.getAttribute("aria-label");
      // The button in the middle of the bar, room to scroll both ways.
      await button.evaluate((el) => el.scrollIntoView({ block: "nearest", inline: "center" }));
      await expect(button).toBeInViewport({ ratio: 1 });
      const before = await scrollLeft(bar);
      // Towards the start or the end, whichever has more room.
      const room = await bar.evaluate((el) => ({ start: el.scrollLeft, end: el.scrollWidth - el.clientWidth - el.scrollLeft }));
      const dx = room.end >= room.start ? -140 : 140;
      await swipe(cdp, button, dx);
      // The bar scrolled …
      await expect.poll(() => scrollLeft(bar), { message: `${name}: the bar scrolls` }).not.toBe(before);
      // … and settled, with no menu open.
      let last = -1;
      await expect
        .poll(async () => {
          const now = await scrollLeft(bar);
          const still = now === last;
          last = now;
          return still;
        })
        .toBe(true);
      await expect(menus, `${name}: no menu after a swipe`).toHaveCount(0);
      await expect(button).toHaveAttribute("aria-expanded", "false");

      // A tap opens it.
      await button.evaluate((el) => el.scrollIntoView({ block: "nearest", inline: "center" }));
      await button.tap();
      await expect(menus, `${name}: a tap opens the menu`).toHaveCount(1);
      // (The open menu hides the rest of the page from the accessibility tree.)
      await expect(page.locator(`.editor-toolbar button[aria-label="${name}"]`)).toHaveAttribute("aria-expanded", "true");
      await page.keyboard.press("Escape");
      await expect(menus).toHaveCount(0);
    }
  } finally {
    await Promise.allSettled([command({ action: "page.delete", pageId: doc.id })]);
  }
});

fixedToolbarTest("a mouse and the keys open the toolbar menus as before (#784)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Mouse and keyboard.");
  const { command, doc, paragraph } = await openDocument(page);
  try {
    await paragraph.click();
    const bar = page.getByRole("toolbar", { name: "Textformatierung" });
    const menus = page.getByRole("menu");
    for (const button of [
      bar.getByRole("button", { name: "Text- und Hintergrundfarbe" }),
      bar.getByRole("button", { name: /Textstil/ }),
      bar.getByRole("button", { name: /^Liste/ }),
      bar.getByRole("button", { name: /^Ausrichtung/ }),
    ]) {
      // Pressed, not yet released: open already (Radix's pointerdown).
      const box = (await button.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await expect(menus).toHaveCount(1);
      await page.mouse.up();
      await expect(menus).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(menus).toHaveCount(0);
      // Enter, Space and ↓ on the focused button.
      for (const key of ["Enter", " ", "ArrowDown"]) {
        await button.focus();
        await page.keyboard.press(key);
        await expect(menus, `key ${JSON.stringify(key)}`).toHaveCount(1);
        await page.keyboard.press("Escape");
        await expect(menus).toHaveCount(0);
      }
    }
  } finally {
    await Promise.allSettled([command({ action: "page.delete", pageId: doc.id })]);
  }
});

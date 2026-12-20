import { test, expect, type Page } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

const measure = (page: Page) =>
  page.locator("aside.sidebar").evaluate((sidebar) => {
    const top = sidebar.querySelector(".sidebar-toolbar")!;
    const bounds = sidebar.getBoundingClientRect();
    const inset = getComputedStyle(document.documentElement).getPropertyValue("--desktop-inset").trim();
    const buttons = [".sidebar-hide", ".sidebar-inbox", ".sidebar-new-page"].map((selector) => {
      const { left, right, width, height } = top.querySelector(selector)!.getBoundingClientRect();
      return { selector, left, right, width, height };
    });
    return {
      left: bounds.left,
      right: bounds.right,
      inset: inset ? parseFloat(inset) : 0,
      scrollWidth: top.scrollWidth,
      clientWidth: top.clientWidth,
      buttons,
    };
  });

function check(head: Awaited<ReturnType<typeof measure>>, label: string) {
  expect(head.scrollWidth, `${label}: the toolbar overflows`).toBeLessThanOrEqual(head.clientWidth);
  let start = head.left + head.inset;
  for (const button of head.buttons) {
    const name = `${label}: ${button.selector}`;
    expect(button.width, `${name} squeezed`).toBeGreaterThanOrEqual(30);
    expect(button.height, `${name} squeezed`).toBeGreaterThanOrEqual(30);
    expect(button.left, `${name} overlaps the window controls or previous action`).toBeGreaterThanOrEqual(start);
    expect(button.right, `${name} under the resize handle`).toBeLessThanOrEqual(head.right - 4);
    start = button.right;
  }
}

async function theme(page: Page, dark: boolean) {
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
  await page.evaluate((d) => document.documentElement.setAttribute("data-theme", d ? "dark" : "light"), dark);
}

test("the sidebar's head fits the sidebar at every width, with and without the desktop app's traffic lights (#1196)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The sidebar is resized on wide screens.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  await expect(sidebar.locator(".sidebar-toolbar")).toBeVisible();
  // Once the app runs (the handle answers its keys), the head is hydrated.
  const handle = sidebar.locator(".sidebar-resize");
  await expect(async () => {
    await handle.press("Shift+ArrowLeft");
    await handle.press("Shift+ArrowLeft");
    await expect(handle).toHaveAttribute("aria-valuenow", "200", { timeout: 1000 });
  }).toPass({ timeout: 60_000 });
  await handle.press("Home");
  await expect(handle).toHaveAttribute("aria-valuenow", "270");
  // Dragged to the narrowest width, as in the report.
  const grip = (await handle.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 300);
  await page.mouse.down();
  await page.mouse.move(150, grip.y + 300, { steps: 8 });
  // While dragged: no width at which the head sticks out.
  check(await measure(page), "dragging");
  await page.mouse.move(40, grip.y + 300, { steps: 4 });
  await page.mouse.up();
  await expect(handle).toHaveAttribute("aria-valuenow", "200");

  for (const inset of [false, true]) {
    await page.evaluate((on) => {
      if (on) document.documentElement.setAttribute("data-desktop-titlebar", "inset");
      else document.documentElement.removeAttribute("data-desktop-titlebar");
    }, inset);
    const where = inset ? "desktop app" : "browser";
    for (const dark of [false, true]) {
      await theme(page, dark);
      check(await measure(page), `${where}, ${dark ? "dark" : "light"}, 200 px`);
    }
    await theme(page, false);
    expect((await measure(page)).inset).toBe(inset ? 88 : 0);
    await handle.focus();
    for (let width = 200; width < 480; ) {
      await page.keyboard.press("ArrowRight");
      width = Math.min(480, width + 16);
      await expect(handle).toHaveAttribute("aria-valuenow", String(width));
      const head = await measure(page);
      check(head, `${where}, ${width} px`);
    }
    await page.keyboard.press("Home");
    await expect(handle).toHaveAttribute("aria-valuenow", "270");
    check(await measure(page), `${where}, 270 px`);
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(handle).toHaveAttribute("aria-valuenow", "200");
  }
  await page.evaluate(() => document.documentElement.removeAttribute("data-desktop-titlebar"));
  await page.keyboard.press("Home");
});

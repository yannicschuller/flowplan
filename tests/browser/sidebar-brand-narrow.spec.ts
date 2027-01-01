import { test, expect, type Page } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// The sidebar's head at every width the sidebar can be dragged to (#1196):
// the mark and the hide button always in full inside the sidebar and clear
// of the resize handle, the instance's name and the word "flowplan" either
// whole or gone (the name first), nothing sticking out – in a browser and
// with the desktop app's traffic lights on the left (app/desktop-chrome.css).

type Box = { left: number; right: number; top: number; bottom: number };
type Head = {
  sidebar: Box;
  top: Box & { scrollWidth: number; clientWidth: number };
  brand: Box;
  mark: Box;
  hide: Box;
  word: (Box & { shown: boolean; scrollWidth: number; clientWidth: number }) | null;
  name: (Box & { shown: boolean; scrollWidth: number; clientWidth: number }) | null;
  inset: number;
};

const measure = (page: Page) =>
  page.evaluate((): Head => {
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    const text = (el: Element | null) =>
      el && {
        ...box(el),
        shown: getComputedStyle(el).display !== "none",
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      };
    const sidebar = document.querySelector("aside.sidebar")!;
    const top = sidebar.querySelector(".sidebar-top")!;
    const brand = top.querySelector(".brand")!;
    const inset = getComputedStyle(document.documentElement).getPropertyValue("--desktop-inset").trim();
    return {
      sidebar: box(sidebar),
      top: { ...box(top), scrollWidth: top.scrollWidth, clientWidth: top.clientWidth },
      brand: box(brand),
      mark: box(brand.querySelector(".brand-mark")!),
      hide: box(top.querySelector(".sidebar-hide")!),
      word: text(brand.querySelector(":scope > span")),
      name: text(brand.querySelector(".instance-name")),
      inset: inset ? parseFloat(inset) : 0,
    };
  });

function check(head: Head, label: string) {
  const { sidebar, top, brand, mark, hide, word, name } = head;
  // Nothing in the head sticks out of it.
  expect(top.scrollWidth, `${label}: the head overflows`).toBeLessThanOrEqual(top.clientWidth);
  // The mark and the hide button in full, inside the sidebar, clear of the
  // traffic lights and of the resize handle (4 px over the sidebar's edge).
  for (const [what, b] of [["mark", mark], ["hide button", hide]] as const) {
    expect(b.right - b.left, `${label}: ${what} squeezed`).toBeGreaterThanOrEqual(28);
    expect(b.left, `${label}: ${what} left`).toBeGreaterThanOrEqual(sidebar.left + head.inset);
    expect(b.right, `${label}: ${what} under the resize handle`).toBeLessThanOrEqual(sidebar.right - 4);
  }
  // The brand ends before the button, its parts inside it.
  expect(brand.right, `${label}: brand runs into the button`).toBeLessThanOrEqual(hide.left);
  for (const part of [word, name]) {
    if (!part?.shown) continue;
    expect(part.right, `${label}: brand part past the brand`).toBeLessThanOrEqual(brand.right + 0.5);
    // Whole or gone: never cut ("flowp…").
    expect(part.scrollWidth, `${label}: brand part cut`).toBeLessThanOrEqual(part.clientWidth);
  }
  // The name goes before the word.
  if (name?.shown) expect(word?.shown, `${label}: the name shows without the word`).toBe(true);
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
  await expect(sidebar.locator(".sidebar-top .brand")).toBeVisible();
  // Once the app runs (the handle answers its keys), the head is hydrated.
  const handle = sidebar.locator(".sidebar-resize");
  await expect(async () => {
    await handle.press("Shift+ArrowLeft");
    await expect(handle).toHaveAttribute("aria-valuenow", "200", { timeout: 1000 });
  }).toPass({ timeout: 60_000 });
  await handle.press("Home");
  await expect(handle).toHaveAttribute("aria-valuenow", "246");
  // The hosted instance names itself ("Hosted"); the test server has no
  // name, and setting one would change it for every spec running beside
  // this one – so the head gets the name's element as the app renders it.
  await page.evaluate(() => {
    const brand = document.querySelector("aside.sidebar .sidebar-top .brand")!;
    if (brand.querySelector(".instance-name")) return;
    const name = document.createElement("small");
    name.className = "instance-name";
    name.textContent = "Hosted";
    brand.append(name);
  });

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
  // Below the head: the words of "Neue Seite" and the search in full, a
  // space's title on one line, the tools at the foot inside the sidebar.
  const narrowest = await page.evaluate(() => {
    const aside = document.querySelector("aside.sidebar")!;
    const cut = [...aside.querySelectorAll<HTMLElement>(".sidebar-new .ui-button-label, .sidebar-search-placeholder")].filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.className);
    const title = aside.querySelector(".nav-section-title")!;
    const parts = [...title.children].filter((el) => el.getBoundingClientRect().height).map((el) => el.getBoundingClientRect());
    const tools = [...aside.querySelectorAll(".sidebar-tools > button")].map((el) => el.getBoundingClientRect());
    return {
      cut,
      rows: Math.max(...parts.map((r) => r.top)) < Math.min(...parts.map((r) => r.bottom)) ? 1 : 2,
      out: tools.filter((r) => r.left < aside.getBoundingClientRect().left || r.right > aside.getBoundingClientRect().right).length,
      thin: tools.filter((r) => r.width < 24).length,
    };
  });
  expect(narrowest).toEqual({ cut: [], rows: 1, out: 0, thin: 0 });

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
    // At the narrowest width the traffic lights leave room only for the
    // mark; in a browser the word stays.
    const narrow = await measure(page);
    expect(narrow.word?.shown, `${where}, 200 px: word`).toBe(!inset);
    expect(narrow.name?.shown, `${where}, 200 px: name`).toBe(false);
    // Every width up to the widest, in the handle's keyboard steps: the word
    // from the default width on (with the traffic lights a smaller one up to
    // 253 px), the name from 228 px in a browser and 297 px beside the
    // traffic lights (the reporter's sidebar at rest, about 300 px).
    await handle.focus();
    for (let width = 200; width < 480; ) {
      await page.keyboard.press("ArrowRight");
      width = Math.min(480, width + 16);
      await expect(handle).toHaveAttribute("aria-valuenow", String(width));
      const head = await measure(page);
      check(head, `${where}, ${width} px`);
      if (width >= 246) expect(head.word?.shown, `${where}, ${width} px: word`).toBe(true);
      if (width >= (inset ? 297 : 228)) expect(head.name?.shown, `${where}, ${width} px: name`).toBe(true);
    }
    // The default width (Home): the word, and in a browser the name.
    await page.keyboard.press("Home");
    await expect(handle).toHaveAttribute("aria-valuenow", "246");
    const usual = await measure(page);
    check(usual, `${where}, 246 px`);
    expect(usual.word?.shown, `${where}, 246 px: word`).toBe(true);
    expect(usual.name?.shown, `${where}, 246 px: name`).toBe(!inset);
    // Back to the narrowest width.
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(handle).toHaveAttribute("aria-valuenow", "200");
  }
  await page.evaluate(() => document.documentElement.removeAttribute("data-desktop-titlebar"));
  await page.keyboard.press("Home");
});

import { test, expect, type Locator, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// The relative luminance contrast of two computed `rgb()` colours.
function contrast(a: string, b: string) {
  const lum = (c: string) => {
    const [r, g, bl] = (c.match(/[\d.]+/g) || []).slice(0, 3).map((v) => {
      const s = Number(v) / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const outline = (locator: Locator) =>
  locator.evaluate((el) => {
    const s = getComputedStyle(el);
    return { style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor };
  });

async function theme(page: Page, dark: boolean) {
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
  await page.evaluate((d) => document.documentElement.setAttribute("data-theme", d ? "dark" : "light"), dark);
}

// A handle reached by keyboard shows a focus ring; hovered, it shows only
// its line (#699) – in the light and the dark theme.
async function focusRing(page: Page, handle: Locator) {
  for (const dark of [false, true]) {
    await theme(page, dark);
    await page.mouse.move(5, 500);
    await handle.hover();
    expect((await outline(handle)).style).toBe("none");
    await page.mouse.move(700, 500);
    // A key first: the focus that follows counts as by keyboard.
    await page.keyboard.press("Shift");
    await handle.focus();
    const ring = await outline(handle);
    expect(ring.style).toBe("solid");
    expect(ring.width).toBe("2px");
    const blue = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = "var(--blue)";
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    expect(ring.color).toBe(blue);
    await handle.blur();
  }
  await theme(page, false);
}

test("the sidebar's resize handle and the split divider show a focus ring by keyboard (#699)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The handles are for wide screens.");
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (title: string) =>
    createdResult(await (await page.request.post("/api/command", { headers: { origin }, data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" } })).json()).id;
  const left = await create(`Links ${Date.now()}`);
  const right = await create(`Rechts ${Date.now()}`);
  await page.goto(`/?split=${right}#page=${left}`);
  const resize = page.locator("aside.sidebar .sidebar-resize");
  await expect(resize).toBeVisible();
  await focusRing(page, resize);
  const divider = page.getByRole("separator", { name: "Breite der geteilten Ansicht" });
  await expect(divider).toBeVisible({ timeout: 30_000 });
  await focusRing(page, divider);
});

test("the sidebar's hide button stands out in both themes and the tool row tells which place is open (#698)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Phones close the drawer from the tab bar; the tool row is the desktop layout.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.goto("/#home");
  const hide = page.getByRole("button", { name: "Navigation schließen", exact: true }).first();
  await expect(hide).toHaveClass(/sidebar-hide/);
  for (const dark of [false, true]) {
    await theme(page, dark);
    const colors = () =>
      hide.evaluate((el) => ({
        fg: getComputedStyle(el).color,
        bg: getComputedStyle(el.closest("aside.sidebar")!).backgroundColor,
      }));
    // WCAG 1.4.11: at least 3:1 for the parts of a control. Polled: right
    // after the theme switch the button can still show the other theme's
    // colour on the new background (it read the light --secondary on the
    // dark sidebar on a busy runner).
    await expect
      .poll(async () => {
        const c = await colors();
        return contrast(c.fg, c.bg);
      }, { message: `${dark ? "dark" : "light"}: ${JSON.stringify(await colors())}` })
      .toBeGreaterThanOrEqual(3);
  }
  await theme(page, false);
  const tools = page.locator("aside.sidebar .sidebar-tools");
  await tools.getByRole("button", { name: "Einstellungen", exact: true }).click();
  await expect(tools.locator('[data-sidebar-tool="settings"]')).toHaveAttribute("aria-current", "page");
  await expect(tools.locator("[aria-current]")).toHaveCount(1);
});

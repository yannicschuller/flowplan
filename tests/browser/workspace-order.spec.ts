import { test, expect, type Page } from "@playwright/test";

// The own order of the workspaces (#991): dragged in the workspace menu or
// moved with Alt + ↑/↓, on phones in "Anordnen" by the handles or by two
// buttons, up and down (#2033); saved for
// the person (the bootstrap lists them so). Ctrl + Shift + 1 … 9 open the
// 1st … 9th; holding Ctrl + Shift shows the numbers, any other key hides
// them.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const sidebar = (page: Page) => page.locator("aside.sidebar");

// The bootstrap opens the first workspace of the order: the demo account,
// which other specs sign in as, gets its order back and loses the two
// workspaces made here.
let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restore?.();
  restore = null;
});

async function setUp(page: Page, label: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const before = (boot.workspaces as { id: string }[]).map((w) => w.id);
  const stamp = Date.now();
  const first = boot.workspace.name as string;
  const second = `Zweiter ${label} ${stamp}`;
  const third = `Dritter ${label} ${stamp}`;
  await command({ action: "workspace.create", name: second });
  await command({ action: "workspace.create", name: third });
  // The demo account may come with workspaces of its own: arrange these
  // three first, in this order.
  const ids = async () => ((await (await page.request.get("/api/bootstrap")).json()).workspaces as { id: string; name: string }[]);
  const all = await ids();
  const id = (name: string) => all.find((w) => w.name === name)!.id;
  restore = async () => {
    for (const name of [second, third]) await command({ action: "workspace.delete", workspaceId: id(name), confirmName: name });
    await command({ action: "profile.workspaceOrder", workspaceIds: before });
  };
  await command({ action: "profile.workspaceOrder", workspaceIds: [id(first), id(second), id(third)] });
  const names = async () => (await ids()).map((w) => w.name).slice(0, 3);
  return { first, second, third, names };
}
async function openMenu(page: Page) {
  await sidebar(page).locator(".workspace-switch").click();
  const menu = page.getByRole("menu");
  await expect(menu.locator(".workspace-menu-item").first()).toBeVisible();
  return menu;
}
const entries = async (page: Page) =>
  (await page.getByRole("menu").locator(".workspace-menu-item .workspace-menu-name").allTextContents()).slice(0, 3);
// Drags with the mouse from one element to the upper part of another.
async function dragTo(page: Page, from: ReturnType<Page["locator"]>, to: ReturnType<Page["locator"]>) {
  const a = (await from.boundingBox())!,
    b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 - 8, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + 4, { steps: 6 });
  await page.mouse.up();
}

test("desktop: drag and Alt + arrow to arrange, Ctrl + Shift + 2 to switch, numbers while holding", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Dragging an entry and the shortcuts are the desktop's.");
  const { first, second, third, names } = await setUp(page, "desktop");
  await page.goto("/#home");
  await expect(sidebar(page).locator(".workspace-switch")).toContainText(first, { timeout: 30_000 });

  // Drag the third to the top: the menu stays open, the order is saved.
  const menu = await openMenu(page);
  expect(await entries(page)).toEqual([first, second, third]);
  const item = (name: string) => menu.locator(".workspace-menu-item").filter({ hasText: name });
  await dragTo(page, item(third), item(first));
  await expect.poll(() => entries(page)).toEqual([third, first, second]);
  await expect(menu).toBeVisible();
  await expect(sidebar(page).locator(".workspace-switch")).toContainText(first);
  await expect.poll(names).toEqual([third, first, second]);

  // Alt + ↓ on the focused entry moves it one down.
  await item(first).focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(() => entries(page)).toEqual([third, second, first]);
  await expect(item(first)).toBeFocused();
  await expect.poll(names).toEqual([third, second, first]);
  await expect(item(first)).toHaveAttribute("aria-keyshortcuts", /Control\+Shift\+3/);

  // Holding Ctrl + Shift shows the numbers in the open menu.
  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  for (const [i, name] of [third, second, first].entries())
    await expect(item(name).locator(".shortcut-badge")).toHaveText(String(i + 1));
  await expect(item(first).locator(".shortcut-badge")).toHaveAttribute("aria-hidden", "true");
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");
  await expect(menu.locator(".shortcut-badge")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  // In the sidebar next to the current workspace (now the 3rd).
  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  await expect(sidebar(page).locator(".workspace-switch .shortcut-badge")).toHaveText("3");
  // Ctrl + Shift + 2 (writes "@" or '"'): the 2nd workspace; the number goes.
  await page.keyboard.press("Digit2");
  await expect(sidebar(page).locator(".workspace-switch .shortcut-badge")).toHaveCount(0);
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");
  await expect(sidebar(page).locator(".workspace-switch")).toContainText(second);

  // Ctrl + C never flashes the numbers.
  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  await page.keyboard.up("Shift");
  await page.keyboard.press("KeyC");
  await page.waitForTimeout(700);
  await expect(page.locator(".shortcut-badge")).toHaveCount(0);
  await page.keyboard.up("Control");

  // Ctrl + Shift + 1: the first in the order.
  await page.keyboard.press("Control+Shift+Digit1");
  await expect(sidebar(page).locator(".workspace-switch")).toContainText(third);
});

test("phone: arrange the workspaces by their handles and by buttons", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "\"Anordnen\" is for touch screens.");
  const { first, second, third, names } = await setUp(page, "mobil");
  await page.goto("/#home");
  await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen", exact: true }).click();
  await expect(page.locator(".nav-open .sidebar")).toBeVisible();
  const menu = await openMenu(page);
  await expect(menu.locator(".workspace-menu-handle")).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Anordnen" }).click();
  await expect(menu).toBeVisible();
  await expect(menu.locator(".workspace-menu-handle").first()).toBeVisible();

  const item = (name: string) => menu.locator(".workspace-menu-item").filter({ hasText: name });
  await dragTo(page, item(third).locator(".workspace-menu-handle"), item(first));
  await expect.poll(() => entries(page)).toEqual([third, first, second]);
  await expect.poll(names).toEqual([third, first, second]);

  // Up and down without dragging: the focus stays on the pressed button.
  const button = (label: string) => menu.getByRole("menuitem", { name: label, exact: true });
  const box = (await button(`Nach oben: ${second}`).boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await expect(button(`Nach oben: ${third}`)).toHaveAttribute("aria-disabled", "true");
  await button(`Nach unten: ${third}`).click();
  await expect.poll(() => entries(page)).toEqual([first, third, second]);
  await expect.poll(names).toEqual([first, third, second]);
  await expect(button(`Nach unten: ${third}`)).toBeFocused();
  // At the top "up" has nothing left to do: the focus goes to its neighbour.
  await button(`Nach oben: ${third}`).click();
  await expect.poll(() => entries(page)).toEqual([third, first, second]);
  await expect(button(`Nach unten: ${third}`)).toBeFocused();
  await expect.poll(names).toEqual([third, first, second]);

  // A tap on an entry does not switch while arranging.
  await item(second).click();
  await expect(menu).toBeVisible();
  await expect(sidebar(page).locator(".workspace-switch")).toContainText(first);

  // "Fertig": the handles and buttons go, a tap switches again.
  await menu.getByRole("menuitem", { name: "Fertig" }).click();
  await expect(button(`Nach unten: ${third}`)).toHaveCount(0);
  await expect(menu.locator(".workspace-menu-handle")).toHaveCount(0);
  await item(second).click();
  await expect(sidebar(page).locator(".workspace-switch")).toContainText(second);
});

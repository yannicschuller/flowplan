import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// The favourites' digit shortcut: holding Ctrl + Alt (⌥ ⌘ on the Mac)
// shows numbers beside the first nine entries of "Favoriten", Ctrl + Alt +
// 2 opens the second as a click does. The chord is changeable in the
// keyboard shortcut overview ("Favorit 1–9 öffnen"): the modifiers are
// recorded with a digit, the held numbers and the shortcut follow them.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setUp(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  await command({ action: "shortcuts.save", bindings: {} });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const stamp = Date.now();
  const ids: string[] = [];
  for (const title of [`Favorit A ${stamp}`, `Favorit B ${stamp}`]) {
    const id = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" })).id;
    await command({ action: "favorite", pageId: id, value: true });
    ids.push(id);
  }
  return {
    command,
    restore: async () => {
      await command({ action: "shortcuts.save", bindings: {} });
      for (const id of ids) await Promise.allSettled([command({ action: "page.delete", pageId: id })]);
    },
  };
}
const favorites = (page: Page) => page.locator("aside.sidebar #favorites-list .favorite-nav");

test("hold Ctrl + Alt for the numbers, Ctrl + Alt + 2 opens the 2nd favourite; a changed chord works", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The keys are the desktop's; phones show no numbers.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { restore } = await setUp(page);
  try {
    await page.goto("/#home");
    await expect(favorites(page).nth(1)).toBeVisible({ timeout: 30_000 });
    const mac = await page.evaluate(() => /Mac|iPhone|iPad|iPod/.test(navigator.platform));
    const mod = mac ? "Meta" : "Control";
    const count = Math.min(await favorites(page).count(), 9);

    // Holding: a number beside each of the first nine, gone on release.
    await page.keyboard.down(mod);
    await page.keyboard.down("Alt");
    await expect(page.locator("#favorites-list .shortcut-badge")).toHaveCount(count);
    await expect(favorites(page).nth(0).locator(".shortcut-badge")).toHaveText("1");
    await expect(favorites(page).nth(1).locator(".shortcut-badge")).toHaveText("2");
    await expect(favorites(page).nth(1).locator(".shortcut-badge")).toHaveAttribute("aria-hidden", "true");
    // Ctrl + Alt + 2: the second, as a click; the numbers go.
    await page.keyboard.press("Digit2");
    await expect(page.locator("#favorites-list .shortcut-badge")).toHaveCount(0);
    await page.keyboard.up("Alt");
    await page.keyboard.up(mod);
    await expect(favorites(page).nth(1)).toHaveClass(/selected/);

    // Folded, the shortcut still opens it.
    await page.goto("/#home");
    const toggle = page.locator(".favorites-section .space-toggle");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press(`${mod}+Alt+Digit1`);
    await expect.poll(() => page.evaluate(() => location.hash)).toContain("page=");
    await toggle.click();
    await expect(favorites(page).nth(0)).toHaveClass(/selected/);

    // Another chord, recorded in the overview: Shift alone is refused.
    await Promise.allSettled([page.locator("body").click({ position: { x: 5, y: 5 } })]);
    await page.keyboard.press("ControlOrMeta+/");
    const dialog = page.getByRole("dialog", { name: "Tastenkürzel" });
    const search = dialog.getByRole("searchbox", { name: "Tastenkürzel durchsuchen" });
    await search.fill("favorit");
    const row = dialog.locator('[data-action="favoriteDigits"]');
    await expect(row).toContainText("Favorit 1–9 öffnen");
    await expect(row.locator("kbd")).toHaveText([mac ? "⌥ ⌘ 1–9" : "Ctrl + Alt + 1–9"]);
    await row.getByRole("button", { name: "Favorit 1–9 öffnen: Kombination ändern" }).click();
    await page.keyboard.press("Shift+Digit3");
    await expect(row).toContainText(mac ? "Halte ⌘, ⌥ oder ⌃" : "Halte Ctrl oder Alt");
    await page.keyboard.press(`${mod}+Alt+Shift+Digit3`);
    await expect(row.locator("kbd")).toHaveText([mac ? "⌥ ⇧ ⌘ 1–9" : "Ctrl + Alt + Shift + 1–9"]);
    await expect(row).toContainText("eigene");
    await expect
      .poll(async () => (await (await page.request.get("/api/bootstrap")).json()).shortcuts.favoriteDigits)
      .toEqual(["Mod+Alt+Shift"]);
    // The search finds the digit rows by a digit, too.
    await search.fill("workspace 3");
    await expect(dialog.locator('[data-action="workspaceDigits"]')).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // The numbers and the shortcut follow the new chord.
    await page.keyboard.down(mod);
    await page.keyboard.down("Alt");
    await page.waitForTimeout(700);
    await expect(page.locator("#favorites-list .shortcut-badge")).toHaveCount(0);
    await page.keyboard.down("Shift");
    await expect(favorites(page).nth(1).locator(".shortcut-badge")).toHaveText("2");
    await page.keyboard.press("Digit2");
    await page.keyboard.up("Shift");
    await page.keyboard.up("Alt");
    await page.keyboard.up(mod);
    await expect(favorites(page).nth(1)).toHaveClass(/selected/);
    expect(errors).toEqual([]);
  } finally {
    await restore();
  }
});

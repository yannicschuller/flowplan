import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { openViewMenu, viewTabs } from "./database-controls";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// Destructive actions ask in the app's own alert dialog (#696,
// modules/ui/ui/confirm-dialog.tsx), never in the browser's window.
async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const native: string[] = [];
  page.on("dialog", async (d) => {
    native.push(d.message());
    await d.dismiss();
  });
  return { boot, command, native };
}

test("deleting a tag asks in the themed dialog: Cancel first, focus kept inside, Escape cancels, confirming deletes", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command, native } = await setup(page);
  const name = `Wegwerf-${Date.now()}`;
  await command({ action: "tag.save", name, spaceId: boot.spaces[0].id });
  await page.goto("/#settings/tags");
  const remove = page.getByRole("button", { name: `${name} löschen`, exact: true });
  await expect(remove).toBeVisible({ timeout: 30_000 });

  // Opened by keyboard: the safe choice has the focus.
  await remove.focus();
  await page.keyboard.press("Enter");
  const ask = page.getByRole("alertdialog", { name: new RegExp(`^Tag „${name}“ löschen\\?`) });
  await expect(ask).toBeVisible();
  const cancel = ask.getByRole("button", { name: "Abbrechen" });
  const confirm = ask.getByRole("button", { name: "Löschen" });
  await expect(cancel).toBeFocused();
  await expect(confirm).toHaveClass(/danger-solid/);
  // Tab stays in the dialog.
  await page.keyboard.press("Tab");
  await expect(confirm).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(confirm).toBeFocused();
  // Escape cancels: nothing deleted, the focus back on the button.
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(remove).toBeFocused();
  await expect(remove).toBeVisible();
  // Cancel by click cancels too.
  await remove.click();
  await ask.getByRole("button", { name: "Abbrechen" }).click();
  await expect(ask).toHaveCount(0);
  await expect(remove).toBeVisible();

  // Light and dark: the themed colours, the button in the danger colour.
  await remove.click();
  await expect(ask).toBeVisible();
  for (const dark of [false, true]) {
    await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
    await page.evaluate((d) => document.documentElement.setAttribute("data-theme", d ? "dark" : "light"), dark);
    // DESIGN.md: dialogs use --popover-bg (--bg in light, --surface in dark).
    await expect(ask).toHaveCSS("background-color", dark ? "rgb(38, 38, 38)" : "rgb(255, 255, 255)");
    await expect(confirm).toHaveCSS("background-color", dark ? "rgb(198, 47, 51)" : "rgb(180, 35, 24)");
    await expect(confirm).toHaveCSS("color", "rgb(255, 255, 255)");
  }
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
  await page.emulateMedia({ colorScheme: "light" });
  // Confirming deletes.
  await ask.getByRole("button", { name: "Löschen" }).click();
  await expect(ask).toHaveCount(0);
  await expect(remove).toHaveCount(0, { timeout: 15_000 });
  expect(native).toEqual([]);
  expect(errors).toEqual([]);
});

test("deleting a view from its menu asks first; a click beside the dialog cancels, confirming deletes", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command, native } = await setup(page);
  const { id } = await command({ action: "page.create", spaceId: boot.spaces[0].id, title: `Ansichten ${Date.now()}`, kind: "database" });
  const viewNames = async () => z.array(z.looseObject({ name: z.string() })).parse((await (await page.request.get(`/api/pages/${id}`)).json()).database.views).map((v) => v.name);
  const start = await viewNames();
  await page.goto(`/#page=${id}`);
  const tab = (name: string) => viewTabs(page).getByRole("button", { name, exact: true });
  // The table view: its tab's menu, on phones the menu of its view chip.
  const table = start[0];
  expect(table).toBe("Alle Aufgaben");
  await (await openViewMenu(page, table)).getByRole("menuitem", { name: "Duplizieren" }).click();
  const copy = `${table} (Kopie)`;
  await expect(tab(copy)).toHaveAttribute("aria-current", "true");
  await expect.poll(viewNames).toHaveLength(start.length + 1);

  // From the menu, by keyboard: the menu closes, the question keeps the focus.
  const item = (await openViewMenu(page, copy)).getByRole("menuitem", { name: "Ansicht löschen" });
  await item.focus();
  await page.keyboard.press("Enter");
  const ask = page.getByRole("alertdialog", { name: `Ansicht „${copy}“ löschen? Die Einträge bleiben erhalten.` });
  await expect(ask).toBeVisible();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: copy, exact: true })).toHaveCount(0);
  await expect(ask.getByRole("button", { name: "Abbrechen" })).toBeFocused();
  // A click on the dimmed page beside it cancels.
  await page.mouse.click(5, 5);
  await expect(ask).toHaveCount(0);
  await expect.poll(viewNames).toHaveLength(start.length + 1);
  // Confirmed: gone.
  await (await openViewMenu(page, copy)).getByRole("menuitem", { name: "Ansicht löschen" }).click();
  await ask.getByRole("button", { name: "Löschen" }).click();
  await expect.poll(viewNames).toEqual(start);
  await expect(tab(copy)).toHaveCount(0);
  expect(native).toEqual([]);
  expect(errors).toEqual([]);
});

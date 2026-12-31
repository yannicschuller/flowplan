import { test, expect, type Page } from "@playwright/test";
import { openViewMenu, viewTabs } from "./database-controls";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// Destructive actions ask in the app's own alert dialog (#696,
// components/confirm-dialog.tsx), never in the browser's window.
async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const native: string[] = [];
  page.on("dialog", (d) => {
    native.push(d.message());
    void d.dismiss();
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
    const look = await ask.evaluate((el) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--bg)";
      document.body.append(probe);
      const bg = getComputedStyle(probe).color;
      probe.remove();
      return { dialog: getComputedStyle(el).backgroundColor, bg };
    });
    expect(look.dialog).toBe(look.bg);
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

test("a database's view settings and record templates ask before deleting, naming what goes", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "The same dialogs on phones.");
  const { boot, command, native } = await setup(page);
  const { id } = await command({ action: "page.create", spaceId: boot.spaces[0].id, title: `Vorlagen ${Date.now()}`, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${id}`)).json();
  const row = await command({ action: "row.create", pageId: id, cells: { title: "Angebot" } });
  for (const name of ["Briefing", "Protokoll"]) await command({ action: "row.template.save", pageId: id, rowId: row.id, name });
  const views = (await read()).database.views.length as number;
  await page.goto(`/#page=${id}`);

  // The danger zone of the view settings: "Abbrechen" keeps view and settings.
  await page.getByTitle("Ansicht und Eigenschaften", { exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Ansicht konfigurieren", exact: true });
  await settings.getByRole("button", { name: "Ansicht löschen" }).click();
  const view = page.getByRole("alertdialog", { name: /^Ansicht „.+“ löschen\? Die Einträge bleiben erhalten\.$/ });
  await view.getByRole("button", { name: "Abbrechen" }).click();
  await expect(view).toHaveCount(0);
  await expect(settings).toBeVisible();
  expect((await read()).database.views).toHaveLength(views);
  await settings.getByRole("button", { name: "Ansicht löschen" }).click();
  await view.getByRole("button", { name: "Löschen" }).click();
  await expect(settings).toHaveCount(0);
  await expect.poll(async () => (await read()).database.views.length).toBe(views - 1);

  // A record template: its bin names it, "Verwenden" and the rest are its group's.
  await page.getByRole("button", { name: "Weitere Werkzeuge", exact: true }).click();
  await page.getByRole("menuitem", { name: "Datensatzvorlagen" }).click();
  const templates = page.getByRole("dialog", { name: "Datensatzvorlagen", exact: true });
  await expect(templates.getByRole("group", { name: "Protokoll" }).getByRole("button", { name: "Verwenden" })).toBeVisible();
  await templates.getByRole("button", { name: /Briefing.*löschen/ }).click();
  const ask = page.getByRole("alertdialog", { name: /^Vorlage „Briefing“ löschen\?/ });
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(templates.getByRole("group", { name: "Briefing" })).toBeVisible();
  await templates.getByRole("button", { name: /Briefing.*löschen/ }).click();
  await ask.getByRole("button", { name: "Löschen" }).click();
  await expect(templates.getByRole("group", { name: "Briefing" })).toHaveCount(0);
  await expect(templates.getByRole("group", { name: "Protokoll" })).toBeVisible();
  expect(native).toEqual([]);
});

test("a call in a record's history and a time entry ask before they go, each named with its day", async ({ page }) => {
  const { boot, command, native } = await setup(page);
  const { id } = await command({ action: "page.create", spaceId: boot.spaces[0].id, title: `Kontakte ${Date.now()}`, kind: "database" });
  const { database } = await (await page.request.get(`/api/pages/${id}`)).json();
  await command({ action: "database.update", pageId: id, version: database.version, fields: [{ id: "title", name: "Name", type: "text" }, { id: "spent", name: "Aufwand", type: "time" }], views: database.views });
  const row = await command({ action: "row.create", pageId: id, cells: { title: "Lena" } });
  await command({ action: "time.add", pageId: id, rowId: row.id, fieldId: "spent", minutes: 45, date: "2026-03-02", note: "" });
  for (const [at, text] of [["2026-03-02T10:00:00.000Z", "Rückruf"], ["2026-03-05T10:00:00.000Z", "Angebot besprochen"]])
    expect((await page.request.post("/api/record-history", { headers: { origin }, data: { action: "add", pageId: id, rowId: row.id, kind: "call", at, text } })).ok()).toBe(true);
  await page.goto(`/#page=${id}&row=${row.id}`);

  const time = page.getByRole("region", { name: "Aufwand" });
  await time.getByRole("button", { name: /^Zeiteintrag löschen: .+, 02\. März, 45m$/ }).click();
  const entry = page.getByRole("alertdialog", { name: /^Zeiteintrag von .+ vom 02\. März \(45m\) löschen\?/ });
  await entry.getByRole("button", { name: "Abbrechen" }).click();
  await expect(time.locator(".record-time-entries li")).toHaveCount(1);
  await time.getByRole("button", { name: /^Zeiteintrag löschen: / }).click();
  await entry.getByRole("button", { name: "Löschen" }).click();
  await expect(time.locator(".record-time-entries li")).toHaveCount(0);

  await page.getByRole("group", { name: "Anzeigen" }).getByRole("button", { name: "Verlauf", exact: true }).click();
  const history = page.locator(".record-history");
  await history.getByRole("button", { name: /^Anruf vom 02\.03\.2026.* löschen$/ }).click();
  const call = page.getByRole("alertdialog", { name: /^Anruf vom 02\.03\.2026.* löschen\?/ });
  await call.getByRole("button", { name: "Abbrechen" }).click();
  await expect(history.getByText("Rückruf")).toBeVisible();
  await history.getByRole("button", { name: /^Anruf vom 02\.03\.2026.* löschen$/ }).click();
  await call.getByRole("button", { name: "Löschen" }).click();
  await expect(history.getByText("Rückruf")).toHaveCount(0);
  await expect(history.getByText("Angebot besprochen")).toBeVisible();
  expect(native).toEqual([]);
});

test("deleting a view from its menu asks first; a click beside the dialog cancels, confirming deletes", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command, native } = await setup(page);
  const { id } = await command({ action: "page.create", spaceId: boot.spaces[0].id, title: `Ansichten ${Date.now()}`, kind: "database" });
  const viewNames = async () => ((await (await page.request.get(`/api/pages/${id}`)).json()).database.views as { name: string }[]).map((v) => v.name);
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

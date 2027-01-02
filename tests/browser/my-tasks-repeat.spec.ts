// My tasks → "Wiederholen …" (#978, components/my-task-repeat-dialog.tsx):
// a task's menu sets, changes and removes its repeat rule (written into its
// document as data-repeat), a record's menu its record rule (row.repeat on
// its due date property); a repeat in "Aufgabe hinzufügen …" shows as a 🔁
// chip before saving. Phones: the long press's menu opens the bottom sheet.
import { test, expect, type Page } from "@playwright/test";
import { chooseSource } from "./my-tasks-filters";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.TEST_SHOTS || "";
async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { command, boot };
}
const mention = (user: { id: string; name: string }) => `<span data-mention="${user.id}" class="mention">@${user.name}</span>`;
const row = (page: Page, text: string) => page.locator(".my-tasks-group li", { hasText: text });
const menu = (page: Page) => page.locator(".my-task-menu");
const shot = async (page: Page, name: string) => {
  if (!shots) return;
  // Transitions (the switch) settled first.
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${shots}/${name}.png` });
};

test("A document task: set, change and remove its repeat; the add bar's chip", async ({ page }, info) => {
  test.setTimeout(120_000);
  test.skip(info.project.name !== "desktop", "the phone has its own test below");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, boot } = await signIn(page);
  const stamp = `${Date.now()}`;
  const text = `Blumen gießen ${stamp}`;
  const created = await command({
    action: "page.import",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Wohnung ${stamp}`,
    content: `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>${text} ${mention(boot.user)}</p></li></ul>`,
    format: "html",
  });
  const html = async () => (await (await page.request.get(`/api/pages/${created.id}`)).json()).html as string;

  await page.goto("/#tasks");
  await chooseSource(page, "Dokumente");
  await expect(row(page, text)).toBeVisible();
  await expect(row(page, text).locator(".my-task-repeat")).toHaveCount(0);

  // The menu: "Wiederholen …" opens the dialog.
  await row(page, text).locator(".my-task-text").click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "Wiederholen …" }).click();
  const dialog = page.getByRole("dialog", { name: /^Wiederholen/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Speichern" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Wiederholung entfernen" })).toHaveCount(0);
  // Every 2 weeks on Monday and Thursday, counted from completion.
  await dialog.getByRole("combobox", { name: "Wiederholen" }).selectOption("weekly");
  await dialog.getByRole("spinbutton", { name: "Intervall der Wiederholung" }).fill("2");
  await dialog.getByRole("button", { name: "Mo", exact: true }).click();
  await dialog.getByRole("button", { name: "Do", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Do", exact: true })).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("checkbox", { name: "Ab Erledigung rechnen" }).check();
  await expect(dialog.locator(".my-task-repeat-summary")).toContainText("Alle 2 Wochen: Mo, Do · nach Erledigung");
  await expect(dialog.locator(".my-task-repeat-summary")).toContainText("ab dem Tag des Abhakens");
  await shot(page, "repeat-dialog-desktop");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "repeat-dialog-desktop-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toHaveCount(0);
  // Shown on the row, written into the page – with a first due date.
  await expect(row(page, text).locator(".my-task-repeat")).toHaveAttribute("aria-label", "Alle 2 Wochen: Mo, Do · nach Erledigung");
  await expect.poll(html).toMatch(/data-due="\d{4}-\d{2}-\d{2}" data-repeat="weekly\/2\/d=1,4\/done"/);
  // The focus is back on the row.
  await expect(row(page, text).locator('input[type="checkbox"]')).toBeFocused();

  // Changed with the keyboard (Shift+F10): daily.
  await page.keyboard.press("Shift+F10");
  await menu(page).getByRole("menuitem", { name: "Wiederholen …" }).click();
  await expect(dialog.getByRole("combobox", { name: "Wiederholen" })).toHaveValue("weekly");
  await expect(dialog.getByRole("checkbox", { name: "Ab Erledigung rechnen" })).toBeChecked();
  await dialog.getByRole("combobox", { name: "Wiederholen" }).selectOption("daily");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(row(page, text).locator(".my-task-repeat")).toHaveAttribute("aria-label", "Täglich · nach Erledigung");
  await expect.poll(html).toMatch(/data-repeat="daily\/1\/done"/);

  // Removed: the date stays.
  await row(page, text).locator(".my-task-text").click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "Wiederholen …" }).click();
  await dialog.getByRole("button", { name: "Wiederholung entfernen" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row(page, text).locator(".my-task-repeat")).toHaveCount(0);
  await expect.poll(html).not.toMatch(/data-repeat=/);
  expect(await html()).toMatch(/data-due="\d{4}-\d{2}-\d{2}"/);

  // "Aufgabe hinzufügen …": the repeat shows as a chip before saving.
  await command({ action: "task.target", workspaceId: boot.workspace.id, databaseId: null });
  await page.reload();
  const field = page.getByRole("combobox", { name: "Aufgabe hinzufügen" });
  await field.fill(`Müll rausbringen ${stamp} jeden Montag`);
  await expect(page.locator(".my-tasks-repeat-chip")).toHaveText(/Jeden Mo/);
  await expect(page.locator(".my-tasks-add-hint")).toContainText("„jeden Montag“");
  await shot(page, "repeat-add-chip-desktop");
  await field.press("Enter");
  const added = row(page, `Müll rausbringen ${stamp}`);
  await expect(added).toBeVisible({ timeout: 30_000 });
  await expect(added.locator(".my-task-text")).not.toContainText("jeden Montag");
  await expect(added.locator(".my-task-repeat")).toHaveAttribute("aria-label", "Jeden Montag");
  expect(errors).toEqual([]);
});

test("A record: its rule through its menu, shown with 🔁", async ({ page }, info) => {
  test.setTimeout(120_000);
  test.skip(info.project.name !== "desktop", "the phone has its own test below");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, boot } = await signIn(page);
  const stamp = `${Date.now()}`;
  const db = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Haus ${stamp}` })).id as string;
  const schema = (await (await page.request.get(`/api/pages/${db}`)).json()).database;
  await command({
    action: "database.update",
    pageId: db,
    version: schema.version,
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
      { id: "who", name: "Person", type: "person" },
      { id: "due", name: "Fällig", type: "date" },
    ],
    views: schema.views,
  });
  const title = `Miete überweisen ${stamp}`;
  const rowId = (await command({ action: "row.create", pageId: db, cells: { title, status: "Offen", who: boot.user.id, due: "2030-01-31" } })).id as string;
  const stored = async () => {
    const data = await (await page.request.get(`/api/pages/${db}`)).json();
    return (data.rows as { id: string; repeat?: string }[]).find((x) => x.id === rowId)?.repeat || "";
  };

  await page.goto("/#tasks");
  await chooseSource(page, "Datenbanken");
  const record = page.locator(".my-tasks-group li.my-record", { hasText: title });
  await expect(record).toBeVisible();
  await record.locator(".my-record-title").click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "Wiederholen …" }).click();
  const dialog = page.getByRole("dialog", { name: /^Wiederholen/ });
  await dialog.getByRole("combobox", { name: "Wiederholen" }).selectOption("monthly");
  await dialog.getByRole("combobox", { name: "Tag im Monat" }).selectOption("31");
  // Records count from their date: no "Ab Erledigung rechnen".
  await expect(dialog.getByRole("checkbox", { name: "Ab Erledigung rechnen" })).toHaveCount(0);
  await expect(dialog.locator(".my-task-repeat-summary")).toContainText("Monatlich am letzten Tag");
  await expect(dialog.locator(".my-task-repeat-summary")).toContainText("folgt der nächste Eintrag am");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(record.locator(".my-task-repeat")).toHaveAttribute("aria-label", "Monatlich am letzten Tag");
  await expect.poll(async () => JSON.parse((await stored()) || "{}")).toMatchObject({ freq: "monthly", interval: 1, day: 31, field: "due" });

  await record.locator(".my-record-title").click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "Wiederholen …" }).click();
  await dialog.getByRole("button", { name: "Wiederholung entfernen" }).click();
  await expect(record.locator(".my-task-repeat")).toHaveCount(0);
  await expect.poll(stored).toBe("");
  expect(errors).toEqual([]);
});

test("Phones: 'Wiederholen …' from the long press opens a bottom sheet", async ({ page }, info) => {
  test.setTimeout(120_000);
  test.skip(info.project.name !== "mobile", "a touch screen");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, boot } = await signIn(page);
  const stamp = `${Date.now()}`;
  const text = `Fenster putzen ${stamp}`;
  const created = await command({
    action: "page.import",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Putzplan ${stamp}`,
    content: `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2030-03-14"><p>${text} ${mention(boot.user)}</p></li></ul>`,
    format: "html",
  });
  const html = async () => (await (await page.request.get(`/api/pages/${created.id}`)).json()).html as string;
  await page.goto("/#tasks");
  await chooseSource(page, "Dokumente");
  const target = row(page, text).locator(".my-task-text");
  await expect(target).toBeVisible();
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const point = { x: Math.round(box.x + 20), y: Math.round(box.y + box.height / 2) };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await expect(menu(page)).toBeVisible();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(menu(page)).toHaveCSS("opacity", "1");
  await menu(page).getByRole("menuitem", { name: "Wiederholen …" }).tap();
  const dialog = page.getByRole("dialog", { name: /^Wiederholen/ });
  await expect(dialog).toBeVisible();
  // The weekdays: seven equal targets for a finger in one row; one week is "Woche" (#2060).
  await dialog.getByRole("combobox", { name: "Wiederholen" }).selectOption("weekly");
  await expect(dialog.locator(".my-task-repeat-every")).toHaveText(/^alle\s*Woche$/);
  const days = await dialog.getByRole("group", { name: "Wochentage" }).getByRole("button").evaluateAll((all) =>
    // (To a tenth: while the sheet still glides in, 44 px can read 43.99997.)
    all.map((el) => el.getBoundingClientRect()).map((r) => ({ top: Math.round(r.top), width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10 })),
  );
  expect(days).toHaveLength(7);
  expect(new Set(days.map((d) => d.top)).size).toBe(1);
  for (const d of days) {
    expect(d.height).toBeGreaterThanOrEqual(44);
    expect(d.width).toBeGreaterThanOrEqual(42);
  }
  await dialog.getByRole("combobox", { name: "Wiederholen" }).selectOption("monthly");
  await expect(dialog.locator(".my-task-repeat-summary")).toContainText("Monatlich am 14.");
  // A sheet at the bottom, the whole width; nothing wider than the screen.
  const sheet = (await dialog.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(Math.round(sheet.x + sheet.width)).toBeLessThanOrEqual(viewport.width);
  expect(Math.round(sheet.y + sheet.height)).toBeGreaterThanOrEqual(viewport.height - 2);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await shot(page, "repeat-dialog-phone");
  await dialog.getByRole("button", { name: "Speichern" }).tap();
  await expect(dialog).toHaveCount(0);
  await expect(row(page, text).locator(".my-task-repeat")).toHaveAttribute("aria-label", "Monatlich am 14.");
  await expect.poll(html).toMatch(/data-repeat="monthly\/1\/m=14"/);
  expect(errors).toEqual([]);
});

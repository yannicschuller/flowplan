import { test, expect } from "@playwright/test";
import { menuLevel } from "./page-top-bar";

// SLA tracking (#1264): switched on in the database's "…" menu, a new
// record shows its traffic light in the table and in the record; a status
// that pauses the clock turns it grey.
test("SLA: set up in the menu, traffic light in table and record", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The settings dialog and the table run on the desktop; the gallery shows the phone.");
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `SLA ${info.project.name}`, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  const first = await read();
  await command({
    action: "database.update",
    pageId: db.id,
    version: first.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Neu", "In Arbeit", "Wartet", "Erledigt"] },
    ],
    views: first.database.views,
  });
  await page.goto(`/#page=${db.id}`);
  await page.getByRole("button", { name: "Weitere Werkzeuge" }).click();
  await menuLevel(page, "Regeln");
  await page.getByRole("menuitem", { name: /SLA \(Fristen\)/ }).click();
  const dialog = page.getByRole("dialog", { name: /^SLA ·/ });
  await dialog.getByLabel("SLA für neue Einträge verfolgen").check();
  // The buttons in a row of fields are as high as the field beside them.
  const holiday = (await dialog.getByLabel("Feiertag", { exact: true }).boundingBox())!,
    addHoliday = (await dialog.getByRole("button", { name: "Feiertag hinzufügen" }).boundingBox())!;
  expect(Math.abs(holiday.height - addHoliday.height)).toBeLessThan(1);
  expect(Math.abs(holiday.y - addHoliday.y)).toBeLessThan(1);
  // Hours that end before they begin: said right there, nothing is sent (#1640).
  await dialog.getByLabel("Von", { exact: true }).fill("23:00");
  await dialog.getByLabel("Bis", { exact: true }).fill("08:00");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Die Arbeitszeit endet vor ihrem Beginn.");
  // Somebody else renames a property meanwhile: what was entered stays.
  const { database } = await read();
  await command({ action: "database.update", pageId: db.id, version: database.version, fields: database.fields.map((f: { id: string }) => (f.id === "title" ? { ...f, name: "Titel" } : f)), views: database.views });
  await expect(page.locator('th[data-field-id="title"]')).toContainText("Titel", { timeout: 30_000 });
  await expect(dialog.getByLabel("Von", { exact: true })).toHaveValue("23:00");
  // Closing asks as long as nothing is saved.
  await page.keyboard.press("Escape");
  await page.getByRole("alertdialog").getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(dialog.getByLabel("SLA für neue Einträge verfolgen")).toBeChecked();
  // Around the clock, so the light does not depend on when the test runs.
  for (const day of ["Sa", "So"]) await dialog.getByRole("group", { name: "Arbeitstage" }).getByText(day, { exact: true }).click();
  await dialog.getByLabel("Von", { exact: true }).fill("00:00");
  await dialog.getByLabel("Bis", { exact: true }).fill("23:59");
  await dialog.getByLabel("Wartet").check();
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toBeHidden();

  const settings = (await read()).database.settings.sla;
  expect(settings.enabled).toBe(true);
  expect(settings.hours.days).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(settings.pause).toEqual(["Wartet"]);
  expect(settings.response).toBe(240);

  const row = await command({ action: "row.create", pageId: db.id, cells: { title: "Drucker streikt", status: "Neu" } });
  await page.reload();
  const chip = page.locator(`[data-row-id="${row.id}"] .sla-chip`).first();
  await expect(chip).toHaveAttribute("data-sla", "ok");
  await expect(chip).toContainText(/noch/);

  const version = async () => (await read()).rows.find((r: { id: string }) => r.id === row.id).version;
  await command({ action: "row.update", pageId: db.id, rowId: row.id, version: await version(), cells: { status: "Wartet" } });
  await page.goto(`/#page=${db.id}&row=${row.id}`);
  const record = page.getByRole("dialog", { name: /^Eintrag „/ });
  await expect(record.locator(".sla-chip")).toHaveAttribute("data-sla", "paused");
  await expect(record.locator(".sla-chip")).toContainText("Pausiert");

  const state = await (await page.request.get(`/api/pages/${db.id}/rows/${row.id}/sla`)).json();
  expect(state).toMatchObject({ enabled: true, tracked: true, state: "paused", active: "resolution" });

  // In a language whose week starts on Sunday the working days do as well.
  await page.context().addCookies([{ name: "flowplan-lang", value: "en-US", url: origin }]);
  await page.goto(`/#page=${db.id}`);
  await page.reload();
  await page.getByRole("button", { name: "More tools" }).click();
  await menuLevel(page, "Rules");
  await page.getByRole("menuitem", { name: /SLA \(deadlines\)/ }).click();
  await expect(page.getByRole("group", { name: "Working days" }).locator("label")).toHaveText(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
  expect(errors).toEqual([]);
});

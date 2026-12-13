import { test, expect } from "@playwright/test";
import { viewTabs } from "./database-controls";

// #963: "Zeiterfassung-Knopf zeigen" in "Configure view" puts ▶️ on every
// record; ▶️ starts the record's timer, the button turns into ⏹️ with the
// elapsed time (also after a reload and on the board), ⏹️ stops it.
test("#963: time tracking button in a database view", async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Knopf ${info.project.name}`, kind: "database" });
  const first = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: first.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] },
      { id: "spent", name: "Aufwand", type: "time" },
    ],
    views: [
      { id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] },
      { id: "board", name: "Board", type: "board", filters: [], sorts: [], groupBy: "status", timerField: "spent" },
    ],
  });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Angebot", status: "Offen" } });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Rechnung", status: "Offen" } });
  const stored = async () => (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.views[0];

  await page.goto(`/#page=${db.id}`);
  const table = page.locator(".data-table");
  await expect(table).toBeVisible({ timeout: 30_000 });
  // Off by default: no button.
  await expect(table.getByRole("button", { name: /Zeiterfassung starten/ })).toHaveCount(0);

  const settings = page.getByRole("dialog", { name: "Ansicht konfigurieren", exact: true });
  await page.getByTitle("Ansicht und Eigenschaften", { exact: true }).click();
  await expect(settings).toBeVisible();
  const toggle = settings.getByRole("checkbox", { name: "Zeiterfassung-Knopf zeigen", exact: true });
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await expect.poll(async () => (await stored()).timerField, { timeout: 15_000 }).toBe("spent");
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();

  // ▶️ on each record; starting does not open the record.
  const start = table.getByRole("button", { name: "Zeiterfassung starten: Angebot", exact: true });
  await expect(start).toBeVisible();
  await expect(table.getByRole("button", { name: "Zeiterfassung starten: Rechnung", exact: true })).toBeVisible();
  await start.click();
  const stop = table.getByRole("button", { name: "Zeiterfassung stoppen: Angebot", exact: true });
  await expect(stop).toBeVisible();
  await expect(stop.getByRole("timer")).toHaveText(/^0:00:0\d$/);
  await expect(page.getByRole("dialog", { name: /Angebot/ })).toHaveCount(0);
  // Live: the elapsed time goes on.
  await expect(stop.getByRole("timer")).not.toHaveText("0:00:00", { timeout: 5_000 });
  await expect.poll(async () => (await (await page.request.get("/api/time-entries/running")).json()).running?.fieldId).toBe("spent");

  // After a reload the running record still shows ⏹️; on the board as well.
  await page.reload();
  await expect(stop).toBeVisible({ timeout: 30_000 });
  await viewTabs(page).getByText("Board", { exact: true }).click();
  const board = page.locator(".record-card-wrap").filter({ hasText: "Angebot" });
  await expect(board.getByRole("button", { name: "Zeiterfassung stoppen: Angebot", exact: true })).toBeVisible({ timeout: 15_000 });
  // ▶️ on another card moves my one timer there.
  await page.getByRole("button", { name: "Zeiterfassung starten: Rechnung", exact: true }).click();
  await expect(page.getByRole("button", { name: "Zeiterfassung stoppen: Rechnung", exact: true })).toBeVisible();
  await expect(board.getByRole("button", { name: "Zeiterfassung starten: Angebot", exact: true })).toBeVisible();

  // ⏹️ stops it.
  await page.getByRole("button", { name: "Zeiterfassung stoppen: Rechnung", exact: true }).click();
  await expect(page.getByRole("button", { name: "Zeiterfassung starten: Rechnung", exact: true })).toBeVisible();
  await expect.poll(async () => (await (await page.request.get("/api/time-entries/running")).json()).running).toBeNull();
  expect(errors).toEqual([]);
});

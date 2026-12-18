import { z } from "zod";
import { test, expect } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { openRecord } from "./record-open";

// #1030: starting a timer shows "Timer gestartet: <title> · Rückgängig";
// "Rückgängig" (or Ctrl+Z, not while typing) stops it, deletes its entry and
// lets the timer that starting it stopped run on – in a view's ▶️ and in the
// record's timer.
test("#1030: undo a started timer", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a keyboard shortcut: the desktop");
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
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Undo ${info.project.name}`, kind: "database" });
  const first = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: first.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "spent", name: "Aufwand", type: "time" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], timerField: "spent" }],
  });
  const offer = createdResult(await command({ action: "row.create", pageId: db.id, cells: { title: "Angebot" } })).id;
  const invoice = createdResult(await command({ action: "row.create", pageId: db.id, cells: { title: "Rechnung" } })).id;
  const running = async () => (await (await page.request.get("/api/time-entries/running")).json()).running;
  const entries = async (rowId: string) =>
    z.array(z.looseObject({ end: z.number().nullable() })).parse((await (await page.request.get(`/api/time-entries?page=${db.id}&row=${rowId}&field=spent`)).json()).entries);

  // My timer runs on "Angebot".
  await command({ action: "time.start", pageId: db.id, rowId: offer, fieldId: "spent" });
  const since = z.number().parse((await running()).start);

  await page.goto(`/#page=${db.id}`);
  const table = page.locator(".data-table");
  await expect(table).toBeVisible({ timeout: 30_000 });
  await expect(table.getByRole("button", { name: "Zeiterfassung stoppen: Angebot", exact: true })).toBeVisible({ timeout: 15_000 });

  // ▶️ on "Rechnung" by mistake: the notice with "Rückgängig".
  await table.getByRole("button", { name: "Zeiterfassung starten: Rechnung", exact: true }).click();
  const toast = page.locator(".toast", { hasText: "Timer gestartet: Rechnung" });
  await expect(toast).toBeVisible();
  await expect(table.getByRole("button", { name: "Zeiterfassung stoppen: Rechnung", exact: true })).toBeVisible();
  await toast.getByRole("button", { name: "Rückgängig" }).click();
  // "Angebot" runs on from where it was; "Rechnung" has no entry.
  await expect(table.getByRole("button", { name: "Zeiterfassung stoppen: Angebot", exact: true })).toBeVisible();
  await expect(table.getByRole("button", { name: "Zeiterfassung starten: Rechnung", exact: true })).toBeVisible();
  await expect.poll(async () => (await running())?.start).toBe(since);
  expect((await entries(offer)).filter((e) => e.end === null)).toHaveLength(1);
  expect(await entries(invoice)).toHaveLength(0);

  // Ctrl+Z while the notice shows does the same.
  await table.getByRole("button", { name: "Zeiterfassung starten: Rechnung", exact: true }).click();
  await expect(page.locator(".toast", { hasText: "Timer gestartet: Rechnung" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".toast", { hasText: "Timer gestartet" })).toHaveCount(0);
  await expect(table.getByRole("button", { name: "Zeiterfassung stoppen: Angebot", exact: true })).toBeVisible();
  await expect.poll(async () => (await running())?.start).toBe(since);
  expect(await entries(invoice)).toHaveLength(0);

  // In the record's timer: "Start" shows the notice as well; once it is gone
  // the timer stays.
  await openRecord(table, "Rechnung");
  // The record's dialog is named "Eintrag"; its title is the heading inside.
  const record = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await expect(record).toBeVisible();
  await expect(record.getByRole("textbox", { name: "Titel des Eintrags" })).toHaveText("Rechnung");
  await record.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.locator(".toast", { hasText: "Timer gestartet: Rechnung" })).toBeVisible();
  await expect(record.getByRole("button", { name: /Stopp/ })).toBeVisible();
  await page.locator(".toast", { hasText: "Timer gestartet" }).getByRole("button", { name: "Rückgängig" }).click();
  await expect(record.getByRole("button", { name: "Start", exact: true })).toBeVisible();
  await expect.poll(async () => (await running())?.rowId).toBe(offer);
  expect(await entries(invoice)).toHaveLength(0);
  expect(errors).toEqual([]);
});

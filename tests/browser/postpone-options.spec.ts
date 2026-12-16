import { z } from "zod";
// "Verschieben nach …" with the person's own postpone options (#1031,
// modules/shared/postpone-options.ts, modules/tasks/ui/move-to-menu.tsx,
// modules/settings/ui/user/postpone-settings.tsx): switched in Settings →
// Darstellung & Sprache → Editor → "Aufgaben verschieben", offered in My
// tasks with where each moves the task, "Datum wählen …" with the app's
// date field, "Kein Datum" at the bottom.
import { test, expect, type Page } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { command, boot };
}
const localToday = (page: Page) =>
  page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
const shift = (day: string, days: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
// The next Sunday after `day` (never `day` itself).
const nextSunday = (day: string) => {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return shift(day, 7 - weekday || 7);
};

test("Postpone options: chosen in the settings, offered in My tasks, a picked date", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, boot } = await signIn(page);
  const stamp = `${info.project.name} ${Date.now()}`;
  const today = await localToday(page);
  const text = `Steuererklärung ${stamp}`;
  await command({
    action: "page.import",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Papierkram ${stamp}`,
    content: `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="${today}"><p>${text} <span data-mention="${boot.user.id}" class="mention">@${boot.user.name}</span></p></li></ul>`,
    format: "html",
  });
  const dueOnServer = async () =>
    z.array(z.looseObject({ text: z.string(), due: z.string().nullable() })).parse((await (await page.request.get(`/api/tasks?workspace=${boot.workspace.id}`)).json()).tasks).find((t) => t.text.startsWith(text))?.due;
  const stored = async () => z.array(z.looseObject({ kind: z.string(), on: z.boolean(), day: z.number().optional() })).parse((await (await page.request.get("/api/bootstrap")).json()).postponeOptions);

  // The settings: "Wochenende" on (on Sunday), "Nächste Woche" off.
  await command({ action: "profile.postponeOptions", postponeOptions: [{ kind: "weekend", on: false, day: 7, time: "10:00" }] });
  await page.goto("/#settings/appearance/postpone-options");
  const card = page.locator("#postpone-options");
  await expect(card).toBeVisible();
  await expect(card.getByRole("heading", { name: "Aufgaben verschieben" })).toBeVisible();
  await card.getByRole("switch", { name: "Wochenende" }).click();
  await card.getByRole("switch", { name: "Nächste Woche" }).click();
  await expect.poll(async () => (await stored()).filter((o) => o.on).map((o) => o.kind)).toEqual(["tomorrow", "weekend", "inAWeek"]);
  expect((await stored()).find((o) => o.kind === "weekend")?.day).toBe(7);
  await expect(card.getByRole("button", { name: "Standard" })).toBeVisible();

  // My tasks: the options switched on, each with its target; "Heute" not
  // (the task is due today); "Datum wählen …" and "Kein Datum" at the end.
  await page.goto("/#tasks");
  const row = page.locator(".my-tasks-group li", { hasText: text });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: /verschieben nach/ }).click();
  const menu = page.getByRole("menu", { name: "Verschieben nach" });
  await expect(menu).toBeVisible();
  const items = menu.getByRole("menuitem");
  await expect(items.first()).toHaveText(/^Morgen/);
  await expect(menu.getByRole("menuitem", { name: /^Nächste Woche/ })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: /^Heute/ })).toHaveCount(0);
  await expect(menu.locator(".dropdown-item-hint")).toHaveCount(3);
  await expect(items.last()).toHaveText("Kein Datum");
  await expect(items.nth(-2)).toHaveText("Datum wählen …");
  await menu.getByRole("menuitem", { name: /^Wochenende/ }).click();
  await expect.poll(dueOnServer).toBe(nextSunday(today));

  // "Datum wählen …": the date field, no time for a task in a document.
  await row.getByRole("button", { name: /verschieben nach/ }).click();
  await expect(menu.getByRole("menuitem", { name: /^Heute/ })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Datum wählen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Datum wählen" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Aufgaben in Dokumenten haben nur ein Datum, keine Uhrzeit.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Uhrzeit hinzufügen/ })).toHaveCount(0);
  const picked = shift(today, 20);
  await dialog.getByLabel("Neues Datum", { exact: true }).fill(picked);
  await dialog.getByRole("button", { name: "Verschieben" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(dueOnServer).toBe(picked);

  // "Kein Datum" removes it; back to the defaults.
  await row.getByRole("button", { name: /verschieben nach/ }).click();
  await menu.getByRole("menuitem", { name: "Kein Datum" }).click();
  await expect.poll(dueOnServer).toBe(null);
  await page.goto("/#settings/appearance/postpone-options");
  await card.getByRole("button", { name: "Standard" }).click();
  await expect.poll(async () => (await stored()).filter((o) => o.on).map((o) => o.kind)).toEqual(["tomorrow", "nextWeek", "inAWeek"]);
  expect(errors).toEqual([]);
});

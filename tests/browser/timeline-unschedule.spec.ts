import { test, expect, type Page } from "@playwright/test";

// #970: a scheduled bar dragged back into the timeline's title column loses
// its period (start and end emptied) and its row shows "Ohne gültigen
// Zeitraum" again; "Rückgängig" in the toast brings back exactly the old
// dates. The record's context menu has "Termin entfernen"; readers have
// neither. In the calendar the list of records without a date (or a drop
// zone in its place) takes a dragged entry.

const DAY = 86400000;
const key = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
// The first of this month (the browser's local date): where a month-scale
// timeline without a saved range opens (initialLeft in modules/database-model/timeline-scale.ts).
const monthStartDay = () => {
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), 1) / DAY;
};

async function fixture(page: Page, name: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: name });
  const read = async () => (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "start", name: "Beginn", type: "date", noTime: true },
      { id: "end", name: "Ende", type: "date", noTime: true },
    ],
    views: [
      { id: "timeline", name: "Plan", type: "timeline", filters: [], sorts: [], dateField: "start", endDateField: "end", timeline: { scale: "month", showWeekends: true } },
      { id: "calendar", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "start", endDateField: "end" },
    ],
  });
  // Counted from the left edge of what the timeline shows when it opens:
  // counted from today the bars left the visible ~28 days late in a month.
  const first = monthStartDay() + 2;
  const row = (title: string, start = "", end = "") => command({ action: "row.create", pageId: p.id, cells: { title, start, end } });
  const a = await row("Bau", key(first), key(first + 3)),
    b = await row("Abnahme", key(first + 5), ""),
    open = await row("Offen");
  const period = async (id: string) => {
    const r = (await read()).rows.find((x: { id: string }) => x.id === id);
    return `${r.cells.start || ""}..${r.cells.end || ""}`;
  };
  return { page: p, period, first, rows: { a, b, open } };
}

test("a bar dragged into the title column is unscheduled; Rückgängig restores it", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Mouse gesture; phones use the date dialog (below).");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await fixture(page, `Termin entfernen ${Date.now()}`);
  await page.goto(`/#page=${f.page.id}`);
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  const line = (id: string) => timeline.locator(`[data-row-id="${id}"]`);
  const bar = line(f.rows.a.id).locator(".timeline-range");
  // The view loads on demand (slow the first time under `next dev`).
  await expect(bar).toBeVisible({ timeout: 20_000 });
  await expect(line(f.rows.a.id).locator(".timeline-range-body")).toHaveAttribute("aria-disabled", "false");
  const box = (await bar.boundingBox())!,
    column = (await timeline.locator(".timeline-heading > strong").boundingBox())!;
  // Pressed and moved: the title column is the target, with the hint.
  await page.mouse.move(box.x + 12, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 4 });
  await expect(timeline).toHaveClass(/is-unschedule-target/);
  const hint = timeline.locator(".timeline-unschedule-hint");
  await expect(hint).toHaveText("Hier ablegen, um Termin zu entfernen");
  await expect(timeline).not.toHaveClass(/is-unschedule-over/);
  // Over the column the bar stays put, faded.
  await page.mouse.move(column.x + column.width / 2, box.y + box.height / 2, { steps: 8 });
  await expect(timeline).toHaveClass(/is-unschedule-over/);
  await expect(bar).toHaveClass(/is-unscheduling/);
  await timeline.screenshot({ path: info.outputPath("timeline-unschedule-target.png"), animations: "disabled" });
  await page.mouse.up();
  await expect.poll(() => f.period(f.rows.a.id)).toBe("..");
  // Its row waits for a period again, the hint is gone.
  await expect(line(f.rows.a.id).getByRole("button", { name: "Ohne gültigen Zeitraum", exact: true })).toBeVisible();
  await expect(line(f.rows.a.id).locator(".timeline-name")).toHaveClass(/is-placeable/);
  await expect(hint).toHaveCount(0);
  await expect(timeline).not.toHaveClass(/is-unschedule-target/);
  expect(await f.period(f.rows.b.id)).toBe(`${key(f.first + 5)}..`);

  // "Rückgängig": exactly the old period.
  const toast = page.locator(".toast").filter({ hasText: "Termin von „Bau“ entfernt" });
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Rückgängig" }).click();
  await expect.poll(() => f.period(f.rows.a.id)).toBe(`${key(f.first)}..${key(f.first + 3)}`);
  await expect(bar).toBeVisible();

  // Escape while over the column changes nothing.
  await expect(line(f.rows.a.id).locator(".timeline-range-body")).toHaveAttribute("aria-disabled", "false");
  const again = (await bar.boundingBox())!;
  await page.mouse.move(again.x + 12, again.y + again.height / 2);
  await page.mouse.down();
  await page.mouse.move(column.x + column.width / 2, again.y + again.height / 2, { steps: 10 });
  await expect(timeline).toHaveClass(/is-unschedule-over/);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect(await f.period(f.rows.a.id)).toBe(`${key(f.first)}..${key(f.first + 3)}`);

  // The context menu: "Termin entfernen" – also a single date.
  await line(f.rows.b.id).locator(".timeline-range-body").click({ button: "right" });
  // Under "Mehr" in the record's menu.
  await page.getByRole("menu", { name: "Eintrag" }).getByRole("menuitem", { name: "Mehr" }).click();
  await page.getByRole("menuitem", { name: "Termin entfernen" }).click();
  await expect.poll(() => f.period(f.rows.b.id)).toBe("..");
  await page.locator(".toast").getByRole("button", { name: "Rückgängig" }).click();
  await expect.poll(() => f.period(f.rows.b.id)).toBe(`${key(f.first + 5)}..`);
  // An undated record has no such entry.
  await line(f.rows.open.id).locator(".timeline-name").click({ button: "right" });
  await expect(page.getByRole("menu", { name: "Eintrag" })).toBeVisible();
  await page.getByRole("menu", { name: "Eintrag" }).getByRole("menuitem", { name: "Mehr" }).click();
  await expect(page.getByRole("menu", { name: "Mehr" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Termin entfernen" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});

test("the date dialog unschedules too (phones); readers cannot", async ({ page }, info) => {
  const f = await fixture(page, `Termin entfernen Dialog ${info.project.name} ${Date.now()}`);
  await page.goto(`/#page=${f.page.id}`);
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  const line = (id: string) => timeline.locator(`[data-row-id="${id}"]`);
  await line(f.rows.a.id).getByRole("button", { name: "Zeitraum für Bau bearbeiten" }).click();
  const dialog = page.getByRole("dialog", { name: "Zeitraum bearbeiten", exact: true });
  await dialog.getByRole("button", { name: "Termin entfernen", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => f.period(f.rows.a.id)).toBe("..");
  await page.locator(".toast").getByRole("button", { name: "Rückgängig" }).click();
  await expect.poll(() => f.period(f.rows.a.id)).toBe(`${key(f.first)}..${key(f.first + 3)}`);
  if (info.project.name === "mobile") return;

  // A reader: no target while pressing a bar, no menu entry.
  await page.route((url: URL) => url.pathname === `/api/pages/${f.page.id}`, async (route) => {
    // Without the page's ETag: the app asks with If-None-Match for a page it
    // has kept (modules/ui/ui/ui.tsx), and a 304 has no body to change.
    const headers = { ...route.request().headers() };
    delete headers["if-none-match"];
    const response = await route.fetch({ headers });
    await route.fulfill({ response, status: 200, json: { ...(await response.json()), role: "viewer" } });
  });
  await page.reload();
  const bar = line(f.rows.a.id).locator(".timeline-range");
  await expect(line(f.rows.a.id).getByRole("button", { name: "Zeitraum für Bau bearbeiten" })).toHaveCount(0, { timeout: 15_000 });
  const box = (await bar.boundingBox())!,
    column = (await timeline.locator(".timeline-heading > strong").boundingBox())!;
  await page.mouse.move(box.x + 12, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(column.x + column.width / 2, box.y + box.height / 2, { steps: 8 });
  await expect(timeline).not.toHaveClass(/is-unschedule-target/);
  await page.mouse.up();
  await bar.locator(".timeline-range-body").click({ button: "right" });
  await expect(page.getByRole("menu", { name: "Eintrag" })).toBeVisible();
  await page.getByRole("menu", { name: "Eintrag" }).getByRole("menuitem", { name: "Mehr" }).click();
  await expect(page.getByRole("menu", { name: "Mehr" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Termin entfernen" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(await f.period(f.rows.a.id)).toBe(`${key(f.first)}..${key(f.first + 3)}`);
});

test("calendar: an entry dropped on the list without a date is unscheduled", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Mouse gesture; phones use the date dialog.");
  const f = await fixture(page, `Kalender Termin entfernen ${Date.now()}`);
  await page.goto(`/#page=${f.page.id}`);
  await page.getByRole("button", { name: "Kalender", exact: true }).click();
  const calendar = page.getByRole("region", { name: "Kalender", exact: true });
  // The month of "Abnahme" (a single day).
  const day = key(f.first + 5);
  await expect(calendar.locator(".calendar-day").first()).toBeVisible({ timeout: 20_000 });
  for (let i = 0; i < 2 && !(await calendar.locator(`.calendar-day[data-day="${day}"]`).count()); i++)
    await calendar.getByRole("button", { name: "Nächster Zeitraum" }).click();
  const chip = calendar.locator(`.calendar-day[data-day="${day}"] .calendar-event`).filter({ hasText: "Abnahme" });
  await expect(chip).toBeVisible();
  const list = calendar.locator(".undated");
  await expect(list).toContainText("Offen");
  const c = (await chip.boundingBox())!;
  await page.mouse.move(c.x + 10, c.y + c.height / 2);
  await page.mouse.down();
  await page.mouse.move(c.x + 40, c.y + 40, { steps: 4 });
  await expect(list).toHaveClass(/is-unschedule-target/);
  await expect(list.locator(".calendar-unschedule-hint")).toHaveText("Hier ablegen, um Termin zu entfernen");
  await list.scrollIntoViewIfNeeded();
  const l = (await list.boundingBox())!;
  await page.mouse.move(l.x + l.width / 2, l.y + l.height / 2, { steps: 8 });
  await expect(list).toHaveClass(/is-unschedule-over/);
  await page.mouse.up();
  await expect.poll(() => f.period(f.rows.b.id)).toBe("..");
  await expect(list).toContainText("Abnahme");
  await page.locator(".toast").getByRole("button", { name: "Rückgängig" }).click();
  await expect.poll(() => f.period(f.rows.b.id)).toBe(`${day}..`);
});

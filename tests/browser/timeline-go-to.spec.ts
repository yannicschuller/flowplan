import { test, expect, type Page } from "@playwright/test";

// #934: "Gehe zu" in the timeline's settings reaches any day, today
// included – also when the view has no valid date fields (then only the
// header and the settings show, no grid). Before, a day inside the window
// (today) left the shown range where it was; only earlier days moved it.

const DAY = 86400000;
const key = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
// Today as the app sees it (the browser's local date).
const todayDay = () => {
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY;
};

async function fixture(page: Page, name: string, dates: boolean) {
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
    fields: dates
      ? [
          { id: "title", name: "Name", type: "text" },
          { id: "start", name: "Beginn", type: "date", noTime: true },
          { id: "end", name: "Ende", type: "date", noTime: true },
        ]
      : [
          { id: "title", name: "Name", type: "text" },
          { id: "note", name: "Notiz", type: "text" },
        ],
    views: [
      {
        id: "timeline",
        name: "Plan",
        type: "timeline",
        filters: [],
        sorts: [],
        ...(dates && { dateField: "start", endDateField: "end" }),
        timeline: { scale: "day", showWeekends: true },
      },
    ],
  });
  await command({ action: "row.create", pageId: p.id, cells: { title: "Eintrag" } });
  return p;
}

for (const dates of [false, true]) {
  test(`"Gehe zu" reaches today ${dates ? "with" : "without"} valid date fields`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const p = await fixture(page, `Gehe zu heute ${dates ? "mit" : "ohne"} Daten ${Date.now()}`, dates);
    await page.goto(`/#page=${p.id}`);
    const timeline = page.getByRole("region", { name: "Timeline", exact: true });
    await expect(timeline.locator(".timeline-notice")).toHaveCount(dates ? 0 : 1);
    const toggle = timeline.getByRole("button", { name: "Timeline-Einstellungen", exact: true }).first();
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    const field = timeline.getByRole("group", { name: "Timeline-Einstellungen", exact: true }).getByLabel("Timeline: Datum", { exact: true });
    const today = todayDay();
    // Opens on today's period (the day scale: today itself).
    await expect(field).toHaveValue(key(today));
    const visible = timeline.locator(".timeline-visible");
    const atToday = await visible.textContent();
    // A past day, then today (inside the window by now), then later days.
    await field.fill(key(today - 67));
    await expect(field).toHaveValue(key(today - 67));
    await expect(visible).not.toHaveText(atToday!);
    await field.fill(key(today));
    await expect(field).toHaveValue(key(today));
    await expect(visible).toHaveText(atToday!);
    await field.fill(key(today + 3));
    await expect(field).toHaveValue(key(today + 3));
    await field.fill(key(today + 90));
    await expect(field).toHaveValue(key(today + 90));
    // "Heute" comes back too (today a little right of the left edge).
    await timeline.getByRole("button", { name: "Heute", exact: true }).click();
    // The settings panel closed with the click outside it.
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await expect
      .poll(async () => today - Date.parse(await field.inputValue()) / DAY)
      .toBeGreaterThanOrEqual(0);
    expect(today - Date.parse(await field.inputValue()) / DAY).toBeLessThanOrEqual(3);
    expect(errors).toEqual([]);
  });
}

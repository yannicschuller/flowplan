import { test, expect } from "@playwright/test";

// A published database read in English (#734, #740): the chart's count is
// "Number of records", not the German label; the calendar's move buttons of
// an edit link are named in English and show an icon, not a text glyph;
// today is marked in the visitor's time zone.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

test("published charts and calendars speak the visitor's language", async ({ page, browser }, info) => {
  const errors: string[] = [];
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const tag = `${info.project.name}${Date.now()}`;
  const host = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Plan ${tag}` });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: host.id, title: `Termine ${tag}`, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  const today = localDay();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] },
      { id: "start", name: "Beginn", type: "date" },
    ],
    views: [
      { id: "calendar", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "start" },
      {
        id: "chart",
        name: "Diagramm",
        type: "chart",
        filters: [],
        sorts: [],
        chart: { kind: "bar", xField: "status", aggregate: "count", dateBucket: "month", order: "label_asc", includeEmpty: false, showValues: true },
      },
    ],
  });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Review", status: "Offen", start: today } });
  const link = await command({ action: "share.create", pageId: host.id, role: "editor", includeChildren: true, name: "Team" });

  const visitor = await browser.newContext({ locale: "en-US", viewport: { width: 1100, height: 900 } });
  try {
    const guest = await visitor.newPage();
    guest.on("pageerror", (e) => errors.push(e.message));
    await guest.goto(`${origin}/share/${link.token}/${db.id}`);
    // The calendar: today marked, the move button in English with an icon.
    const day = guest.locator(`.public-calendar-day[data-day="${today}"]`);
    await expect(day).toContainText("Review");
    await expect(day).toHaveClass(/calendar-today/);
    await expect(day).toHaveAttribute("aria-current", "date");
    await expect(guest.locator(".public-calendar-day.calendar-today")).toHaveCount(1);
    const move = guest.getByRole("button", { name: "Move Review" });
    await expect(move).toBeVisible();
    await expect(move.locator("svg")).toHaveCount(1);
    await expect(move).not.toContainText("⇄");
    await move.click();
    await expect(guest.getByRole("dialog", { name: "Move Review" })).toBeVisible();
    await expect(guest.locator("body")).not.toContainText("verschieben");

    // The chart: the count in English everywhere.
    await guest.goto(`${origin}/share/${link.token}/${db.id}?view=chart`);
    await expect(guest.locator(".public-chart-table caption")).toContainText("Number of records");
    await expect(guest.locator("body")).not.toContainText("Anzahl Einträge");
    const labels = await guest.locator("[aria-label]").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") || ""));
    expect(labels.join(" | ")).not.toContain("Anzahl Einträge");
  } finally {
    await visitor.close();
  }
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: host.id });
});

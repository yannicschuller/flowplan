// An entry moved in the calendar stands on its new day while the change is
// saved and never goes back first; refused, it is back with the message.
import { expect, test, type Page, type Route } from "@playwright/test";
import { pageErrors } from "./engines";

const DAY = "2026-10-15";
async function calendar(page: Page, name: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: name, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "date", name: "Datum", type: "date" },
    ],
    views: [{ id: "calendar", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "date", calendar: { mode: "month", timeZone: "Europe/Berlin", weekStart: "monday" } }],
  });
  for (const [title, date] of [["Alpha", "2026-10-13"], ["Beta", "2026-10-20"]]) await command({ action: "row.create", pageId: p.id, cells: { title, date } });
  await page.goto(`/#page=${p.id}`);
  const view = page.getByRole("region", { name: "Kalender", exact: true });
  const toggle = view.getByRole("button", { name: "Kalenderoptionen", exact: true });
  await view.locator(".calendar-nav").first().waitFor();
  if ((await toggle.isVisible()) && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await view.getByLabel("Kalender: Datum", { exact: true }).fill(DAY);
  const on = (day: string, title: string) => view.locator(`[data-day="${day}"] .calendar-event`, { hasText: title });
  await expect(on("2026-10-13", "Alpha")).toHaveCount(1);
  return { view, on, read };
}
// The moves wait until the test lets them go.
async function holdMoves(page: Page) {
  const held: Route[] = [];
  await page.route("**/api/command", (route) => (route.request().postDataJSON()?.action === "row.schedule" ? void held.push(route) : route.continue()));
  return held;
}

test("a moved entry stays on its new day while it is saved, and others move meanwhile", async ({ page }, info) => {
  const errors = pageErrors(page);
  const c = await calendar(page, `Calendar landing ${info.project.name} ${Date.now()}`);
  const held = await holdMoves(page);
  await c.on("2026-10-13", "Alpha").press("Alt+ArrowRight");
  await expect(c.on("2026-10-14", "Alpha")).toBeFocused();
  await expect(c.on("2026-10-13", "Alpha")).toHaveCount(0);
  await c.on("2026-10-20", "Beta").press("Alt+ArrowLeft");
  await expect(c.on("2026-10-19", "Beta")).toBeFocused();
  await expect.poll(() => held.length).toBe(2);
  // From here on, every place Alpha is drawn in.
  await page.evaluate(() => {
    const seen = new Set<string>();
    (window as unknown as { seen: Set<string> }).seen = seen;
    const look = () => document.querySelectorAll(".calendar-event").forEach((el) => el.textContent!.includes("Alpha") && seen.add(el.closest<HTMLElement>("[data-day]")!.dataset.day!));
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
    look();
  });
  for (const route of held) await route.continue();
  await expect.poll(async () => (await c.read()).rows.map((r: { cells: { date: string } }) => r.cells.date).sort()).toEqual(["2026-10-14", "2026-10-19"]);
  await expect(c.on("2026-10-14", "Alpha")).toHaveCount(1);
  // Saved and loaded again, it can be moved on; until then the key does
  // nothing (a phone's month has no button that says so).
  await expect(async () => {
    if (held.length < 3) await c.on("2026-10-14", "Alpha").press("Alt+ArrowDown", { timeout: 1000 });
    await expect.poll(() => held.length, { timeout: 1000 }).toBe(3);
  }).toPass();
  await expect(c.on("2026-10-21", "Alpha")).toHaveCount(1);
  expect(await page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen].sort())).toEqual(["2026-10-14", "2026-10-21"]);
  await held[2].continue();
  await expect.poll(async () => (await c.read()).rows.map((r: { cells: { date: string } }) => r.cells.date).sort()).toEqual(["2026-10-19", "2026-10-21"]);
  expect(errors).toEqual([]);
});

test("a refused move goes back with the message", async ({ page }, info) => {
  const c = await calendar(page, `Calendar refused ${info.project.name} ${Date.now()}`);
  const held = await holdMoves(page);
  await c.on("2026-10-13", "Alpha").press("Alt+ArrowDown");
  await expect(c.on("2026-10-20", "Alpha")).toHaveCount(1);
  await expect.poll(() => held.length).toBe(1);
  await held[0].fulfill({ status: 409, json: { error: "Datensatz wurde inzwischen geändert. Dein Entwurf bleibt erhalten." } });
  await expect(c.on("2026-10-13", "Alpha")).toBeFocused();
  await expect(c.on("2026-10-20", "Alpha")).toHaveCount(0);
  await expect(c.view.getByRole("alert")).toContainText("Datensatz wurde inzwischen geändert.");
});

import { test, expect, type Locator, type Page } from "@playwright/test";
import { viewTabs } from "./database-controls";

// #868: a timeline with "Farbe nach" shows its bars in the colours of the
// chips in the table – for a select whose options got their colours when
// they were created, and for a property with the workspace's tags.

const optClass = async (chip: Locator) => /\bopt-([a-z]+)\b/.exec((await chip.getAttribute("class")) || "")?.[1];

async function openView(page: Page, viewId: string) {
  await viewTabs(page).locator(`[data-view-id="${viewId}"]`).first().click();
}

test("timeline bars take the colour of the option's chip, also for tags", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const stamp = `${info.project.name} ${Date.now()}`;
  const tag = `dringend-${Date.now().toString(36)}`;
  await command({ action: "tag.save", workspaceId: boot.workspace.id, name: tag, color: "pink" });
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Farben ${stamp}` });
  const read = async () => (await page.request.get(`/api/pages/${p.id}`)).json();
  const timeline = (id: string, colorField: string) => ({
    id,
    name: id,
    type: "timeline",
    filters: [],
    sorts: [],
    dateField: "start",
    endDateField: "end",
    timeline: { scale: "month", showWeekends: true, range: "fit", colorField },
  });
  // Options without colours, as a client that does not know them sends them:
  // the server gives them theirs.
  await command({
    action: "database.update",
    pageId: p.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "start", name: "Beginn", type: "date" },
      { id: "end", name: "Ende", type: "date" },
      { id: "typ", name: "Typ", type: "select", options: ["Bug", "Feature", "Erledigt"] },
      { id: "tags", name: "Tags", type: "multiselect", tagOptions: true, options: [] },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }, timeline("by-type", "typ"), timeline("by-tag", "tags")],
  });
  const feature = await command({ action: "row.create", pageId: p.id, cells: { title: "Neue Suche", start: "2026-11-02", end: "2026-11-06", typ: "Feature", tags: [tag] } });
  const done = await command({ action: "row.create", pageId: p.id, cells: { title: "Altes Problem", start: "2026-11-09", end: "2026-11-13", typ: "Erledigt" } });

  await page.goto(`/#page=${p.id}`);
  // The chips in the table.
  const table = page.locator(".data-table").first();
  const featureChip = table.locator(".tag-choice", { hasText: /^Feature$/ }).first();
  const doneChip = table.locator(".tag-choice", { hasText: /^Erledigt$/ }).first();
  const tagChip = table.locator(".tag-choice", { hasText: tag }).first();
  await expect(featureChip).toHaveClass(/tag-colored opt-/);
  await expect(doneChip).toHaveClass(/opt-green/);
  await expect(tagChip).toHaveClass(/opt-pink/);
  const featureColor = await optClass(featureChip);
  expect(featureColor).toBeTruthy();

  // The same colours on the timeline, by the select …
  await openView(page, "by-type");
  const bars = page.locator(".timeline-view");
  await expect(bars.locator(`[data-row-id="${feature.id}"] .timeline-range`)).toHaveClass(new RegExp(`\\bopt-${featureColor}\\b`));
  await expect(bars.locator(`[data-row-id="${done.id}"] .timeline-range`)).toHaveClass(/\bopt-green\b/);
  // … and by the tags.
  await openView(page, "by-tag");
  await expect(bars.locator(`[data-row-id="${feature.id}"] .timeline-range`)).toHaveClass(/\bopt-pink\b/);
  await expect(bars.locator(`[data-row-id="${done.id}"] .timeline-range`)).not.toHaveClass(/\bcolored\b/);
  expect(errors).toEqual([]);
});

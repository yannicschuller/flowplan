import { test, expect } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// A chart for someone who may only read (#850): no "Diagramm
// konfigurieren" on the database's chart view nor on a dashboard's chart
// tile, and no editing of the dashboard; "Auswertung als CSV" stays, as
// the view's CSV export does for readers.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("a reader sees no “Configure chart”, but keeps the CSV", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded", workspaceId: boot.workspace.id });
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const tag = `${info.project.name} ${Date.now()}`;
  const db = createdResult(await command({ action: "page.create", ...where, title: `Tickets ${tag}`, kind: "database" })).id;
  const version = (await (await page.request.get(`/api/pages/${db}`)).json()).database.version;
  await command({
    action: "database.update",
    pageId: db,
    version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
    ],
    views: [{ id: "chart", name: "Auswertung", type: "chart", filters: [], sorts: [], chart: { kind: "bar", xField: "status", aggregate: "count", dateBucket: "month", order: "label_asc", includeEmpty: false, showValues: true } }],
  });
  for (const [title, status] of [["A", "Offen"], ["B", "Erledigt"]]) await command({ action: "row.create", pageId: db, cells: { title, status } });
  const dashboard = createdResult(await command({ action: "page.create", ...where, title: `Übersicht ${tag}`, kind: "dashboard" })).id;
  await command({ action: "dashboard.save", pageId: dashboard, tiles: [{ id: "chart", type: "chart", size: "full", source: db, view: "chart", kind: "bar", xField: "status", aggregate: "count" }] });

  // With edit rights the database's chart offers it.
  await page.goto(`/#page=${db}`);
  const configure = page.getByRole("button", { name: "Diagramm konfigurieren" });
  await expect(configure).toBeVisible({ timeout: 30_000 });

  // Only readable from now on: a direct grant below the person's role.
  await command({ action: "grant.set", resourceId: db, userId: boot.user.id, role: "viewer" });
  await command({ action: "grant.set", resourceId: dashboard, userId: boot.user.id, role: "viewer" });
  await page.reload();
  await expect(page.getByRole("button", { name: "Auswertung als CSV" })).toBeVisible({ timeout: 30_000 });
  await expect(configure).toHaveCount(0);

  await page.goto(`/#page=${dashboard}`);
  const tile = page.locator(".dashboard-tile.type-chart");
  await expect(tile.locator(".database-chart")).toBeVisible({ timeout: 30_000 });
  await expect(tile.getByRole("button", { name: "Diagramm konfigurieren" })).toHaveCount(0);
  await expect(page.locator(".dashboard-toolbar")).toHaveCount(0);
  await expect(tile.getByRole("button", { name: "Kachel-Menü" })).toHaveCount(0);
  // The results of what the reader may read, as a file.
  const download = page.waitForEvent("download");
  await tile.getByRole("button", { name: "Auswertung als CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
  expect(errors).toEqual([]);
});

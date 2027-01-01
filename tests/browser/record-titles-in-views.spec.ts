import { test, expect } from "@playwright/test";
import { openView } from "./database-controls";

// A record whose title is a person is named in every view as in the table:
// checklist, feed, sprints and the records behind a chart's group show the
// name, not the stored id.
test("checklist, feed, sprints and chart name a record whose title is a person", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Titel ${info.project.name} ${Date.now()}`, kind: "database" });
  const first = await (await page.request.get(`/api/pages/${db.id}`)).json();
  const view = (id: string, name: string, type: string, extra = {}) => ({ id, name, type, filters: [], sorts: [], ...extra });
  await command({
    action: "database.update",
    pageId: db.id,
    version: first.database.version,
    fields: [
      { id: "who", name: "Person", type: "person" },
      { id: "done", name: "Erledigt", type: "checkbox" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
    ],
    views: [
      view("list", "Liste", "checklist"),
      view("feed", "Neues", "feed"),
      view("plan", "Planung", "sprint"),
      view("chart", "Auswertung", "chart", { chart: { kind: "bar", xField: "status", aggregate: "count", dateBucket: "month", order: "label_asc", includeEmpty: false, showValues: true } }),
    ],
  });
  await command({ action: "row.create", pageId: db.id, cells: { who: boot.user.id, status: "Offen" } });
  const name = boot.user.name as string;
  await page.goto(`/#page=${db.id}`);

  await openView(page, "Liste");
  await expect(page.getByRole("region", { name: "Checkliste" }).getByRole("checkbox", { name: `${name} abhaken` })).toBeVisible();
  await openView(page, "Neues");
  await expect(page.getByRole("article", { name, exact: true })).toBeVisible();
  await openView(page, "Planung");
  await page.getByRole("button", { name: "Sprints einrichten" }).click();
  await expect(page.getByRole("region", { name: "Backlog" }).getByRole("button", { name, exact: true })).toBeVisible({ timeout: 30_000 });
  await openView(page, "Auswertung");
  await page.locator(".chart-data").getByRole("button", { name: "Offen" }).click();
  await expect(page.getByRole("dialog", { name: "Einträge · Offen" }).getByRole("button", { name })).toBeVisible();
  expect(errors).toEqual([]);
});

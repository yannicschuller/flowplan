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

// The same for records linked to one whose title is a person: the chip in the
// table, the board's column, the choices of the relation and the record's own
// bar name the person (#2081).
test("a record linked to a person's record shows the name as chip, column and choice, never the id", async ({ page }, info) => {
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
  const tag = `${info.project.name} ${Date.now()}`;
  const create = async (title: string, fields: unknown[], views: unknown[]) => {
    const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database" });
    const first = await (await page.request.get(`/api/pages/${db.id}`)).json();
    await command({ action: "database.update", pageId: db.id, version: first.database.version, fields, views });
    return db.id as string;
  };
  const table = { id: "t", name: "Tabelle", type: "table", filters: [], sorts: [] };
  const team = await create(`Team ${tag}`, [{ id: "who", name: "Wer", type: "person" }], [table]);
  const visits = await create(
    `Termine ${tag}`,
    [
      { id: "title", name: "Name", type: "text" },
      { id: "with", name: "Mit", type: "relation", relationPage: team },
    ],
    [table, { id: "b", name: "Nach Person", type: "board", groupBy: "with", filters: [], sorts: [] }],
  );
  const person = (await command({ action: "row.create", pageId: team, cells: { who: boot.user.id } })).id as string;
  const visit = (await command({ action: "row.create", pageId: visits, cells: { title: "Übergabe", with: [person] } })).id as string;
  const name = boot.user.name as string;

  await page.goto(`/#page=${visits}`);
  await expect(page.locator(".data-table .relation-links").getByRole("link", { name, exact: true })).toBeVisible({ timeout: 30_000 });
  await openView(page, "Nach Person");
  await expect(page.locator(`.board-column[aria-label="Gruppe ${name}"]`)).toHaveCount(1);
  await expect(page.locator(".board").first()).not.toContainText(boot.user.id);

  await page.goto(`/#page=${visits}&row=${visit}`);
  const entry = page.getByRole("dialog", { name: /^Eintrag „/ });
  await entry.getByRole("button", { name: `Mit: ${name}, ändern`, exact: true }).click();
  await expect(page.locator(".record-value-editor .relation-options").getByRole("checkbox", { name, exact: true })).toBeChecked();

  // The person's own record: its dialog and what its menu copies are named alike.
  await page.goto(`/#page=${team}&row=${person}`);
  await expect(page.getByRole("dialog", { name: `Eintrag „${name}“` })).toBeVisible();
  expect(errors).toEqual([]);
});

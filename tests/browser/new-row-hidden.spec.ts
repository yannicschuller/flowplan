import { test, expect, type Page } from "@playwright/test";
import { searchView } from "./database-controls";

// "+ Neue Zeile" types the new row's title in place only where the row
// shows (modules/screens/ui/database-view.tsx, `createInlineRow`): a search
// or a filter its values do not meet would hide it at once, so there the
// new record opens as a dialog instead.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, filters: { field: string; op: string; value: string }[], titles = ["Alpha"], n: Record<string, unknown> = {}) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Versteckt ${Date.now()}`, kind: "database", databaseKind: "empty" });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "n", name: "Menge", type: "number", ...n },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters, sorts: [] }],
  });
  for (const title of titles) await command({ action: "row.create", pageId: db.id, cells: { title, n: 1 } });
  const count = async () => ((await read()).rows as unknown[]).length;
  return { count, command, read, id: db.id as string, open: async (rows: number) => {
    await page.goto(`/#page=${db.id}`);
    await expect(page.locator(".data-table tbody tr[data-row-id]")).toHaveCount(rows, { timeout: 30_000 });
  } };
}

const record = (page: Page) => page.getByRole("dialog").filter({ has: page.getByLabel("Titel des Eintrags") });

test("a new row the search hides opens as a dialog", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "On a phone the new record always opens as a dialog.");
  const { count, open } = await setup(page, []);
  await open(1);
  await searchView(page, "Alpha");
  await page.getByRole("button", { name: "Neue Zeile", exact: true }).click();
  await expect(record(page)).toBeVisible();
  await expect.poll(count).toBe(2);
});

test("a new row a filter hides opens as a dialog", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "On a phone the new record always opens as a dialog.");
  const { count, open } = await setup(page, [{ field: "n", op: "gt", value: "2" }]);
  await open(0);
  await page.getByRole("button", { name: "Neue Zeile", exact: true }).click();
  await expect(record(page)).toBeVisible();
  await expect.poll(count).toBe(2);
});

test("a row inserted below while a search hides it opens as a dialog and lands below its row", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The row's “+” is the desktop table's.");
  const { count, open } = await setup(page, [], ["Alpha", "Beta", "Gamma"]);
  await open(3);
  await searchView(page, "Alpha");
  const alpha = page.locator(".data-table tbody tr[data-row-id]", { hasText: "Alpha" });
  await expect(page.locator(".data-table tbody tr[data-row-id]")).toHaveCount(1);
  await alpha.hover();
  await alpha.locator(".row-insert-below").click();
  const title = record(page).getByLabel("Titel des Eintrags");
  await expect(title).toBeVisible();
  await title.fill("Alpha neu");
  await title.press("Enter");
  await expect.poll(count).toBe(4);
  await page.keyboard.press("Escape");
  await expect(record(page)).toHaveCount(0);
  // The view's order: the new record right below Alpha.
  await searchView(page, "");
  const rows = page.locator(".data-table tbody tr[data-row-id]");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText("Alpha");
  await expect(rows.nth(0)).not.toContainText("Alpha neu");
  await expect(rows.nth(1)).toContainText("Alpha neu");
  await expect(rows.nth(2)).toContainText("Beta");
  await expect(rows.nth(3)).toContainText("Gamma");
});

test("a default template's values count: with a filter the new record opens as a dialog", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "On a phone the new record always opens as a dialog.");
  // The property's default (1) meets the filter "Menge < 3", the template's
  // value (5) does not: the server gives the template's.
  const { count, open, command, read, id } = await setup(page, [{ field: "n", op: "lt", value: "3" }], ["Alpha"], { defaultValue: { kind: "value", value: 1 } });
  const source = await command({ action: "row.create", pageId: id, cells: { title: "Vorlage", n: 5 } });
  const template = await command({ action: "row.template.save", pageId: id, rowId: source.id, name: "Fünf" });
  await command({ action: "row.template.default", pageId: id, templateId: template.id, enabled: true });
  expect((await read()).rowTemplates.some((t: { is_default?: boolean }) => t.is_default)).toBe(true);
  await open(1);
  await page.getByRole("button", { name: "Neue Zeile", exact: true }).click();
  await expect(record(page)).toBeVisible();
  await expect.poll(count).toBe(3);
});

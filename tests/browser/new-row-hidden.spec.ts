import { test, expect, type Page } from "@playwright/test";
import { searchView } from "./database-controls";

// "+ Neue Zeile" types the new row's title in place only where the row
// shows (modules/screens/ui/database-view.tsx, `createInlineRow`): a search
// or a filter its values do not meet would hide it at once, so there the
// new record opens as a dialog instead.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, filters: { field: string; op: string; value: string }[]) {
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
      { id: "n", name: "Menge", type: "number" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters, sorts: [] }],
  });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Alpha", n: 3 } });
  const count = async () => ((await read()).rows as unknown[]).length;
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".data-table tbody tr[data-row-id]")).toHaveCount(1, { timeout: 30_000 });
  return { count };
}

const record = (page: Page) => page.getByRole("dialog").filter({ has: page.getByLabel("Titel des Eintrags") });

test("a new row the search hides opens as a dialog", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "On a phone the new record always opens as a dialog.");
  const { count } = await setup(page, []);
  await searchView(page, "Alpha");
  await page.getByRole("button", { name: "Neue Zeile", exact: true }).click();
  await expect(record(page)).toBeVisible();
  await expect.poll(count).toBe(2);
});

test("a new row a filter hides opens as a dialog", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "On a phone the new record always opens as a dialog.");
  const { count } = await setup(page, [{ field: "n", op: "gt", value: "0" }]);
  await page.getByRole("button", { name: "Neue Zeile", exact: true }).click();
  await expect(record(page)).toBeVisible();
  await expect.poll(count).toBe(2);
});

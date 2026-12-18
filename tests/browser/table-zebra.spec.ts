import { test, expect } from "@playwright/test";

// "Zeilen abwechselnd hinterlegen" (view.zebra): every other row of the
// table lightly shaded, the frozen title cell too; a selected row keeps the
// selection colour. Off, every row has the page's background.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("zebra rows: every other row shaded, the selection keeps its colour", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The table as on a desktop (phones show cards).");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Zebra ${Date.now()}`, kind: "database" });
  const current = (await (await page.request.get(`/api/pages/${db.id}`)).json()).database;
  await command({
    action: "database.update",
    pageId: db.id,
    version: current.version,
    fields: [{ id: "title", name: "Name", type: "text" }, { id: "n", name: "Menge", type: "number" }],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [{ field: "n", direction: "asc" }], zebra: true }],
  });
  for (let i = 1; i <= 6; i++) await command({ action: "row.create", pageId: db.id, cells: { title: `Zeile ${i}`, n: i } });
  await page.goto(`/#page=${db.id}`);
  const rows = page.locator("table.configurable-table tbody tr[data-row-id]");
  await expect(rows).toHaveCount(6, { timeout: 30_000 });
  await page.mouse.move(0, 0);
  const background = (row: number, cell: string) => rows.nth(row).locator(cell).evaluate((el) => getComputedStyle(el).backgroundColor);
  const odd = await background(0, "td:nth-child(3)");
  const even = await background(1, "td:nth-child(3)");
  expect(even).not.toBe(odd);
  expect(await background(2, "td:nth-child(3)")).toBe(odd);
  expect(await background(3, "td:nth-child(3)")).toBe(even);
  // The frozen title cell is shaded with its row.
  expect(await background(1, "td.sticky-col-lead")).toBe(even);
  // A selected row keeps the selection colour.
  await rows.nth(1).getByRole("checkbox").check();
  await page.mouse.move(0, 0);
  expect(await background(1, "td:nth-child(3)")).not.toBe(even);
  expect(await background(1, "td:nth-child(3)")).toBe(await background(1, "td.sticky-col-lead"));
  await command({ action: "page.delete", pageId: db.id });
});

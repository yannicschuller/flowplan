import { test, expect } from "@playwright/test";

test("large databases draw the visible rows and keep search over all records", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Same logic on mobile.");
  test.setTimeout(120_000);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const db = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Viele ${Date.now()}` })).id;
  for (let i = 0; i < 230; i++) await command({ action: "row.create", pageId: db, cells: { title: `Zeile ${String(i).padStart(3, "0")}` } });
  // The database's own rows are sent once, not again as related data.
  const data = await (await page.request.get(`/api/pages/${db}`)).json();
  expect(data.rows).toHaveLength(230);
  expect(data.related[db]).toEqual([]);

  await page.goto(`/#page=${db}`);
  // Only the rows near the visible part are drawn (#1417); spacer rows stand
  // for the others, and scrolling to the end draws the last record.
  const rows = page.locator(".data-table tbody tr[data-row-id]");
  await expect(rows.first()).toContainText("Zeile 000");
  expect(await rows.count()).toBeLessThan(150);
  await expect(page.locator(".more-rows")).toHaveCount(0);
  await expect(page.locator(".record-count")).toHaveText("230 Einträge");
  const last = rows.filter({ hasText: "Zeile 229" });
  await expect
    .poll(async () => {
      await page.locator(".data-table tr.virtual-spacer").last().evaluate((el) => el.scrollIntoView({ block: "end" }));
      return last.isVisible();
    })
    .toBe(true);
  expect(await rows.count()).toBeLessThan(150);
  // Search still covers all records (the "Suchen" chip turns into the field).
  await page.locator("button.toolbar-chip", { hasText: "Suchen" }).click();
  await page.getByLabel("Datenbank durchsuchen").fill("Zeile 229");
  await expect(rows).toHaveCount(1);
});

import { test, expect } from "@playwright/test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Changing a property's type asks first when records hold values in it
// (modules/screens/ui/database-view.tsx, `changeFieldType`). A large
// database (#383; the threshold lowered through the hook file in the
// server's data folder) has only the view's window here, so it always asks:
// the values may sit in records the window left out.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const dataDir = process.env.FLOWPLAN_DATA_DIR;
const hook = dataDir ? join(dataDir, "test-rows-page-threshold") : null;

test.afterEach(() => {
  if (hook) rmSync(hook, { force: true });
});

test("a large database asks before changing a type, also for values outside the window", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The column header's menu.");
  test.skip(!hook, "needs the server's data folder (FLOWPLAN_DATA_DIR) for the threshold hook");
  writeFileSync(hook!, "50");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Typ groß ${Date.now()}` });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] },
      { id: "note", name: "Notiz", type: "text" },
    ],
    // The view shows the open records; only the finished ones hold a note.
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [{ field: "status", op: "eq", value: "Offen" }], sorts: [] }],
  });
  await command({
    action: "rows.import",
    pageId: db.id,
    rows: Array.from({ length: 60 }, (_, i) => (i % 2 ? { title: `Offen ${i}`, status: "Offen" } : { title: `Fertig ${i}`, status: "Fertig", note: `Notiz ${i}` })),
  });
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".data-table tbody tr[data-row-id]")).toHaveCount(30, { timeout: 30_000 });
  await page.locator('.data-table thead th[data-field-id="note"]').click({ button: "right" });
  await page.getByRole("menu", { name: "Spalte „Notiz“" }).getByRole("menuitem", { name: "Typ ändern" }).hover();
  await page.locator('[role^="menuitem"]', { hasText: /^Zahl$/ }).click();
  const ask = page.getByRole("alertdialog").or(page.getByRole("dialog")).filter({ hasText: "Typ von „Notiz“" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Abbrechen" }).click();
  await expect(ask).toHaveCount(0);
  expect((await read()).database.fields.find((f: { id: string }) => f.id === "note")?.type).toBe("text");
});

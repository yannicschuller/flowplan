import { test, expect } from "@playwright/test";

// The "Datum" format of formula properties (#1385): a formula with a date
// result shows like a date property (standard format) in the table and the
// record. No date picker: it stays read-only.
test("a formula with a date format shows its date result like a date property", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Formel-Datum ${testInfo.project.name} ${Date.now()}`,
    kind: "database",
  });
  try {
    const read = async () => (await page.request.get(`/api/pages/${p.id}`)).json();
    const initial = await read();
    await command({
      action: "database.update",
      pageId: p.id,
      version: initial.database.version,
      fields: [
        { id: "title", name: "Name", type: "text" },
        { id: "geburtstag", name: "Geburtstag", type: "date", noTime: true },
        { id: "naechster", name: "Nächster Geburtstag", type: "formula", formula: 'dateAdd(prop("Geburtstag"), 1, "year")' },
      ],
      views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
    });
    // A fixed day: nothing depends on today's date.
    const ana = await command({ action: "row.create", pageId: p.id, cells: { title: "Ana", geburtstag: "2026-09-24" } });
    await page.goto(`/#page=${p.id}`);
    const cell = page.locator(`.data-table tr[data-row-id="${ana.id}"]`);
    // Without a format: the ISO value as text, not a date.
    await expect(cell).toContainText("2027-09-24");
    await expect(cell.locator(".date-cell", { hasText: "2027-09-24" })).toHaveCount(0);

    // K-Note: the column head opens a menu; "Eigenschaft bearbeiten" opens the dialog.
    await page.locator('th[data-field-id="naechster"] > button').first().click();
    await page.getByRole("menuitem", { name: "Eigenschaft bearbeiten", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Eigenschaft bearbeiten", exact: true });
    const format = dialog.getByLabel("Format", { exact: true });
    // One "Datum" option, no time format of its own; no unit with it.
    await expect(format.locator('option[value="date"]')).toHaveText("Datum");
    await format.selectOption("date");
    await expect(dialog.getByLabel("Zeitformat")).toHaveCount(0);
    await expect(dialog.getByLabel("Einheit")).toBeHidden();
    await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect
      .poll(async () => {
        const field = (await read()).database.fields.find((f: { id: string }) => f.id === "naechster");
        return field.format;
      })
      .toBe("date");

    // The standard format of a date property: K-Note's is ISO ("2027-09-24"),
    // shown as a date cell like the date property beside it.
    await expect(cell.locator(".date-cell", { hasText: "2027-09-24" })).toBeVisible();
    await page.screenshot({ path: `test-results/formula-date-format-verification/${testInfo.project.name}-table.png` });

    // The record: the same date.
    await page.goto(`/#page=${p.id}&row=${ana.id}`);
    await expect(page.locator(".record-value.readonly .date-cell", { hasText: "2027-09-24" })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await command({ action: "page.delete", pageId: p.id });
  }
});

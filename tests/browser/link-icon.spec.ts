import { test, expect } from "@playwright/test";

// "Als Symbol" (#1079): URL properties and formulas with the format "Link"
// show each http(s) address as a small icon by its file type – clickable,
// new tab, the full address as tooltip and label – in the table and the
// record. Invalid addresses: a URL property shows its text as before, a
// formula nothing. The column starts narrow.
test("addresses shown as icons by file type", async ({ page }, testInfo) => {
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
    title: `Link-Symbole ${testInfo.project.name} ${Date.now()}`,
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
        { id: "vorname", name: "Vorname", type: "text" },
        { id: "rechnung", name: "Rechnung", type: "url" },
        {
          id: "gutschrift",
          name: "Gutschrift",
          type: "formula",
          formula: 'concat("https://shop.example/gs/", prop("Vorname"), ".xlsx")',
          format: "link",
          linkDisplay: "icon",
        },
      ],
      views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
    });
    const pdf = "https://shop.example/r/Rechnung-42.PDF?download=1#page=2";
    const ana = await command({ action: "row.create", pageId: p.id, cells: { title: "Ana", vorname: "Ana", rechnung: pdf } });
    const broken = await command({ action: "row.create", pageId: p.id, cells: { title: "Kaputt", vorname: "a b", rechnung: "keine adresse" } });
    await page.goto(`/#page=${p.id}`);
    const table = page.locator(".data-table");
    const anaRow = table.locator(`tr[data-row-id="${ana.id}"]`);
    await expect(anaRow).toBeVisible();
    // Without the option the URL shows its address.
    await expect(anaRow.locator("a.cell-link")).toHaveCount(1);
    await expect(anaRow.locator('a.cell-link-icon[data-kind="spreadsheet"]')).toHaveCount(1);

    // The property dialog: "Als Symbol" for the URL property.
    await page.locator('th[data-field-id="rechnung"] > button').first().click();
    await page.getByRole("menuitem", { name: "Eigenschaft bearbeiten", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Eigenschaft bearbeiten", exact: true });
    await dialog.getByLabel("Als Symbol", { exact: true }).check();
    await expect(dialog.getByText("Exporte und API behalten die Adresse.", { exact: false })).toBeVisible();
    await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect
      .poll(async () => (await read()).database.fields.find((f: { id: string }) => f.id === "rechnung").linkDisplay)
      .toBe("icon");

    // The table: a PDF icon for the URL, a spreadsheet icon for the formula.
    const icon = anaRow.locator('a.cell-link-icon[data-kind="pdf"]');
    await expect(icon).toHaveAttribute("href", pdf);
    await expect(icon).toHaveAttribute("target", "_blank");
    await expect(icon).toHaveAttribute("rel", /noopener/);
    await expect(icon).toHaveAttribute("title", pdf);
    await expect(icon).toHaveAttribute("aria-label", pdf);
    await expect(anaRow.locator("a.cell-link")).toHaveCount(0);
    const formulaIcon = anaRow.locator('a.cell-link-icon[data-kind="spreadsheet"]');
    await expect(formulaIcon).toHaveAttribute("href", "https://shop.example/gs/Ana.xlsx");
    // Invalid: the URL property shows its text, the formula nothing.
    const brokenRow = table.locator(`tr[data-row-id="${broken.id}"]`);
    await expect(brokenRow).toContainText("keine adresse");
    await expect(brokenRow.locator(".cell-link-icon")).toHaveCount(0);
    await expect(brokenRow).not.toContainText("shop.example/gs");
    // The formula column starts narrow (no saved width).
    const width = (await page.locator('th[data-field-id="gutschrift"]').boundingBox())?.width ?? 0;
    expect(width).toBeLessThan(140);
    await page.screenshot({ path: `test-results/link-icon-verification/${testInfo.project.name}-table.png` });

    // The record: the icons too – a URL property's beside its value button
    // (.record-value-wrap), a formula's in its read-only value.
    await page.goto(`/#page=${p.id}&row=${ana.id}`);
    await expect(page.locator('.row-properties a.cell-link-icon[data-kind="pdf"]')).toHaveAttribute("href", pdf);
    await expect(page.locator('.row-properties a.cell-link-icon[data-kind="spreadsheet"]')).toHaveAttribute(
      "href",
      "https://shop.example/gs/Ana.xlsx",
    );
    await page.screenshot({ path: `test-results/link-icon-verification/${testInfo.project.name}-record.png` });

    expect(errors).toEqual([]);
  } finally {
    await command({ action: "page.delete", pageId: p.id });
  }
});

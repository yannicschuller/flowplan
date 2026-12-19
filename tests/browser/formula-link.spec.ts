import { test, expect } from "@playwright/test";

// The "Link" format of formula properties (#1047): a formula that builds an
// http(s) address opens it like a URL property – in the table and the
// record; any other result stays text. Number properties do not offer it.
test("a formula with the format Link shows its address as a link", async ({ page }, testInfo) => {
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
    title: `Formel-Link ${testInfo.project.name} ${Date.now()}`,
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
        { id: "betrag", name: "Betrag", type: "number" },
        {
          id: "rechnung",
          name: "Rechnung",
          type: "formula",
          formula: 'concat("https://shop.example/wp-content/uploads/", prop("Vorname"), ".pdf")',
        },
      ],
      views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
    });
    const ana = await command({ action: "row.create", pageId: p.id, cells: { title: "Ana", vorname: "Ana" } });
    const broken = await command({ action: "row.create", pageId: p.id, cells: { title: "Kaputt", vorname: "a b" } });
    await page.goto(`/#page=${p.id}`);
    const table = page.locator(".data-table");
    const anaRow = table.locator(`tr[data-row-id="${ana.id}"]`);
    await expect(anaRow).toBeVisible();
    // Without a format the address is text.
    await expect(anaRow.locator("a.cell-link")).toHaveCount(0);

    // Number properties offer no "Link".
    await page.locator('th[data-field-id="betrag"] > button').first().click();
    await page.getByRole("menuitem", { name: "Eigenschaft bearbeiten", exact: true }).click();
    let dialog = page.getByRole("dialog", { name: "Eigenschaft bearbeiten", exact: true });
    await expect(dialog.getByLabel("Zahlenformat").locator('option[value="link"]')).toHaveCount(0);
    // The property dialog has no "Abbrechen": its close button leaves it unsaved.
    await dialog.getByRole("button", { name: "Schließen", exact: true }).click();
    await expect(dialog).toBeHidden();

    // The formula: the preview hints at the format; "Link" hides the unit.
    await page.locator('th[data-field-id="rechnung"] > button').first().click();
    await page.getByRole("menuitem", { name: "Eigenschaft bearbeiten", exact: true }).click();
    dialog = page.getByRole("dialog", { name: "Eigenschaft bearbeiten", exact: true });
    await dialog.getByLabel("Vorschaueintrag").selectOption(ana.id);
    await expect(dialog.getByLabel("Formelergebnis")).toHaveText("https://shop.example/wp-content/uploads/Ana.pdf");
    await expect(dialog.getByText("Das Format „Link“ macht das Ergebnis anklickbar.")).toBeVisible();
    await expect(dialog.getByLabel("Einheit")).toBeVisible();
    await dialog.getByLabel("Format", { exact: true }).selectOption("link");
    await expect(dialog.getByLabel("Einheit")).toBeHidden();
    await expect(dialog.getByText("Das Format „Link“ macht das Ergebnis anklickbar.")).toBeHidden();
    await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect
      .poll(async () => (await read()).database.fields.find((f: { id: string }) => f.id === "rechnung").format)
      .toBe("link");

    // The table: a link that opens in a new tab, shortened like a URL property.
    const link = anaRow.locator("a.cell-link");
    await expect(link).toHaveAttribute("href", "https://shop.example/wp-content/uploads/Ana.pdf");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
    await expect(link).toHaveText("shop.example/wp-content/uploads/Ana.pdf");
    // No valid address (a space): plain text.
    const brokenRow = table.locator(`tr[data-row-id="${broken.id}"]`);
    await expect(brokenRow).toContainText("https://shop.example/wp-content/uploads/a b.pdf");
    await expect(brokenRow.locator("a.cell-link")).toHaveCount(0);
    await page.screenshot({ path: `test-results/formula-link-verification/${testInfo.project.name}-table.png` });

    // The record: the same link.
    await page.goto(`/#page=${p.id}&row=${ana.id}`);
    const recordLink = page.locator(".record-value.readonly a.cell-link");
    await expect(recordLink).toHaveAttribute("href", "https://shop.example/wp-content/uploads/Ana.pdf");
    await expect(recordLink).toHaveAttribute("target", "_blank");
    await page.screenshot({ path: `test-results/formula-link-verification/${testInfo.project.name}-record.png` });
    expect(errors).toEqual([]);
  } finally {
    await command({ action: "page.delete", pageId: p.id });
  }
});

import { test, expect, type Page } from "@playwright/test";
import type { JsonMembers } from "../../modules/shared/json-value";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function setup(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: JsonMembers) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${p.id}`)).json();
  const pageId: string = p.id;
  return { command, read, pageId };
}

// #1411: a decimal comma in a number field is never dropped – the field
// is a text input read like the CSV import ("25000,50" is 25000.5), and
// text that is no number is marked and not saved.
test("a number typed with a decimal comma is saved as typed", async ({ page }, testInfo) => {
  const { command, read, pageId } = await setup(page, `Komma ${testInfo.project.name} ${Date.now()}`);
  try {
    const initial = await read();
    await command({
      action: "database.update",
      pageId,
      version: initial.database.version,
      fields: [
        { id: "title", name: "Name", type: "text" },
        { id: "amount", name: "Betrag", type: "number" },
      ],
      views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
    });
    const row = await command({ action: "row.create", pageId, cells: { title: "Rechnung", amount: 1 } });
    const amount = async () => (await read()).rows.find((r: { id: string }) => r.id === row.id).cells.amount;
    await page.goto(`/#page=${pageId}&row=${row.id}`);
    await page.getByRole("button", { name: /^Betrag: 1, ändern$/ }).click();
    const input = page.getByRole("textbox", { name: "Betrag" });
    await expect(input).toHaveAttribute("inputmode", "decimal");
    await input.fill("25000,50");
    await input.press("Enter");
    await expect.poll(amount).toBe(25000.5);
    // Text that is no number: marked, the stored value stays.
    await page.getByRole("button", { name: /^Betrag: .*, ändern$/ }).click();
    await input.fill("12abc");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("alert").filter({ hasText: "Keine Zahl" })).toBeVisible();
    await input.press("Enter");
    expect(await amount()).toBe(25000.5);
  } finally {
    await command({ action: "page.delete", pageId });
  }
});

// #1410: a text property that becomes a select brings its values as
// options – in the dialog before saving, and the board's cards move.
test("text turned into a select offers its values as options", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "the property dialog from the column header is a desktop table's");
  const { command, read, pageId } = await setup(page, `Auswahl ${testInfo.project.name} ${Date.now()}`);
  try {
    const initial = await read();
    await command({
      action: "database.update",
      pageId,
      version: initial.database.version,
      fields: [
        { id: "title", name: "Name", type: "text" },
        { id: "status", name: "Status", type: "text" },
      ],
      views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
    });
    for (const [title, status] of [["Papier", "Bestellt"], ["Toner", "Geliefert"], ["Stühle", "bestellt"]])
      await command({ action: "row.create", pageId, cells: { title, status } });
    await page.goto(`/#page=${pageId}`);
    const table = page.locator(".data-table");
    await table.locator("thead").getByRole("button", { name: /^\W*Status$/ }).click();
    await page.getByRole("menuitem", { name: "Eigenschaft bearbeiten", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Eigenschaft bearbeiten" });
    await dialog.getByLabel("Eigenschaftstyp").selectOption("select");
    await expect(dialog.getByLabel("Optionen, durch Komma getrennt")).toHaveValue("Bestellt, Geliefert");
    await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect.poll(async () => (await read()).database.fields[1].options).toEqual(["Bestellt", "Geliefert"]);
    const after = await read();
    const chairs = after.rows.find((r: { cells: { title: string } }) => r.cells.title === "Stühle");
    expect(chairs.cells.status).toBe("Bestellt");
    // Moving the card to another column is a row.update to another option.
    await command({ action: "row.update", pageId, rowId: chairs.id, version: chairs.version, cells: { status: "Geliefert" } });
  } finally {
    await command({ action: "page.delete", pageId });
  }
});

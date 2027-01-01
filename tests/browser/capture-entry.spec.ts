import { expect, test } from "@playwright/test";

// Quick capture into an existing record (#1930): found by its title, the
// task joins the record's text instead of becoming a record of its own.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test.setTimeout(120_000);

test("quick capture: a task into an existing record", async ({ page }) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const name = `Projekt ${Date.now()}`;
  const db = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Projekte", kind: "database" })).id as string;
  const { rowId } = await command({ action: "capture.record", pageId: db, title: name, text: "Notizen" });
  await page.goto("/#capture");
  const sheet = page.getByRole("dialog", { name: "Erfassen" });
  await sheet.getByLabel("Titel", { exact: true }).fill("Domain kaufen");
  await sheet.getByRole("button", { name: "In vorhandenen Eintrag …" }).click();
  const search = sheet.getByRole("combobox", { name: "Eintrag suchen …" });
  await expect(search).toBeFocused();
  // While looking, nothing can be saved – Enter chooses.
  await expect(sheet.getByRole("button", { name: "Erfassen", exact: true })).toBeDisabled();
  // Escape empties the search; the next one would close the capture, which
  // asks first: the title is not saved.
  await search.fill("Pro");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await search.press("Escape");
  await page.getByRole("alertdialog", { name: /^Verwerfen\?/ }).getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(sheet.getByLabel("Titel", { exact: true })).toHaveValue("Domain kaufen");
  await search.fill(name);
  await expect(sheet.getByRole("option", { name })).toBeVisible();
  await search.press("Enter");
  await expect(sheet.getByText(name)).toBeVisible();
  await expect(sheet.getByRole("checkbox", { name: "Als Aufgabe" })).toBeChecked();
  await sheet.getByRole("button", { name: "Erfassen", exact: true }).click();
  await expect(sheet).toBeHidden();
  const rows = await (await page.request.get(`/api/pages/${db}/rows/${rowId}/document`)).text();
  expect(rows).toContain("Domain kaufen");
  expect(rows).toContain("Notizen");
  await page.goto(`/#page=${db}&row=${rowId}`);
  await expect(page.getByRole("checkbox").and(page.locator('li[data-type="taskItem"] input, li[data-checked] input')).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Domain kaufen").first()).toBeVisible();
});

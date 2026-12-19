import { test, expect } from "@playwright/test";

// A property added from an open record is empty: where empty properties are
// hidden ("Leere Eigenschaften ausblenden"), it still shows and its value
// takes the focus.
for (const type of ["Text", "Aliasse (andere Namen)"]) test(`a property (${type}) added in a record with hidden empty properties shows and takes the focus`, async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Phones add properties elsewhere.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Leer verborgen ${Date.now()}`, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "notes", name: "Notizen", type: "text" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  await command({ action: "database.recordLayout", pageId: db.id, layout: { ...(await read()).database.recordLayout, open: "center", hideEmpty: true } });
  const record = await command({ action: "row.create", pageId: db.id, cells: { title: "Erster" } });
  await page.goto(`/#page=${db.id}&row=${record.id}`);
  const entry = page.getByRole("dialog").filter({ has: page.locator(".row-properties") });
  await expect(entry.getByText("1 leere Eigenschaft anzeigen")).toBeVisible({ timeout: 30_000 });
  await entry.getByRole("button", { name: "Eigenschaft hinzufügen", exact: true }).click();
  await page.getByRole("textbox", { name: "Eigenschaftsname", exact: true }).fill("Ort");
  await page.locator(".record-add-property-popover").getByRole("button", { name: type, exact: true }).click();
  if (type !== "Text") {
    const settings = page.getByRole("dialog", { name: "Eigenschaft hinzufügen", exact: true });
    await settings.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(settings).toBeHidden();
  }
  const ort = async () => ((await read()).database.fields as { id: string; name: string }[]).find((f) => f.name === "Ort")?.id;
  await expect.poll(ort, { timeout: 15_000 }).toBeTruthy();
  const added = String(await ort());
  const value = entry.locator(`[data-property="${added}"]`);
  await expect(value).toBeVisible();
  await expect.poll(() => page.evaluate((id) => !!document.activeElement?.closest(`[data-property="${id}"]`), added)).toBe(true);
  expect(errors).toEqual([]);
});

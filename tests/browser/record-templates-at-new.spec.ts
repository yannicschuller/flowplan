import { test, expect } from "@playwright/test";
import { phoneNewRecord } from "./database-controls";

// The arrow beside "Neu" lists the record templates, one can be the view's
// default (#2004); on phones the row "Vorlage" in quick add opens the list.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("a view's default template, set in the list at New", async ({ page }, info) => {
  test.setTimeout(120_000);
  const phone = info.project.name === "mobile";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const db = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Vorlagen ${info.project.name} ${Date.now()}`, kind: "database" })).id as string;
  const read = async () => (await page.request.get(`/api/pages/${db}`)).json();
  const { database } = await read();
  await command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [{ id: "title", name: "Name", type: "text" }, { id: "kind", name: "Art", type: "text" }],
    views: [{ id: "t", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const templates: Record<string, string> = {};
  for (const name of ["Fehler", "Idee", "Frage", "Ausfall", "Zugang", "Start", "Rückgabe", "Umzug"]) {
    const row = (await command({ action: "row.create", pageId: db, cells: { title: name, kind: name } })).id;
    templates[name] = (await command({ action: "row.template.save", pageId: db, rowId: row, name })).id;
  }
  await page.goto(`/#page=${db}`);
  await expect(page.locator("main").getByText("Umzug").first()).toBeVisible({ timeout: 30_000 });
  const sheet = page.getByRole("dialog", { name: "Neuer Eintrag", exact: true });
  const openList = async () => {
    if (phone) {
      if (!(await sheet.count())) await phoneNewRecord(page).tap();
      await sheet.getByRole("button", { name: /^Vorlage/ }).tap();
    } else await page.getByRole("button", { name: "Neu aus Vorlage", exact: true }).click();
  };
  const kinds = async () => (await read()).rows.slice(8).map((r: { cells: { kind?: string } }) => r.cells.kind ?? "");

  // Set as the view's default: the list stays open and marks it.
  await openList();
  const search = page.getByRole("searchbox", { name: "Vorlagen suchen", exact: true });
  await search.fill("idee");
  await expect(page.getByRole("menuitem", { name: "Fehler", exact: true })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Idee: als Standard dieser Ansicht festlegen", exact: true }).click();
  await expect(page.getByText("Standard dieser Ansicht", { exact: true })).toBeVisible();
  await expect.poll(async () => (await read()).database.views[0].template).toBe(templates.Idee);

  // "Neu" uses it.
  if (phone) {
    await page.locator(".menu-sheet").getByRole("button", { name: "Schließen", exact: true }).tap();
    await expect(sheet.getByRole("button", { name: /^Vorlage/ })).toContainText("Idee");
    await sheet.getByRole("textbox", { name: "Name", exact: true }).fill("Per Standard");
    await sheet.getByRole("button", { name: "Speichern", exact: true }).tap();
  } else {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(search).toHaveCount(0);
    await page.getByRole("button", { name: "Neu", exact: true }).first().click();
  }
  await expect.poll(kinds).toEqual(["Idee"]);

  // Another one, chosen for once. (Stored before the phone's sheet is gone:
  // still closing, it would be taken for an open one.)
  await expect(sheet).toHaveCount(0);
  await page.goto("/#");
  await page.goto(`/#page=${db}`);
  await openList();
  await page.getByRole("menuitem", { name: "Ausfall", exact: true }).click();
  if (phone) {
    await sheet.getByRole("textbox", { name: "Name", exact: true }).fill("Einmalig");
    await sheet.getByRole("button", { name: "Speichern", exact: true }).tap();
  }
  await expect.poll(kinds).toEqual(["Idee", "Ausfall"]);
  expect((await read()).database.views[0].template).toBe(templates.Idee);
});

test("a tap on the template row opens the list and chooses nothing", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The list rises under the finger on phones only.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const db = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Antippen ${Date.now()}`, kind: "database" })).id as string;
  for (const name of ["Fehler", "Idee", "Frage", "Ausfall", "Zugang", "Start", "Rückgabe", "Umzug"]) {
    const row = (await command({ action: "row.create", pageId: db, cells: { title: name } })).id;
    await command({ action: "row.template.save", pageId: db, rowId: row, name });
  }
  await page.goto(`/#page=${db}`);
  await expect(page.locator("main").getByText("Umzug").first()).toBeVisible({ timeout: 30_000 });
  await phoneNewRecord(page).tap();
  const sheet = page.getByRole("dialog", { name: "Neuer Eintrag", exact: true });
  const row = sheet.getByRole("button", { name: /^Vorlage/ });
  const at = (await row.boundingBox())!;
  await row.tap();
  const list = page.locator(".menu-sheet");
  await expect(list.getByRole("menuitem", { name: "Umzug", exact: true })).toBeVisible();
  // The list lies where the finger was, and is still there.
  await expect.poll(async () => (await list.boundingBox())!.y).toBeLessThan(at.y);
  await page.waitForTimeout(300);
  await expect(list).toBeVisible();
  await list.getByRole("button", { name: "Schließen", exact: true }).tap();
  await expect(row).toContainText("Leerer Eintrag");
});

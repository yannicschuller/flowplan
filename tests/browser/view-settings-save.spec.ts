import { test, expect, type Locator } from "@playwright/test";
import { openViewSettings, escapeViewSettings, closeViewSettings } from "./database-controls";

// The view name and column widths in "Configure view" are saved on Enter
// and when the panel closes while the field still has focus (like #131).
test("view name and column width save on Enter and when the panel closes", async ({ page }, info) => {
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
  // Past the introduction a new demo account sees first.
  await command({ action: "profile.onboarded" });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `View name ${info.project.name}`, kind: "database" });
  const first = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: first.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "notes", name: "Notizen", type: "text" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const stored = async () => (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.views[0];
  await page.goto(`/#page=${db.id}`);
  // The name is on the panel's front page ("Name der Ansicht"), in the phone's dialog "Name".
  const nameBox = (settings: Locator) => settings.getByRole("textbox", { name: /^Name( der Ansicht)?$/ });
  // Enter saves the name.
  let settings = await openViewSettings(page, "root");
  const name = nameBox(settings);
  await name.fill("Offene Punkte");
  await name.press("Enter");
  await expect.poll(async () => (await stored()).name, { timeout: 15_000 }).toBe("Offene Punkte");
  // Closing the panel with Escape while the name has focus keeps it.
  await name.fill("Alle Punkte");
  await expect(name).toBeFocused();
  await escapeViewSettings(page, settings);
  await expect.poll(async () => (await stored()).name, { timeout: 15_000 }).toBe("Alle Punkte");
  // The same for a column width.
  settings = await openViewSettings(page, "root");
  await expect(nameBox(settings)).toHaveValue("Alle Punkte");
  await closeViewSettings(settings);
  settings = await openViewSettings(page, "columns");
  const width = settings.getByLabel("Notizen Breite in Pixeln", { exact: true });
  await width.fill("321");
  await expect(width).toBeFocused();
  await escapeViewSettings(page, settings);
  await expect.poll(async () => (await stored()).columnWidths?.notes, { timeout: 15_000 }).toBe(321);
  expect(errors).toEqual([]);
});

// "Darstellung" (#1818): another layout for the view, with its filters,
// sorting and own name; the layout's own name follows.
test("a view changes to another layout and keeps its settings", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `View layout ${info.project.name}`, kind: "database" });
  const first = await (await page.request.get(`/api/pages/${db.id}`)).json();
  const kept = { filters: [], sorts: [{ field: "title", direction: "desc" }], hiddenFields: ["notes"], fieldOrder: ["title", "status", "notes"], groupBy: "status" };
  await command({
    action: "database.update",
    pageId: db.id,
    version: first.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] },
      { id: "notes", name: "Notizen", type: "text" },
    ],
    views: [{ id: "cards", name: "Galerie", type: "gallery", gallery: { cover: "document", fit: "contain", size: "large" }, ...kept }],
  });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Angebot", status: "Offen" } });
  const stored = async () => (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.views[0];
  await page.goto(`/#page=${db.id}`);
  await page.getByTitle("Ansicht und Eigenschaften", { exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Ansicht konfigurieren", exact: true });
  const layout = settings.getByLabel("Darstellung", { exact: true });
  await expect(layout).toHaveValue("gallery");
  await layout.selectOption("table");
  await expect.poll(async () => (await stored()).type, { timeout: 15_000 }).toBe("table");
  expect(await stored()).toMatchObject({ id: "cards", name: "Tabelle", gallery: { size: "large" }, ...kept });
  await expect(layout).toBeEnabled();
  await layout.selectOption("board");
  await expect.poll(async () => (await stored()).type, { timeout: 15_000 }).toBe("board");
  expect(await stored()).toMatchObject({ name: "Board", ...kept });
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await expect(page.getByText("Angebot", { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

import { test, expect, type Page } from "@playwright/test";

// A record's own properties in its text (#2006): "{{Name}}" typed becomes the
// current value and undo gives the text back, "@" offers them under "Dieser
// Eintrag", and a template's value belongs to each record made from it.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, cells: Record<string, unknown>) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Orte im Text", kind: "database" })).id as string;
  const { database } = await (await page.request.get(`/api/pages/${db}`)).json();
  await command({
    action: "database.update",
    pageId: db,
    version: database.version,
    views: database.views,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "town", name: "Hauptsiedlung", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"], optionColors: { Offen: "blue", Fertig: "green" } },
    ],
  });
  const row = (await command({ action: "row.create", pageId: db, cells })).id as string;
  const editor = page.getByRole("dialog", { name: /^Eintrag „/ }).getByLabel("Dokumentinhalt", { exact: true });
  const open = async (rowId: string) => {
    await page.goto("about:blank");
    await page.goto(`/#page=${db}&row=${rowId}`);
    await expect(editor).toHaveAttribute("contenteditable", "true", { timeout: 60_000 });
  };
  const stored = async (rowId: string) => (await (await page.request.get(`/api/pages/${db}/rows/${rowId}`)).json()).html as string;
  return { command, db, row, editor, open, stored };
}

test("{{Name}} typed in a record becomes its value; undo gives the text back", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, db, row, editor, open, stored } = await setup(page, { title: "Szene", town: "Crestvale", status: "Offen" });
  await open(row);
  await editor.click();
  await page.keyboard.type("Reise nach {{hauptsiedlung}}");
  const value = editor.locator("span.live-value");
  await expect(value).toHaveText("Crestvale", { timeout: 15_000 });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(value).toHaveCount(0);
  await expect(editor.locator("p").first()).toHaveText("Reise nach {{hauptsiedlung}}");
  // It stays as typed, as does a name no property has.
  await page.keyboard.type(" und {{Heute}}, {{Status}}");
  await expect(value).toHaveText("Offen");
  await expect(editor.locator("p").first()).toHaveText("Reise nach {{hauptsiedlung}} und {{Heute}}, Offen");
  await expect.poll(() => stored(row), { timeout: 15_000 }).toContain('data-record-field="status"');
  // The text follows the property.
  await command({ action: "row.update", pageId: db, rowId: row, cells: { status: "Fertig" }, base: { status: "Offen" } });
  await expect(value).toHaveText("Fertig", { timeout: 30_000 });
  expect(errors).toEqual([]);
});

test("@ offers the record's own properties above the other hits", async ({ page }, info) => {
  const { row, editor, open } = await setup(page, { title: "Szene", town: "Crestvale", status: "Offen" });
  await open(row);
  await editor.click();
  await page.keyboard.type("Reise nach @");
  const menu = page.getByRole("dialog", { name: "Seite, Eintrag oder Person erwähnen" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("combobox")).toBeFocused();
  const own = menu.getByRole("group", { name: "Dieser Eintrag" });
  // Nothing of it before one searches: pages and people keep their place.
  await expect(menu.getByRole("group").first()).toBeVisible();
  await expect(own).toHaveCount(0);
  await page.keyboard.type("Haupts");
  const hit = own.getByRole("option");
  await expect(hit).toHaveText(["HauptsiedlungCrestvale"], { timeout: 15_000 });
  await expect(hit).toHaveAttribute("aria-selected", "true");
  if (info.project.name === "mobile") {
    expect((await hit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await hit.click();
  } else await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(editor.locator("span.live-value")).toHaveText("Crestvale");
});

// The record is a dialog itself and took the focus back (components/ui.tsx Modal).
test("a dialog opened from a record's text has the focus in its field: what is typed arrives", async ({ page }, info) => {
  const { row, editor, open } = await setup(page, { title: "Szene" });
  await open(row);
  await editor.click();
  await page.keyboard.type("Text /Fußnote");
  await page.keyboard.press("Enter");
  const note = page.getByRole("dialog", { name: "Fußnote einfügen" }).getByLabel("Text der Fußnote");
  await expect(note).toBeFocused();
  await page.keyboard.type("Quelle");
  await expect(note).toHaveValue("Quelle");
  await page.keyboard.press("Escape");
  await expect(note).toHaveCount(0);
  if (info.project.name !== "desktop") return;
  // Opened with a click, too.
  await page.getByRole("button", { name: "Als Vorlage speichern", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Datensatzvorlage speichern" }).getByLabel("Name")).toBeFocused();
});

test("a template: {{…}} stays in the draft, a value picked with @ is each new record's own", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The templates' dialog is the same on phones; once is enough.");
  test.setTimeout(120_000);
  const { command, db, row, editor, open, stored } = await setup(page, { title: "Vorbild", town: "Altstadt" });
  await command({ action: "row.template.save", pageId: db, rowId: row, name: "Ort" });
  const templateId = (await (await page.request.get(`/api/pages/${db}`)).json()).rowTemplates[0].id as string;
  await page.goto(`/#page=${db}`);
  await page.getByRole("button", { name: "Weitere Werkzeuge", exact: true }).click();
  await page.getByRole("menuitem", { name: "Datensatzvorlagen" }).click();
  await page.getByRole("dialog", { name: "Datensatzvorlagen" }).getByRole("button", { name: "Bearbeiten", exact: true }).click();
  await expect(page.getByText("Entwurf einer Vorlage", { exact: false })).toBeVisible({ timeout: 30_000 });
  await editor.click();
  await page.keyboard.type("Von {{Name}} nach @");
  await expect(page.getByRole("dialog", { name: "Seite, Eintrag oder Person erwähnen" }).getByRole("combobox")).toBeFocused();
  await page.keyboard.type("Haupts");
  await expect(page.getByRole("group", { name: "Dieser Eintrag" }).getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(editor.locator("span.live-value")).toHaveCount(1);
  await expect(editor.locator("p").first()).toContainText("Von {{Name}} nach");
  const draft = (await (await page.request.get(`/api/pages/${db}`)).json()).rows.find((r: { id: string }) => r.id !== row).id as string;
  await expect.poll(() => stored(draft), { timeout: 15_000 }).toContain('data-record-field="town"');
  await command({ action: "row.template.save", pageId: db, rowId: draft, name: "Ort", replaceId: templateId });
  await command({ action: "row.delete", pageId: db, rowId: draft });
  const made = (await command({ action: "row.create", pageId: db, templateId, cells: { title: "Szene", town: "Crestvale" } })).id as string;
  await open(made);
  await expect(editor.locator("span.live-value")).toHaveText("Crestvale", { timeout: 15_000 });
  await expect(editor.locator("p").first()).toContainText("Von Szene nach Crestvale");
});

import { test, expect, type Page } from "@playwright/test";

// Sections of a select's options (#2144): added in the property's settings,
// an option moved into one, headings in the picker, a filter by a section.
const origin = () => process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command(page: Page, data: Record<string, unknown>) {
  const response = await page.request.post("/api/command", { headers: { origin: origin() }, data });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}
const read = async (page: Page, pageId: string) => (await (await page.request.get(`/api/pages/${pageId}`)).json()).database;
const OPTIONS = ["Neu", "Geplant", "Im Bau", "Erledigt"];

test("options in sections: settings, picker and filter", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mobile = info.project.name !== "desktop";
  await page.request.post("/api/auth/demo", { headers: { origin: origin() } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const pageId = (await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Abschnitte ${info.project.name} ${Date.now()}`, kind: "database", databaseKind: "empty" })).id as string;
  const view = { id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], default: true };
  const rule = (value: string) => ({ kind: "group", join: "and", rules: [{ kind: "condition", field: "stand", op: "neq", value }] });
  await command(page, {
    action: "database.update",
    pageId,
    version: (await read(page, pageId)).version,
    fields: [{ id: "title", name: "Name", type: "text" }, { id: "stand", name: "Stand", type: "select", options: OPTIONS }],
    views: [{ ...view, filterGroup: rule("Gibt es nicht") }],
  });
  const rows: string[] = [];
  for (const stand of OPTIONS) rows.push((await command(page, { action: "row.create", pageId, cells: { title: `Eintrag ${stand}`, stand } })).id);
  const stand = async () => (await read(page, pageId)).fields.find((f: { id: string }) => f.id === "stand");

  // Phones: as a table, whose heads open the settings.
  await page.addInitScript(() => localStorage.setItem("flowplan-phone-table", '["*"]'));
  await page.goto(`/#page=${pageId}`);
  await page.locator(".data-table th").getByRole("button", { name: "Stand" }).click();
  const dialog = page.getByRole("dialog", { name: "Eigenschaft bearbeiten" });
  const add = async (name: string) => {
    await dialog.getByRole("button", { name: "Abschnitt hinzufügen" }).click();
    const field = dialog.getByRole("textbox", { name: "Name des Abschnitts" });
    await expect(field).toBeFocused();
    await field.fill(name);
    await field.press("Enter");
  };
  await add("Offen");
  await add("Fertig");
  await expect(dialog.getByRole("group", { name: "Fertig", exact: true })).toContainText("Noch keine Optionen");
  // A name in use is refused; Escape gives up, the dialog stays.
  await add("offen");
  await expect(dialog.getByRole("alert")).toHaveText("Den Abschnitt „offen“ gibt es schon.");
  await page.keyboard.press("Escape");
  await expect(dialog.getByRole("textbox", { name: "Name des Abschnitts" })).toHaveCount(0);
  await expect(dialog).toBeVisible();

  // Into a section: by the option's menu, by key, by dragging.
  const handle = (option: string) => dialog.getByRole("button", { name: `„${option}“ verschieben` });
  const section = (name: string) => dialog.getByRole("group", { name, exact: true });
  await dialog.getByRole("button", { name: /^Farbe von Erledigt/ }).click();
  await page.getByRole("menuitem", { name: "Abschnitt" }).click();
  await page.getByRole("menuitemradio", { name: "Fertig" }).click();
  await expect(section("Fertig").getByRole("listitem")).toHaveCount(1);
  await expect(dialog.getByRole("status")).toHaveText("„Erledigt“ ist jetzt in „Fertig“ an Position 1 von 1.");
  await dialog.getByRole("button", { name: /^Farbe von Neu/ }).click();
  await page.getByRole("menuitem", { name: "Abschnitt" }).click();
  await page.getByRole("menuitemradio", { name: "Offen" }).click();
  await expect(section("Offen").getByRole("listitem")).toHaveCount(1);
  if (mobile) {
    await dialog.getByRole("button", { name: /^Farbe von Geplant/ }).click();
    await page.getByRole("menuitem", { name: "Abschnitt" }).click();
    await page.getByRole("menuitemradio", { name: "Offen" }).click();
  } else await handle("Geplant").dragTo(section("Offen").getByRole("listitem").first(), { targetPosition: { x: 60, y: 8 } });
  await expect(section("Offen").getByRole("listitem")).toHaveCount(2);

  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await stand()).optionSections?.map((s: { name: string; options: string[] }) => [s.name, s.options])).toEqual([["Offen", ["Neu", "Geplant"]], ["Fertig", ["Erledigt"]]]);
  expect((await stand()).options).toEqual(["Neu", "Geplant", "Erledigt", "Im Bau"]);

  // The picker: headings, only of sections with a hit.
  await page.goto(`/#page=${pageId}&row=${rows[0]}`);
  await page.getByRole("button", { name: /^Stand: Neu/ }).click();
  const list = page.getByRole("listbox", { name: "Optionen von Stand" });
  await expect(list.getByRole("group")).toHaveCount(3);
  await expect(list.getByRole("group", { name: "Offen", exact: true }).getByRole("option")).toHaveCount(2);
  await page.getByRole("combobox", { name: /Stand/ }).fill("erl");
  await expect(list.getByRole("group")).toHaveCount(1);
  await expect(list.getByRole("group", { name: "Fertig", exact: true }).getByRole("option", { name: "Erledigt" })).toBeVisible();
  await page.keyboard.press("Escape");

  // The filter: everything but a whole section, also an option added later.
  const open = sectionValue((await stand()).optionSections[0].id);
  await page.goto(`/#page=${pageId}`);
  await page.reload();
  if (mobile) {
    const db = await read(page, pageId);
    await command(page, { action: "database.update", pageId, version: db.version, fields: db.fields, views: [{ ...db.views[0], filterGroup: rule(open) }] });
    await page.reload();
  } else {
    await page.locator("main").getByRole("button", { name: /^Filter/ }).first().click();
    await page.getByLabel("Filterwert", { exact: true }).selectOption({ label: "Offen (ganzer Abschnitt)" });
    await expect.poll(async () => JSON.stringify((await read(page, pageId)).views[0])).toContain(open);
    await page.keyboard.press("Escape");
  }
  const titles = async () => (await page.locator(".data-table tbody tr").allInnerTexts()).map((t) => t.match(/Eintrag (Neu|Geplant|Im Bau|Erledigt)/)?.[1]).filter(Boolean).sort();
  await expect.poll(titles).toEqual(["Erledigt", "Im Bau"]);
  const db = await read(page, pageId);
  await command(page, {
    action: "database.update",
    pageId,
    version: db.version,
    views: db.views,
    fields: db.fields.map((f: { id: string; optionSections: { options: string[] }[] }) => (f.id === "stand" ? { ...f, optionSections: f.optionSections.map((s, i) => (i ? s : { ...s, options: [...s.options, "Im Bau"] })) } : f)),
  });
  await page.reload();
  await expect.poll(titles).toEqual(["Erledigt"]);
  expect(errors).toEqual([]);
});
const sectionValue = (id: string) => `@section:${id}`;

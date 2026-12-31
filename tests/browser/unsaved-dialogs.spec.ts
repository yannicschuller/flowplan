import { test, expect, type Locator, type Page } from "@playwright/test";
import { openAdvancedFilter, openView } from "./database-controls";
import { menuLevel } from "./page-top-bar";

// A dialog that holds unsaved input asks before Escape, its X or a click
// beside closes it; one nobody touched just closes. One dialog of each part:
// a space, a collection, and of a database its form design, a rule, the
// filters and a new property.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  return { command, boot: await (await page.request.get("/api/bootstrap")).json() };
}
// Untouched it closes at once; after `change` it asks: kept first, then gone.
async function asks(page: Page, open: () => Promise<void>, dialog: Locator, change: () => Promise<void>, kept: () => Promise<void>) {
  await open();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await open();
  await change();
  const question = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(question).toContainText("Was du eingegeben hast, geht verloren.");
  await question.getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(question).toHaveCount(0);
  await kept();
  await dialog.getByRole("button", { name: "Schließen", exact: true }).click();
  await question.getByRole("button", { name: "Verwerfen", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test("a space and a collection ask before their changes go", async ({ page }, info) => {
  const { command, boot } = await setup(page);
  const space = `Ungespeichert ${info.project.name} ${Date.now()}`;
  await command({ action: "space.create", workspaceId: boot.workspace.id, name: space });
  await page.goto("/#home");
  const manage = page.getByRole("dialog", { name: "Bereichseinstellungen", exact: true });
  const name = manage.getByRole("textbox", { name: "Name", exact: true });
  await asks(
    page,
    async () => {
      if (info.project.name === "mobile" && !(await page.locator(".app-shell").getAttribute("class"))?.includes("nav-open"))
        await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen", exact: true }).click();
      await page.getByRole("button", { name: `Bereich ${space} verwalten`, exact: true }).click();
      await page.getByRole("menuitem", { name: "Bereichseinstellungen …", exact: true }).click();
    },
    manage,
    () => name.fill("Halb umbenannt"),
    () => expect(name).toHaveValue("Halb umbenannt"),
  );
  if (info.project.name === "mobile") return; // The quick search by its shortcut.
  const collection = page.getByRole("dialog", { name: "Neue Sammlung", exact: true });
  const title = collection.getByLabel("Name", { exact: true });
  await asks(
    page,
    async () => {
      const input = page.getByLabel("Suchen oder Befehl");
      await expect(async () => {
        if (!(await input.isVisible())) await page.keyboard.press("ControlOrMeta+k");
        await expect(input).toBeVisible({ timeout: 3_000 });
      }).toPass({ timeout: 30_000 });
      await input.fill(">Neue Sammlung");
      await input.press("Enter");
    },
    collection,
    () => title.fill("Halb fertig"),
    () => expect(title).toHaveValue("Halb fertig"),
  );
});

test("a database's dialogs ask before their changes go", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The same dialogs; the phone's quick add is in database-phone.spec.ts.");
  test.setTimeout(120_000);
  const { command, boot } = await setup(page);
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Ungespeichert ${Date.now()}`, kind: "database" });
  await page.goto(`/#page=${db.id}`);

  const property = page.getByRole("dialog", { name: "Eigenschaft hinzufügen", exact: true });
  await asks(
    page,
    () => page.locator(".data-table").getByRole("button", { name: "Eigenschaft hinzufügen", exact: true }).first().click(),
    property,
    () => property.getByLabel("Eigenschaftsname", { exact: true }).fill("Budget"),
    () => expect(property.getByLabel("Eigenschaftsname", { exact: true })).toHaveValue("Budget"),
  );

  const filter = page.getByRole("dialog", { name: "Filter bearbeiten", exact: true });
  await asks(
    page,
    () => openAdvancedFilter(page),
    filter,
    async () => {
      await filter.getByRole("button", { name: "Bedingung hinzufügen", exact: true }).click();
      await filter.getByLabel("Filterwert", { exact: true }).fill("Entwurf");
    },
    () => expect(filter.getByLabel("Filterwert", { exact: true })).toHaveValue("Entwurf"),
  );

  const rules = page.getByRole("dialog", { name: /^Automationen/ });
  await asks(
    page,
    async () => {
      await page.getByRole("button", { name: "Weitere Werkzeuge" }).click();
      await menuLevel(page, "Regeln");
      await page.getByRole("menuitem", { name: /Automationen/ }).click();
    },
    rules,
    async () => {
      await rules.getByRole("button", { name: "Eigene Regel" }).click();
      await rules.getByLabel("Name", { exact: true }).fill("Nachfassen");
    },
    () => expect(rules.getByLabel("Name", { exact: true })).toHaveValue("Nachfassen"),
  );

  await openView(page, "Formular");
  const design = page.getByRole("dialog", { name: "Formular gestalten" });
  await asks(
    page,
    () => page.getByRole("button", { name: "Formular gestalten", exact: true }).click(),
    design,
    () => design.getByLabel("Formulartitel").fill("Anmeldung"),
    () => expect(design.getByLabel("Formulartitel")).toHaveValue("Anmeldung"),
  );
});

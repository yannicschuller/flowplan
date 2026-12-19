import { z } from "zod";
import { test, expect } from "@playwright/test";

// #1087: a text property with running numbers becomes the ticket number –
// the dialog asks "Vorhandene Nummern übernehmen?" with a preview; the
// records keep their numbers, the old values stay in "Nr (alt)", and
// "Nächste Nummer" shows where new records continue.
test("converting a text property to the ticket number keeps its numbers", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Altdaten ${info.project.name}`, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  const start = (await read()).database;
  await command({
    action: "database.update",
    pageId: db.id,
    version: start.version,
    fields: [start.fields[0], { id: "nr", name: "Nr", type: "text" }],
    views: start.views,
  });
  const rowIds: string[] = [];
  for (const [title, nr] of [["Eins", "PRJ-17"], ["Zwei", "0042"], ["Drei", "17"], ["Vier", ""]] as const)
    rowIds.push((await command({ action: "row.create", pageId: db.id, cells: { [start.fields[0].id]: title, nr } })).id);
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(`tr[data-row-id="${rowIds[0]}"]`)).toBeVisible({ timeout: 30_000 });

  await page.locator('th[data-field-id="nr"] > button').first().click();
  await page.getByRole("menuitem", { name: "Eigenschaft bearbeiten", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Eigenschaft bearbeiten", exact: true });
  await dialog.getByLabel("Eigenschaftstyp").selectOption("id");
  const takeover = dialog.getByRole("group", { name: "Vorhandene Nummern übernehmen?" });
  await expect(takeover.getByText("2 Nummern werden übernommen")).toBeVisible();
  await expect(takeover.getByText("1 Eintrag ohne gültige Nummer")).toBeVisible();
  await expect(takeover.getByText("1 doppelt")).toBeVisible();
  await expect(takeover.getByLabel("Werte als Ticketnummern übernehmen")).toBeChecked();
  await expect(takeover.getByLabel("Alte Werte in „Nr (alt)“ behalten")).toBeChecked();
  if (process.env.SHOT_DIR) await dialog.screenshot({ path: `${process.env.SHOT_DIR}/1087-convert-preview-${info.project.name}.png` });
  const unique = `T${Date.now().toString(36).toUpperCase().slice(-5)}`.replace(/[^A-Z0-9]/g, "");
  await dialog.getByLabel("Präfix (optional)").fill(unique);
  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(dialog).toBeHidden();

  const cell = (rowId: string, text: string) => page.locator(`tr[data-row-id="${rowId}"]`).getByRole("gridcell", { name: text, exact: true });
  await expect(cell(rowIds[0], `${unique}-17`)).toBeVisible();
  await expect(cell(rowIds[1], `${unique}-42`)).toBeVisible();
  await expect(cell(rowIds[2], `${unique}-43`)).toBeVisible();
  await expect(cell(rowIds[3], `${unique}-44`)).toBeVisible();
  const fields = z.array(z.looseObject({ id: z.string(), name: z.string(), type: z.string() })).parse((await read()).database.fields);
  expect(fields.some((f) => f.name === "Nr (alt)" && f.type === "text")).toBe(true);
  await expect(cell(rowIds[2], "17")).toBeVisible();

  // "Nächste Nummer": the next record gets 45; set to 100.
  await page.locator('th[data-field-id="nr"] > button').first().click();
  await page.getByRole("menuitem", { name: "Eigenschaft bearbeiten", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Eigenschaft bearbeiten", exact: true });
  const next = edit.getByLabel("Nächste Nummer");
  await expect(next).toHaveValue("45");
  await next.fill("40");
  await expect(edit.getByText("Gib eine ganze Zahl ab 45 ein.")).toBeVisible();
  await expect(edit.getByRole("button", { name: "Festlegen", exact: true })).toBeDisabled();
  await next.fill("100");
  await edit.getByRole("button", { name: "Festlegen", exact: true }).click();
  await expect(edit.getByText("Der nächste neue Eintrag bekommt die Nummer 100.")).toBeVisible();
  if (process.env.SHOT_DIR) await edit.screenshot({ path: `${process.env.SHOT_DIR}/1087-next-number-${info.project.name}.png` });
  expect((await command({ action: "ticket.numbers", pageId: db.id })).next).toBe(100);
  expect(errors).toEqual([]);
});

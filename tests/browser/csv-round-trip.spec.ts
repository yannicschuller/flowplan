import { parsedJson } from "../../modules/shared/json-value";
import { openExportMenu } from "./database-controls";
import { z } from "zod";
import { test, expect } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";

// A database exported as CSV and imported again keeps its values: the
// apostrophe before formula-like text comes off, and a tag with a comma in
// its name stays one tag.
test("CSV export and import round-trip formula-like text and tags with commas", async ({ page }, info) => {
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
  const stamp = `${info.project.name} ${Date.now()}`;
  const database = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Dienste ${stamp}`, kind: "database" })).id;
  const schema = async () => (await (await page.request.get(`/api/pages/${database}`)).json()).database;
  const before = await schema();
  const both = `Nacht, Wochenende ${stamp}`;
  const day = `Tag ${stamp}`;
  await command({
    action: "database.update",
    pageId: database,
    version: before.version,
    fields: [...before.fields, { id: "schicht", name: "Schicht", type: "multiselect", options: [both, day], tagOptions: true }],
    views: before.views,
  });
  const title = before.fields[0].id;
  const values = [
    { [title]: "+1 805 555 0100", schicht: [both, day] },
    { [title]: "=Summe gefälscht", schicht: [day] },
    { [title]: "'hallo", schicht: [] },
  ];
  for (const cells of values) await command({ action: "row.create", pageId: database, cells });

  await page.goto(`/#page=${database}`);
  const welcome = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
  if (await welcome.waitFor({ timeout: 3000 }).then(() => true, () => false)) await page.keyboard.press("Escape");
  await expect(page.getByText("+1 805 555 0100").first()).toBeVisible();
  await openExportMenu(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "CSV (aktuelle Ansicht)" }).click(),
  ]);
  const csv = await (await import("node:fs/promises")).readFile((await download.path())!, "utf8");
  // The export still protects spreadsheets.
  expect(csv).toContain(`"'+1 805 555 0100"`);
  expect(csv).toContain(`"${both}, ${day}"`);

  await page.locator('input[type=file][accept*=".csv"]').setInputFiles({ name: "Dienste.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  // Every column has its property, but the database has records: the step
  // asks how to import (#1175); adding is the default.
  const mapping = page.getByRole("dialog", { name: "Spalten zuordnen" });
  await expect(mapping.getByRole("radio", { name: "Neue Einträge hinzufügen" })).toBeChecked();
  await mapping.getByRole("button", { name: "Importieren" }).click();
  const rows = async () =>
    z.array(z.looseObject({ cells: z.record(z.string(), parsedJson.optional()) })).parse((await (await page.request.get(`/api/pages/${database}`)).json()).rows).map((r) => ({
      [title]: r.cells[title],
      schicht: r.cells.schicht ?? [],
    }));
  await expect.poll(async () => (await rows()).length).toBe(6);
  await expect(mapping).toHaveCount(0);
  const sorted = (list: Record<string, JsonValue | undefined>[]) => list.map((r) => JSON.stringify(r)).sort();
  expect(sorted(await rows())).toEqual(sorted([...values, ...values]));
  // No tags split off the one with a comma.
  const tags = z.array(z.looseObject({ name: z.string() })).parse((await (await page.request.get("/api/bootstrap")).json()).taxonomy.tags).map((t) => t.name);
  expect(tags).toContain(both);
  expect(tags).not.toContain(`Wochenende ${stamp}`);
  await page.screenshot({ path: `test-results/csv-round-trip-${info.project.name}.png` });
  expect(errors).toEqual([]);
});

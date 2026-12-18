import { test, expect, type Page } from "@playwright/test";
import { z } from "zod";
import { parsedJson, type JsonValue } from "../../modules/shared/json-value";

// The CSV import links relations by another property of the related
// database (#1268): under a column that goes into a relation, "Verknüpfen
// über" offers the related database's properties (title by default); the
// preview names the values that find no record, and the import links the
// records that have the value – the others stay empty.

async function signIn(page: Page) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  return { boot, command };
}
const dismissWelcome = async (page: Page) => {
  const welcome = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
  if (await welcome.waitFor({ timeout: 3000 }).then(() => true, () => false)) await page.keyboard.press("Escape");
};
// A field keeps all its settings: it goes back with database.update.
const databasePage = z.object({
  database: z.object({
    version: z.number(),
    views: z.array(parsedJson),
    fields: z.array(z.object({ id: z.string(), name: z.string(), type: z.string() }).catchall(parsedJson)),
  }),
  rows: z.array(z.object({ id: z.string(), cells: z.record(z.string(), parsedJson) })),
});
const pageData = async (page: Page, id: string) => databasePage.parse(await (await page.request.get(`/api/pages/${id}`)).json());
const created = z.object({ id: z.string() });

test("import: a relation column links contacts by their e-mail address, with a preview of what is not found", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await signIn(page);
  const stamp = `${info.project.name} ${Date.now()}`;
  const create = async (title: string) =>
    created.parse(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database", databaseKind: "empty" })).id;
  const contacts = await create(`Kontakte ${stamp}`);
  const c = (await pageData(page, contacts)).database;
  await command({ action: "database.update", pageId: contacts, version: c.version, views: c.views, fields: [...c.fields, { id: "mail", name: "E-Mail", type: "email" }] });
  const title = c.fields[0].id;
  await command({
    action: "rows.import",
    pageId: contacts,
    rows: [
      { [title]: "Ada Lovelace", mail: "ada@example.test" },
      { [title]: "Alan Turing", mail: "alan@example.test" },
    ],
  });
  const tickets = await create(`Tickets ${stamp}`);
  const t = (await pageData(page, tickets)).database;
  await command({
    action: "database.update",
    pageId: tickets,
    version: t.version,
    views: t.views,
    fields: [...t.fields, { id: "requester", name: "Anfragende", type: "relation", relationPage: contacts }],
  });
  await page.goto(`/#page=${tickets}`);
  await dismissWelcome(page);
  await expect(page.getByRole("button", { name: "Importieren", exact: true }).or(page.getByRole("button", { name: "Weitere Werkzeuge", exact: true }))).toBeVisible({ timeout: 20_000 });
  // Every column has its property, but the e-mail addresses are no titles of
  // contacts: the mapping step comes up all the same.
  await page.locator('input[type=file][accept*=".xlsx"]').setInputFiles({
    name: "tickets.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`${t.fields[0].name},Anfragende\nDrucker,"ada@example.test, alan@example.test"\nVPN,nobody@example.test\n`),
  });
  const mapping = page.getByRole("dialog", { name: "Spalten zuordnen" });
  await expect(mapping).toBeVisible({ timeout: 20_000 });
  await expect(mapping.getByLabel("Ziel der Spalte „Anfragende“")).toHaveValue("field:requester");
  const by = mapping.getByLabel("Verknüpfen über (Spalte „Anfragende“)");
  await expect(by).toHaveValue("");
  await by.selectOption({ label: "E-Mail" });
  await expect(mapping.getByText("2 Werte gefunden")).toBeVisible({ timeout: 20_000 });
  await expect(mapping.getByText("Nicht gefunden (1, bleibt leer): nobody@example.test")).toBeVisible();
  await page.screenshot({ path: `test-results/import-relation-match-${info.project.name}.png` });
  await mapping.getByRole("button", { name: "Importieren" }).click();
  await expect(mapping).toBeHidden({ timeout: 20_000 });
  const ids = new Map((await pageData(page, contacts)).rows.map((r) => [String(r.cells[title]), r.id]));
  await expect
    .poll(async () => (await pageData(page, tickets)).rows.map((r) => [r.cells[t.fields[0].id], r.cells.requester]).sort(), { timeout: 20_000 })
    .toEqual([
      ["Drucker", [ids.get("Ada Lovelace"), ids.get("Alan Turing")]],
      ["VPN", []],
    ]);
  // Nothing was added among the contacts.
  expect((await pageData(page, contacts)).rows).toHaveLength(2);
  expect(errors).toEqual([]);
});

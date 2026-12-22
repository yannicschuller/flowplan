import { test, expect } from "@playwright/test";
import { z } from "zod";
import { parsedJson, type JsonMembers } from "../../modules/shared/json-value";

type LinkAnswer = { state: string; status: number; reason?: string; address?: string };
const recordList = z.object({ rows: z.array(z.object({ cells: z.object({ title: z.string() }).catchall(parsedJson) })) });
const checkRequest = z.object({ fieldId: z.string(), rowIds: z.array(z.string()) });
const fieldList = z.array(z.object({ id: z.string(), name: z.string() }));

// "Links prüfen …" of a database (#1176, modules/databases/ui/link-check.tsx): the
// results by state, their filter, taking over new addresses, and the result
// and the day written into new properties. What the sites answer is made up
// here: the server's own check is tests/link-check.test.ts.
test("links of the view are checked, taken over and written into properties", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: JsonMembers) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Links ${Date.now()}`, kind: "database" });
  const load = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  const { database } = await load();
  await command({
    action: "database.update",
    pageId: db.id,
    version: database.version,
    views: database.views,
    fields: [
      { id: "title", name: "Titel", type: "text" },
      { id: "url", name: "Link", type: "url" },
    ],
  });
  const answers = new Map<string, LinkAnswer>([
    ["https://example.com/good", { state: "ok", status: 200 }],
    ["https://example.com/old", { state: "redirected", status: 200, address: "https://example.com/new" }],
    ["https://example.com/older", { state: "redirected", status: 200, address: "https://example.com/newer" }],
    ["https://example.com/gone", { state: "broken", reason: "gone", status: 404 }],
    ["https://example.com/members", { state: "unclear", reason: "login", status: 401 }],
  ]);
  const rows = new Map<string, string>();
  for (const [title, url] of [["Gut", "https://example.com/good"], ["Alt", "https://example.com/old"], ["Älter", "https://example.com/older"], ["Weg", "https://example.com/gone"], ["Intern", "https://example.com/members"], ["Ohne", ""]])
    rows.set((await command({ action: "row.create", pageId: db.id, cells: url ? { title, url } : { title } })).id, url);
  const cells = async () => new Map(recordList.parse(await load()).rows.map((r) => [r.cells.title, r.cells]));

  let calls = 0;
  await page.route(`**/api/pages/${db.id}/link-check`, (route) => {
    const { fieldId, rowIds } = checkRequest.parse(route.request().postDataJSON());
    expect(fieldId).toBe("url");
    // The first call does not get to all of them.
    const now = calls++ ? rowIds : rowIds.slice(0, 2);
    return route.fulfill({ json: { results: now.map((rowId) => ({ rowId, value: rows.get(rowId), ...answers.get(rows.get(rowId)!) })), later: rowIds.slice(now.length) } });
  });

  await page.goto(`/#page=${db.id}`);
  await page.getByRole("button", { name: "Weitere Werkzeuge" }).click();
  await page.getByRole("menuitem", { name: "Links prüfen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Links prüfen" });
  await dialog.getByRole("button", { name: "Links prüfen" }).click();

  // The record without a link is not asked about.
  const items = dialog.locator(".link-check-list > li");
  await expect(items).toHaveCount(5);
  expect(calls).toBe(2);
  // Broken ones first; a sign-in is not called broken.
  await expect(items.first()).toContainText("Weg");
  await expect(items.first()).toContainText("Seite nicht gefunden (404)");
  const chip = (name: string) => dialog.getByRole("button", { name, exact: true });
  await chip("Unklar 1").click();
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText("Anmeldung nötig");

  // One new address, then all of them.
  await chip("Umgeleitet 2").click();
  await dialog.getByRole("button", { name: "Neue Adresse für „Alt“ übernehmen" }).click();
  await expect(dialog.getByText("1 Adresse übernommen.")).toBeVisible();
  await expect.poll(async () => (await cells()).get("Alt")!.url).toBe("https://example.com/new");
  await expect(items).toHaveCount(1);
  await dialog.getByRole("button", { name: "Neue Adresse für „Älter“ übernehmen" }).click();
  await expect.poll(async () => (await cells()).get("Älter")!.url).toBe("https://example.com/newer");
  await expect(chip("Erreichbar 3")).toBeVisible();

  // The result and the day into new properties.
  await dialog.getByRole("combobox", { name: "Ergebnis" }).selectOption({ label: "Neue Eigenschaft „Link-Status“" });
  await dialog.getByRole("combobox", { name: "Datum der Prüfung" }).selectOption({ label: "Neue Eigenschaft „Link geprüft am“" });
  await dialog.getByRole("button", { name: "Schreiben", exact: true }).click();
  await expect(dialog.getByText("In 5 Einträge geschrieben.")).toBeVisible();
  const fields = fieldList.parse((await load()).database.fields);
  const state = fields.find((f) => f.name === "Link-Status")!.id,
    day = fields.find((f) => f.name === "Link geprüft am")!.id;
  const written = await cells();
  expect(["Gut", "Alt", "Weg", "Intern", "Ohne"].map((title) => written.get(title)![state] ?? null)).toEqual(["Erreichbar", "Erreichbar", "Defekt", "Unklar", null]);
  expect(written.get("Weg")![day]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  // Once more goes into the same properties.
  await dialog.getByRole("button", { name: "Schreiben", exact: true }).click();
  await expect(dialog.getByText("In 0 Einträge geschrieben.")).toBeVisible();
  expect((await load()).database.fields).toHaveLength(4);
  // The list stays within the dialog, also on a phone.
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByRole("button", { name: "Schließen" }).last().click();
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

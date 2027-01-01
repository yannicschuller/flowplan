import { test, expect, type Page } from "@playwright/test";
import { openRecord } from "./phone-record";

// #2013: a relation with "Bei den Unterseiten zeigen" lists its records after
// the sub-pages of a record or page, one foldable group per relation; a click
// opens the record. The records stay where they are.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, stamp: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const at = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const views = [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], default: true }];
  const database = async (title: string, fields: unknown[]) => {
    const id = (await command({ action: "page.create", ...at, kind: "database", databaseKind: "empty", title })).id as string;
    const { version } = (await (await page.request.get(`/api/pages/${id}`)).json()).database;
    await command({ action: "database.update", pageId: id, version, fields, views });
    return id;
  };
  const threads = await database(`Fäden ${stamp}`, [{ id: "title", name: "Name", type: "text" }]);
  const log = (await command({ action: "row.create", pageId: threads, cells: { title: `Chronik ${stamp}` } })).id as string;
  return { boot, command, at, database, threads, log };
}

test("linked records after a record's sub-pages: switched on in the relation's settings, folded, opened", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mobile = info.project.name === "mobile";
  const stamp = `${info.project.name}${Date.now()}`;
  const { command, at, database, threads, log } = await setup(page, stamp);
  const cities = await database(`Orte ${stamp}`, [
    { id: "title", name: "Name", type: "text" },
    { id: "threads", name: "Erzählfäden", type: "relation", relationPage: threads },
  ]);
  const city = (await command({ action: "row.create", pageId: cities, cells: { title: `Crestvale ${stamp}`, threads: [log] } })).id as string;
  await command({ action: "page.create", ...at, parentId: cities, parentRowId: city, kind: "document", title: `Stadtplan ${stamp}` });

  if (mobile) {
    // The table's heads are not on phones: switched on as the dialog does.
    const { version, fields, views } = (await (await page.request.get(`/api/pages/${cities}`)).json()).database;
    await command({ action: "database.update", pageId: cities, version, views, fields: fields.map((f: { id: string }) => (f.id === "threads" ? { ...f, showWithSubPages: true } : f)) });
  } else {
    await page.goto(`/#page=${cities}`);
    await page.locator(".data-table th").getByRole("button", { name: "Erzählfäden" }).click();
    const settings = page.getByRole("dialog", { name: "Eigenschaft bearbeiten" });
    await settings.getByRole("checkbox", { name: /^Bei den Unterseiten zeigen/ }).check();
    await settings.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(settings).toHaveCount(0);
  }

  await page.goto(`/#page=${cities}&row=${city}&full=1`);
  const list = openRecord(page).locator(".record-subpages");
  const own = list.getByRole("region", { name: "Unterseiten", exact: true });
  const linked = list.getByRole("region", { name: "Erzählfäden", exact: true });
  const entry = linked.getByRole("link", { name: `Chronik ${stamp}` });
  await expect(own.getByRole("link", { name: `Stadtplan ${stamp}` })).toBeVisible();
  await expect(entry).toBeVisible();
  // After the sub-pages; read in one go, the record above them still loads.
  const tops = await list.evaluate((el) => [...el.querySelectorAll(".subpage-group")].map((g) => ({ name: g.getAttribute("aria-label"), top: g.getBoundingClientRect().top })));
  expect(tops.map((g) => g.name)).toEqual(["Unterseiten", "Erzählfäden"]);
  expect(tops[1].top).toBeGreaterThan(tops[0].top);
  if (mobile) expect((await entry.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);

  // Each group folds on its own and stays so.
  await linked.getByRole("button", { name: "Erzählfäden · 1" }).click();
  await expect(entry).toBeHidden();
  await expect(own.getByRole("link", { name: `Stadtplan ${stamp}` })).toBeVisible();
  await page.reload();
  await expect(linked.getByRole("button", { name: "Erzählfäden · 1" })).toHaveAttribute("aria-expanded", "false");
  await linked.getByRole("button", { name: "Erzählfäden · 1" }).click();

  // A click opens the record over this one, Back returns.
  await entry.click();
  const record = page.getByRole("dialog", { name: new RegExp(`Chronik ${stamp}`) });
  await expect(record).toBeVisible({ timeout: 30_000 });
  await page.goBack();
  await expect(record).toHaveCount(0);
  await expect(entry).toBeVisible();
  expect(errors).toEqual([]);
});

test("linked records below a page, from a relation among its properties", async ({ page }, info) => {
  const stamp = `${info.project.name}${Date.now()}`;
  const { boot, command, at, threads, log } = await setup(page, stamp);
  const name = `Verweise ${stamp}`;
  const property = (await command({ action: "property.save", workspaceId: boot.workspace.id, name, type: "relation", relationPage: threads, showWithSubPages: true })).id as string;
  try {
    const doc = (await command({ action: "page.create", ...at, title: `Notizen ${stamp}` })).id as string;
    await command({ action: "page.properties", pageId: doc, values: { [property]: [log] } });
    await page.goto(`/#page=${doc}`);
    const group = page.locator(".subpages").getByRole("region", { name, exact: true });
    await group.getByRole("link", { name: `Chronik ${stamp}` }).click({ timeout: 30_000 });
    const record = page.locator(".record-dialog");
    await expect(record).toContainText(`Chronik ${stamp}`, { timeout: 30_000 });
    await page.goBack();
    await expect(record).toHaveCount(0);
  } finally {
    await command({ action: "property.delete", workspaceId: boot.workspace.id, propertyId: property });
  }
});

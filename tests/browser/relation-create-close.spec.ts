import { test, expect } from "@playwright/test";
import { z } from "zod";
import type { JsonMembers, JsonValue } from "../../modules/shared/json-value";

// Creating a record from the relation picker takes a moment. When someone else
// links a record meanwhile and the picker is closed before the answer arrives,
// both links stay.
const boot = z.object({ workspace: z.object({ id: z.string() }), spaces: z.array(z.object({ id: z.string() })).min(1) });
const made = z.object({ id: z.string() });
const pageOf = z.object({
  database: z.object({ version: z.number() }),
  rows: z.array(z.object({ id: z.string(), version: z.number(), cells: z.object({ title: z.string(), customer: z.array(z.string()).nullish() }) })),
});
const commandOf = z.object({ action: z.string() });

test("a record linked by someone else survives closing the picker while creating", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const tag = `${info.project.name}${Date.now()}`;
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const { workspace, spaces } = boot.parse(await (await page.request.get("/api/bootstrap")).json());
  const command = async (data: JsonMembers) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    const answer: unknown = await response.json();
    return answer;
  };
  const load = async (id: string) => pageOf.parse(await (await page.request.get(`/api/pages/${id}`)).json());
  const database = async (title: string, fields: JsonValue[]) => {
    const { id } = made.parse(await command({ action: "page.create", workspaceId: workspace.id, spaceId: spaces[0].id, title, kind: "database" }));
    const { database: db } = await load(id);
    await command({ action: "database.update", pageId: id, version: db.version, fields, views: [{ id: "t", name: "Tabelle", type: "table", filters: [], sorts: [] }] });
    return id;
  };
  const customers = await database(`Kunden ${tag}`, [{ id: "title", name: "Name", type: "text" }]);
  const orders = await database(`Angebote ${tag}`, [
    { id: "title", name: "Name", type: "text" },
    { id: "customer", name: "Kunde", type: "relation", relationPage: customers },
  ]);
  const { id: theirs } = made.parse(await command({ action: "row.create", pageId: customers, cells: { title: "Stiftung" } }));
  const { id: order } = made.parse(await command({ action: "row.create", pageId: orders, cells: { title: "Kampagne" } }));
  const stored = async () => (await load(orders)).rows.find((r) => r.id === order);

  await page.goto(`/#page=${orders}&row=${order}`);
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await entry.getByRole("button", { name: /^Kunde: .*, ändern$/ }).click();
  const search = page.getByRole("searchbox", { name: "Kunde: Einträge suchen" });
  await search.fill("Nordwind");

  const answer = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  await page.route("**/api/command", async (route) => {
    if (commandOf.safeParse(route.request().postDataJSON()).data?.action !== "row.create") return route.fallback();
    asked.resolve();
    await answer.promise;
    await route.fallback();
  });
  await page.locator(".relation-create").click();
  await asked.promise;

  await command({ action: "row.update", pageId: orders, rowId: order, version: (await stored())?.version ?? 0, cells: { customer: [theirs] } });
  // Behind the picker, which is a sheet on phones.
  await expect(page.getByRole("button", { name: "Kunde: Stiftung, ändern", includeHidden: true })).toBeAttached({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  await expect(search).toHaveCount(0);
  answer.resolve();

  await expect.poll(async () => (await stored())?.cells.customer?.length).toBe(2);
  const created = (await load(customers)).rows.find((r) => r.cells.title === "Nordwind");
  expect((await stored())?.cells.customer).toEqual([theirs, created?.id]);

  for (const id of [orders, customers]) await command({ action: "page.delete", pageId: id });
});

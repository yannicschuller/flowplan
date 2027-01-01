import { test, expect, type Page } from "@playwright/test";

// The graph of chosen places, with the relations between their records
// (#1956): a panel on larger screens, one sheet with every switch on phones.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function world(page: Page, stamp: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const database = async (title: string, fields: unknown[]) => {
    const { id } = await command({ action: "page.create", spaceId: boot.spaces[0].id, title, kind: "database" });
    const { version, views } = (await (await page.request.get(`/api/pages/${id}`)).json()).database;
    await command({ action: "database.update", pageId: id, version, views, fields: [{ id: "title", name: "Name", type: "text" }, ...fields] });
    return id as string;
  };
  const places = await database(`Orte ${stamp}`, []);
  const npcs = await database(`NPCs ${stamp}`, [{ id: "lives", name: "Wohnt in", type: "relation", relationPage: places }]);
  const harbour = (await command({ action: "row.create", pageId: places, cells: { title: `Hafen ${stamp}` } })).id;
  await command({ action: "row.create", pageId: npcs, cells: { title: `Mira ${stamp}`, lives: [harbour] } });
  await command({ action: "row.create", pageId: npcs, cells: { title: `Tom ${stamp}` } });
  return { command, places, npcs };
}

test("the graph shows only the chosen databases, with relations as lines, and remembers it", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const stamp = `${info.project.name} ${Date.now()}`;
  const { command, places, npcs } = await world(page, stamp);
  await page.goto("/#graph");
  // Counted while the phone's sheet lies over the graph, too.
  const canvas = page.getByRole("group", { name: /Graph mit/, includeHidden: true });
  const dot = (title: string) => canvas.getByRole("link", { name: `${title} ${stamp}`, includeHidden: true });
  await expect(canvas).toBeVisible();
  // Records without a link have no dot at first.
  await expect(dot("Tom")).toHaveCount(0);

  const chip = page.getByRole("button", { name: /^Zeigen: / });
  await expect(chip).toHaveText("Zeigen: Alles");
  await chip.click();
  const dialog = page.getByRole("dialog", { name: "Zeigen" });
  await dialog.getByRole("checkbox", { name: `NPCs ${stamp}` }).check();
  await expect(dot("Tom")).toHaveCount(1);
  await expect(dot("Mira")).toHaveCount(1);
  await expect(dot("Hafen")).toHaveCount(0);
  // The database and its two records, nothing else.
  await expect(canvas.locator(".graph-node")).toHaveCount(3);

  await page.getByRole("checkbox", { name: "Relationen verbinden" }).check();
  await expect(canvas.locator(".graph-edge.relation")).toHaveCount(0);
  // Checking a switch outside the panel closed it on larger screens.
  if (!(await dialog.isVisible())) await chip.click();
  // In the phone's sheet the select is as high as a finger needs it.
  if (info.project.name === "mobile") expect((await page.locator(".graph-days .fp-select").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await dialog.getByRole("checkbox", { name: "Direkt Verlinktes mitzeigen" }).check();
  await expect(dot("Hafen")).toHaveCount(1);
  await expect(canvas.locator(".graph-edge.relation")).toHaveCount(1);
  await info.attach("graph-places", { body: await page.screenshot(), contentType: "image/png" });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Linien im Graph" })).toContainText("Relation");
  await expect(page.locator(".graph-count")).toContainText("1 Relation");

  // Remembered on this device.
  await page.reload();
  await expect(chip).toHaveText(`Zeigen: NPCs ${stamp}`);
  await expect(canvas.locator(".graph-edge.relation")).toHaveCount(1);
  // A place that is gone: the whole workspace again.
  await command({ action: "page.delete", pageId: npcs });
  await page.reload();
  await expect(chip).toHaveText("Zeigen: Alles");
  await expect(canvas).toBeVisible();
  await command({ action: "page.delete", pageId: places });
  expect(errors).toEqual([]);
});

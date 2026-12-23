import { test, expect, type Page } from "@playwright/test";
import type { JsonMembers } from "../../modules/shared/json-value";

// #1438: galleries group like tables and lists – groups that fold, with
// sub-groups and further levels, cards dragged from one group to another.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

type Stored = {
  database: { version: number; views: { groupBy?: string; groupSettings?: { collapsed?: string[] } }[] };
  rows: { id: string; cells: JsonMembers }[];
};
async function setup(page: Page, title: string, view: JsonMembers, rows: JsonMembers[]) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: JsonMembers) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p: { id: string } = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `${title} ${Date.now()}`,
    kind: "database",
  });
  const read = async (): Promise<Stored> => await (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Open", "Done", "Later"] },
      { id: "tags", name: "Tags", type: "multiselect", options: ["Rot", "Blau"] },
      { id: "team", name: "Team", type: "select", options: ["Nord", "Süd"] },
    ],
    views: [{ id: "gallery", name: "Galerie", type: "gallery", filters: [], sorts: [], gallery: { cover: "none", fit: "cover", size: "small" }, ...view }],
  });
  for (const cells of rows) await command({ action: "row.create", pageId: p.id, cells });
  return { id: p.id, read };
}

const ROWS = [
  { title: "Alpha", status: "Open", tags: ["Rot", "Blau"], team: "Nord" },
  { title: "Beta", status: "Open", tags: ["Rot"], team: "Süd" },
  { title: "Gamma", status: "Done", tags: ["Blau"], team: "Nord" },
  { title: "Delta" },
];
const group = (page: Page, name: string) => page.getByRole("region", { name: `Gruppe ${name}`, exact: true });
const cards = (page: Page, name: string) => group(page, name).locator(".record-card > strong");

test("a gallery is grouped from the toolbar, folds its groups and keeps that", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const db = await setup(page, "Galerie Gruppen", {}, ROWS);
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".gallery .record-card")).toHaveCount(4);
  await page.getByRole("button", { name: /^Gruppieren/ }).click();
  await page.getByRole("dialog", { name: "Gruppierung", exact: true }).getByRole("radio", { name: "Status", exact: true }).click();
  await expect.poll(async () => (await db.read()).database.views[0].groupBy).toBe("status");
  await page.keyboard.press("Escape");

  await expect(cards(page, "Open")).toHaveText(["Alpha", "Beta"]);
  await expect(cards(page, "Done")).toHaveText(["Gamma"]);
  await expect(cards(page, "Ohne Gruppe")).toHaveText(["Delta"]);
  // Empty groups stay hidden, as in tables and lists.
  await expect(group(page, "Later")).toHaveCount(0);
  await expect(page.locator(".group-view-toolbar")).toContainText("3 Gruppen");

  await page.getByRole("button", { name: "Gruppe Open einklappen", exact: true }).click();
  await expect(cards(page, "Open")).toHaveCount(0);
  await expect.poll(async () => (await db.read()).database.views[0].groupSettings?.collapsed).toEqual(['"Open"']);
  await page.reload();
  await expect(cards(page, "Done")).toHaveText(["Gamma"]);
  await expect(cards(page, "Open")).toHaveCount(0);
  await page.getByRole("button", { name: "Alle einklappen", exact: true }).click();
  await expect(page.locator(".gallery-group .record-card")).toHaveCount(0);
  await page.getByRole("button", { name: "Alle ausklappen", exact: true }).click();
  await expect(page.locator(".gallery-group .record-card")).toHaveCount(4);

  // A new record takes the group's value.
  await page.getByTitle("Eintrag in Done hinzufügen", { exact: true }).click();
  await expect.poll(async () => (await db.read()).rows.filter((r) => r.cells.status === "Done").length).toBe(2);
  expect(errors).toEqual([]);
});

test("sub-groups and a third level keep the cards in the gallery's grid", async ({ page }) => {
  const db = await setup(page, "Galerie Ebenen", { groupBy: "tags", subGroupBy: "status", groupLevels: ["team"] }, ROWS);
  await page.goto(`/#page=${db.id}`);
  // A record with two values stands in both groups.
  await expect(cards(page, "Rot")).toHaveText(["Alpha", "Beta"]);
  await expect(cards(page, "Blau")).toHaveText(["Alpha", "Gamma"]);
  await expect(page.getByRole("group", { name: "Untergruppe Open in Rot", exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: "Gruppe Nord in Rot / Open", exact: true })).toBeVisible();
  await expect(group(page, "Rot").locator(".gallery.gallery-size-small > .record-card-wrap")).toHaveCount(2);
  await page.getByRole("button", { name: "Gruppe Nord in Rot / Open einklappen", exact: true }).click();
  await expect(cards(page, "Rot")).toHaveText(["Beta"]);
  await expect(cards(page, "Blau")).toHaveText(["Alpha", "Gamma"]);
});

test("a card dragged into another group takes its value", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Mouse dragging.");
  const db = await setup(page, "Galerie Ziehen", { groupBy: "tags" }, ROWS);
  await page.goto(`/#page=${db.id}`);
  await expect(cards(page, "Rot")).toHaveText(["Alpha", "Beta"]);
  const from = (await group(page, "Rot").locator(".record-card", { hasText: "Beta" }).boundingBox())!;
  const to = (await group(page, "Blau").locator(".database-group-header").boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(cards(page, "Blau")).toHaveText(["Alpha", "Gamma", "Beta"]);
  await expect.poll(async () => (await db.read()).rows.find((r) => r.cells.title === "Beta")?.cells.tags).toEqual(["Blau"]);
});

test("a large group shows its cards a step at a time", async ({ page }) => {
  const rows = Array.from({ length: 103 }, (_, i) => ({ title: `Karte ${i + 1}`, status: "Open" }));
  const db = await setup(page, "Galerie Viele", { groupBy: "status" }, rows);
  await page.goto(`/#page=${db.id}`);
  await expect(cards(page, "Open")).toHaveCount(100);
  await group(page, "Open").locator(".more-rows").click();
  await expect(cards(page, "Open")).toHaveCount(103);
});

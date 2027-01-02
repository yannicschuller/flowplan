// A database embedded in a document loads again when something changed, not
// on a fixed beat (components/linked-database.tsx): an answer slower than the
// old beat of 2.5 s still appears, nothing is asked while nothing changes,
// and a change made elsewhere shows by itself.
import { test, expect, type Page } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function embedded(page: Page, name: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const create = (kind: string, title: string) => command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind, title });
  const read = async (id: string) => (await page.request.get(`/api/pages/${id}`)).json();
  const source = await create("database", `Quelle ${name}`),
    host = await create("document", `Übersicht ${name}`);
  await command({
    action: "database.update",
    pageId: source.id,
    version: (await read(source.id)).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "done", name: "Erledigt", type: "checkbox" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const row = await command({ action: "row.create", pageId: source.id, cells: { title: "Alpha", done: false } });
  const block = crypto.randomUUID();
  const { htmlState, escaped } = await import("../../lib/document-server");
  const views = (await read(source.id)).database.views;
  await command({
    action: "document.sync",
    pageId: host.id,
    generation: (await read(host.id)).generation,
    update: Buffer.from(
      htmlState(`<p>Oben</p><div data-linked-database="${block}" data-linked-source="${source.id}" data-linked-version="1" data-linked-views="${escaped(JSON.stringify(views))}">x</div><p>Unten</p>`),
    ).toString("base64"),
  });
  const cleanUp = async () => {
    await page.goto("/#home");
    await command({ action: "page.delete", pageId: host.id });
    await command({ action: "page.delete", pageId: source.id });
  };
  return { command, read, source: source.id as string, host: host.id as string, row: row.id as string, block, cleanUp };
}

test("an answer that takes longer than the old beat appears, and nothing is asked while nothing changes", async ({ page }, info) => {
  const f = await embedded(page, `${info.project.name} ${Date.now()}`);
  let asked = 0;
  await page.route(`**/api/pages/${f.host}/linked/${f.block}`, async (route) => {
    // Only the first ones are slow.
    if (++asked <= 2) await new Promise((done) => setTimeout(done, 6_000));
    await route.continue().catch(() => {});
  });
  await page.goto(`/#page=${f.host}`);
  const embed = page.locator(".linked-database");
  await expect(embed.locator(".title-cell")).toHaveText(["Alpha"], { timeout: 30_000 });
  // Signals of the changes that made this fixture may still come in.
  await page.waitForTimeout(3_000);
  const before = asked;
  await page.waitForTimeout(8_000);
  expect(asked - before).toBeLessThanOrEqual(1);
  await f.cleanUp();
});

test("a record changed elsewhere shows in the embed by itself", async ({ page }, info) => {
  const f = await embedded(page, `${info.project.name} live ${Date.now()}`);
  await page.goto(`/#page=${f.host}`);
  const embed = page.locator(".linked-database");
  await expect(embed.locator(".title-cell")).toHaveText(["Alpha"], { timeout: 30_000 });
  await f.command({ action: "row.update", pageId: f.source, rowId: f.row, version: 1, cells: { title: "Beta" } });
  await expect(embed.locator(".title-cell")).toHaveText(["Beta"], { timeout: 12_000 });
  // Through another embed's command the signal names the source as well.
  const now = await (await page.request.get(`/api/pages/${f.host}/linked/${f.block}`)).json();
  await f.command({
    action: "linked.command",
    pageId: f.host,
    blockId: f.block,
    generation: (await f.read(f.host)).generation,
    sourceVersion: now.sourceVersion,
    mutation: { action: "row.create", cells: { title: "Gamma" } },
  });
  await expect(embed.locator(".title-cell")).toHaveText(["Beta", "Gamma"], { timeout: 12_000 });
  await f.cleanUp();
});

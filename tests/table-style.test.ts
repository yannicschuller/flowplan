// "Tabellenstil" (#1347, view.tableStyle): classic (unset) or minimal – the
// view schema, storage with the view, the API document and MCP, on tables
// only. Existing views stay classic.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, View } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-table-style-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database, pageData } = await import("../modules/api/api");
const { view: viewSchema } = await import("../modules/databases/database-schema");
const { openApiDocument } = await import("../modules/api/openapi");
const { setView } = await import("../modules/mcp/mcp-structure");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const base: View = { id: "v", name: "Table", type: "table", filters: [], sorts: [] };

test("the view schema takes classic or minimal and nothing else", () => {
  assert.equal(viewSchema.parse(base).tableStyle, undefined, "unset: classic");
  for (const tableStyle of ["classic", "minimal"] as const) assert.equal(viewSchema.parse({ ...base, tableStyle }).tableStyle, tableStyle);
  for (const tableStyle of ["Minimal", "plain", "", true, 1, null, {}])
    assert.equal(viewSchema.safeParse({ ...base, tableStyle }).success, false, String(tableStyle));
  const schema = z.object({ properties: z.object({ tableStyle: z.object({ enum: z.array(z.string()) }) }) });
  const view = schema.parse(openApiDocument().components.schemas.View);
  assert.deepEqual(view.properties.tableStyle.enum, ["classic", "minimal"]);
});

test("the style is stored per view, seen by everyone, classic by default; MCP sets it on tables only", async () => {
  const owner = await user("owner"),
    viewer = await user("viewer");
  const wid = await createWorkspace(owner.id, "Style");
  await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
  const space = (await bootstrap(owner, wid)).spaces[0].id;
  const pageId = z.object({ id: z.string() }).parse(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Orders", kind: "database" })).id;
  const before = await database(pageId);
  const table = before.views.find((v) => v.type === "table")!;
  assert.equal(table.tableStyle, undefined, "a new table is classic");
  const save = async (views: unknown[]) =>
    await command(owner, { action: "database.update", pageId, version: (await database(pageId)).version, fields: before.fields, views });
  await save(before.views.map((v) => (v.id === table.id ? { ...v, tableStyle: "minimal" } : v)));
  assert.equal((await database(pageId)).views.find((v) => v.id === table.id)?.tableStyle, "minimal");
  for (const v of (await database(pageId)).views.filter((v) => v.id !== table.id)) assert.equal(v.tableStyle, undefined, v.name);
  const seen = z.object({ database: z.object({ views: z.array(viewSchema) }) }).parse(await pageData(viewer, pageId));
  assert.equal(seen.database.views.find((v) => v.id === table.id)?.tableStyle, "minimal");
  // A wrong value is refused and changes nothing.
  await assert.rejects(async () => await save((await database(pageId)).views.map((v) => (v.id === table.id ? { ...v, tableStyle: "plain" } : v))));
  assert.equal((await database(pageId)).views.find((v) => v.id === table.id)?.tableStyle, "minimal");

  const answerSchema = z.object({ view: z.object({ settings: z.object({ tableStyle: z.string().optional() }).optional() }) });
  let answer = answerSchema.parse(await setView(owner, { databaseId: pageId, view: table.id, settings: { tableStyle: "classic" } }));
  assert.equal(answer.view.settings?.tableStyle, undefined, "classic is the default and left out");
  assert.equal((await database(pageId)).views.find((v) => v.id === table.id)?.tableStyle, undefined);
  answer = answerSchema.parse(await setView(owner, { databaseId: pageId, view: table.id, settings: { tableStyle: "minimal" } }));
  assert.equal(answer.view.settings?.tableStyle, "minimal");
  const other = (await database(pageId)).views.find((v) => v.type !== "table");
  if (other) await assert.rejects(setView(owner, { databaseId: pageId, view: other.id, settings: { tableStyle: "minimal" } }));
});

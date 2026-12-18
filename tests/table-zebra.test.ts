// Zebra rows ("Zeilen abwechselnd hinterlegen", view.zebra): the view
// schema, the API document and MCP take the switch, on tables only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, View } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-table-zebra-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database } = await import("../modules/api/api");
const { view: viewSchema } = await import("../modules/databases/database-schema");
const { openApiDocument } = await import("../modules/api/openapi");
const { setView } = await import("../modules/mcp/mcp-structure");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}

test("zebra rows: a boolean of the view, in the API document, set by MCP on tables only", async () => {
  const base: View = { id: "v", name: "Table", type: "table", filters: [], sorts: [] };
  assert.equal(viewSchema.parse({ ...base, zebra: true }).zebra, true);
  assert.equal(viewSchema.safeParse({ ...base, zebra: "ja" }).success, false);
  const doc = openApiDocument() as { components: { schemas: { View: { properties: Record<string, { type?: string }> } } } };
  assert.equal(doc.components.schemas.View.properties.zebra?.type, "boolean");

  const owner = await user("owner");
  const wid = await createWorkspace(owner.id, "Zebra");
  const space = (await bootstrap(owner, wid)).spaces[0].id;
  const pageId = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Orders", kind: "database" })) as { id: string }).id;
  const table = (await database(pageId)).views.find((v) => v.type === "table")!;
  let answer = (await setView(owner, { databaseId: pageId, view: table.id, settings: { zebra: true } })) as unknown as { view: { settings?: Record<string, unknown> } };
  assert.equal(answer.view.settings?.zebra, true);
  assert.equal((await database(pageId)).views.find((v) => v.id === table.id)?.zebra, true);
  answer = (await setView(owner, { databaseId: pageId, view: table.id, settings: { zebra: false } })) as unknown as { view: { settings?: Record<string, unknown> } };
  assert.equal(answer.view.settings?.zebra, undefined);
  assert.equal((await database(pageId)).views.find((v) => v.id === table.id)?.zebra, undefined);
  const other = (await database(pageId)).views.find((v) => v.type !== "table");
  if (other) await assert.rejects(setView(owner, { databaseId: pageId, view: other.id, settings: { zebra: true } }));
});

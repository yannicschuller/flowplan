// The sidebar's database view section (P4, modules/app-shell/ui/sidebar/
// database-view-section.tsx) reads a view's first records through the start
// page's database widget: only records the reader may see, filtered before
// the first N are taken, and only from the workspace asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-sidebar-view-"));
const { id, run } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { homeData } = await import("../modules/home/home-widgets");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("sv-owner");
const reader = await user("sv-reader");
const wid = await createWorkspace(owner.id, "Views");
const other = await createWorkspace(owner.id, "Other");
const space = (await bootstrap(owner, wid)).spaces[0].id;
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, reader.id, "viewer");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", other, reader.id, "viewer");
const act = async <Input extends { action: string }>(body: Input) => await command(owner, body);

const viewRowsAnswer = z.object({ total: z.number(), items: z.array(z.object({ id: z.string(), title: z.string(), url: z.string() })) });
const viewRows = async (who: Identity, workspaceId: string, pageId: string, viewId: string, max: number) => {
  const [widget] = (await homeData(who, { workspaceId, today: new Date().toISOString().slice(0, 10), zone: "UTC", widgets: [{ id: "sidebar-database-view", kind: "database", config: { pageId, viewId, max, properties: [] } }] })).widgets;
  return widget.ok ? viewRowsAnswer.parse(widget.data) : null;
};

test("P4: a database view section never shows a record the reader may not see, also among the first N", async () => {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Projects", databaseKind: "empty" })).id;
  const viewId = (await database(pageId)).views[0].id;
  // The private record comes first in the view.
  const secret = createdResult(await act({ action: "row.create", pageId, cells: { title: "Secret plan" } })).id;
  await act({ action: "row.access", pageId, rowId: secret, access: "private", grants: [] });
  const open = createdResult(await act({ action: "row.create", pageId, cells: { title: "Open plan" } })).id;
  createdResult(await act({ action: "row.create", pageId, cells: { title: "Third plan" } }));

  assert.deepEqual((await viewRows(owner, wid, pageId, viewId, 1))?.items.map((row) => row.id), [secret], "the private record is the view's first");
  const first = await viewRows(reader, wid, pageId, viewId, 1);
  assert.ok(first);
  assert.deepEqual(first.items.map((row) => row.id), [open], "the first readable record, not the private one");
  assert.equal(first.total, 2, "the private record is not counted");
  const all = await viewRows(reader, wid, pageId, viewId, 10);
  assert.ok(all);
  assert.ok(!all.items.some((row) => row.id === secret || row.title.includes("Secret")), "no title of the private record");
  assert.ok(all.items.every((row) => row.url.includes(pageId) && row.url.includes(row.id)), "each row links to its record");
  // The owner sees it.
  assert.ok((await viewRows(owner, wid, pageId, viewId, 10))?.items.some((row) => row.id === secret));
  // A view asked for in another workspace shows nothing.
  assert.equal(await viewRows(reader, other, pageId, viewId, 10), null);
});

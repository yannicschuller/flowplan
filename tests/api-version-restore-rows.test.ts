// Restoring a database version (snapshot.restore in modules/api/api.ts):
// who may restore records with their own rights, and who a restored record
// names as its author. Pinned before the statements moved to the query
// builder; runs on SQLite and, with DATABASE_URL, on PostgreSQL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-api-version-rows-"));
const { id, run, one, all } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { restrictedRows } = await import("../modules/api/api-indexes");
const { orm } = await import("../modules/platform/orm");
const { rowsTable } = await import("../modules/platform/db-schema/rows");
const { versionHtml } = await import("../modules/document-model/version-payload");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner");
const editor = await user("editor");
const wid = await createWorkspace(owner.id, "Restore rows");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, editor.id, "editor");
const boot = await bootstrap(owner, wid);
const act = async <Input extends { action: string }>(who: Identity, body: Input): Promise<any> => await command(who, body);

async function database(title: string) {
  return createdResult(await act(owner, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title })).id;
}

test("rows_restricted's predicate is a literal in the SQL, not a parameter", () => {
  const { sql, params } = orm.select({ id: rowsTable.id }).from(rowsTable).where(restrictedRows()).toSQL();
  assert.match(sql, /"rows"\."access" <> 'inherit'/);
  assert.deepEqual(params, []);
});

test("a version with a record of its own rights is restored by owners only", async () => {
  const pageId = await database("Restricted");
  const row = createdResult(await act(owner, { action: "row.create", pageId, cells: {} })).id;
  const version = createdResult(await act(owner, { action: "page.snapshot", pageId })).id;
  // A record with its own rights now (not in the version): an editor may not restore.
  await run("UPDATE rows SET access='private' WHERE id=?", row);
  await assert.rejects(async () => await act(editor, { action: "snapshot.restore", pageId, snapshotId: version }), /Nur Besitzer/);
  // Back to inherit: the editor may.
  await run("UPDATE rows SET access='inherit' WHERE id=?", row);
  await act(editor, { action: "snapshot.restore", pageId, snapshotId: version });
  assert.equal((await one<{ access: string }>("SELECT access FROM rows WHERE id=?", row))?.access, "inherit");
});

test("a restored record keeps its author while the account exists, otherwise names who restored it", async () => {
  const pageId = await database("Authors");
  const kept = createdResult(await act(owner, { action: "row.create", pageId, cells: {} })).id;
  const orphan = createdResult(await act(owner, { action: "row.create", pageId, cells: {} })).id;
  const version = createdResult(await act(owner, { action: "page.snapshot", pageId })).id;
  // The version names an account that no longer exists as the second record's author.
  const stored = (await one<{ html: string | null; html_gzip: Uint8Array | null }>("SELECT html,html_gzip FROM snapshots WHERE id=?", version))!;
  const data = JSON.parse(versionHtml(stored));
  data.rows = data.rows.map((r: { id: string }) => (r.id === orphan ? { ...r, created_by: id() } : r));
  await run("UPDATE snapshots SET html=?,html_gzip=NULL WHERE id=?", JSON.stringify(data), version);
  await act(editor, { action: "snapshot.restore", pageId, snapshotId: version });
  const authors = new Map(
    (await all<{ id: string; created_by: string | null; updated_by: string | null }>("SELECT id,created_by,updated_by FROM rows WHERE page_id=?", pageId)).map((r) => [r.id, r]),
  );
  assert.equal(authors.get(kept)?.created_by, owner.id);
  assert.equal(authors.get(orphan)?.created_by, editor.id);
  assert.equal(authors.get(kept)?.updated_by, editor.id);
});

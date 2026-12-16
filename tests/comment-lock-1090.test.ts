// "Kommentare nach dem Absenden nicht mehr änderbar" (#1090,
// modules/databases/comment-lock.ts): a database setting, off by default, switched by
// whoever may change the database's settings. While on, nobody edits or
// deletes a record comment – in the app, through the public API or a
// queued edit sent later; MCP has no tool that changes comments. Reactions,
// resolving and new comments stay. Workspace owners may remove one: text,
// files and reactions go, a marker with their name stays, the audit log
// names comment, record and author. Earlier edits stay as they were.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { mcpResult, toolList } from "./helpers/mcp-response";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-comment-lock-"));
const { one, all, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, pageData } = await import("../modules/api/api");
const { HttpError } = await import("../modules/platform/http-error");
const { identityFromApiToken } = await import("../modules/auth/api-tokens");
const { handleMcpMessage } = await import("../modules/mcp/mcp");
const { storeUpload } = await import("../modules/files/page-upload");
const { settingsSchema } = await import("../modules/database-model/database-settings-schema");
const { commandOverlay } = await import("../modules/app-shell/optimistic-commands");
const { englishMessage } = await import("../modules/i18n/i18n-errors");
const { openApiDocument } = await import("../modules/api/openapi");
const { COMMENT_LOCKED, COMMENT_REMOVED, COMMENT_REMOVE_OWNERS, COMMENT_REMOVE_UNLOCKED, commentsLockedBy } = await import("../modules/databases/comment-lock");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
}
const failure = async <Result>(fn: () => Promise<Result>) => {
  try {
    await fn();
    return { status: 200, message: "" };
  } catch (error) {
    if (error instanceof HttpError) return { status: error.status, message: error.message };
    throw error;
  }
};
const owner = await user("Olga Owner"),
  editor = await user("Erik Editor"),
  reader = await user("Rita Reader");
const wid = await createWorkspace(owner.id, "Tickets");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, reader.id, "viewer");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const create = async <Input extends { action: string }>(as: Identity, input: Input) => createdResult(await command(as, input)).id;
const db = await create(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Tickets", kind: "database" });
const other = await create(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Notes", kind: "database" });
const row = await create(owner, { action: "row.create", pageId: db, cells: { title: "Printer broken" } });
const otherRow = await create(owner, { action: "row.create", pageId: other, cells: { title: "Free" } });
const comment = async (as: Identity, body: string, pageId = db, rowId: string | null = row) =>
  await create(as, { action: "comment.create", pageId, ...(!!rowId && { rowId }), body });
const shown = async (as: Identity, cid: string, pageId = db) => z.array(z.looseObject({ id: z.string(), locked: z.boolean().optional(), removable: z.boolean().optional(), removed: z.object({ by: z.string() }).nullish(), content: z.unknown().optional(), reactions: z.array(z.looseObject({ emoji: z.string() })).optional(), body: z.string() })).parse((await pageData(as, pageId)).comments).find((c) => c.id === cid)!;
const stored = async (cid: string) =>
  await one<{ body: string; rich_body: string | null; version: number; edited_at: string | null; removed_by: string | null; removed_at: string | null }>(
    "SELECT body,rich_body,version,edited_at,removed_by,removed_at FROM comments WHERE id=?",
    cid,
  );
const settings = async () => (await one<{ settings: string }>("SELECT settings FROM databases WHERE page_id=?", db))!.settings;
const lock = async (as: Identity, on: boolean) => await command(as, { action: "database.settings", pageId: db, settings: { lockComments: on ? true : null } });

test("the setting: off by default, a boolean, stored only while on; only who may change the database's settings switches it", async () => {
  assert.equal(commentsLockedBy(undefined), false);
  assert.equal(commentsLockedBy({}), false);
  assert.equal(commentsLockedBy({ lockComments: true }), true);
  assert.throws(() => settingsSchema.parse({ lockComments: "yes" }));
  assert.equal(JSON.parse(await settings()).lockComments, undefined);
  // A reader may comment but not change the database's settings.
  assert.equal((await failure(() => lock(reader, true))).status, 403);
  assert.equal(JSON.parse(await settings()).lockComments, undefined);
  assert.equal(z.looseObject({ lockComments: z.boolean().optional() }).parse(await lock(editor, true)).lockComments, true);
  assert.equal(JSON.parse(await settings()).lockComments, true);
  // false is the same as off: not stored.
  await command(editor, { action: "database.settings", pageId: db, settings: { lockComments: false } });
  assert.equal("lockComments" in JSON.parse(await settings()), false);
  assert.match(JSON.stringify(openApiDocument()), /lockComments/);
  assert.match(JSON.stringify(openApiDocument()), /comment\.remove/);
});

test("on: authors can neither edit nor delete a record comment (app and API); new comments, reactions and resolving stay; earlier edits stay", async () => {
  const cid = await comment(editor, "First version");
  await command(editor, { action: "comment.edit", pageId: db, commentId: cid, version: 1, body: "Corrected before" });
  const before = (await stored(cid))!;
  assert.equal(before.version, 2);
  assert.ok(before.edited_at);
  await lock(owner, true);
  // Switching it on changes nothing of what was there.
  assert.deepEqual(await stored(cid), before);
  for (const action of ["comment.edit", "comment.delete"]) {
    const refused = await failure(() => command(editor, { action, pageId: db, commentId: cid, version: 2, body: "Changed again" }));
    assert.deepEqual(refused, { status: 403, message: COMMENT_LOCKED });
  }
  // The public API (a token's identity) is refused the same way.
  const { token } = z.looseObject({ token: z.string() }).parse(await command(editor, { action: "token.create", name: "Script", scope: "write" }));
  const api = (await identityFromApiToken(`Bearer ${token}`))!;
  for (const action of ["comment.edit", "comment.delete"])
    assert.deepEqual(await failure(() => command(api, { action, pageId: db, commentId: cid, version: 2, body: "Via API" })), { status: 403, message: COMMENT_LOCKED });
  assert.deepEqual(await stored(cid), before);
  // Shown locked, with the earlier edit's mark; no "removable" for an editor.
  const seen = await shown(editor, cid);
  assert.equal(seen.locked, true);
  assert.equal(seen.removable, undefined);
  assert.ok(seen.edited_at);
  // A correction is a new comment; reactions and resolving still work.
  const fix = await comment(editor, "Correction: it was the scanner");
  assert.ok(fix);
  await command(reader, { action: "comment.react", pageId: db, commentId: cid, emoji: "👍", active: true });
  assert.equal((await shown(reader, cid)).reactions?.[0]?.emoji, "👍");
  await command(editor, { action: "comment.resolve", pageId: db, commentId: cid, resolved: true });
  assert.equal((await shown(editor, cid)).resolved, 1);
  // The refusal reads in English as well (a queued edit sent after the switch).
  assert.equal(englishMessage(COMMENT_LOCKED), "This comment can't be changed after sending. For a correction, write a new comment.");
  // Comments on the database page itself and in other databases are not records' comments here.
  const pageNote = await comment(editor, "About the database", db, null);
  await command(editor, { action: "comment.edit", pageId: db, commentId: pageNote, version: 1, body: "About the database (edited)" });
  assert.equal((await shown(editor, pageNote)).locked, undefined);
  const elsewhere = await comment(editor, "Elsewhere", other, otherRow);
  await command(editor, { action: "comment.delete", pageId: other, commentId: elsewhere, version: 1 });
  // Switching it on stamped the comments there were; new ones are stamped as written.
  assert.ok((await one<{ locked_at: string | null }>("SELECT locked_at FROM comments WHERE id=?", cid))!.locked_at);
  assert.ok((await one<{ locked_at: string | null }>("SELECT locked_at FROM comments WHERE id=?", fix))!.locked_at);
  assert.equal((await one<{ locked_at: string | null }>("SELECT locked_at FROM comments WHERE id=?", pageNote))!.locked_at, null);
  // Off again: what was sent under the setting stays locked (tamper-proof);
  // a comment written afterwards can be changed.
  await lock(owner, false);
  for (const action of ["comment.edit", "comment.delete"])
    assert.deepEqual(await failure(() => command(editor, { action, pageId: db, commentId: cid, version: 2, body: "Edited when off" })), { status: 403, message: COMMENT_LOCKED });
  assert.equal((await shown(editor, cid)).locked, true);
  const later = await comment(editor, "Written when off");
  await command(editor, { action: "comment.edit", pageId: db, commentId: later, version: 1, body: "Written when off (edited)" });
  assert.equal((await shown(editor, later)).locked, undefined);
});

test("locked comments stay locked when the record moves to an unlocked database, becomes a page or goes through the trash", async () => {
  await lock(owner, true);
  const mover = await create(owner, { action: "row.create", pageId: db, cells: { title: "Moves away" } });
  const moved = await comment(editor, "Logged before the move", db, mover);
  await lock(owner, false);
  // Into a database without the setting.
  await command(editor, { action: "rows.transfer", pageId: db, rowIds: [mover], targetPageId: other, mode: "move" });
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM comments WHERE id=?", moved))!.page_id, other);
  for (const action of ["comment.edit", "comment.delete"])
    assert.deepEqual(await failure(() => command(editor, { action, pageId: other, commentId: moved, version: 1, body: "Changed elsewhere" })), { status: 403, message: COMMENT_LOCKED });
  assert.equal((await shown(editor, moved, other)).locked, true);
  // Back again: still the same.
  await command(editor, { action: "rows.transfer", pageId: other, rowIds: [mover], targetPageId: db, mode: "move" });
  assert.deepEqual(await failure(() => command(editor, { action: "comment.edit", pageId: db, commentId: moved, version: 1, body: "Back" })), { status: 403, message: COMMENT_LOCKED });
  // Through the trash and back.
  await command(editor, { action: "row.delete", pageId: db, rowId: mover });
  assert.equal(await one("SELECT 1 FROM comments WHERE id=?", moved), undefined);
  await command(owner, { action: "row.trash.restore", trashId: mover });
  assert.ok((await one<{ locked_at: string | null }>("SELECT locked_at FROM comments WHERE id=?", moved))!.locked_at);
  assert.deepEqual(await failure(() => command(editor, { action: "comment.edit", pageId: db, commentId: moved, version: 1, body: "Restored" })), { status: 403, message: COMMENT_LOCKED });
  // A record that becomes a page: its comments become page comments, still locked.
  const convert = await create(owner, { action: "row.create", pageId: db, cells: { title: "Becomes a page" } });
  await lock(owner, true);
  const kept = await comment(editor, "Logged before the conversion", db, convert);
  await lock(owner, false);
  const pageId = String(createdResult(await command(owner, { action: "record.toPage", pageId: db, rowId: convert, spaceId: space, parentId: null, keepProperties: true })).id);
  assert.deepEqual(await one<{ page_id: string; row_id: string | null }>("SELECT page_id,row_id FROM comments WHERE id=?", kept), { page_id: pageId, row_id: null });
  for (const action of ["comment.edit", "comment.delete"])
    assert.deepEqual(await failure(() => command(editor, { action, pageId, commentId: kept, version: 1, body: "On the page" })), { status: 403, message: COMMENT_LOCKED });
  const onPage = await shown(owner, kept, pageId);
  assert.equal(onPage.locked, true);
  // The owner may still remove it there.
  assert.equal(onPage.removable, true);
  await command(owner, { action: "comment.remove", pageId, commentId: kept });
  assert.equal((await shown(editor, kept, pageId)).removed?.by, "Olga Owner");
});

test("MCP has no tool that edits or deletes comments", async () => {
  const listed = { result: mcpResult(await handleMcpMessage({ ...owner, apiScope: "write" } satisfies Identity, { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }), 1, toolList) };
  const names = listed.result.tools.map((t) => t.name);
  assert.ok(names.length > 10);
  assert.deepEqual(names.filter((n) => /comment/i.test(n)), []);
});

test("workspace owners remove a locked comment: text, files and reactions go, a marker and an audit entry stay", async () => {
  await lock(owner, true);
  const fid = id();
  await storeUpload(editor, (await one<Page>("SELECT * FROM pages WHERE id=?", db))!, { id: fid, name: "id.pdf", mime: "application/pdf", content: Buffer.alloc(100, 7) });
  const cid = await create(editor, {
    action: "comment.create",
    pageId: db,
    rowId: row,
    body: "",
    content: { type: "doc", attrs: { attachments: [{ src: `/api/files/${fid}` }] }, content: [{ type: "paragraph", content: [{ type: "text", text: "Personal data of a customer" }] }] },
  });
  await command(reader, { action: "comment.react", pageId: db, commentId: cid, emoji: "👀", active: true });
  // Owners see it removable, others not.
  assert.equal((await shown(owner, cid)).removable, true);
  assert.equal((await shown(editor, cid)).removable, undefined);
  // Not the author, not an editor, not a reader.
  for (const as of [editor, reader])
    assert.deepEqual(await failure(() => command(as, { action: "comment.remove", pageId: db, commentId: cid })), { status: 403, message: COMMENT_REMOVE_OWNERS });
  await command(owner, { action: "comment.remove", pageId: db, commentId: cid });
  const after = (await stored(cid))!;
  assert.equal(after.body, "");
  assert.equal(after.rich_body, null);
  assert.equal(after.removed_by, "Olga Owner");
  assert.ok(after.removed_at);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM comment_reactions WHERE comment_id=?", cid))!.n), 0);
  assert.ok((await one<{ deleted_at: string | null }>("SELECT deleted_at FROM files WHERE id=?", fid))!.deleted_at);
  const marker = await shown(reader, cid);
  assert.deepEqual({ body: marker.body, content: marker.content, reactions: marker.reactions, by: marker.removed?.by }, { body: "", content: null, reactions: [], by: "Olga Owner" });
  assert.equal(marker.removable, undefined);
  // Logged once, naming comment, record and author – not the text.
  const logged = await all<{ actor_id: string; resource_id: string; detail: string }>("SELECT actor_id,resource_id,detail FROM audit WHERE action='comment.remove' AND detail LIKE ?", `comment=${cid} %`);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].actor_id, owner.id);
  assert.equal(logged[0].resource_id, db);
  assert.equal(logged[0].detail, `comment=${cid} row=${row} author=${editor.id}`);
  assert.doesNotMatch(logged[0].detail, /Personal/);
  // Again: nothing changes, nothing more logged.
  await command(owner, { action: "comment.remove", pageId: db, commentId: cid });
  assert.equal((await all("SELECT 1 FROM audit WHERE action='comment.remove' AND detail LIKE ?", `comment=${cid} %`)).length, 1);
  // The marker can't be edited, deleted or reacted to – also once the switch is off.
  await lock(owner, false);
  for (const input of [
    { action: "comment.edit", pageId: db, commentId: cid, version: after.version, body: "Back" },
    { action: "comment.delete", pageId: db, commentId: cid, version: after.version },
    { action: "comment.react", pageId: db, commentId: cid, emoji: "👍", active: true },
  ])
    assert.deepEqual(await failure(() => command(editor, input)), { status: 409, message: COMMENT_REMOVED });
  // Without the setting there is nothing to remove: authors delete their own.
  const free = await comment(editor, "Free to delete");
  assert.deepEqual(await failure(() => command(owner, { action: "comment.remove", pageId: db, commentId: free })), { status: 400, message: COMMENT_REMOVE_UNLOCKED });
  for (const text of [COMMENT_REMOVED, COMMENT_REMOVE_OWNERS, COMMENT_REMOVE_UNLOCKED]) assert.notEqual(englishMessage(text), text);
});

test("the removal shows at once in the app (optimistic), as the marker", async () => {
  const page = (await pageData(owner, db)).page;
  const data = { page, comments: [{ id: "c1", page_id: db, row_id: row, author_id: editor.id, name: "Erik", body: "x", resolved: 0, created_at: "", reactions: [{ emoji: "👍", count: 1, mine: false, names: ["Rita"] }], locked: true, removable: true }] };
  const next = commandOverlay({ action: "comment.remove", pageId: db, commentId: "c1" }, { userId: owner.id, userName: "Olga Owner" })!.page!(data);
  const c = next.comments![0];
  assert.equal(c.removed?.by, "Olga Owner");
  assert.equal(c.body, "");
  assert.deepEqual(c.reactions, []);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-account-deletion-"));
const { id, run, one, all, transaction } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { deleteAccount } = await import("../modules/auth/account-deletion");
const { userReferenceColumns } = await import("../modules/auth/account-merge");

async function person(name: string, admin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: admin, disabled: 0, created_at: "" };
}
const admin = await person("admin", true);
const wid = await createWorkspace(admin.id, "W");
const space = (await bootstrap(admin, wid)).spaces[0].id;
const table = String(createdResult(await command(admin, { action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "T" })).id);
const row = String(createdResult(await command(admin, { action: "row.create", pageId: table, cells: {} })).id);

// Personal data of `user` in tables a real deletion empties by cascade or
// that have no foreign key at all.
async function personalData(user: Identity) {
  const at = Date.now();
  await run("INSERT INTO members VALUES(?,?,?)", wid, user.id, "editor");
  await run("INSERT INTO row_grants(row_id,user_id,group_id,role) VALUES(?,?,'','editor')", row, user.id);
  await run(`INSERT INTO time_entries(id,page_id,row_id,field_id,user_id,start,"end") VALUES(?,?,?,?,?,?,?)`, id(), table, row, "f", user.id, at - 60_000, at);
  await run("INSERT INTO time_entries(id,page_id,row_id,field_id,user_id,start) VALUES(?,?,?,?,?,?)", id(), table, row, "f", user.id, at - 1000);
  await run("INSERT INTO whiteboard_presence(page_id,user_id,name,x,y,seen) VALUES(?,?,?,?,?,?)", table, user.id, user.name, 0, 0, at);
  const connection = id();
  await run("INSERT INTO calendar_connections(id,user_id,provider,refresh_token,created_at) VALUES(?,?,?,?,?)", connection, user.id, "google", "dummy-refresh-token", at);
  await run("INSERT INTO calendar_sync_mappings(id,connection_id,user_id,page_id,view_id,calendar_id,created_at) VALUES(?,?,?,?,?,?,?)", id(), connection, user.id, table, "v", "cal", at);
  await run("INSERT INTO calendar_oauth_flows(id,user_id,provider,state,verifier,nonce,expires) VALUES(?,?,?,?,?,?,?)", id(), user.id, "google", "s", "v", "n", at + 60_000);
  await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, user.id);
  await run("INSERT INTO e2ee_identities(user_id,public_key,wrapped_private,recovery_wrapped,created_at,updated_at) VALUES(?,?,?,?,?,?)", user.id, "pk", "wp", "rw", at, at);
  await run("INSERT INTO e2ee_space_keys(space_id,user_id,key_version,sealed,sealed_by,created_at) VALUES(?,?,?,?,?,?)", space, user.id, 1, "sealed", admin.id, at);
  await run("INSERT INTO app_devices(user_id,device_id,secret_hash,created_at,last_used_at) VALUES(?,?,?,?,?)", user.id, "d", Buffer.from("x"), at, at);
  await run("INSERT INTO weekly_digests(user_id,enabled,updated_at) VALUES(?,1,?)", user.id, at);
  await run("INSERT INTO sidebar_state(user_id,workspace_id,keys,updated_at) VALUES(?,?,'[]',?)", user.id, wid, at);
  await run("INSERT INTO form_drafts(page_id,user_id,cells,updated_at) VALUES(?,?,'{}',?)", table, user.id, at);
  await run("INSERT INTO capture_targets(user_id,workspace_id,page_id) VALUES(?,?,?)", user.id, wid, table);
}
// Rows that stay with a deleted account: what the person contributed to
// shared content (tracked time, authorship), not personal data.
const KEPT = new Set(["time_entries", "page_edits", "document_authors"]);
async function leftovers(userId: string) {
  const found: string[] = [];
  for (const { table: name, column } of await userReferenceColumns())
    if (column === "user_id" && !KEPT.has(name) && (await one(`SELECT 1 FROM ${name} WHERE user_id=?`, userId))) found.push(name);
  return found;
}

test("an account kept as a shell for what it wrote loses all personal data", async () => {
  const ben = await person("ben");
  await personalData(ben);
  // Ben wrote a page in the shared workspace: the account stays as a shell.
  await run("INSERT INTO pages(id,workspace_id,space_id,title,kind,created_by) VALUES(?,?,?,?,?,?)", id(), wid, space, "Von Ben", "document", ben.id);
  await run("UPDATE users SET disabled=1 WHERE id=?", ben.id);
  await transaction(async () => await deleteAccount(admin, ben.id));
  assert.equal((await one<{ subject: string }>("SELECT subject FROM users WHERE id=?", ben.id))?.subject, `deleted:${ben.id}`);
  assert.deepEqual(await leftovers(ben.id), []);
  // No calendar sync for the account any more, and no running timer.
  assert.deepEqual(await all("SELECT id FROM calendar_sync_mappings WHERE user_id=?", ben.id), []);
  const times = await all<{ end: number | null }>(`SELECT "end" FROM time_entries WHERE user_id=?`, ben.id);
  assert.equal(times.length, 2, "tracked time stays with the record");
  assert.ok(times.every((t) => t.end !== null));
});

test("a share link someone created does not keep their account as a shell", async () => {
  const cleo = await person("cleo");
  await personalData(cleo);
  await run("INSERT INTO share_links(token,root_id,name,role,created_by) VALUES(?,?,?,?,?)", "dummy-share-token", table, "Link", "viewer", cleo.id);
  await run("UPDATE users SET disabled=1 WHERE id=?", cleo.id);
  await transaction(async () => await deleteAccount(admin, cleo.id));
  assert.equal(await one("SELECT 1 FROM users WHERE id=?", cleo.id), undefined, "deleted, not a shell");
  assert.deepEqual(await leftovers(cleo.id), []);
  // The link keeps working for the people who have it.
  assert.equal((await one<{ created_by: string | null }>("SELECT created_by FROM share_links WHERE token=?", "dummy-share-token"))?.created_by, null);
});

// Exactly the rows of the deleted account: another person's rows in the
// same tables stay, ownership passes to the next active member.
test("deleting an account removes or clears only that account's rows", async () => {
  const dan = await person(`dan${id().slice(0, 6)}`),
    eve = await person(`eve${id().slice(0, 6)}`);
  const at = Date.now();
  const theirs = await createWorkspace(dan.id, "Dans");
  await run("INSERT INTO members VALUES(?,?,?)", theirs, eve.id, "editor");
  const call = id(),
    channel = id();
  await run("INSERT INTO call_history(call_id,workspace_id,context_kind,context_id,started_at) VALUES(?,?,?,?,?)", call, wid, "page", table, at);
  await run("INSERT INTO chat_channels(id,workspace_id,kind,name,created_at) VALUES(?,?,?,?,?)", channel, wid, "channel", "c", at);
  const rows: Record<string, Record<string, string>> = {};
  for (const [n, who] of [[0, dan], [1, eve]] as const) {
    const k = (s: string) => `${s}-${who.id}`;
    await run("INSERT INTO members VALUES(?,?,?)", wid, who.id, "editor");
    await run("INSERT INTO call_attendance(id,call_id,person_id,name,joined_at) VALUES(?,?,?,?,?)", k("ca"), call, who.id, who.name, at);
    await run("INSERT INTO collections(id,workspace_id,owner_id,name,query,created_at,updated_at) VALUES(?,?,?,?,?,?,?)", k("co"), wid, who.id, "c", "{}", at, at);
    await run("INSERT INTO grants(resource_id,user_id,group_id,role) VALUES(?,?,'','viewer')", k("gr"), who.id);
    await run("INSERT INTO access_requests(id,workspace_id,page_id,email,requested_by,created_at,expires_at) VALUES(?,?,?,?,?,?,?)", k("ar"), wid, table, who.email, who.id, at, at + 1);
    await run("INSERT INTO emergency_contacts(id,holder_id,contact_id,wait_days,status,created_at) VALUES(?,?,?,7,'invited',?)", k("ec"), who.id, admin.id, at);
    await run("INSERT INTO deadman_switches(id,user_id,workspace_id,period_days,checkin_at,created_at,updated_at) VALUES(?,?,?,90,?,?,?)", k("dm"), who.id, wid, at, at, at);
    await run("INSERT INTO workspace_activity(user_id,workspace_id,at) VALUES(?,?,?)", who.id, wid, at);
    await run("INSERT INTO spaces(id,workspace_id,name,owner_id) VALUES(?,?,?,?)", k("sp"), wid, "s", who.id);
    await run("INSERT INTO row_status_log(id,page_id,row_id,done,at,user_id) VALUES(?,?,?,1,?,?)", k("rs"), table, row, at, who.id);
    await run("INSERT INTO record_shares(token,page_id,row_id,kind,role,created_by,created_at) VALUES(?,?,?,'link','viewer',?,?)", k("rc"), table, row, who.id, at);
    await run("INSERT INTO invite_links(id,workspace_id,token_hash,role,expires_at,created_by,created_at) VALUES(?,?,?,'viewer',?,?,?)", k("il"), wid, k("il"), at + 1, who.id, at);
    await run("INSERT INTO chat_messages(id,channel_id,seq,text,created_at,pinned_by) VALUES(?,?,?,?,?,?)", k("cm"), channel, n + 1, "x", at, who.id);
    rows[who.id] = { space: k("sp") };
  }
  const state = async (who: Identity) => ({
    callAttendance: (await all("SELECT 1 FROM call_attendance WHERE person_id=?", who.id)).length,
    collections: (await all("SELECT 1 FROM collections WHERE owner_id=?", who.id)).length,
    grants: (await all("SELECT 1 FROM grants WHERE user_id=?", who.id)).length,
    accessRequests: (await all("SELECT 1 FROM access_requests WHERE requested_by=?", who.id)).length,
    emergency: (await all("SELECT 1 FROM emergency_contacts WHERE holder_id=? OR contact_id=?", who.id, who.id)).length,
    deadman: (await all("SELECT 1 FROM deadman_switches WHERE user_id=?", who.id)).length,
    activity: (await all("SELECT 1 FROM workspace_activity WHERE user_id=?", who.id)).length,
    members: (await all("SELECT 1 FROM members WHERE user_id=?", who.id)).length,
    spaceOwner: (await one<{ owner_id: string | null }>("SELECT owner_id FROM spaces WHERE id=?", rows[who.id].space))?.owner_id ?? null,
    statusLog: (await all("SELECT 1 FROM row_status_log WHERE user_id=?", who.id)).length,
    recordShares: (await all("SELECT 1 FROM record_shares WHERE created_by=?", who.id)).length,
    inviteLinks: (await all("SELECT 1 FROM invite_links WHERE created_by=?", who.id)).length,
    pinned: (await all("SELECT 1 FROM chat_messages WHERE pinned_by=?", who.id)).length,
  });
  const eveBefore = await state(eve);
  await run("UPDATE users SET disabled=1 WHERE id=?", dan.id);
  await transaction(async () => await deleteAccount(admin, dan.id));
  assert.deepEqual(await state(eve), eveBefore);
  assert.equal(eveBefore.members, 2);
  assert.deepEqual(await state(dan), {
    callAttendance: 0,
    collections: 0,
    grants: 0,
    accessRequests: 0,
    emergency: 0,
    deadman: 0,
    activity: 0,
    members: 0,
    spaceOwner: null,
    statusLog: 0,
    recordShares: 0,
    inviteLinks: 0,
    pinned: 0,
  });
  // Dan's workspace passes to Eve; the call and chat rows themselves stay.
  assert.equal((await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", theirs, eve.id))?.role, "owner");
  assert.ok(await one("SELECT 1 FROM spaces WHERE id=?", rows[dan.id].space));
  assert.equal((await all("SELECT 1 FROM record_shares WHERE token IN (?,?)", `rc-${dan.id}`, `rc-${eve.id}`)).length, 2);
  assert.equal((await all("SELECT 1 FROM chat_messages WHERE channel_id=?", channel)).length, 2);
});

// Merging accounts with end-to-end encrypted spaces (modules/auth/account-merge.ts
// refuseLastKeyHolder): a space key is sealed for one account, so the
// source's keys go with it. While the source alone holds a space's current
// key the merge is refused – with or without a key pair of the target –
// since nobody could open that space again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-merge-e2ee-"));
const { one, all, run } = await import("../modules/platform/db");
const auth = await import("../modules/auth/local-auth");
const { adminGroup } = await import("../modules/auth/auth");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command } = await import("../modules/api/api");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
await saveInstanceSettings({ allowSignup: true });

let n = 0;
const account = async (name = `e2ee${++n}`) =>
  (await auth.register({ name, email: `${name}@example.test`, password: `${name}-passwort-123` }, "de")).user;
const asAdmin = (u: { id: string; name: string; email: string }): Identity => ({ ...u, groups: [adminGroup()], isAdmin: true, disabled: 0, created_at: "" });
const at = Date.now();
const identity = async (userId: string, key: string) =>
  await run("INSERT INTO e2ee_identities(user_id,public_key,wrapped_private,recovery_wrapped,created_at,updated_at) VALUES(?,?,?,?,?,?)", userId, key, "wp", "rw", at, at);
const seal = async (space: string, userId: string, version: number, sealed: string) =>
  await run("INSERT INTO e2ee_space_keys(space_id,user_id,key_version,sealed,sealed_by,created_at) VALUES(?,?,?,?,?,?)", space, userId, version, sealed, userId, at);
// An encrypted space at key version 2 of a workspace both accounts are in.
async function encryptedSpace(owner: string, member: string) {
  const ws = await createWorkspace(owner, `Verschlüsselt ${++n}`);
  await run("INSERT INTO members VALUES(?,?,?)", ws, member, "editor");
  const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? LIMIT 1", ws))!.id;
  await run("UPDATE spaces SET encrypted=1,key_version=2 WHERE id=?", space);
  return space;
}
const keysOf = async (space: string) =>
  (await all<{ user_id: string; key_version: number; sealed: string }>("SELECT user_id,key_version,sealed FROM e2ee_space_keys WHERE space_id=? ORDER BY user_id,key_version", space)).map((k) => ({
    user_id: k.user_id,
    key_version: Number(k.key_version),
    sealed: k.sealed,
  }));

for (const targetHasKeys of [false, true])
  test(`refused while only the source holds a space's current key, merged once another holds it (target key pair: ${targetHasKeys})`, async () => {
    const boss = await account(),
      source = await account(),
      target = await account(),
      other = await account();
    const space = await encryptedSpace(source.id, target.id);
    await identity(source.id, "pk-src");
    if (targetHasKeys) await identity(target.id, "pk-tgt");
    await seal(space, source.id, 1, "v1-src");
    await seal(space, source.id, 2, "v2-src");
    const merge = () => command(asAdmin(boss), { action: "admin.mergeUsers", sourceId: source.id, targetId: target.id });
    await assert.rejects(merge(), (e: { status?: number }) => e.status === 409);
    // Nothing changed.
    assert.ok(await one("SELECT 1 FROM users WHERE id=?", source.id));
    assert.deepEqual((await keysOf(space)).map((k) => k.sealed), ["v1-src", "v2-src"]);
    // A key of an older version alone does not count: the current one is needed.
    await run("INSERT INTO members VALUES((SELECT workspace_id FROM spaces WHERE id=?),?,?)", space, other.id, "editor");
    await identity(other.id, "pk-other");
    await seal(space, other.id, 1, "v1-other");
    await assert.rejects(merge(), (e: { status?: number }) => e.status === 409);
    await seal(space, other.id, 2, "v2-other");
    await merge();
    assert.equal(await one("SELECT 1 FROM users WHERE id=?", source.id), undefined);
    assert.equal((await one<{ public_key: string }>("SELECT public_key FROM e2ee_identities WHERE user_id=?", target.id))?.public_key, targetHasKeys ? "pk-tgt" : "pk-src");
    // The source's sealed keys open for nobody else: gone; the space needs a new key.
    assert.deepEqual((await keysOf(space)).map((k) => k.user_id), [other.id, other.id]);
    assert.equal(Number((await one<{ rotate_pending: number }>("SELECT rotate_pending FROM spaces WHERE id=?", space))?.rotate_pending), 1);
  });

test("removing the only holder of a space's current key is refused; with another holder it goes", async () => {
  const owner = await account(),
    member = await account();
  const space = await encryptedSpace(owner.id, member.id);
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,'',?,'space',(SELECT workspace_id FROM spaces WHERE id=?))", space, member.id, "editor", space);
  await identity(member.id, "pk-member");
  await seal(space, member.id, 2, "v2-member");
  const owned: Identity = { ...owner, groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const remove = () => command(owned, { action: "e2ee.member.remove", spaceId: space, userId: member.id });
  await assert.rejects(remove(), (e: { status?: number }) => e.status === 409);
  assert.deepEqual((await keysOf(space)).map((k) => k.sealed), ["v2-member"]);
  await identity(owner.id, "pk-owner");
  await seal(space, owner.id, 2, "v2-owner");
  await remove();
  assert.deepEqual((await keysOf(space)).map((k) => k.user_id), [owner.id]);
});

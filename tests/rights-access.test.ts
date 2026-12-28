import { test } from "node:test";
import assert from "node:assert/strict";
import { access } from "./rights/access";
import { runArea, undone } from "./rights/matrix";
import { as, editor, outsider, owner, workspace } from "./rights/world";
import { withSettings } from "./rights/access-common";
const { all, one } = await import("../modules/platform/db");

await runArea(access);

// These answer "ok" for something of somebody else's, like for something
// that is gone: what counts is that it stays.
test("revoking and removing reach only one's own", async () => {
  await undone(async () => {
    await withSettings({ webdav: true });
    await as(owner, { action: "token.create", name: "Token", scope: "read" });
    await as(owner, { action: "webdav.create", name: "Drive", scope: "read", spaces: null });
    await as(owner, { action: "deadman.save", workspaceId: workspace, enabled: false, note: "A note" });
    const idOf = async (table: string) => (await one<{ id: string }>(`SELECT id FROM ${table} WHERE user_id=?`, owner.id))!.id;
    const kept = async () => JSON.stringify([await all("SELECT * FROM api_tokens"), await all("SELECT * FROM webdav_passwords"), await all("SELECT * FROM deadman_switches")]);
    const before = await kept();
    for (const who of [editor, outsider]) {
      await as(who, { action: "token.revoke", id: await idOf("api_tokens") });
      await as(who, { action: "webdav.revoke", id: await idOf("webdav_passwords") });
      await as(who, { action: "deadman.remove", workspaceId: workspace });
      await as(who, { action: "deadman.checkin", workspaceId: workspace });
    }
    assert.equal(await kept(), before);
    await as(owner, { action: "token.revoke", id: await idOf("api_tokens") });
    await as(owner, { action: "webdav.revoke", id: await idOf("webdav_passwords") });
    await as(owner, { action: "deadman.remove", workspaceId: workspace });
    assert.equal(await kept(), "[[],[],[]]");
  });
});

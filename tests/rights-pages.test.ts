import { test } from "node:test";
import assert from "node:assert/strict";
import { pages } from "./rights/pages";
import { attempt, runArea, undone } from "./rights/matrix";
import { as, editor, hidden, open, outsider, owner, viewer, workspace } from "./rights/world";
const { all, one } = await import("../lib/db");

runArea(pages);

// Actions that name no content, but go through all of the workspace's.
const there = async (sql: string, ...ids: string[]) => (await Promise.all(ids.map(async (i) => !!(await one(sql, i))))).filter(Boolean).length;

test("emptying the trash leaves what the person may not see", async () => {
  const kept = async (c: Record<string, string>) =>
    (await there("SELECT 1 FROM pages WHERE id=?", c.pTrashed)) + (await there("SELECT 1 FROM templates WHERE id=?", c.pOldTemplate));
  for (const scope of ["workspace", "templates"])
    await undone(async () => {
      await as(editor, { action: "trash.empty", workspaceId: workspace, scope });
      assert.equal(await kept(hidden), 2, scope);
      // Somebody else's template stays too.
      assert.equal(await there("SELECT 1 FROM templates WHERE id=?", open.pOldTemplate), 1);
      if (scope === "workspace") assert.equal(await there("SELECT 1 FROM pages WHERE id=?", open.pTrashed), 0);
    });
  await undone(async () => {
    await as(owner, { action: "trash.empty", workspaceId: workspace, scope: "templates" });
    assert.equal(await there("SELECT 1 FROM templates WHERE id=?", open.pOldTemplate, hidden.pOldTemplate), 0);
  });
});

test("clearing unused files leaves those the person may not see", async () => {
  await undone(async () => {
    await as(editor, { action: "files.deleteUnused", workspaceId: workspace });
    const kept = "SELECT 1 FROM files WHERE id=? AND deleted_at IS NULL";
    assert.equal(await there(kept, hidden.file, hidden.pInFolder, hidden.pSame, hidden.pImage), 4);
    assert.equal(await there(kept, open.pSame, open.pSame2), 0);
  });
});

test("the order of collections holds only those the person sees", async () => {
  await undone(async () => {
    const shared = (await as(owner, { action: "collection.create", workspaceId: workspace, name: "Ours", query: "is:open", shared: true })).id;
    const own = (await as(owner, { action: "collection.create", workspaceId: workspace, name: "Mine", query: "is:open" })).id;
    const order = async (user: typeof viewer) => {
      const outcome = await attempt(() => as(user, { action: "collection.reorder", workspaceId: workspace, order: [own, shared] }));
      assert.equal(outcome.ok, user !== outsider);
      return (await all<{ collection_id: string }>("SELECT collection_id FROM collection_order WHERE user_id=?", user.id)).map((o) => o.collection_id);
    };
    assert.deepEqual(await order(viewer), [shared]);
    assert.deepEqual(await order(outsider), []);
  });
});

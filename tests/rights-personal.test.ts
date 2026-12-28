import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { personal } from "./rights/personal";
import { runArea } from "./rights/matrix";
import { as, made, editor, hidden, open, owner, version, workspace } from "./rights/world";
const { all, id, one, run } = await import("../modules/platform/db");
const listed = z.object({ reminders: z.array(z.unknown()) });
await runArea(personal);

// Actions that answer the same either way: what they leave alone.
test("another person's saved view, notification, reminders and private calendar stay as they are", async () => {
  const view = await made(owner, { action: "recordView.save", workspaceId: workspace, name: "Mine", filter: {} });
  await as(editor, { action: "recordView.delete", viewId: view });
  assert.ok(await one("SELECT 1 FROM record_views WHERE id=?", view));
  await as(owner, { action: "recordView.delete", viewId: view });
  assert.equal(await one("SELECT 1 FROM record_views WHERE id=?", view), undefined);

  const notify = async (userId: string) => {
    const nid = id();
    await run("INSERT INTO notifications(id,user_id,body,kind) VALUES(?,?,'Note','comment')", nid, userId);
    return nid;
  };
  const [mine, theirs] = [await notify(editor.id), await notify(owner.id)];
  await as(editor, { action: "notification.bulk", notificationIds: [mine, theirs], op: "delete" });
  assert.equal(await one("SELECT 1 FROM notifications WHERE id=?", mine), undefined);
  assert.ok(await one("SELECT 1 FROM notifications WHERE id=? AND read_at IS NULL", theirs));

  const reminders = async (who: typeof owner) => listed.parse(await as(who, { action: "pageReminder.list", pageId: open.doc })).reminders.length;
  assert.deepEqual([await reminders(owner), await reminders(editor)], [1, 0]);

  // A meeting made from a calendar gets a record there with write access only.
  const calendar = await made(owner, { action: "page.create", workspaceId: workspace, spaceId: hidden.space, title: "Calendar", kind: "database" });
  const views = [{ id: "cal", name: "Calendar", type: "calendar", dateField: "day", calendar: { mode: "month", timeZone: "UTC" }, filters: [], sorts: [] }];
  const fields = [{ id: "title", name: "Name", type: "text" }, { id: "day", name: "Day", type: "date" }];
  await as(owner, { action: "database.update", pageId: calendar, version: await version(calendar), fields, views });
  const plan = (who: typeof owner) =>
    as(who, { action: "scheduling.create", workspaceId: workspace, title: "Round", start: "2031-01-14T10:00", timeZone: "UTC", duration: 30, calendar: { pageId: calendar, viewId: "cal" } });
  const records = async () => (await all("SELECT id FROM rows WHERE page_id=?", calendar)).length;
  const before = await records();
  await plan(editor);
  assert.equal(await records(), before);
  await plan(owner);
  assert.equal(await records(), before + 1);
});

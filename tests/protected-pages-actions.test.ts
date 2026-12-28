// Protected pages (#950) and journals with a PIN, in the actions around a
// page: linking a mention, taking a meeting's action items, reminders.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { rejectionStatus } from "./helpers/rejection";
import { as, editor, made, open, owner, workspace } from "./rights/world";
import type { Identity } from "../modules/shared/types";
const { all, one, run } = await import("../modules/platform/db");
const { htmlState } = await import("../modules/document-model/document-server");
const { sessionUnlockKey } = await import("../modules/auth/auth");

const session = (user: Identity): Identity => ({ ...user, unlockKey: sessionUnlockKey(user.id) });
const olga = session(owner),
  max = session(editor);
const page = async (title: string, kind = "document") => await made(olga, { action: "page.create", workspaceId: workspace, spaceId: open.space, title, kind });
const setHtml = async (pageId: string, html: string) => await run("UPDATE documents SET state=?,html=? WHERE page_id=?", htmlState(html), html, pageId);
const html = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
const status = async <T>(fn: () => Promise<T>) => await fn().then(() => 200, (cause) => rejectionStatus(cause) ?? String(cause));
const rolled = z.object({ dayId: z.string() });
const taken = z.object({ created: z.array(z.unknown()) });
const listed = z.object({ reminders: z.array(z.object({ title: z.string() })) });

await as(owner, { action: "workspace.modules", workspaceId: workspace, turnOn: ["scheduling"] });
const PASSWORD = "geheim-123";
await as(olga, { action: "protection.set", spaceId: open.space, password: PASSWORD });
const protect = async (pageId: string) => await as(olga, { action: "protection.page", pageId, protected: true });

test("a mention is linked only in, and to, a page that is unlocked", async () => {
  const source = await page("Source");
  await setHtml(source, "<p>See Shown document.</p>");
  await protect(source);
  assert.equal(await status(() => as(max, { action: "mention.link", pageId: source, targetId: open.doc })), 423);
  assert.equal(await html(source), "<p>See Shown document.</p>");
  await as(max, { action: "protection.unlock", spaceId: open.space, password: PASSWORD });
  await as(max, { action: "mention.link", pageId: source, targetId: open.doc });
  assert.match(await html(source), /data-page-link/);
  await as(max, { action: "protection.lock", spaceId: null });

  const journal = await page("Journal", "journal");
  const { dayId } = rolled.parse(await as(olga, { action: "journal.roll", pageId: journal, date: new Date().toISOString().slice(0, 10), write: true }));
  await setHtml(dayId, "<p>See Shown document.</p>");
  await as(olga, { action: "journal.lock", pageId: journal, pin: "471108" });
  assert.equal(await status(() => as(max, { action: "mention.link", pageId: dayId, targetId: open.doc })), 423);
  const from = await page("From");
  await setHtml(from, "<p>See Journal.</p>");
  assert.equal(await status(() => as(max, { action: "mention.link", pageId: from, targetId: journal })), 423);
});

test("a meeting's action items come from its minutes only while they are unlocked", async () => {
  const meetingId = await made(olga, {
    action: "scheduling.create", workspaceId: workspace, spaceId: open.space, title: "Round",
    start: "2031-01-14T10:00", timeZone: "UTC", duration: 30, members: [editor.id],
  });
  const minutes = (await one<{ page_id: string }>("SELECT page_id FROM sched_meetings WHERE id=?", meetingId))!.page_id;
  await setHtml(minutes, '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Send the numbers</p></li></ul>');
  await protect(minutes);
  const tasks = await page("Tasks", "database");
  const take = () => as(max, { action: "scheduling.actions", meetingId, pageId: minutes, databaseId: tasks });
  assert.equal(await status(take), 423);
  assert.equal((await all("SELECT 1 FROM rows WHERE page_id=?", tasks)).length, 0);
  await as(max, { action: "protection.unlock", spaceId: open.space, password: PASSWORD });
  assert.equal(taken.parse(await take()).created.length, 1);
  await as(max, { action: "protection.lock", spaceId: null });
});

test("the list of reminders names a record only while its database is unlocked", async () => {
  await as(max, { action: "pageReminder.set", pageId: open.db, rowId: open.row, at: Date.now() + 86400e3 });
  const titles = async () => listed.parse(await as(max, { action: "pageReminder.list" })).reminders.map((r) => r.title);
  assert.deepEqual(await titles(), ["Shown record"]);
  await protect(open.db);
  assert.deepEqual(await titles(), [""]);
  await as(max, { action: "protection.unlock", spaceId: open.space, password: PASSWORD });
  assert.deepEqual(await titles(), ["Shown record"]);
});

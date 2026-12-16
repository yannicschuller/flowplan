// The desktop app's buttons on its system notifications (flowplan-desktop
// 1.5.0): POST /api/notifications/action with the session (origin check,
// Idempotency-Key), the `subtype` and `actions` of GET /api/notifications,
// and a task given to someone carrying its task like a due one
// (modules/tasks/doc-tasks.ts → notification_targets).
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Identity } from "../modules/shared/types";
import type { JsonValue } from "../modules/shared/json-value";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-desktop-notification-actions-"));
process.env.APP_URL = "https://flowplan.example.test";
const { inRequestScope } = await import("./helpers/next-request");
const { id, one, run } = await import("../modules/platform/db");
const { createSession, cookieName } = await import("../modules/auth/auth");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { htmlState } = await import("../modules/document-model/document-server");
const { notificationFeed } = await import("../modules/notifications/notification-feed");
const { nextDay } = await import("../modules/notifications/notification-actions");
const { NOTIFICATION_CATEGORIES, categoryActions, notificationCategory, taskTarget } = await import("../modules/notifications/notification-targets");
const { withContentLocale } = await import("../modules/platform/content-locale");
const general = await import("../app/api/[...path]/handler");

const APP = "https://flowplan.example.test";
async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  const { token } = await createSession(uid, [], undefined, {}, new Headers());
  const user = { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
  return { user, token };
}
const anna = await account("Anna"),
  ben = await account("Ben");
const wid = await createWorkspace(anna.user.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.user.id, "editor");
const space = (await bootstrap(anna.user, wid)).spaces[0].id;
const today = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
})();

const docId = createdResult(await command(anna.user, { action: "page.create", workspaceId: wid, spaceId: space, title: "Sprint", kind: "document" })).id;
async function writeDoc(html: string) {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", docId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", docId);
  await command(anna.user, { action: "document.sync", workspaceId: wid, pageId: docId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
}
const task = (text: string) => `<li data-type="taskItem" data-checked="false"><p>${text} <span data-mention="${ben.user.id}" class="mention">@Ben</span></p></li>`;
const tasks = async () => (await import("../modules/platform/db")).all<{ text: string; due: string | null; checked: number }>("SELECT text,due,checked FROM doc_tasks WHERE page_id=? ORDER BY idx", docId);

async function post(body: JsonValue, options: { token?: string; origin?: string | null; key?: string } = {}) {
  const headers = new Headers({ cookie: `${cookieName}=${options.token ?? ben.token}`, "content-type": "application/json" });
  if (options.origin !== null) headers.set("origin", options.origin ?? APP);
  if (options.key) headers.set("Idempotency-Key", options.key);
  const req = new Request(`${APP}/api/notifications/action`, { method: "POST", body: JSON.stringify(body), headers });
  const { value } = await inRequestScope(req, () => general.POST(req, { params: Promise.resolve({ path: ["notifications", "action"] }) }));
  return value;
}

await writeDoc(`<ul data-type="taskList">${task("Angebot schreiben")}</ul>`);
const assignment = (await one<{ id: string; kind: string; subtype: string; page_id: string; row_id: string | null; thread_id: string | null }>(
  "SELECT id,kind,subtype,page_id,row_id,thread_id FROM notifications WHERE user_id=? AND subtype='assignment'",
  ben.user.id,
))!;

test("a task given to someone remembers its task: task buttons in push, subtype and actions in the feed", async () => {
  assert.ok(assignment, "the assignment notification");
  assert.equal(assignment.kind, "mention");
  const target = await taskTarget(assignment.id);
  assert.equal(target?.type, "doc");
  assert.equal(target?.pageId, docId);
  assert.equal(await notificationCategory(assignment, true), NOTIFICATION_CATEGORIES.task);
  assert.equal(await notificationCategory(assignment, false), NOTIFICATION_CATEGORIES.read);

  const plain = id();
  await run("INSERT INTO notifications(id,user_id,body,page_id,kind) VALUES(?,?,?,?,?)", plain, ben.user.id, "Anna hat „Sprint“ geändert", docId, "change");
  const gone = id();
  await run("INSERT INTO notifications(id,user_id,body,page_id,kind) VALUES(?,?,?,?,?)", gone, ben.user.id, "Anna kommentiert „Weg“", id(), "comment");
  const feed = await withContentLocale("en", async () => await notificationFeed(ben.user, null));
  const item = (nid: string) => feed.notifications.find((n) => n.id === nid)!;
  assert.equal(item(assignment.id).subtype, "assignment");
  assert.deepEqual(item(assignment.id).actions, ["done", "tomorrow", "read"]);
  assert.deepEqual(item(plain).actions, ["read"]);
  assert.equal(item(plain).subtype, null);
  // A comment on a page that is gone: only "read".
  assert.deepEqual(item(gone).actions, ["read"]);
  await run("DELETE FROM notifications WHERE id IN (?,?)", plain, gone);
});

test("categoryActions: the desktop's buttons per category, never approvals", () => {
  assert.deepEqual(categoryActions(NOTIFICATION_CATEGORIES.task), ["done", "tomorrow", "read"]);
  assert.deepEqual(categoryActions(NOTIFICATION_CATEGORIES.comment), ["reply", "read"]);
  assert.deepEqual(categoryActions(NOTIFICATION_CATEGORIES.read), ["read"]);
  assert.deepEqual(categoryActions(NOTIFICATION_CATEGORIES.workflowApproval), ["read"]);
});

test("POST /api/notifications/action: only with the instance's origin and one's own notification", async () => {
  const noOrigin = await post({ action: "read", notificationId: assignment.id }, { origin: null });
  assert.equal(noOrigin.status, 403);
  const foreign = await post({ action: "read", notificationId: assignment.id }, { origin: "https://evil.example.test" });
  assert.equal(foreign.status, 403);
  // Anna's session: not her notification.
  const other = await post({ action: "done", notificationId: assignment.id }, { token: anna.token });
  assert.equal(other.status, 404);
  const invalid = await post({ action: "explode", notificationId: assignment.id });
  assert.equal(invalid.status, 400);
  // Approvals are decided on the phone only.
  const approve = await post({ action: "approve", notificationId: assignment.id, approvalId: randomUUID() });
  assert.equal(approve.status, 403);
  assert.equal((await one<{ read_at: string | null }>("SELECT read_at FROM notifications WHERE id=?", assignment.id))!.read_at, null);
});

test("“Tomorrow” and “Done” on the assignment act on its task, once per Idempotency-Key", async () => {
  const key = randomUUID();
  const later = await post({ action: "tomorrow", notificationId: assignment.id, today }, { key });
  assert.equal(later.status, 200);
  const answer = z.looseObject({ ok: z.boolean(), action: z.string(), due: z.string(), unread: z.number() }).parse(await later.json());
  assert.deepEqual(Object.keys(answer).sort(), ["action", "due", "ok", "unread"]);
  assert.equal(answer.ok, true);
  assert.equal(answer.action, "tomorrow");
  assert.equal(answer.due, nextDay(today));
  assert.equal((await tasks())[0].due, nextDay(today));
  assert.ok((await one<{ read_at: string | null }>("SELECT read_at FROM notifications WHERE id=?", assignment.id))!.read_at);
  // The same press again (a retry): answered from the store, not moved twice.
  const again = await post({ action: "tomorrow", notificationId: assignment.id, today }, { key });
  assert.equal(again.status, 200);
  assert.equal(again.headers.get("Idempotent-Replayed"), "true");
  assert.equal((await tasks())[0].due, nextDay(today));

  const done = await post({ action: "done", notificationId: assignment.id });
  assert.equal(done.status, 200);
  assert.equal((await tasks())[0].checked, 1);
});

test("“read” marks any notification read and answers the new count", async () => {
  const note = id();
  await run("INSERT INTO notifications(id,user_id,body,page_id,kind) VALUES(?,?,?,?,?)", note, ben.user.id, "Anna hat „Sprint“ geändert", docId, "change");
  const before = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read_at IS NULL AND push_only IS NULL", ben.user.id))!.n);
  const res = await post({ action: "read", notificationId: note });
  assert.equal(res.status, 200);
  const body = z.looseObject({ unread: z.number() }).parse(await res.json());
  assert.equal(body.unread, before - 1);
  // "done" on something that is no task: a 400, nothing changes.
  const other = id();
  await run("INSERT INTO notifications(id,user_id,body,page_id,kind) VALUES(?,?,?,?,?)", other, ben.user.id, "Anna hat „Sprint“ geändert", docId, "change");
  assert.equal((await post({ action: "done", notificationId: other })).status, 400);
});

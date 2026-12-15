// What a notification's buttons in the apps act on (modules/notifications/notification-actions.ts):
// the categories of buttons, and for reminders the task they are about – a
// task in a document (found again by its text) or a date property of a
// record. Kept apart from the actions so that the places that write
// reminders (modules/tasks/doc-tasks.ts, modules/databases/date-reminders.ts) and the push queue
// (modules/notifications/push.ts) only need the database.
import { z } from "zod";
import { and, eq, isNull, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { workflowApprovalsTable } from "@/modules/platform/db-schema/workflow-approvals";
import { notificationTargetsTable } from "./db-schema/notification-targets";
import { createHash } from "node:crypto";
import { doneRule } from "@/modules/shared/done-rule";
import { TASK_TEXT_MAX } from "@/modules/shared/task-text-max";
import type { Field } from "@/modules/shared/types";

// A task's identity for clients that only show it shortened (the widgets of
// the mobile apps): a hash of its stored text, checked together with its
// position like the text itself. The notification buttons name a task by it.
export const taskKey = (text: string) => createHash("sha256").update(text.slice(0, TASK_TEXT_MAX)).digest("base64url").slice(0, 22);

// The categories the app registers with their buttons
// (src/native/notification-actions.ts in flowplan-app); the ids must stay.
export const NOTIFICATION_CATEGORIES = {
  // "Done", "Tomorrow"
  task: "flowplan.task",
  // "Reply", "Mark as read"
  comment: "flowplan.comment",
  // "Mark as read"
  read: "flowplan.read",
  // "Approve", "Reject" on an open workflow approval (docs/specs/workflows.md §11.8)
  workflowApproval: "flowplan.workflow-approval",
} as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[keyof typeof NOTIFICATION_CATEGORIES];

const targetSchema = z.discriminatedUnion("type", [
  // `key`: taskKey() of the task's text (modules/tasks/doc-tasks.ts).
  z.object({ type: z.literal("doc"), pageId: z.uuid(), rowId: z.uuid().nullable(), key: z.string().min(1).max(64) }),
  z.object({ type: z.literal("row"), pageId: z.uuid(), rowId: z.uuid(), fieldId: z.string().min(1).max(500) }),
]);
export type TaskTarget = z.infer<typeof targetSchema>;

const t = notificationTargetsTable;
async function storeTarget(notificationId: string, target: string) {
  await orm.insert(t).values({ notification_id: notificationId, target }).onConflictDoUpdate({ target: t.notification_id, set: { target: sql`excluded.target` } });
}
async function storedTarget(notificationId: string) {
  return (await orm.select({ target: t.target }).from(t).where(eq(t.notification_id, notificationId)).limit(1))[0]?.target;
}

// Right after the reminder's notification was written.
export async function rememberTaskTarget(notificationId: string, target: TaskTarget) {
  await storeTarget(notificationId, JSON.stringify(targetSchema.parse(target)));
}

export async function taskTarget(notificationId: string): Promise<TaskTarget | null> {
  const raw = await storedTarget(notificationId);
  if (!raw) return null;
  try {
    const parsed = targetSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// The workflow approval a notification asks for (modules/workflows/nodes/logic.ts
// → opsNotify): stored like a reminder's task, so the buttons act on what
// the notification is about, never on an id the phone names.
const approvalSchema = z.object({ type: z.literal("approval"), approvalId: z.uuid() });
export async function rememberApprovalTarget(notificationId: string, approvalId: string) {
  await storeTarget(notificationId, JSON.stringify(approvalSchema.parse({ type: "approval", approvalId })));
}
export async function approvalTarget(notificationId: string): Promise<string | null> {
  const raw = await storedTarget(notificationId);
  if (!raw) return null;
  try {
    const parsed = approvalSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.approvalId : null;
  } catch {
    return null;
  }
}
// The approval behind a notification while it is still open (for the
// buttons and the push's data); null otherwise.
export async function openApprovalOf(notificationId: string): Promise<string | null> {
  const approvalId = await approvalTarget(notificationId);
  if (!approvalId) return null;
  const a = workflowApprovalsTable;
  const [open] = await orm.select({ expires_at: a.expires_at }).from(a).where(and(eq(a.id, approvalId), isNull(a.decision))).limit(1);
  return open && (!open.expires_at || open.expires_at > Date.now()) ? approvalId : null;
}

export async function hasDoneState(pageId: string) {
  const d = databasesTable;
  const [stored] = await orm.select({ fields: d.fields, settings: d.settings }).from(d).where(eq(d.page_id, pageId)).limit(1);
  if (!stored) return false;
  const fields: Field[] = JSON.parse(stored.fields);
  return !!doneRule(fields, stored.settings ? JSON.parse(stored.settings) : undefined);
}

export type CategoryInput = { id: string; kind: string | null; page_id: string | null; row_id: string | null; thread_id: string | null; link?: string | null };
// A chat message's notification (#951): "#chat/<conversation>/<message>".
export const chatMessageOf = (link: string | null | undefined) => {
  const m = link ? /^#chat\/([0-9a-f-]{36})\/([0-9a-f-]{36})$/.exec(link) : null;
  return m ? { channelId: m[1], messageId: m[2] } : null;
};

// The buttons a notification gets. Without its text on the lock screen
// (MOBILE_PUSH_CONTENT off, modules/notifications/push.ts) nobody could tell which task
// "Done" would tick off or what "Reply" answers: then only "Mark as read".
export async function notificationCategory(notification: CategoryInput, withContent: boolean): Promise<NotificationCategory> {
  if (!withContent) return NOTIFICATION_CATEGORIES.read;
  // "Heute fällig" is "task_due" since #1040 ("reminder" before).
  if (notification.kind === "reminder" || notification.kind === "task_due") {
    const target = await taskTarget(notification.id);
    // A record's date: only where its database knows "done".
    if (target && (target.type === "doc" || await hasDoneState(target.pageId))) return NOTIFICATION_CATEGORIES.task;
    return NOTIFICATION_CATEGORIES.read;
  }
  // A task given to the person (subtype "assignment", modules/tasks/doc-tasks.ts):
  // "Done" and "Tomorrow" when the task is remembered.
  if (notification.kind === "mention" && (await taskTarget(notification.id))?.type === "doc") return NOTIFICATION_CATEGORIES.task;
  // An open workflow approval: "Approve" (confirmed on the phone) and "Reject".
  if (notification.kind === "workflow_ops" && (await openApprovalOf(notification.id))) return NOTIFICATION_CATEGORIES.workflowApproval;
  // A chat message or mention (#951, #955): "Reply" answers in its
  // conversation (or its thread), like a comment.
  if (notification.kind === "chat" && chatMessageOf(notification.link)) return NOTIFICATION_CATEGORIES.comment;
  // Comment threads (also mentions in them) and comments on pages and records.
  if (notification.page_id && (notification.thread_id ? notification.kind === "comment" || notification.kind === "mention" : notification.kind === "comment"))
    return NOTIFICATION_CATEGORIES.comment;
  return NOTIFICATION_CATEGORIES.read;
}

// The buttons the desktop app may offer on a notification (GET
// /api/notifications `actions`; POST /api/notifications/action): the
// category's, without approvals (those need the phone). "read" always.
export type DesktopNotificationAction = "done" | "tomorrow" | "reply" | "read";
export function categoryActions(category: NotificationCategory): DesktopNotificationAction[] {
  if (category === NOTIFICATION_CATEGORIES.task) return ["done", "tomorrow", "read"];
  if (category === NOTIFICATION_CATEGORIES.comment) return ["reply", "read"];
  return ["read"];
}

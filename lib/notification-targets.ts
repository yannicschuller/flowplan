// What a notification's buttons in the apps act on (lib/notification-actions.ts):
// the categories of buttons, and for reminders the task they are about – a
// task in a document (found again by its text) or a date property of a
// record. Kept apart from the actions so that the places that write
// reminders (lib/doc-tasks.ts, lib/date-reminders.ts) and the push queue
// (lib/push.ts) only need the database.
import { z } from "zod";
import { one, run } from "./db";
import { doneRule } from "./database-settings-schema";
import type { Field } from "./types";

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
  // `key`: taskKey() of the task's text (lib/doc-tasks.ts).
  z.object({ type: z.literal("doc"), pageId: z.uuid(), rowId: z.uuid().nullable(), key: z.string().min(1).max(64) }),
  z.object({ type: z.literal("row"), pageId: z.uuid(), rowId: z.uuid(), fieldId: z.string().min(1).max(500) }),
]);
export type TaskTarget = z.infer<typeof targetSchema>;


// Right after the reminder's notification was written.
export async function rememberTaskTarget(notificationId: string, target: TaskTarget) {
  await run("INSERT INTO notification_targets(notification_id,target) VALUES(?,?) ON CONFLICT(notification_id) DO UPDATE SET target=excluded.target", notificationId, JSON.stringify(targetSchema.parse(target)));
}

export async function taskTarget(notificationId: string): Promise<TaskTarget | null> {
  const raw = (await one<{ target: string }>("SELECT target FROM notification_targets WHERE notification_id=?", notificationId))?.target;
  if (!raw) return null;
  try {
    const parsed = targetSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// The workflow approval a notification asks for (lib/workflows/nodes/logic.ts
// → opsNotify): stored like a reminder's task, so the buttons act on what
// the notification is about, never on an id the phone names.
const approvalSchema = z.object({ type: z.literal("approval"), approvalId: z.uuid() });
export async function rememberApprovalTarget(notificationId: string, approvalId: string) {
  await run("INSERT INTO notification_targets(notification_id,target) VALUES(?,?) ON CONFLICT(notification_id) DO UPDATE SET target=excluded.target", notificationId, JSON.stringify(approvalSchema.parse({ type: "approval", approvalId })));
}
export async function approvalTarget(notificationId: string): Promise<string | null> {
  const raw = (await one<{ target: string }>("SELECT target FROM notification_targets WHERE notification_id=?", notificationId))?.target;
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
  const open = await one<{ expires_at: number | null }>("SELECT expires_at FROM workflow_approvals WHERE id=? AND decision IS NULL", approvalId);
  return open && (!open.expires_at || open.expires_at > Date.now()) ? approvalId : null;
}

export async function hasDoneState(pageId: string) {
  const stored = await one<{ fields: string; settings: string | null }>("SELECT fields,settings FROM databases WHERE page_id=?", pageId);
  if (!stored) return false;
  return !!doneRule(JSON.parse(stored.fields) as Field[], stored.settings ? JSON.parse(stored.settings) : undefined);
}

export type CategoryInput = { id: string; kind: string | null; page_id: string | null; row_id: string | null; thread_id: string | null; link?: string | null };
// A chat message's notification (#951): "#chat/<conversation>/<message>".
export const chatMessageOf = (link: string | null | undefined) => {
  const m = link ? /^#chat\/([0-9a-f-]{36})\/([0-9a-f-]{36})$/.exec(link) : null;
  return m ? { channelId: m[1], messageId: m[2] } : null;
};

// The buttons a notification gets. Without its text on the lock screen
// (MOBILE_PUSH_CONTENT off, lib/push.ts) nobody could tell which task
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
  // A task given to the person (subtype "assignment", lib/doc-tasks.ts):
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

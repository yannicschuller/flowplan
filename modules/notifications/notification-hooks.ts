// What notifications ask of the features. A notification reaches people through
// the inbox, the feed, push, e-mail, the chat apps and webhooks; each channel
// must know no sender, so the few things it needs from a feature – whether a
// chat message can still be read, the due rounds of the chat and the meetings,
// the flush of the app widgets, who may see which record – are registered
// here by modules/api/notification-hooks.ts when it loads (data-steps.ts, the API route handler and the
// job worker import it, so every entry that opens the database has it),
// and taken with notificationHooks(). Nothing registered: the call throws
// NotificationHooksNotRegisteredError, it never skips a check or a delivery.
// On globalThis because bundles may hold this module more than once.
import type { DatabaseSettings } from "@/modules/shared/database-settings-schema";
import type { DoneDueSettings } from "@/modules/shared/done-rule";
import type { Identity, Page, Row } from "@/modules/shared/types";
import type { RelaySender } from "./push-relay";
import type { WeeklyDigest } from "@/modules/notifications/digest-types";
import type { Locale } from "@/modules/i18n/i18n";

// What a ring's push tells the app (modules/chat/chat-calls.ts ringPushData).
export type RingPush = { type: "call"; call: string; context: string; by: string };
// The installation behind a device token (modules/mobile/device-session.ts MobileDevice).
export type ApprovalDevice = { id: string; platform: string; lastSeenAt: number; createdAt: number; approvalKey: string | null };
// A record as the access check reads it (AccessRow of modules/workspaces/permissions.ts).
type AccessRow = { id: string; access?: string; created_by?: string | null };
export type DigestTask = { text: string; due: string | null; pageId: string; title: string };

type CompleteTask = { action: "task.complete"; pageId: string; done: true } & (
  | { source: "row"; rowId: string }
  | { source: "doc"; rowId: string | null; index: number; key: string }
);

export type NotificationHooks = {
  chat: {
    // Whether a notification's chat link still leads to a message the person may read.
    linkReadable(userId: string, link: string): Promise<boolean>;
    // Whether a ring's push may still go: the call runs without the person.
    ringStillOn(userId: string, link: string): Promise<boolean>;
    ringPushData(link: string | null, actor: string | null): Promise<RingPush | null>;
    // The chat's messages sent later and its reminders; true when something went out.
    dueRound(now: number): Promise<number>;
  };
  calls: {
    // A ring's one-time answer ticket for one installation.
    createAnswerTicket(userId: string, deviceId: string, callId: string): Promise<string>;
    // Meetings sent to displays: over with their call, the room free.
    extrasRound(now: number): Promise<void>;
  };
  rooms: {
    // Meeting rooms: released without a check-in, following their events.
    dueRound(now: number): Promise<number>;
  };
  scheduling: {
    // Reminders of scheduled meetings, minutes pages of a series.
    dueRound(now: number): Promise<number>;
  };
  mobile: {
    widgetPushWaiting(now: number): Promise<boolean>;
    flushWidgetPushes(send: RelaySender, now: number): Promise<number>;
    flushLiveActivities(send: RelaySender, now: number): Promise<void>;
    // The buttons "Done" of a notification run the widget's action.
    widgetAction(user: Identity, input: CompleteTask): Promise<object>;
  };
  workflows: {
    decideApprovalOnDevice(
      user: Identity,
      device: ApprovalDevice,
      input: { approvalId: string; decision: "approved" | "rejected"; confirmation?: string },
    ): Promise<{ decision: string } & { already?: boolean }>;
    // A mention reaches the workflow triggers.
    mentionEvent(pageId: string, rowId: string | null, userId: string, actorId: string | undefined): Promise<void>;
  };
  tasks: {
    openTasksEverywhere(user: Identity): Promise<DigestTask[]>;
  };
  ai: {
    // The AI summary of the weekly digest, or null.
    weeklyDigestSummary(user: Identity, digest: WeeklyDigest, locale: Locale): Promise<string | null>;
  };
  databases: {
    // The stored settings of a database (done and due rules, sprints), {} when unreadable.
    settings(pageId: string): Promise<DoneDueSettings & Pick<DatabaseSettings, "sprints">>;
  };
  recordAccess: {
    visibleRows<T extends AccessRow>(user: Identity, page: Page, rows: T[]): Promise<T[]>;
    hiddenRowIds(user: Identity, page: Page): Promise<Set<string>>;
    // Whether the person may read the page and, for a record, the record (modules/document-model/comment-recipients.ts).
    mayHear(userId: string, page: Page, rowId: string | null): Promise<boolean>;
    requireRow(user: Identity, pageId: string, rowId: string, write?: boolean): Promise<{ page: Page; row: Row }>;
  };
};

const holder: typeof globalThis & { flowplanNotificationHooks?: { hooks: NotificationHooks } } = globalThis;

export function registerNotificationHooks(hooks: NotificationHooks): void {
  holder.flowplanNotificationHooks = { hooks };
}

// Recognised by its code, not by `instanceof`: a bundle may hold another copy of this class.
export const NOTIFICATION_HOOKS_NOT_REGISTERED = "NOTIFICATION_HOOKS_NOT_REGISTERED";
export class NotificationHooksNotRegisteredError extends Error {
  readonly code = NOTIFICATION_HOOKS_NOT_REGISTERED;
  constructor() {
    super(
      'Notification hooks are not registered: import "@/modules/api/notification-hooks" (data-steps.ts, the API route handler and the job worker load it) before a notification asks the chat, the app widgets, the record access or the weekly digest (modules/notifications/notification-hooks.ts).',
    );
    this.name = "NotificationHooksNotRegisteredError";
  }
}

export function notificationHooks(): NotificationHooks {
  const registered = holder.flowplanNotificationHooks;
  if (!registered) throw new NotificationHooksNotRegisteredError();
  return registered.hooks;
}

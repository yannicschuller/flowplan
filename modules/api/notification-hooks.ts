// Fills the notification hooks (modules/notifications/notification-hooks.ts):
// what the channels of the notifications ask of the chat, the calls, the app
// widgets, the workflows, the tasks, the AI, the databases and the record
// access, which they must not import. The features load with import() on the
// first call, as the channels did before; the record access is imported at
// once (it is cheap and api.ts loads it anyway). data-steps.ts, the API route
// handler and the job worker load this file (api.ts does not: this file reaches
// api.ts through mobile-widget-actions), so every entry that opens the database
// finds the hooks registered.
import { registerNotificationHooks } from "@/modules/notifications/notification-hooks";
import { hiddenRowIds, visibleRows } from "@/modules/record-access/row-access";
import { requireRow } from "@/modules/record-access/require-row";
import type { AccessRow } from "@/modules/workspaces/permissions";
import type { Page } from "@/modules/shared/types";

registerNotificationHooks({
  chat: {
    linkReadable: async (userId, link) => (await import("@/modules/chat/chat-access")).chatLinkReadable(userId, link),
    ringStillOn: async (userId, link) => (await import("@/modules/chat/chat-calls")).ringStillOn(userId, link),
    ringPushData: async (link, actor) => (await import("@/modules/chat/chat-calls")).ringPushData(link, actor),
    dueRound: async (now) => (await import("@/modules/chat/chat-extras")).chatDueRound(now),
  },
  calls: {
    createAnswerTicket: async (userId, deviceId, callId) => (await import("@/modules/calls/app-tokens")).createAnswerTicket(userId, deviceId, callId),
    extrasRound: async (now) => await (await import("@/modules/calls/extras")).extrasRound(now),
  },
  rooms: {
    dueRound: async (now) => await (await import("@/modules/rooms/round")).roomsRound(now),
  },
  scheduling: {
    // Then the booked appointments (#1655): their visitors' reminders, held times.
    dueRound: async (now) => {
      const { schedulingDueRound } = await import("@/modules/scheduling/reminders");
      const { appointmentsRound } = await import("@/modules/appointments/rounds");
      const fired = (await schedulingDueRound(now)) + (await appointmentsRound(now));
      // Files sent through links (#1661): one message per visit, what is forgotten.
      await (await import("@/modules/collect/collect-visits")).collectRound(now);
      // Office editors nobody has open any more (#1664).
      await (await import("@/modules/office/office-sessions")).officeRound(now);
      await (await import("@/modules/office/office-live")).officeLiveRound(now);
      // Locks and leftovers of network drives (#1663).
      await (await import("@/modules/webdav/webdav-passwords")).webdavRound(now);
      return fired;
    },
  },
  mobile: {
    widgetPushWaiting: async (now) => (await import("@/modules/mobile/widget-push-flush")).widgetPushWaiting(now),
    flushWidgetPushes: async (send, now) => (await import("@/modules/mobile/widget-push-flush")).flushWidgetPushes(send, now),
    flushLiveActivities: async (send, now) => (await import("@/modules/mobile/live-activity-push")).flushLiveActivities(send, now),
    widgetAction: async (user, input) => (await import("@/modules/mobile/mobile-widget-actions")).widgetAction(user, input),
  },
  workflows: {
    decideApprovalOnDevice: async (user, device, input) => (await import("@/modules/workflows/actions")).decideApprovalOnDevice(user, device, input),
    mentionEvent: async (pageId, rowId, userId, actorId) => (await import("@/modules/workflows/hooks")).mentionEvent(pageId, rowId, userId, actorId),
  },
  tasks: {
    openTasksEverywhere: async (user) => (await import("@/modules/tasks/doc-tasks")).openTasksEverywhere(user),
  },
  ai: {
    weeklyDigestSummary: async (user, digest, locale) => (await import("@/modules/ai/digest-summary")).weeklyDigestSummary(user, digest, locale),
  },
  databases: {
    settings: async (pageId) => (await import("@/modules/databases/database-settings-store")).databaseSettings(pageId),
  },
  recordAccess: {
    visibleRows: async <T extends AccessRow>(user: Parameters<typeof visibleRows>[0], page: Page, rows: T[]) => await visibleRows(user, page, rows),
    hiddenRowIds,
    requireRow,
    mayHear: async (userId, page, rowId) => (await import("@/modules/document-model/comment-recipients")).mayHear(userId, page, rowId),
  },
});

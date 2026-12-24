// The timed jobs of the server, started once per host after the database is
// open (instrumentation.ts, process 1). Ordinary imports on purpose, see
// modules/api/server-core.ts: a new job belongs here, not into instrumentation.ts.
import { startPushWorker, dispatchPush } from "@/modules/notifications/push";
import { startReminderWorker } from "@/modules/databases/date-reminders";
import { startStudyReminderWorker } from "@/modules/study/study-reminders";
import { startTaskWorker } from "@/modules/tasks/doc-tasks";
import { startPageReminderWorker } from "@/modules/notifications/page-reminders";
import { startAutomationWorker } from "@/modules/workflows/automations";
import { startSlaWorker } from "@/modules/sla/sla-server";
import { startRecordContactWorker } from "@/modules/databases/record-contact-server";
import { startWorkflowWorker } from "@/modules/workflows/queue";
import { startReviewWorker } from "@/modules/documents/page-review";
import { startEmergencyWorker } from "@/modules/auth/emergency-access";
import { startDeadmanWorker } from "@/modules/auth/dead-man-switch";
import { startSearchWorker } from "@/modules/search/search-index";
import { startFileTextWorker } from "@/modules/files/file-text";
import { startClipWorker } from "@/modules/calls/clips";
import { startFileHashWorker } from "@/modules/files/file-hashes";
import { startVersionPackWorker } from "@/modules/document-model/version-payload";
import { startRetentionWorker } from "@/modules/documents/version-history";
import { pruneFileVersions } from "@/modules/file-versions/file-versions";
import { startMailWorker } from "@/modules/notifications/mail";
import { startMessengerWorker } from "@/modules/notifications/messengers";
import { startWebhookWorker } from "@/modules/notifications/webhooks";
import { startIssueSyncWorker } from "@/modules/issues/issue-sync";
import { startBackupWorker } from "@/modules/admin/scheduled-backup";
import { startLitestreamWorker } from "@/modules/admin/litestream-health";
import { startInactiveWorker } from "@/modules/auth/inactive-accounts";
import { startJournalTidyWorker } from "@/modules/journal/journal-tidy";
import { startUnconfirmedWorker } from "@/modules/auth/unconfirmed-deletion";
import { startLdapSyncWorker } from "@/modules/auth/ldap-auth";
import { startContactsSyncWorker } from "@/modules/contacts/contacts-ldap";
import { startAiWorker } from "@/modules/ai/database";
import { startMeetingWorker } from "@/modules/meetings/meetings";
import { startMeetingReminderWorker } from "@/modules/meetings/meeting-reminders";
import { startInboundMailWorker } from "@/modules/capture/inbound-mail";
import { startCalendarSyncWorker } from "@/modules/calendar/calendar-sync";
import { startRoomCalendarWorker } from "@/modules/rooms/external";
import { startOpsWorker } from "@/modules/admin/admin-ops";
import { startWarningsWorker } from "@/modules/admin-console/ops-warnings-server";
import { startErrorDigestWorker } from "@/modules/admin/error-digest";
import { startMetricsWorker } from "@/modules/admin/metrics-worker";
import { pruneCallRecordings } from "@/modules/calls/recording";
import { pruneChatMessages } from "@/modules/chat/chat";
import { queueWeeklyDigests } from "@/modules/notifications/weekly-digest";
import { backupFollowUps, opsSweeps } from "./instance-duties";

const sendPush = () => {
  dispatchPush().catch(() => console.error("Push dispatch failed"));
};

export async function startWorkers() {
  startPushWorker();
  await startReminderWorker(sendPush);
  // The daily study reminder of flashcards (modules/study/study-reminders.ts).
  startStudyReminderWorker(sendPush);
  await startTaskWorker(sendPush);
  // "Erinnern …" of pages and records at their minute (#810).
  await startPageReminderWorker(sendPush);
  startAutomationWorker(sendPush);
  // SLA tracking (#1264): records crossing "at risk" or "missed", every minute.
  startSlaWorker(sendPush);
  // CRM (#1440): "Letzter Kontakt" / "Nächster Schritt", every few minutes.
  startRecordContactWorker();
  // Workflows (#168): the queue of steps, the event dispatcher, schedules.
  startWorkflowWorker();
  // Page owners are reminded once a review date has passed.
  startReviewWorker(sendPush);
  // Emergency access (#281): waiting periods that end, reminders, expiry.
  startEmergencyWorker(sendPush);
  // The inactivity message (#282): warnings, sending, re-arming.
  startDeadmanWorker(sendPush);
  startSearchWorker();
  startFileTextWorker();
  // Transcripts of video clips with the local Whisper (modules/calls/clips.ts).
  startClipWorker();
  // Content hashes of older uploads (#947, modules/files/file-hashes.ts).
  startFileHashWorker();
  // Versions of databases from before schema 195, compressed
  // (modules/document-model/version-payload.ts).
  startVersionPackWorker();
  await startRetentionWorker([pruneChatMessages, pruneCallRecordings, () => pruneFileVersions()]);
  startMailWorker(queueWeeklyDigests);
  // Chat apps (Telegram, Gotify, ntfy, Matrix) and the Telegram bot's
  // connection codes (modules/notifications/messengers.ts).
  startMessengerWorker();
  startWebhookWorker();
  // GitHub/GitLab issue sync: the 10-minute poll and quick pushes.
  startIssueSyncWorker();
  startBackupWorker(backupFollowUps);
  // SQLite with Litestream: a stuck replica in the bucket, every 15 minutes,
  // and Litestream's memory, every minute (modules/admin/litestream-health.ts).
  startLitestreamWorker();
  startInactiveWorker();
  // Empty journal days of the last week, once a day (#547, modules/journal/journal-tidy.ts).
  startJournalTidyWorker();
  // Accounts with an unconfirmed address marked for deletion (#436), hourly.
  startUnconfirmedWorker();
  // LDAP groups and account state, hourly (only with LDAP_URL).
  startLdapSyncWorker();
  // Contacts from the LDAP directory (modules/contacts/contacts-ldap.ts), hourly by default.
  startContactsSyncWorker();
  // AI properties (automatic updates, queued values) and the semantic index.
  startAiWorker();
  // Meeting notes (#199): kept audio past the workspace's retention.
  startMeetingWorker()?.catch(() => console.error("Meeting audio cleanup failed"));
  // … and the reminder when a meeting block's calendar event starts.
  startMeetingReminderWorker(sendPush);
  // E-mail inbound capture over IMAP (INBOUND_IMAP_*), every two minutes.
  startInboundMailWorker();
  // Google / Microsoft 365 calendar sync (modules/calendar/calendar-sync.ts), every ten minutes.
  // with the calendars of the booking pages (#1666), every minute.
  startCalendarSyncWorker(async () => await (await import("@/modules/appointments/calendar-round")).appointmentCalendarsRound());
  // External calendars of meeting rooms (modules/rooms/external.ts), every 15 seconds.
  startRoomCalendarWorker();
  // Operations dashboard: refusal counters, daily sweep and health alerts.
  startOpsWorker(opsSweeps);
  // Memory, disk, CPU, errors, queues and services every minute (#1558).
  startWarningsWorker();
  // The weekly error digest for the administrators (modules/admin/error-digest.ts).
  startErrorDigestWorker();
  // Usage statistics: requests per minute, active people, storage per day
  // (modules/platform/metrics.ts; FLOWPLAN_METRICS=off switches them off).
  startMetricsWorker();
}

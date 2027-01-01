// The timed jobs of the server, started once per host after the database is
// open (instrumentation.ts, process 1). Ordinary imports on purpose, see
// lib/server-core.ts: a new job belongs here, not into instrumentation.ts.
import { startPushWorker, dispatchPush } from "./push";
import { startReminderWorker } from "./date-reminders";
import { startStudyReminderWorker } from "./study-reminders";
import { startTaskWorker } from "./doc-tasks";
import { startPageReminderWorker } from "./page-reminders";
import { startAutomationWorker } from "./automations";
import { startSlaWorker } from "./sla-server";
import { startRecordContactWorker } from "./record-contact-server";
import { startWorkflowWorker } from "./workflows/queue";
import { startReviewWorker } from "./page-review";
import { startEmergencyWorker } from "./emergency-access";
import { startDeadmanWorker } from "./dead-man-switch";
import { startSearchWorker } from "./search-index";
import { startFileTextWorker } from "./file-text";
import { startClipWorker } from "./clips";
import { startFileHashWorker } from "./file-hashes";
import { startVersionPackWorker } from "./version-payload";
import { startRetentionWorker } from "./version-history";
import { startMailWorker } from "./mail";
import { startMessengerWorker } from "./messengers";
import { startWebhookWorker } from "./webhooks";
import { startIssueSyncWorker } from "./issue-sync";
import { startBackupWorker } from "./scheduled-backup";
import { startLitestreamWorker } from "./litestream-health";
import { startInactiveWorker } from "./inactive-accounts";
import { startJournalTidyWorker } from "./journal-tidy";
import { startUnconfirmedWorker } from "./unconfirmed-deletion";
import { startLdapSyncWorker } from "./ldap-auth";
import { startContactsSyncWorker } from "./contacts-ldap";
import { startAiWorker } from "./ai/database";
import { startMeetingWorker } from "./meetings";
import { startMeetingReminderWorker } from "./meeting-reminders";
import { startInboundMailWorker } from "./inbound-mail";
import { startMailFetchWorker } from "./mail-fetch";
import { startCalendarSyncWorker } from "./calendar-sync";
import { startRoomCalendarWorker } from "./rooms/external";
import { startOpsWorker } from "./admin-ops";
import { startWarningsWorker } from "./ops-warnings-server";
import { startErrorDigestWorker } from "./error-digest";
import { startFlowletUpdatesWorker } from "./flowlet-updates";
import { startMetricsWorker } from "./metrics-worker";

export async function startWorkers() {
  startPushWorker();
  await startReminderWorker(() => void dispatchPush());
  // The daily study reminder of flashcards (lib/study-reminders.ts).
  startStudyReminderWorker(() => void dispatchPush());
  await startTaskWorker(() => void dispatchPush());
  // "Erinnern …" of pages and records at their minute (#810).
  await startPageReminderWorker(() => void dispatchPush());
  startAutomationWorker(() => void dispatchPush());
  // SLA tracking (#1264): records crossing "at risk" or "missed", every minute.
  startSlaWorker(() => void dispatchPush());
  // CRM (#1440): "Letzter Kontakt" / "Nächster Schritt", every few minutes.
  startRecordContactWorker();
  // Workflows (#168): the queue of steps, the event dispatcher, schedules.
  startWorkflowWorker();
  // Page owners are reminded once a review date has passed.
  startReviewWorker(() => void dispatchPush());
  // Emergency access (#281): waiting periods that end, reminders, expiry.
  startEmergencyWorker(() => void dispatchPush());
  // The inactivity message (#282): warnings, sending, re-arming.
  startDeadmanWorker(() => void dispatchPush());
  startSearchWorker();
  startFileTextWorker();
  // Transcripts of video clips with the local Whisper (lib/clips.ts).
  startClipWorker();
  // Content hashes of older uploads (#947, lib/file-hashes.ts).
  startFileHashWorker();
  // Versions of databases from before schema 195, compressed
  // (lib/version-payload.ts).
  startVersionPackWorker();
  await startRetentionWorker();
  startMailWorker();
  // Chat apps (Telegram, Gotify, ntfy, Matrix) and the Telegram bot's
  // connection codes (lib/messengers.ts).
  startMessengerWorker();
  startWebhookWorker();
  // GitHub/GitLab issue sync: the 10-minute poll and quick pushes.
  startIssueSyncWorker();
  startBackupWorker();
  // SQLite with Litestream: a stuck replica in the bucket, every 15 minutes,
  // and Litestream's memory, every minute (lib/litestream-health.ts).
  startLitestreamWorker();
  startInactiveWorker();
  // Empty journal days of the last week, once a day (#547, lib/journal-tidy.ts).
  startJournalTidyWorker();
  // Accounts with an unconfirmed address marked for deletion (#436), hourly.
  startUnconfirmedWorker();
  // LDAP groups and account state, hourly (only with LDAP_URL).
  startLdapSyncWorker();
  // Contacts from the LDAP directory (lib/contacts-ldap.ts), hourly by default.
  startContactsSyncWorker();
  // AI properties (automatic updates, queued values) and the semantic index.
  startAiWorker();
  // Meeting notes (#199): kept audio past the workspace's retention.
  startMeetingWorker();
  // … and the reminder when a meeting block's calendar event starts.
  startMeetingReminderWorker(() => void dispatchPush());
  // E-mail inbound capture over IMAP (INBOUND_IMAP_*), every two minutes.
  startInboundMailWorker();
  // Mailboxes people let the server check (#1981), each every five minutes.
  startMailFetchWorker();
  // Google / Microsoft 365 calendar sync (lib/calendar-sync.ts), every ten minutes.
  startCalendarSyncWorker();
  // External calendars of meeting rooms (lib/rooms/external.ts), every 15 seconds.
  startRoomCalendarWorker();
  // Operations dashboard: refusal counters, daily sweep and health alerts.
  startOpsWorker();
  // Memory, disk, CPU, errors, queues and services every minute (#1558).
  startWarningsWorker();
  // The weekly error digest for the administrators (lib/error-digest.ts).
  startErrorDigestWorker();
  // New versions of Flowlets, only for workspaces that switched it on.
  startFlowletUpdatesWorker();
  // Usage statistics: requests per minute, active people, storage per day
  // (lib/metrics.ts; FLOWPLAN_METRICS=off switches them off).
  startMetricsWorker();
}

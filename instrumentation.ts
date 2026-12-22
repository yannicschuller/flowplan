import { errorMessage } from "@/modules/platform/error-message";

declare global {
  var flowplanNodeBootstrap: Promise<void> | undefined;
}
type BootstrapOptions = { drainServer?: (deadline: number) => Promise<void> };

// The production launcher waits before listening. The development server
// may evaluate this module repeatedly during HMR or concurrent requests.
export function bootstrapNode(options: BootstrapOptions = {}) {
  const host = globalThis;
  return host.flowplanNodeBootstrap ??= startNode(options);
}

async function prepareNode() {
  // The mail client's relay (modules/mail/mail-relay.ts, docs/specs/mail.md): a
  // WebSocket at /api/mail/relay, taken from the HTTP server's `upgrade`
  // events before the request handler sees them. Installed before the peer
  // stamp below, so the stamp (which wraps it) runs first.
  {
    const [{ installMailRelay }, http] = await Promise.all([import("./modules/mail/mail-relay-install"), import("node:http")]);
    installMailRelay(http.Server);
  }
  // Sign-in through a reverse proxy (AUTH_PROXY_USER_HEADER): the address
  // of each request's connection is
  // stamped into the request (modules/auth/proxy-auth-config.ts). As early as
  // possible; requests before it count as coming from an unknown peer.
  if (process.env.AUTH_PROXY_USER_HEADER?.trim()) {
    const [{ installPeerStamp }, http] = await Promise.all([import("./modules/auth/proxy-auth-config"), import("node:http")]);
    installPeerStamp(http.Server);
  }
  // Before anything reads it: Node.js's localStorage without a file
  // (modules/platform/node-web-storage.ts, #194).
  const { quietUnconfiguredLocalStorage } = await import("./modules/platform/node-web-storage");
  quietUnconfiguredLocalStorage();
}

async function startNode({ drainServer }: BootstrapOptions) {
  await prepareNode();
  // The server log on disk and the heartbeat for the restart history
  // (Administration → Überwachung → Neustarts): before the first line, so
  // the copy has it; what the previous run left is taken over here, before
  // this run writes anything (modules/platform/restarts/tracker.ts).
  const { installLogCapture } = await import("./modules/platform/restarts/log-file");
  installLogCapture();
  // Several processes on this host (FLOWPLAN_PROCESSES, scripts/processes.mjs):
  // process 1 runs what must run once per host – the restart history, the
  // setup checks and every timed job below; the others only answer
  // requests (modules/platform/cluster/processes.ts, docs/architecture/multi-process.md).
  const { primaryProcess, announceReady } = await import("./modules/platform/cluster/processes");
  const primary = primaryProcess();
  const { buildInfo, versionLine } = await import("./modules/platform/build-info");
  const { startRestartTracker, setTrackerInstance } = await import("./modules/platform/restarts/tracker");
  if (primary) startRestartTracker({ version: buildInfo().version || null });
  // What is running, as the first line Flowplan writes (#194).
  console.log(versionLine());
  // Cluster mode (FLOWPLAN_CLUSTER=1): PostgreSQL, Redis and S3 are
  // checked first – the process exits naming what is missing – then the
  // bus, the leader election and the heartbeat start (modules/platform/cluster). Both
  // modes: a graceful shutdown on SIGTERM/SIGINT.
  const { startInstance } = await import("./modules/platform/cluster/runtime");
  const { poolStats } = await import("./modules/platform/db-driver");
  // The data steps the database's opening runs (modules/platform/data-steps-registry.ts):
  // registered before anything opens it, in every process of the host.
  await import("./modules/api/data-steps");
  // How worker threads start (modules/platform/job-worker-registry.ts):
  // registered before anything sends a job, in every process of the host.
  await import("./modules/api/job-worker-start");
  await startInstance({ drainServer, pool: poolStats, version: buildInfo().version || null });
  // Event-loop delay and SQLite time for load tests (FLOWPLAN_METRICS_LOOP=1).
  const { startRuntimeMetrics } = await import("./modules/platform/runtime-metrics");
  startRuntimeMetrics();
  // Catalogues of further languages for server-side texts: loaded on first
  // use, not here (modules/i18n/i18n-catalogs-server.ts); this only sets up the
  // loader, so a text that comes before its catalogue logs once. The
  // default language's catalogue is loaded right away: texts outside of a
  // request (timed jobs, e-mails to people without a language) use it.
  const [{ ensureCatalog }, { DEFAULT_LOCALE }] = await Promise.all([import("./modules/i18n/i18n-catalogs-server"), import("./modules/i18n/i18n")]);
  await ensureCatalog(DEFAULT_LOCALE);
  if (!primary) {
    // Requests per minute and this process's CPU and memory (modules/platform/metrics.ts).
    const { startMetricsWorker } = await import("./modules/admin/metrics-worker");
    startMetricsWorker();
    return;
  }
  // The database opened (and migrated) before the other processes of the
  // host start (they wait for this; nothing waits outside a group).
  const { startOpening } = await import("./modules/platform/db-driver");
  await startOpening();
  announceReady();
  // The previous run's end into the restart history, then every five
  // minutes runs of other containers on this data folder that went stale.
  const { instanceId } = await import("./modules/platform/cluster/config");
  setTrackerInstance(instanceId());
  const { startRestartWorker } = await import("./modules/admin/restarts/history");
  await startRestartWorker().catch((e) => console.error("Restart history failed:", errorMessage(e)));
  // A new instance on a public address without FLOWPLAN_SETUP_TOKEN: the
  // first visitor could create the administrator (modules/auth/local-auth.ts).
  // With the token: where the first account is created (without the token).
  try {
    const { setupHint, setupWarning } = await import("./modules/auth/local-auth");
    const warning = await setupWarning();
    if (warning) console.warn(warning);
    const hint = await setupHint();
    if (hint) console.log(hint);
  } catch (e) {
    console.error("Setup check failed:", errorMessage(e));
  }
  // SMTP/LDAP certificates not verified on purpose (#286): never silent.
  const { warnUnverifiedTlsOnce } = await import("./modules/platform/tls-trust");
  warnUnverifiedTlsOnce();
  const { startPushWorker, dispatchPush } = await import("./modules/notifications/push");
  startPushWorker();
  const sendPush = () => {
    dispatchPush().catch(() => console.error("Push dispatch failed"));
  };
  const { startReminderWorker } = await import("./modules/databases/date-reminders");
  await startReminderWorker(sendPush);
  // The daily study reminder of flashcards (modules/study/study-reminders.ts).
  const { startStudyReminderWorker } = await import("./modules/study/study-reminders");
  startStudyReminderWorker(sendPush);
  const { startTaskWorker } = await import("./modules/tasks/doc-tasks");
  await startTaskWorker(sendPush);
  // "Erinnern …" of pages and records at their minute (#810).
  const { startPageReminderWorker } = await import("./modules/notifications/page-reminders");
  await startPageReminderWorker(sendPush);
  const { startAutomationWorker } = await import("./modules/workflows/automations");
  startAutomationWorker(sendPush);
  // SLA tracking (#1264): records crossing "at risk" or "missed", every minute.
  const { startSlaWorker } = await import("./modules/sla/sla-server");
  startSlaWorker(sendPush);
  // CRM (#1440): "Letzter Kontakt" / "Nächster Schritt", every few minutes.
  const { startRecordContactWorker } = await import("./modules/databases/record-contact-server");
  startRecordContactWorker();
  // Workflows (#168): the queue of steps, the event dispatcher, schedules.
  const { startWorkflowWorker } = await import("./modules/workflows/queue");
  startWorkflowWorker();
  // Page owners are reminded once a review date has passed.
  const { startReviewWorker } = await import("./modules/documents/page-review");
  startReviewWorker(sendPush);
  // Emergency access (#281): waiting periods that end, reminders, expiry.
  const { startEmergencyWorker } = await import("./modules/auth/emergency-access");
  startEmergencyWorker(sendPush);
  // The inactivity message (#282): warnings, sending, re-arming.
  const { startDeadmanWorker } = await import("./modules/auth/dead-man-switch");
  startDeadmanWorker(sendPush);
  const { startSearchWorker } = await import("./modules/search/search-index");
  startSearchWorker();
  const { startFileTextWorker } = await import("./modules/files/file-text");
  startFileTextWorker();
  // Transcripts of video clips with the local Whisper (modules/calls/clips.ts).
  const { startClipWorker } = await import("./modules/calls/clips");
  startClipWorker();
  // Content hashes of older uploads (#947, modules/files/file-hashes.ts).
  const { startFileHashWorker } = await import("./modules/files/file-hashes");
  startFileHashWorker();
  // Versions of databases from before schema 195, compressed
  // (modules/document-model/version-payload.ts).
  const { startVersionPackWorker } = await import("./modules/document-model/version-payload");
  startVersionPackWorker();
  const { startRetentionWorker } = await import("./modules/documents/version-history");
  await startRetentionWorker([
    async () => (await import("./modules/chat/chat")).pruneChatMessages(),
    async () => (await import("./modules/calls/recording")).pruneCallRecordings(),
  ]);
  const { startMailWorker } = await import("./modules/notifications/mail");
  startMailWorker(async () => (await import("./modules/notifications/weekly-digest")).queueWeeklyDigests());
  // Chat apps (Telegram, Gotify, ntfy, Matrix) and the Telegram bot's
  // connection codes (modules/notifications/messengers.ts).
  const { startMessengerWorker } = await import("./modules/notifications/messengers");
  startMessengerWorker();
  const { startWebhookWorker } = await import("./modules/notifications/webhooks");
  startWebhookWorker();
  // GitHub/GitLab issue sync: the 10-minute poll and quick pushes.
  const { startIssueSyncWorker } = await import("./modules/issues/issue-sync");
  startIssueSyncWorker();
  // After a backup: the Markdown copy and the Git export of spaces (modules/api/instance-duties.ts).
  const { startBackupWorker } = await import("./modules/admin/scheduled-backup");
  const { backupFollowUps, opsSweeps } = await import("./modules/api/instance-duties");
  startBackupWorker(backupFollowUps);
  // SQLite with Litestream: a stuck replica in the bucket, every 15 minutes,
  // and Litestream's memory, every minute (modules/admin/litestream-health.ts).
  const { startLitestreamWorker } = await import("./modules/admin/litestream-health");
  startLitestreamWorker();
  const { startInactiveWorker } = await import("./modules/auth/inactive-accounts");
  startInactiveWorker();
  // Empty journal days of the last week, once a day (#547, modules/journal/journal-tidy.ts).
  const { startJournalTidyWorker } = await import("./modules/journal/journal-tidy");
  startJournalTidyWorker();
  // Accounts with an unconfirmed address marked for deletion (#436), hourly.
  const { startUnconfirmedWorker } = await import("./modules/auth/unconfirmed-deletion");
  startUnconfirmedWorker();
  // LDAP groups and account state, hourly (only with LDAP_URL).
  const { startLdapSyncWorker } = await import("./modules/auth/ldap-auth");
  startLdapSyncWorker();
  // Contacts from the LDAP directory (modules/contacts/contacts-ldap.ts), hourly by default.
  const { startContactsSyncWorker } = await import("./modules/contacts/contacts-ldap");
  startContactsSyncWorker();
  // AI properties (automatic updates, queued values) and the semantic index.
  const { startAiWorker } = await import("./modules/ai/database");
  startAiWorker();
  // Meeting notes (#199): kept audio past the workspace's retention.
  const { startMeetingWorker } = await import("./modules/meetings/meetings");
  startMeetingWorker()?.catch(() => console.error("Meeting audio cleanup failed"));
  // … and the reminder when a meeting block's calendar event starts.
  const { startMeetingReminderWorker } = await import("./modules/meetings/meeting-reminders");
  startMeetingReminderWorker(sendPush);
  // E-mail inbound capture over IMAP (INBOUND_IMAP_*), every two minutes.
  const { startInboundMailWorker } = await import("./modules/capture/inbound-mail");
  startInboundMailWorker();
  // Google / Microsoft 365 calendar sync (modules/calendar/calendar-sync.ts), every ten minutes.
  const { startCalendarSyncWorker } = await import("./modules/calendar/calendar-sync");
  startCalendarSyncWorker();
  // Operations dashboard: refusal counters, daily sweep and health alerts.
  // The sweeps of the features above admin are the list in modules/api/instance-duties.ts.
  const { startOpsWorker } = await import("./modules/admin/admin-ops");
  startOpsWorker(opsSweeps);
  // The weekly error digest for the administrators (modules/admin/error-digest.ts).
  const { startErrorDigestWorker } = await import("./modules/admin/error-digest");
  startErrorDigestWorker();
  // Usage statistics: requests per minute, active people, storage per day
  // (modules/platform/metrics.ts; FLOWPLAN_METRICS=off switches them off).
  const { startMetricsWorker } = await import("./modules/admin/metrics-worker");
  startMetricsWorker();
}

// Attach an uncaught server error to the current request for monitoring.
export async function onRequestError(cause: unknown, request: { path: string; method: string }, context: { routePath?: string; routeType?: string }) {
  const { noteRequestError, requestContext } = await import("./modules/platform/request-context");
  if (requestContext()) {
    noteRequestError(cause);
    return;
  }
  // No request context (should not happen): kept on its own, with the
  // route template – never the path as typed.
  const { captureError } = await import("./modules/platform/error-details");
  const { routeKey } = await import("./modules/platform/metrics");
  const route = String(request?.path || "").startsWith("/api/") ? routeKey(request.method, request.path) : `${/^[A-Z]{3,7}$/.test(request?.method || "") ? request.method : "GET"} (pages)`;
  captureError({ method: request?.method, route: context?.routePath ? `${route} [${String(context.routePath).slice(0, 80)}]` : route, status: 500, error: cause });
}

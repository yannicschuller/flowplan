export type WeeklyDigestPrefs = { enabled: boolean; aiSummary: boolean; timeZone: string };

export const notificationKinds = {
  mention: "Erwähnungen",
  share: "Mit dir geteilte Seiten",
  // "Zugang für jemanden anfragen" (#528, modules/workspaces/share-requests.ts): a request
  // to those who may share a page, and its outcome to who asked.
  share_request: "Zugangsanfragen für andere",
  comment: "Kommentare und Antworten",
  // "Heute fällig" (modules/tasks/doc-tasks.ts processDueTasks): every open task in
  // a document given to the person, on its due date – without any reminder
  // set, hence a kind of its own and only in the inbox by default (#1040).
  task_due: "Fällige Aufgaben",
  // Reminders someone set: of date properties (modules/databases/date-reminders.ts), page
  // reviews (modules/documents/page-review.ts) and meeting blocks (modules/meetings/meeting-reminders.ts).
  reminder: "Erinnerungen",
  // "Erinnern …" of a page or record at a chosen time (#810,
  // modules/notifications/page-reminders.ts): the person's own reminders.
  page_reminder: "Seiten-Erinnerungen",
  guest: "Gastkommentare und Gasteinträge",
  change: "Änderungen an Seiten, denen du folgst",
  automation: "Automationen in Datenbanken",
  // Workflows (#168): what a workflow sends (notify.person), and its own
  // errors, pauses and approvals – muted separately (docs/specs/workflows.md §6.4).
  workflow: "Nachrichten von Workflows",
  workflow_ops: "Fehler, Pausen und Freigaben von Workflows",
  security: "Sicherheitshinweise zu deinem Konto und deinen Seiten",
  // Incidents of the detection rules (modules/auth/security-detect.ts): only for
  // administrators, see adminOnlyKinds.
  incident: "Sicherheitsvorfälle der Instanz",
  // The daily reminder to study flashcards (modules/study/study-reminders.ts): push
  // only by default – it is no news to keep in the inbox.
  study: "Lernerinnerungen",
  // The instance's AI quota (#382, modules/ai/quota.ts): the warning and the
  // ceiling reached – only for administrators.
  ai_quota: "KI-Kontingent der Instanz",
  // Proactive warnings about the server (#1558, modules/admin-console/ops-warnings-server.ts):
  // two kinds, so each administrator chooses the channels of warnings and
  // of critical ones apart – only for administrators.
  ops_warning: "Warnungen zum Server",
  ops_critical: "Kritische Warnungen zum Server",
  // The weekly summary of new and returning server errors (modules/admin/error-digest.ts):
  // only for administrators, in the inbox by default.
  error_digest: "Wöchentliche Fehlerübersicht",
  // A visitor reported content on a public page (modules/publishing/content-reports.ts):
  // only for administrators, on every channel by default.
  content_report: "Meldungen zu öffentlichen Inhalten",
  // Chat (#951, modules/chat/chat.ts): direct messages, replies in one's threads and
  // channels set to "Alle Nachrichten". Mentions in the chat are
  // mentions. Push only by default – a chat message is no news for the
  // inbox (see inboxFreeKinds).
  chat: "Chatnachrichten",
  // Scheduled meetings (#953, modules/scheduling/): invitations, changes,
  // cancellations, the reminder before a start and a guest waiting.
  meeting: "Meetings",
  // SLA tracking (#1264, modules/sla/sla-server.ts): a record's target at risk or
  // missed – to its people and the database's owners.
  sla: "SLA-Fristen von Einträgen",
} as const;

export type NotificationKind = keyof typeof notificationKinds;

// What applies until a person changes it: what concerns them directly
// arrives everywhere; changes on followed pages and automations only in the
// inbox, so small edits do not become push messages or e-mails. The chat
// apps (Telegram, Gotify, ntfy, Matrix – modules/notifications/messengers.ts) only matter once
// a person connected one; then what concerns them directly arrives there
// too, guest activity, changes and automations not.
export type NotificationChannel = "inbox" | "push" | "email" | "messenger";

export type NotificationChannels = Record<NotificationChannel, boolean>;

export type NotificationPrefs = Record<NotificationKind, NotificationChannels>;

// From which severity an administrator hears about incidents of the
// instance (notification_prefs.min_severity of their "incident" row; none =
// all). The rules (modules/i18n/security-kinds.ts securityRules) only know "warn" and
// "critical" today, so the settings offer "all" and "critical"; "warn" stays
// valid for when rules with "info" exist.
export const incidentThresholds = ["all", "warn", "critical"] as const;

export type IncidentThreshold = (typeof incidentThresholds)[number];

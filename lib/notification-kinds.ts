// Kinds of notifications people can switch per channel (client-safe).
export const notificationKinds = {
  mention: "Erwähnungen",
  share: "Mit dir geteilte Seiten",
  // "Zugang für jemanden anfragen" (#528, lib/share-requests.ts): a request
  // to those who may share a page, and its outcome to who asked.
  share_request: "Zugangsanfragen für andere",
  comment: "Kommentare und Antworten",
  // "Heute fällig" (lib/doc-tasks.ts processDueTasks): every open task in
  // a document given to the person, on its due date – without any reminder
  // set, hence a kind of its own and only in the inbox by default (#1040).
  task_due: "Fällige Aufgaben",
  // Reminders someone set: of date properties (lib/date-reminders.ts), page
  // reviews (lib/page-review.ts) and meeting blocks (lib/meeting-reminders.ts).
  reminder: "Erinnerungen",
  // "Erinnern …" of a page or record at a chosen time (#810,
  // lib/page-reminders.ts): the person's own reminders.
  page_reminder: "Seiten-Erinnerungen",
  guest: "Gastkommentare und Gasteinträge",
  change: "Änderungen an Seiten, denen du folgst",
  automation: "Automationen in Datenbanken",
  // Workflows (#168): what a workflow sends (notify.person), and its own
  // errors, pauses and approvals – muted separately (docs/specs/workflows.md §6.4).
  workflow: "Nachrichten von Workflows",
  workflow_ops: "Fehler, Pausen und Freigaben von Workflows",
  security: "Sicherheitshinweise zu deinem Konto und deinen Seiten",
  // Incidents of the detection rules (lib/security-detect.ts): only for
  // administrators, see adminOnlyKinds.
  incident: "Sicherheitsvorfälle der Instanz",
  // The daily reminder to study flashcards (lib/study-reminders.ts): push
  // only by default – it is no news to keep in the inbox.
  study: "Lernerinnerungen",
  // The instance's AI quota (#382, lib/ai/quota.ts): the warning and the
  // ceiling reached – only for administrators.
  ai_quota: "KI-Kontingent der Instanz",
  // The weekly summary of new and returning server errors (lib/error-digest.ts):
  // only for administrators, in the inbox by default.
  error_digest: "Wöchentliche Fehlerübersicht",
  // Proactive warnings about the server (#1558, lib/ops-warnings-server.ts):
  // two kinds, so each administrator chooses the channels of warnings and
  // of critical ones apart – only for administrators.
  ops_warning: "Warnungen zum Server",
  ops_critical: "Kritische Warnungen zum Server",
  // A visitor reported content on a public page (lib/content-reports.ts):
  // only for administrators, on every channel by default.
  content_report: "Meldungen zu öffentlichen Inhalten",
  // Chat (#951, lib/chat.ts): direct messages, replies in one's threads and
  // channels set to "Alle Nachrichten". Mentions in the chat are
  // mentions. Push only by default – a chat message is no news for the
  // inbox (see inboxFreeKinds).
  chat: "Chatnachrichten",
  // Scheduled meetings (#953, lib/scheduling/): invitations, changes,
  // cancellations, the reminder before a start and a guest waiting.
  meeting: "Meetings",
  // SLA tracking (#1264, lib/sla-server.ts): a record's target at risk or
  // missed – to its people and the database's owners.
  sla: "SLA-Fristen von Einträgen",
  // Newer versions of Flowlets in the Marketplace (lib/flowlet-updates.ts):
  // to a workspace's owners, only where one switched "Täglich nachsehen" on.
  flowlet_update: "Neue Versionen von Flowlets",
} as const;
export type NotificationKind = keyof typeof notificationKinds;
// Kinds only administrators get and see in the settings.
export const adminOnlyKinds: readonly NotificationKind[] = ["incident", "ai_quota", "error_digest", "ops_warning", "ops_critical", "content_report"];
// Kinds without a row in the notification settings: they come only where
// somebody switched them on, in the inbox alone, and that switch ends them.
export const switchedKinds: readonly NotificationKind[] = ["flowlet_update"];
// Kinds whose other channels do not hang on the inbox: a study reminder is
// pushed without being kept in the inbox (notifications.push_only,
// lib/study-reminders.ts). For every other kind push, e-mail and chat apps
// carry what the inbox holds.
export const inboxFreeKinds: readonly NotificationKind[] = ["study", "chat"];
export const kindsFor = (admin: boolean) =>
  (Object.keys(notificationKinds) as NotificationKind[]).filter((kind) => (admin || !adminOnlyKinds.includes(kind)) && !switchedKinds.includes(kind));
// What applies until a person changes it: what concerns them directly
// arrives everywhere; changes on followed pages and automations only in the
// inbox, so small edits do not become push messages or e-mails. The chat
// apps (Telegram, Gotify, ntfy, Matrix – lib/messengers.ts) only matter once
// a person connected one; then what concerns them directly arrives there
// too, guest activity, changes and automations not.
export type NotificationChannel = "inbox" | "push" | "email" | "messenger";
export type NotificationChannels = Record<NotificationChannel, boolean>;
export const notificationDefaults: Record<NotificationKind, NotificationChannels> = {
  mention: { inbox: true, push: true, email: true, messenger: true },
  share: { inbox: true, push: true, email: true, messenger: true },
  share_request: { inbox: true, push: true, email: true, messenger: true },
  comment: { inbox: true, push: true, email: true, messenger: true },
  // Nobody asked for it task by task (#1040): the inbox only.
  task_due: { inbox: true, push: false, email: false, messenger: false },
  reminder: { inbox: true, push: true, email: true, messenger: true },
  page_reminder: { inbox: true, push: true, email: true, messenger: true },
  guest: { inbox: true, push: true, email: false, messenger: false },
  change: { inbox: true, push: false, email: false, messenger: false },
  automation: { inbox: true, push: false, email: false, messenger: false },
  workflow: { inbox: true, push: true, email: true, messenger: true },
  workflow_ops: { inbox: true, push: true, email: true, messenger: true },
  security: { inbox: true, push: true, email: true, messenger: true },
  incident: { inbox: true, push: true, email: true, messenger: true },
  study: { inbox: false, push: true, email: false, messenger: false },
  ai_quota: { inbox: true, push: true, email: true, messenger: false },
  error_digest: { inbox: true, push: false, email: false, messenger: false },
  // Every warning in the inbox and as push, an e-mail only when critical.
  ops_warning: { inbox: true, push: true, email: false, messenger: true },
  ops_critical: { inbox: true, push: true, email: true, messenger: true },
  content_report: { inbox: true, push: true, email: true, messenger: false },
  chat: { inbox: false, push: true, email: false, messenger: false },
  // The invitation itself comes by e-mail with its calendar file already.
  meeting: { inbox: true, push: true, email: false, messenger: true },
  // A deadline about to pass concerns the people directly.
  sla: { inbox: true, push: true, email: true, messenger: true },
  flowlet_update: { inbox: true, push: false, email: false, messenger: false },
};// SQL for "this channel is on for this person and kind": their own setting,
// else the default (table notification_defaults, filled from the map above).
// The chat-app column of a person's row may be NULL (rows saved before it
// existed): then the default applies.
export function notificationOn(channel: NotificationChannel, user: string, kind: string) {
  return `COALESCE((SELECT np.${channel} FROM notification_prefs np WHERE np.user_id=${user} AND np.kind=${kind}),(SELECT nd.${channel} FROM notification_defaults nd WHERE nd.kind=${kind}),1)=1`;
}
export type NotificationPrefs = Record<NotificationKind, NotificationChannels>;

// From which severity an administrator hears about incidents of the
// instance (notification_prefs.min_severity of their "incident" row; none =
// all). The rules (lib/security-kinds.ts securityRules) only know "warn" and
// "critical" today, so the settings offer "all" and "critical"; "warn" stays
// valid for when rules with "info" exist.
export const incidentThresholds = ["all", "warn", "critical"] as const;
export type IncidentThreshold = (typeof incidentThresholds)[number];
const severityRank = { info: 0, warn: 1, critical: 2 } as const;
export function incidentPasses(threshold: IncidentThreshold, severity: string) {
  if (threshold === "all") return true;
  return (severityRank[severity as keyof typeof severityRank] ?? 2) >= severityRank[threshold];
}

// What a notification is within its kind (notifications.subtype): the
// inbox builds its line from it and notifications.params in the reader's
// language (lib/notification-display.ts). Rows without one (older ones, and
// kinds that only have a text) show their `body`.
export const notificationSubtypes = [
  "mention", // in a page
  "record_mention", // in a record's text
  "comment_mention", // in a comment
  "comment", // a page or record comment
  "comment_text", // a comment on a passage of text
  "comment_reply", // an answer in a passage's thread
  "assignment", // a task given in a page
  "task_due", // a task due today
  "share", // a page shared with you
  "workspace_added", // added to a workspace
  "name_changed", // an administrator or workspace owner changed your name (#975)
  "share_request", // someone asks you to give a person access (#528)
  "share_request_approved", // your request for someone was approved
  "share_request_declined", // … or declined
  "date_reminder", // a date property's reminder
  "page_reminder", // "Erinnern …" of a page or record (#810)
  "approval", // a workflow asks for approval
  "incident", // a security incident of the instance
  "change", // a followed page changed
  "content_report", // a visitor reported public content (administrators)
  "server_warning", // memory, disk, CPU, errors, queues or services (administrators, #1558)
  "content_restricted", // your public page was restricted after a report
  "chat_mention", // mentioned in a chat message (#951)
  "chat_message", // a direct message, a reply in your thread, a channel you follow
  "meeting_invite", // invited to a meeting (#953)
  "meeting_update", // a meeting you are invited to changed
  "meeting_cancel", // … or was cancelled
  "meeting_reminder", // a meeting starts soon
  "booking_new", // someone booked an appointment with you (#1655)
  "booking_moved", // … moved it
  "booking_cancelled", // … or cancelled it
  "booking_ask", // a booking's event was deleted or moved in your calendar (#1666)
  "booking_entry", // … could not be entered there
  "booking_team", // you were asked to join a team booking page (#1656)
  "booking_handed", // a team's booking is yours now
  "booking_passed", // … or somebody else's
  "booking_calendar", // a calendar of your booking page is not reached: nobody can book
  "room_released", // the room of your event was given back or is taken (#1472)
  "meeting_guest", // a guest waits in a meeting's waiting room
  "call_ring", // a call in a conversation rings (#951, #952; push only)
  "call_missed", // a call rang and nobody answered (calls package, lib/calls/history.ts)
  "sla_risk", // a record's SLA target is at risk (#1264)
  "sla_missed", // … or was missed
  "files_collected", // a visitor sent files through a link to collect them (#1661)
  "results_ready", // results of a meeting or recording wait for review (#1317)
] as const;
export type NotificationSubtype = (typeof notificationSubtypes)[number];
export const isNotificationSubtype = (value: unknown): value is NotificationSubtype =>
  typeof value === "string" && (notificationSubtypes as readonly string[]).includes(value);

// The groups of the inbox: what concerns you most first.
export const notificationCategories = ["share", "meeting", "task", "mention", "comment", "security", "system"] as const;
export type NotificationCategory = (typeof notificationCategories)[number];
export function notificationCategory(kind: string | null | undefined, subtype?: string | null): NotificationCategory {
  if (subtype === "assignment" || subtype === "task_due") return "task";
  if (subtype === "approval") return "share";
  switch (kind) {
    case "mention":
      return "mention";
    case "chat":
      return "comment";
    case "comment":
    case "guest":
      return "comment";
    case "task_due":
    case "reminder":
    case "page_reminder":
    case "sla":
      return "task";
    // Scheduled meetings: a group of their own, not among the shares.
    case "meeting":
      return "meeting";
    case "share":
    case "share_request":
      return "share";
    case "security":
    case "incident":
    case "content_report":
      return "security";
    default:
      return "system";
  }
}

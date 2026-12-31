// How the inbox shows a notification: its line built in the reader's
// language from notifications.subtype and params (lib/notification-fields.ts)
// – the person who caused it, what happened, where, and a detail – plus its
// group, the main action and what counts as "the same" for collapsing.
// Rows without a subtype (older ones, kinds that only carry a text) show
// their `body` as it is (translated where the server's catalogue knows it).
import { securityDetail, securityRules, type SecurityRule } from "./security-kinds";
import { isNotificationSubtype, notificationCategory, type NotificationCategory, type NotificationSubtype } from "./notification-kinds";
import { warningText } from "./ops-warnings";
import { LOCALE_TAG } from "./locale-tag";
import type { Bootstrap } from "./types";
import { meetingWhenOf } from "./scheduling/when-text";

type Note = Bootstrap["notifications"][number];
type T = (de: string, en: string) => string;

export type NotificationLine = {
  category: NotificationCategory;
  subtype: NotificationSubtype | null;
  // The person: shown as an avatar, their name before the title.
  actor?: { id: string | null; name: string };
  // With an actor the verb phrase ("hat dich erwähnt"), else the subject.
  title: string;
  // Where it happened: a page, a workspace.
  place?: string;
  // A comment's first words, a task, a date, an incident's numbers.
  detail?: string;
  severity?: "warn" | "critical";
  // Only the body (no structured fields): show it as the line.
  plain: boolean;
};

export function notificationParams(n: Pick<Note, "params">): Record<string, string> {
  if (!n.params) return {};
  try {
    const value = JSON.parse(n.params);
    return value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, String(v ?? "")]))
      : {};
  } catch {
    return {};
  }
}

export function notificationLine(
  n: Note,
  t: T,
  members: readonly { id: string; name: string }[] = [],
  // The body as the reader should see it (components: serverMessage).
  body: (text: string) => string = (text) => text,
  // A date reminder's raw date (value, zone) in the reader's words (#1157,
  // components: formatDateValueFor with the page's language and clock);
  // without it, or for older notifications, the date as stored.
  // `clock`: the property's own time format ("12", "24"; #1276), if any.
  date?: (value: string, zone: string, clock?: string) => string,
  // A meeting's time (#1276, params start, minutes, zone) in the reader's
  // clock (components: lib/scheduling/when-text.ts meetingWhen with the
  // page's language and clock); without it, the text stored for them.
  when?: (at: number, minutes: number, zone: string, allDay?: boolean) => string,
): NotificationLine {
  const subtype = isNotificationSubtype(n.subtype) ? n.subtype : null;
  const category = notificationCategory(n.kind, subtype);
  const p = notificationParams(n);
  const severity = n.severity === "critical" || n.severity === "warn" ? n.severity : undefined;
  const actorName = (n.actor_id && members.find((m) => m.id === n.actor_id)?.name) || p.actor;
  const actor = actorName ? { id: n.actor_id || null, name: actorName } : undefined;
  const untitled = t("Ohne Titel", "Untitled");
  const page = p.page || untitled;
  const meetingTime = when ? meetingWhenOf(p) : null;
  const whenDetail = (meetingTime && when ? when(meetingTime.at, meetingTime.minutes, meetingTime.zone, meetingTime.allDay) : p.when) || undefined;
  const excerpt = n.excerpt || undefined;
  const plain = (): NotificationLine => ({ category, subtype: null, title: body(n.body || ""), severity, plain: true });
  if (!subtype) return plain();
  // A person's action: without the person known, the body says it best.
  const by = (title: string, more: Partial<NotificationLine> = {}): NotificationLine =>
    actor ? { category, subtype, actor, title, place: page, plain: false, ...more } : plain();
  switch (subtype) {
    case "mention":
      return by(t("hat dich erwähnt", "mentioned you"));
    case "record_mention":
      return by(t("hat dich in einem Eintrag erwähnt", "mentioned you in a record"));
    case "comment_mention":
      return by(t("hat dich in einem Kommentar erwähnt", "mentioned you in a comment"), { detail: excerpt });
    // Chat (#951): the channel's name stands for the page; a direct
    // message has none.
    case "chat_mention":
      return by(t("hat dich im Chat erwähnt", "mentioned you in the chat"), { detail: excerpt, place: p.channel || undefined });
    case "chat_message":
      return by(t("hat dir geschrieben", "wrote to you"), { detail: excerpt, place: p.channel || undefined });
    // Scheduled meetings (#953, lib/scheduling/): the meeting's title and
    // when it starts (in the reader's words from the params).
    case "meeting_invite":
      return { category, subtype, actor, title: t(`Einladung: ${p.meeting || untitled}`, `Invitation: ${p.meeting || untitled}`), detail: whenDetail, plain: false };
    case "meeting_update":
      return { category, subtype, actor, title: t(`Geändert: ${p.meeting || untitled}`, `Changed: ${p.meeting || untitled}`), detail: whenDetail, plain: false };
    case "meeting_cancel":
      return { category, subtype, actor, title: t(`Abgesagt: ${p.meeting || untitled}`, `Cancelled: ${p.meeting || untitled}`), detail: whenDetail, plain: false };
    case "meeting_reminder":
      // A whole day (#1994) is no hurry: the morning of the day, the evening before.
      if (p.allDay === "1") return { category, subtype, title: t(`Erinnerung: ${p.meeting || untitled}`, `Reminder: ${p.meeting || untitled}`), detail: whenDetail, plain: false };
      return { category, subtype, title: t(`Gleich: ${p.meeting || untitled}`, `Starting soon: ${p.meeting || untitled}`), detail: whenDetail, plain: false };
    // Booked appointments (#1655): the visitor has no account, so no actor.
    case "booking_new":
      return { category, subtype, title: t(`Gebucht: ${p.meeting || untitled}`, `Booked: ${p.meeting || untitled}`), detail: whenDetail, plain: false };
    case "booking_moved":
      return { category, subtype, title: t(`Verschoben: ${p.meeting || untitled}`, `Moved: ${p.meeting || untitled}`), detail: whenDetail, plain: false };
    case "booking_cancelled":
      return { category, subtype, title: t(`Abgesagt: ${p.meeting || untitled}`, `Cancelled: ${p.meeting || untitled}`), detail: whenDetail, plain: false };
    // Its event in the member's calendar (#1666, lib/appointments/calendar-events.ts).
    case "booking_ask":
      return p.found === "deleted"
        ? { category, subtype, title: t(`Im Kalender gelöscht: ${p.meeting || untitled}`, `Deleted in the calendar: ${p.meeting || untitled}`), detail: t("Buchung absagen oder behalten?", "Cancel or keep the booking?"), plain: false }
        : { category, subtype, title: t(`Im Kalender verschoben: ${p.meeting || untitled}`, `Moved in the calendar: ${p.meeting || untitled}`), detail: whenDetail || t("Buchung verschieben oder behalten?", "Move or keep the booking?"), plain: false };
    case "booking_entry":
      return { category, subtype, title: t(`Nicht in deinem Kalender: ${p.meeting || untitled}`, `Not in your calendar: ${p.meeting || untitled}`), detail: whenDetail, plain: false };
    // Team booking pages (#1656, lib/appointments/team.ts).
    case "booking_team":
      return { category, subtype, title: t(`Bist du dabei? ${p.team || untitled}`, `Are you in? ${p.team || untitled}`), detail: t("Du sollst auf einer Team-Buchungsseite buchbar sein. Das gilt erst, wenn du zustimmst.", "You are to be bookable on a team booking page. Only once you agree."), plain: false };
    case "booking_handed":
      return { category, subtype, title: t(`Jetzt dein Termin: ${p.meeting || untitled}`, `Your appointment now: ${p.meeting || untitled}`), detail: whenDetail, plain: false };
    case "booking_passed":
      return { category, subtype, title: t(`Abgegeben: ${p.meeting || untitled}`, `Handed over: ${p.meeting || untitled}`), detail: whenDetail, plain: false };
    case "booking_calendar":
      return { category, subtype, title: t(`Kalender nicht erreichbar: ${p.calendar || untitled}`, `Calendar can't be reached: ${p.calendar || untitled}`), detail: t("Solange kann niemand bei dir buchen.", "Until it can, nobody can book with you."), severity: "warn", plain: false };
    // A meeting room (#1472, lib/rooms/notify.ts): nobody checked in,
    // somebody else or its external calendar has it then, or it no longer exists.
    case "room_released":
      return {
        category,
        subtype,
        title:
          p.reason === "taken"
            ? t(`Raum ${p.room} ist dann schon belegt`, `Room ${p.room} is already taken then`)
            : p.reason === "removed"
              ? t(`Den Raum ${p.room} gibt es nicht mehr`, `Room ${p.room} no longer exists`)
              : p.reason === "external"
                ? t(`Kein Raum mehr: ${p.room} ist im externen Kalender belegt`, `No room any more: ${p.room} is taken in its external calendar`)
                : p.reason === "overlap"
                  ? t(`Raum ${p.room} ist auch im externen Kalender belegt`, `Room ${p.room} is also taken in its external calendar`)
              : t(`Raum ${p.room} wurde freigegeben, niemand hat eingecheckt`, `Room ${p.room} was released, nobody checked in`),
        detail: [p.meeting, whenDetail].filter(Boolean).join(" · ") || undefined,
        plain: false,
      };
    // Results prepared after processing (#1317, lib/ai/results.ts).
    case "results_ready": {
      const count = Number(p.count) || 0;
      return {
        category,
        subtype,
        title: count === 1 ? t("1 Ergebnis wartet auf deine Prüfung", "1 result waits for your review") : t(`${count} Ergebnisse warten auf deine Prüfung`, `${count} results wait for your review`),
        place: page,
        plain: false,
      };
    }
    case "meeting_guest":
      return { category, subtype, title: t(`Gast wartet: ${p.guest || "Gast"}`, `Guest waiting: ${p.guest || "Guest"}`), detail: p.meeting || undefined, plain: false };
    case "files_collected": {
      const who = p.guest || t("Jemand", "Somebody"),
        n = Number(p.count) || 1;
      return {
        category,
        subtype,
        title: n === 1 ? t(`${who} hat eine Datei geschickt`, `${who} sent a file`) : t(`${who} hat ${n} Dateien geschickt`, `${who} sent ${n} files`),
        detail: p.link || undefined,
        plain: false,
      };
    }
    case "call_ring":
      return by(t("ruft dich an", "is calling you"));
    // A ring nobody answered (lib/calls/history.ts).
    case "call_missed":
      return actor ? by(t("Verpasster Anruf", "Missed call")) : { category, subtype, title: t("Verpasster Anruf", "Missed call"), plain: false };
    case "comment":
      return by(t("hat kommentiert", "commented"), { detail: excerpt });
    case "comment_text":
      return by(t("hat eine Textstelle kommentiert", "commented on a passage"), { detail: excerpt });
    case "comment_reply":
      return by(t("hat auf einen Kommentar geantwortet", "replied to a comment"), { detail: excerpt });
    case "assignment":
      return by(t("hat dir eine Aufgabe gegeben", "gave you a task"), { detail: p.task });
    case "share":
      return by(t("hat eine Seite mit dir geteilt", "shared a page with you"));
    // "Zugang für jemanden anfragen" (#528): the request to those who may
    // share the page (the address and the message), and its outcome.
    case "share_request":
      return by(t("bittet um Zugang für jemanden", "asks for access for someone"), { detail: [p.email, excerpt].filter(Boolean).join(" · ") || undefined });
    case "share_request_approved":
      return by(t("hat deine Zugangsanfrage genehmigt", "approved your access request"), { detail: p.email || undefined });
    case "share_request_declined":
      return by(t("hat deine Zugangsanfrage abgelehnt", "declined your access request"), { detail: p.email || undefined });
    case "workspace_added":
      return by(t("hat dich zu einem Arbeitsbereich hinzugefügt", "added you to a workspace"), { place: p.workspace || undefined });
    // An administrator or a workspace owner changed one's name (#975):
    // both names, and the way back.
    case "name_changed":
      return by(t(`hat deinen Namen von „${p.old}“ zu „${p.name}“ geändert`, `changed your name from “${p.old}” to “${p.name}”`), {
        place: undefined,
        detail: t("Du kannst ihn jederzeit in deinen Einstellungen unter Konto & Sicherheit ändern.", "You can change it at any time in your settings under Account & security."),
      });
    case "change":
      return by(t("hat eine Seite geändert", "changed a page"));
    // Not a reminder (#1040): it comes for every task given to you on its
    // due date – the detail says so, the inbox links the switch.
    case "task_due":
      return {
        category,
        subtype,
        title: p.task ? t(`Heute fällig: ${p.task}`, `Due today: ${p.task}`) : body(n.body),
        place: [p.record, p.page].filter(Boolean).join(" · ") || undefined,
        detail: t("Keine Erinnerung – kommt für jede dir zugewiesene Aufgabe am Fälligkeitstag.", "Not a reminder – sent for every task assigned to you on its due date."),
        plain: false,
      };
    case "date_reminder":
      return {
        category,
        subtype,
        title: t(`Erinnerung: ${p.record || untitled}`, `Reminder: ${p.record || untitled}`),
        detail: ((when) => (p.field && when ? `${p.field}: ${when}` : when || undefined))(date && p.value && p.zone ? date(p.value, p.zone, p.clock || undefined) : p.date),
        plain: false,
      };
    // SLA tracking (#1264, lib/sla-server.ts): the record, the target and
    // the database.
    case "sla_risk":
    case "sla_missed": {
      const target = p.target === "response" ? t("Erste Antwort", "First response") : t("Lösung", "Resolution");
      return {
        category,
        subtype,
        title: subtype === "sla_risk" ? t(`SLA gefährdet: ${p.record || untitled}`, `SLA at risk: ${p.record || untitled}`) : t(`SLA verpasst: ${p.record || untitled}`, `SLA missed: ${p.record || untitled}`),
        place: p.page || undefined,
        detail: target,
        severity: subtype === "sla_missed" ? "warn" : undefined,
        plain: false,
      };
    }
    // "Erinnern …" (#810, lib/page-reminders.ts): the page, and the note.
    case "page_reminder":
      return { category, subtype, title: t(`Erinnerung: ${p.page || untitled}`, `Reminder: ${p.page || untitled}`), detail: p.note || undefined, plain: false };
    case "approval":
      return {
        category,
        subtype,
        title: t(`Freigabe erbeten: ${p.workflow || "Workflow"}`, `Approval requested: ${p.workflow || "Workflow"}`),
        detail: p.message || t("Bitte genehmigen oder ablehnen.", "Please approve or reject."),
        plain: false,
      };
    case "incident": {
      const rule = securityRules[p.rule as SecurityRule];
      if (!rule) return plain();
      return { category, subtype, title: t(rule.de, rule.en), detail: securityDetail(p.detail || "", t) || undefined, severity: severity ?? (rule.severity === "critical" ? "critical" : "warn"), plain: false };
    }
    // The server's own warnings (#1558, lib/ops-warnings.ts).
    case "server_warning": {
      const text = warningText(p, t, LOCALE_TAG);
      if (!text) return plain();
      return { category, subtype, title: text.title, place: text.host || undefined, detail: text.detail, severity: p.state === "end" ? undefined : (severity ?? "warn"), plain: false };
    }
    // Reports of public content (lib/content-reports.ts): a new one for the
    // administrators, and a restriction for the person who published.
    case "content_report":
    case "content_restricted": {
      // The reason's words come with the notification (reasonDe, reasonEn –
      // keys of the catalogues), so the inbox carries no table of them.
      if (!p.reasonDe) return plain();
      const reason = t(p.reasonDe, p.reasonEn || p.reasonDe);
      if (subtype === "content_report")
        return { category, subtype, title: t(`Neue Meldung: ${reason}`, `New report: ${reason}`), place: p.page || undefined, detail: p.ref || undefined, severity: p.reason === "csam" ? "critical" : "warn", plain: false };
      const what =
        p.action === "suspended"
          ? t("Inhalt eingeschränkt und Konto gesperrt", "Content restricted and account suspended")
          : p.action === "form"
            ? t("Öffentliches Formular geschlossen", "Public form closed")
            : p.action === "link"
              ? t("Freigabelink deaktiviert", "Share link disabled")
              : t("Veröffentlichung beendet", "Publication ended");
      return { category, subtype, title: what, place: p.page || undefined, detail: [t(`Grund der Meldung: ${reason}`, `Reason of the report: ${reason}`), p.note].filter(Boolean).join(" · "), severity: "warn", plain: false };
    }
  }
  return plain();
}

// The button that says what to do with it; none where opening is all.
export function notificationActionLabel(line: Pick<NotificationLine, "subtype">, t: T): string | null {
  switch (line.subtype) {
    case "incident":
      return t("Zum Vorfall", "View incident");
    case "server_warning":
      return t("Zur Überwachung", "Open monitoring");
    case "content_report":
      return t("Zur Meldung", "View report");
    case "approval":
    case "results_ready":
      return t("Prüfen", "Review||action");
    case "assignment":
    case "task_due":
      return t("Zur Aufgabe", "Open task||action");
    case "date_reminder":
    case "sla_risk":
    case "sla_missed":
      return t("Zum Eintrag", "Open record");
    case "page_reminder":
      return t("Öffnen", "Open");
    case "files_collected":
      return t("Zum Ordner", "Open folder");
    case "name_changed":
      return t("Zum Profil", "Open profile");
    case "meeting_invite":
    case "meeting_update":
    case "meeting_reminder":
    case "meeting_guest":
    case "booking_new":
    case "booking_moved":
    case "booking_ask":
    case "booking_entry":
    case "booking_handed":
      return t("Zum Meeting", "Open meeting");
    case "booking_team":
      return t("Zur Terminbuchung", "Open appointments");
    case "booking_calendar":
      return t("Zu den Kalendern", "Open calendars");
    case "comment_mention":
    case "comment":
    case "comment_text":
    case "comment_reply":
    case "chat_mention":
    case "chat_message":
      return t("Antworten", "Reply");
    case "call_missed":
      return t("Zur Unterhaltung", "Open conversation");
    default:
      return null;
  }
}

// Where a notification that nobody asked for one by one is switched off
// (#1040): "Heute fällig" leads to its own row "Fällige Aufgaben" (kind
// "task_due") among the kinds of notifications.
export function notificationSwitchOff(line: Pick<NotificationLine, "subtype">, t: T): { label: string; href: string } | null {
  if (line.subtype === "task_due")
    return { label: t("Benachrichtigungen für fällige Aufgaben ausschalten", "Turn off notifications for due tasks"), href: "#settings/notifications/kinds" };
  return null;
}

// Notifications that say the same: an incident of one rule, or one person's
// comments, changes … on one page. Others stand alone (their id).
export function similarKey(n: Note, line: NotificationLine): string {
  if (line.subtype === "incident") return `incident:${notificationParams(n).rule}`;
  if (line.subtype && line.actor && n.page_id && line.subtype !== "assignment" && line.subtype !== "approval" && line.subtype !== "share_request")
    return `${line.subtype}:${line.actor.id || line.actor.name}:${n.page_id}`;
  return n.id;
}

export function categoryLabel(category: NotificationCategory, t: T): string {
  switch (category) {
    case "mention":
      return t("Erwähnungen", "Mentions");
    case "comment":
      return t("Kommentare", "Comments");
    case "task":
      return t("Aufgaben", "Tasks");
    case "share":
      return t("Freigaben", "Shares and approvals");
    case "meeting":
      return t("Meetings", "Meetings");
    case "security":
      return t("Sicherheit", "Security");
    default:
      return t("System", "System");
  }
}

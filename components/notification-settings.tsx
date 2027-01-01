"use client";
// Settings → Benachrichtigungen: which kinds of notifications reach the
// inbox and, from there, push, e-mail and – where the instance allows any –
// chat apps (lib/messengers.ts). One card; each kind is a row with a switch
// per channel – a matrix with column heads on wide screens, a stacked card
// with labelled switches on phones. Administrators also get the incidents of
// the instance (kind "incident") with the severity they start from.
import { useT } from "./i18n";
import { useEffect, useRef, useState } from "react";
import {
  incidentThresholds,
  kindsFor,
  notificationDefaults,
  inboxFreeKinds,
  notificationKinds,
  type IncidentThreshold,
  type NotificationChannels,
  type NotificationKind,
  type NotificationPrefs,
} from "@/lib/notification-kinds";
import { securityRules } from "@/lib/security-kinds";
import { SaveState, SettingGroup, Switch, useSaveState } from "./settings-ui";

// i18n-table: 1 – what each kind is about
const kindHints: Partial<Record<NotificationKind, [string, string]>> = {
  mention: ["Jemand erwähnt dich mit @ oder weist dir eine Aufgabe zu.", "Someone @mentions you or assigns you a task."],
  share: ["Eine Seite oder ein Arbeitsbereich wurde mit dir geteilt.", "A page or workspace was shared with you."],
  share_request: [
    "Jemand bittet dich, einer weiteren Person Lesezugriff auf eine Seite zu geben, die du teilen darfst – und ob deine eigene Anfrage genehmigt wurde.",
    "Someone asks you to give another person read access to a page you may share – and whether your own request was approved.",
  ],
  comment: ["Kommentare und Antworten in deinen Unterhaltungen.", "Comments and replies in your conversations."],
  // #1040: "Heute fällig" comes without a reminder being set – say so.
  task_due: [
    "„Heute fällig“: am Morgen des Fälligkeitstags jede offene Aufgabe in einem Dokument, die dir zugewiesen ist – auch ohne eingestellte Erinnerung.",
    "“Due today”: on the morning of the due date, every open task in a document assigned to you – also without a reminder set.",
  ],
  reminder: [
    "Erinnerungen, die du an Datumseigenschaften gesetzt hast, fällige Prüfungen deiner Seiten und der Beginn verknüpfter Meetings.",
    "Reminders you set on date properties, reviews of your pages that are due and the start of linked meetings.",
  ],
  page_reminder: ["Was du dir mit „Erinnern …“ an einer Seite oder einem Eintrag vorgemerkt hast – zur gewählten Uhrzeit.", "What you set with “Remind me …” on a page or record – at the time you chose."],
  guest: ["Kommentare und Einträge über Freigabelinks und Formulare.", "Comments and records through share links and forms."],
  change: ["Jemand bearbeitet eine Seite, der du folgst – auch eigene Seiten, denen du beim Erstellen folgst.", "Someone edits a page you follow – also your own pages, which you follow when creating them."],
  automation: ["Benachrichtigungen aus Automationen in Datenbanken.", "Notifications from automations in databases."],
  sla: [
    "Wenn die Frist für die erste Antwort oder die Lösung eines Eintrags bald abläuft oder abgelaufen ist – für die Personen des Eintrags und die Verantwortlichen der Datenbank.",
    "When the deadline for a record's first response or resolution is about to pass or has passed – for the record's people and the database's owners.",
  ],
  workflow: ["Was ein Workflow dir schickt.", "What a workflow sends you."],
  workflow_ops: ["Wenn ein Workflow scheitert, pausiert oder auf deine Freigabe wartet.", "When a workflow fails, pauses or waits for your approval."],
  security: [
    "Zu deinem eigenen Konto: Anmeldung von einem neuen Gerät, falsche PIN für dein Journal, eine abgeschaltete Chat-App.",
    "About your own account: a sign-in from a new device, a wrong PIN for your journal, a chat app switched off.",
  ],
  incident: [
    "Nur für Administratoren: was die Erkennungsregeln auf der ganzen Instanz finden – Passwort-Raten, neue Adminrechte, Abtasten. Ein Tipp öffnet den Vorfall unter Einstellungen → Instanz → Sicherheit.",
    "Administrators only: what the detection rules find on the whole instance – password guessing, new admin rights, probing. A tap opens the incident under Settings → Instance → Security.",
  ],
  study: [
    "Die tägliche Erinnerung an fällige Lernkarten, zur Uhrzeit, die du unter „Lernen“ einstellst – nur wenn du an dem Tag noch nicht gelernt hast.",
    "The daily reminder of due flashcards, at the time you set under “Study” – only if you have not studied that day yet.",
  ],
  ai_quota: [
    "Nur für Administratoren: wenn das KI-Kontingent der ganzen Instanz fast oder ganz verbraucht ist. Ein Tipp öffnet Einstellungen → Instanz → KI → Kontingente.",
    "Administrators only: when the AI quota of the whole instance is almost or fully used up. A tap opens Settings → Instance → AI → Quotas.",
  ],
  error_digest: [
    "Nur für Administratoren: montags, welche Serverfehler in der letzten Woche neu waren oder wiederkamen – nur Anzahl, Route und Fehlername. Ein Tipp öffnet Einstellungen → Administration → Überwachung.",
    "Administrators only: on Mondays, which server errors were new or came back in the last week – only count, route and error name. A tap opens Settings → Administration → Monitoring.",
  ],
  ops_warning: [
    "Nur für Administratoren: wenn Arbeitsspeicher, Speicherplatz oder CPU knapp werden, viele Serverfehler auftreten oder eine Warteschlange steht – mit Entwarnung. Schwellen unter Einstellungen → Instanz → Überwachung → Betrieb.",
    "Administrators only: when memory, disk space or CPU run low, many server errors occur or a queue is stuck – with an all-clear. Thresholds under Settings → Instance → Monitoring → Operations.",
  ],
  ops_critical: [
    "Nur für Administratoren: wenn Arbeitsspeicher oder Speicherplatz fast aufgebraucht sind oder der S3-Speicher oder die Datenbank nicht antwortet – mit Entwarnung.",
    "Administrators only: when memory or disk space are almost used up, or the S3 storage or the database does not answer – with an all-clear.",
  ],
  content_report: [
    "Nur für Administratoren: wenn jemand über „Inhalt melden“ eine veröffentlichte oder geteilte Seite oder ein öffentliches Formular meldet. Ein Tipp öffnet die Meldung unter Einstellungen → Instanz → Meldungen.",
    "Administrators only: when someone reports a published or shared page or a public form through “Report content”. A tap opens the report under Settings → Instance → Reports.",
  ],
  meeting: [
    "Einladungen zu Meetings, Änderungen und Absagen, die Erinnerung vor dem Beginn und Gäste im Warteraum.",
    "Meeting invitations, changes and cancellations, the reminder before the start and guests in the waiting room.",
  ],
  chat: [
    "Direktnachrichten, Antworten in deinen Threads und Kanäle, die du auf „Alle Nachrichten“ gestellt hast. Erwähnungen im Chat zählen zu den Erwähnungen.",
    "Direct messages, replies in your threads and channels you set to “All messages”. Mentions in the chat count as mentions.",
  ],
};

// The severities the rules use (lib/security-kinds.ts): "from warning on"
// only makes sense once a rule reports less than a warning.
const offeredThresholds = incidentThresholds.filter(
  (th) => th !== "warn" || Object.values(securityRules).some((r) => (r.severity as string) === "info"),
);

type Channels = NotificationChannels;

export function NotificationSettings({
  prefs,
  onChange,
  onReset,
  mail = false,
  messenger = false,
  admin = false,
  threshold = "all",
  onThreshold,
}: {
  prefs: NotificationPrefs;
  // Administrators: the incidents of the instance and their threshold.
  admin?: boolean;
  threshold?: IncidentThreshold;
  onThreshold?: (value: IncidentThreshold) => Promise<unknown>;
  // The e-mail column: when the instance can send any. What was chosen for
  // it stays stored.
  mail?: boolean;
  // The chat-app column: when the instance allows at least one chat app.
  messenger?: boolean;
  // Rejects when saving failed; the error is shown next to the switches.
  onReset?: () => Promise<unknown>;
  // Only the switch that changed (#945): the server keeps the other
  // channels as stored, so a change made meanwhile in another tab or app
  // is not written back.
  onChange: (kind: NotificationKind, change: Partial<Channels>) => Promise<unknown>;
}) {
  const t = useT();
  const [status, run] = useSaveState();
  // Switches react at once; the saved state arrives with the next refresh.
  // While someone is clicking, an answer to an earlier click must not undo
  // later ones: the saved state is taken over only after a quiet moment.
  const [local, setLocal] = useState(prefs);
  const lastChange = useRef(0);
  useEffect(() => {
    if (Date.now() - lastChange.current > 3000) setLocal(prefs);
  }, [prefs]);
  // Saves go out one after the other, so a later click always wins.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const change = (kind: NotificationKind, value: Channels, sent: Partial<Channels>) => {
    lastChange.current = Date.now();
    setLocal((current) => ({ ...current, [kind]: value }));
    const next = queue.current.catch(() => {}).then(() => onChange(kind, sent));
    queue.current = next;
    void run(() => next);
  };
  const [localThreshold, setLocalThreshold] = useState(threshold);
  useEffect(() => {
    if (Date.now() - lastChange.current > 3000) setLocalThreshold(threshold);
  }, [threshold]);
  const changeThreshold = (value: IncidentThreshold) => {
    if (!onThreshold) return;
    lastChange.current = Date.now();
    setLocalThreshold(value);
    const next = queue.current.catch(() => {}).then(() => onThreshold(value));
    queue.current = next;
    void run(() => next);
  };
  const kinds = kindsFor(admin);
  const shown = ["inbox", "push", ...(mail ? (["email"] as const) : []), ...(messenger ? (["messenger"] as const) : [])] as const;
  const changed =
    kinds.some((kind) => shown.some((channel) => local[kind][channel] !== notificationDefaults[kind][channel])) || (admin && localThreshold !== "all");
  const thresholdNames: Record<IncidentThreshold, string> = {
    all: t("Alle Vorfälle", "All incidents"),
    warn: t("Ab Warnung", "From warnings on"),
    critical: t("Nur kritische", "Critical only"),
  };
  const allChannels = [
    { key: "inbox", name: t("Posteingang", "Inbox"), label: (kind: NotificationKind) => t(`${notificationKinds[kind]} im Posteingang`, `${t(notificationKinds[kind])} in the inbox`) },
    { key: "push", name: t("Push", "Push"), label: (kind: NotificationKind) => t(`${notificationKinds[kind]} als Push`, `${t(notificationKinds[kind])} as push`) },
    { key: "email", name: "E-Mail", label: (kind: NotificationKind) => t(`${notificationKinds[kind]} per E-Mail`, `${t(notificationKinds[kind])} by e-mail`) },
    { key: "messenger", name: t("Chat-Apps", "Chat apps"), label: (kind: NotificationKind) => t(`${notificationKinds[kind]} in Chat-Apps`, `${t(notificationKinds[kind])} in chat apps`) },
  ] as const;
  const channels = allChannels.filter((c) => (shown as readonly string[]).includes(c.key));
  return (
    <SettingGroup
      id="kinds"
      title={t("Benachrichtigungsarten", "Notification kinds")}
      description={`${t(
        "Was dich direkt betrifft, kommt standardmäßig überall an; fällige Aufgaben, Änderungen an Seiten, denen du folgst, und Automationen nur im Posteingang.",
        "What concerns you directly arrives everywhere by default; due tasks, changes on pages you follow and automations only in the inbox.",
      )}${
        mail
          ? ` ${t("Per E-Mail kommt eine Zusammenfassung, wenn eine Benachrichtigung zehn Minuten ungelesen bleibt (geteilte Seiten sofort).", "By e-mail you get a summary when a notification stays unread for ten minutes (shared pages right away).")}`
          : ""
      }${messenger ? ` ${t("Chat-Apps bekommen sie sofort, sobald du unter „Kanäle“ eine verbunden hast.", "Chat apps get them right away once you connected one under “Channels”.")}` : ""}`}
      actions={
        <>
          <SaveState status={status} />
          {onReset && changed && (
            <button
              type="button"
              className="button"
              onClick={() => {
                lastChange.current = 0;
                setLocal(notificationDefaults);
                setLocalThreshold("all");
                void run(onReset);
              }}
            >
              {t("Auf Standard zurücksetzen", "Reset to defaults")}
            </button>
          )}
        </>
      }
    >
      <div className="notif-matrix" data-columns={channels.length} role="group" aria-label={t("Benachrichtigungsarten", "Notification kinds")}>
        <div className="notif-head" aria-hidden>
          <span>{t("Art", "Kind")}</span>
          {channels.map((c) => (
            <span key={c.key}>{c.name}</span>
          ))}
        </div>
        {kinds.map((kind) => (
          // id: the inbox's "Turn off …" leads to a kind's row (#1040).
          <div className="notif-kind" key={kind} id={`kind-${kind}`}>
            <div className="setting-text">
              <span className="setting-label">{t(notificationKinds[kind])}</span>
              <small>{t(...(kindHints[kind] ?? ["", ""]))}</small>
              {kind === "incident" && onThreshold && (
                <div className="segmented notif-threshold" role="radiogroup" aria-label={t("Welche Vorfälle", "Which incidents")}>
                  {offeredThresholds.map((th) => (
                    <label key={th} data-active={localThreshold === th}>
                      <input
                        type="radio"
                        name="incident-threshold"
                        checked={localThreshold === th}
                        disabled={!local.incident.inbox}
                        onChange={() => changeThreshold(th)}
                      />
                      {thresholdNames[th]}
                    </label>
                  ))}
                </div>
              )}
            </div>
            {channels.map((c) => (
              <label className="notif-channel" key={c.key}>
                <span className="notif-channel-name">{c.name}</span>
                <Switch
                  label={c.label(kind)}
                  checked={local[kind][c.key]}
                  disabled={c.key !== "inbox" && !local[kind].inbox && !inboxFreeKinds.includes(kind)}
                  onChange={(on) =>
                    change(
                      kind,
                      c.key === "inbox" && !inboxFreeKinds.includes(kind)
                        ? { inbox: on, push: on && local[kind].push, email: on && local[kind].email, messenger: on && local[kind].messenger }
                        : { ...local[kind], [c.key]: on },
                      { [c.key]: on },
                    )
                  }
                />
              </label>
            ))}
          </div>
        ))}
      </div>
    </SettingGroup>
  );
}

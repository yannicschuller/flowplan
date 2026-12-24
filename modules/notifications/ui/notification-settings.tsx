"use client";
// Settings → Benachrichtigungen: which kinds of notifications reach the
// inbox and, from there, push, e-mail and – where the instance allows any –
// chat apps (modules/notifications/messengers.ts). One card; each kind is a row with a switch
// per channel – a matrix with column heads on wide screens, a stacked card
// with labelled switches on phones. Administrators also get the incidents of
// the instance (kind "incident") with the severity they start from.
import { useT } from "@/modules/i18n/ui/i18n";
import { useRef, useState } from "react";
import {
  incidentThresholds,
  kindsFor,
  notificationDefaults,
  inboxFreeKinds,
  notificationKinds,
  type IncidentThreshold,
  type NotificationChannel,
  type NotificationChannels,
  type NotificationKind,
  type NotificationPrefs,
} from "@/modules/platform/notification-kinds";
import { securityRules } from "@/modules/i18n/security-kinds";
import { SettingGroup } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState, Switch, useSaveState } from "@/modules/ui/ui/form-primitives";
import { ApiError, friendlyError } from "@/modules/ui/ui/ui";
import { cn } from "@/modules/ui/cn";
import { useSettingsDialog } from "@/modules/settings-kit/ui/settings-frame";
import type { CommandAnswer } from "@/modules/shared/command-answer";

// The matrix (Tailwind, unit U4+): a row per kind, a column per channel; at
// 700px and below (settings-narrow) no heads, and each switch carries its
// channel's name in a box of its own. `notif-matrix` stays for the shared
// rule that gives its switches a 44px hit area (app/globals.css).
const ROW = "display-grid items-center gap-x-3 gap-y-2 px-5.5 py-3 border-t border-t-border";
const COLUMNS = { 3: "grid-cols-[minmax(0,1fr)_repeat(3,6rem)]", 4: "grid-cols-[minmax(0,1fr)_repeat(4,5.25rem)]" } as const;

// i18n-table: 1 – what each kind is about
const kindHints = {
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
} satisfies Record<NotificationKind, [string, string]>;

// The severities the rules use (modules/i18n/security-kinds.ts): "from warning on"
// only makes sense once a rule reports less than a warning.
const offeredThresholds = incidentThresholds.filter(
  (th) => th !== "warn" || Object.values(securityRules).some((r) => ["info"].includes(r.severity)),
);

type Channels = NotificationChannels;

export function useNotificationSaves(refresh?: () => Promise<void>) {
  const [status, run] = useSaveState();
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);
  const failures = useRef(new Map<string, string>());
  const [saving, setSaving] = useState(false);
  const enqueue = <T,>(key: string, send: () => Promise<T>) => {
    if (!pending.current) failures.current.clear();
    pending.current++;
    setSaving(true);
    queue.current = queue.current.then(async () => {
      await run(async () => {
        try {
          await send();
          if (refresh) await refresh();
          if (key === "reset") failures.current.clear();
          else failures.current.delete(key);
        } catch (error) {
          failures.current.set(key, friendlyError(error instanceof ApiError && error.status >= 400 && error.status < 500 ? error : null));
        }
        const first = failures.current.values().next();
        if (!first.done) throw new Error(first.value);
      });
      if (--pending.current === 0) setSaving(false);
    });
  };
  return { status: saving ? { state: "saving" as const } : status, enqueue, saving };
}

export function NotificationSettings({
  prefs,
  refresh,
  onChange,
  onReset,
  messenger = false,
  admin = false,
  threshold = "all",
  onThreshold,
}: {
  prefs: NotificationPrefs;
  refresh?: { snapshot: NotificationPrefs; reload: () => Promise<void> };
  // Administrators: the incidents of the instance and their threshold.
  admin?: boolean;
  threshold?: IncidentThreshold;
  onThreshold?: (value: IncidentThreshold) => Promise<CommandAnswer>;
  // The chat-app column: when the instance allows at least one chat app.
  messenger?: boolean;
  // Rejects when saving failed; the error is shown next to the switches.
  onReset?: () => Promise<CommandAnswer>;
  // Only the switch that changed (#945): the server keeps the other
  // channels as stored, so a change made meanwhile in another tab or app
  // is not written back.
  onChange: (kind: NotificationKind, change: Partial<Channels>) => Promise<CommandAnswer>;
}) {
  const t = useT();
  // In the settings dialog the matrix sits flat in a block of its own: its
  // rows take the block's width, and the chat apps are above, not in a tab.
  const dialog = useSettingsDialog();
  const row = cn(ROW, dialog && "px-0");
  const { status, enqueue, saving } = useNotificationSaves(refresh?.reload);
  const [draft, setDraft] = useState(prefs);
  const [draftThreshold, setDraftThreshold] = useState(threshold);
  type SavedChannel = { kind: NotificationKind; channel: NotificationChannel; value: boolean };
  const [saved, setSaved] = useState<SavedChannel[]>([]);
  const [savedThreshold, setSavedThreshold] = useState<IncidentThreshold>();
  const [snapshot, setSnapshot] = useState(refresh?.snapshot);
  const refreshed = snapshot !== refresh?.snapshot;
  if (refreshed) setSnapshot(refresh?.snapshot);
  const waiting = refreshed ? [] : saved.filter(({ kind, channel, value }) => prefs[kind][channel] !== value);
  if (waiting.length !== saved.length) setSaved(waiting);
  if (refreshed || savedThreshold === threshold) setSavedThreshold(undefined);
  const acknowledged = { ...prefs };
  for (const { kind, channel, value } of waiting) acknowledged[kind] = { ...acknowledged[kind], [channel]: value };
  const local = saving ? draft : acknowledged;
  const localThreshold = saving ? draftThreshold : savedThreshold ?? threshold;
  const change = (kind: NotificationKind, channel: NotificationChannel, on: boolean) => {
    const disableAll = channel === "inbox" && !on && !inboxFreeKinds.includes(kind);
    const value = disableAll
      ? { inbox: false, push: false, email: false, messenger: false }
      : { ...local[kind], [channel]: on };
    setDraft({ ...local, [kind]: value });
    setDraftThreshold(localThreshold);
    enqueue(kind + "." + channel, async () => {
      await onChange(kind, { [channel]: on });
      const changedChannels = disableAll ? allChannels.map((item) => item.key) : [channel];
      setSaved((prior) => [
        ...prior.filter((item) => item.kind !== kind || !changedChannels.includes(item.channel)),
        ...changedChannels.map((key) => ({ kind, channel: key, value: value[key] })),
      ]);
    });
  };
  const changeThreshold = (value: IncidentThreshold) => {
    if (!onThreshold) return;
    setDraft(local);
    setDraftThreshold(value);
    enqueue("threshold", async () => {
      await onThreshold(value);
      setSavedThreshold(value);
    });
  };
  const kinds = kindsFor(admin);
  const shown = (["inbox", "push", "email", ...(messenger ? (["messenger"] as const) : [])] as const);
  const changed =
    kinds.some((kind) => shown.some((channel) => local[kind][channel] !== notificationDefaults[kind][channel])) || (admin && localThreshold !== "all");
  const thresholdNames = {
    all: t("Alle Vorfälle", "All incidents"),
    warn: t("Ab Warnung", "From warnings on"),
    critical: t("Nur kritische", "Critical only"),
  } satisfies Record<IncidentThreshold, string>;
  const allChannels = [
    { key: "inbox", name: t("Posteingang", "Inbox"), label: (kind: NotificationKind) => t(`${notificationKinds[kind]} im Posteingang`, `${t(notificationKinds[kind])} in the inbox`) },
    { key: "push", name: t("Push", "Push"), label: (kind: NotificationKind) => t(`${notificationKinds[kind]} als Push`, `${t(notificationKinds[kind])} as push`) },
    { key: "email", name: "E-Mail", label: (kind: NotificationKind) => t(`${notificationKinds[kind]} per E-Mail`, `${t(notificationKinds[kind])} by e-mail`) },
    { key: "messenger", name: t("Chat-Apps", "Chat apps"), label: (kind: NotificationKind) => t(`${notificationKinds[kind]} in Chat-Apps`, `${t(notificationKinds[kind])} in chat apps`) },
  ] as const;
  const channels = allChannels.filter((c) => c.key !== "messenger" || messenger);
  return (
    <SettingGroup
      id="kinds"
      title={t("Benachrichtigungsarten", "Notification kinds")}
      description={`${t(
        "Was dich direkt betrifft, kommt standardmäßig überall an; fällige Aufgaben, Änderungen an Seiten, denen du folgst, und Automationen nur im Posteingang. Per E-Mail kommt eine Zusammenfassung, wenn eine Benachrichtigung zehn Minuten ungelesen bleibt (geteilte Seiten sofort) – sofern die Instanz E-Mails versenden kann.",
        "What concerns you directly arrives everywhere by default; due tasks, changes on pages you follow and automations only in the inbox. By e-mail you get a summary when a notification stays unread for ten minutes (shared pages right away) – if the instance can send e-mail.",
      )}${messenger ? ` ${dialog ? t("Chat-Apps bekommen sie sofort, sobald du oben eine verbunden hast.", "Chat apps get them right away once you connected one above.") : t("Chat-Apps bekommen sie sofort, sobald du unter „Kanäle“ eine verbunden hast.", "Chat apps get them right away once you connected one under “Channels”.")}` : ""}`}
      actions={
        <>
          <SaveState status={status} />
          {onReset && changed && (
            <button
              type="button"
              className="button"
              onClick={() => {
                setDraft(notificationDefaults);
                setDraftThreshold("all");
                enqueue("reset", async () => {
                  await onReset();
                  setSaved(kinds.flatMap((kind) => allChannels.map(({ key }) => ({ kind, channel: key, value: notificationDefaults[kind][key] }))));
                  setSavedThreshold("all");
                });
              }}
            >
              {t("Auf Standard zurücksetzen", "Reset to defaults")}
            </button>
          )}
        </>
      }
    >
      <div className="notif-matrix display-grid" data-columns={channels.length} role="group" aria-label={t("Benachrichtigungsarten", "Notification kinds")}>
        <div
          className={cn(row, COLUMNS[messenger ? 4 : 3], "py-2.25 text-muted-foreground text-sm font-[550] [&>span:not(:first-child)]:text-center settings-narrow:hidden")}
          aria-hidden
        >
          <span>{t("Art", "Kind")}</span>
          {channels.map((c) => (
            <span key={c.key}>{c.name}</span>
          ))}
        </div>
        {kinds.map((kind) => (
          // id: the inbox's "Turn off …" leads to a kind's row (#1040).
          <div
            className={cn("notif-kind", row, COLUMNS[messenger ? 4 : 3], channels.length === 4 ? "settings-narrow:grid-cols-2" : "settings-narrow:grid-cols-3")}
            key={kind}
            id={`kind-${kind}`}
          >
            <div className="setting-text display-grid min-w-0 settings-narrow:col-span-full">
              <span className="setting-label">{t(notificationKinds[kind])}</span>
              <small>{t(...kindHints[kind])}</small>
              {kind === "incident" && onThreshold && (
                <div className="segmented mt-2" role="radiogroup" aria-label={t("Welche Vorfälle", "Which incidents")}>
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
              <label
                className="relative flex flex-row items-center gap-0 justify-center m-0 cursor-pointer settings-narrow:flex-col settings-narrow:items-start settings-narrow:gap-1.5 settings-narrow:min-h-11 settings-narrow:px-2.5 settings-narrow:py-2 settings-narrow:border settings-narrow:border-border settings-narrow:rounded-md"
                key={c.key}
              >
                <span className="absolute w-px h-px overflow-hidden [clip-path:inset(50%)] whitespace-nowrap settings-narrow:static settings-narrow:w-auto settings-narrow:h-auto settings-narrow:overflow-visible settings-narrow:[clip-path:none] settings-narrow:text-secondary-text settings-narrow:text-sm-plus settings-narrow:whitespace-normal">
                  {c.name}
                </span>
                <Switch
                  label={c.label(kind)}
                  checked={local[kind][c.key]}
                  disabled={c.key !== "inbox" && !local[kind].inbox && !inboxFreeKinds.includes(kind)}
                  onChange={(on) => change(kind, c.key, on)}
                />
              </label>
            ))}
          </div>
        ))}
      </div>
    </SettingGroup>
  );
}

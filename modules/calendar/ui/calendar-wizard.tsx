"use client";
// "Kalender verbinden" as steps (on modules/ui/ui/step-dialog.tsx). The quick
// path: paste an iCal link on the first step and "Verbinden" – it is
// tested once and shows in the journal's day bar. "Weiter einrichten" goes
// through, depending on the kind (modules/calendar/calendar-connect.ts):
//
//   iCal link   1 Art · 2 Adresse (with "Verbindung testen") · 3 Synchronisieren
//               (read only, every 30 minutes) · 4 Wo (which journal) · 5 Übersicht
//   CalDAV      1 Art · 2 Zugang (server, username, app password; "Verbinden
//               und prüfen" connects and checks at once) · 3 Synchronisieren
//               (which calendar; both ways, every ten minutes) · 4 Wo (which
//               database view, or a new database made with the sync,
//               #1752) · 5 Übersicht
//   Google, Microsoft  1 Art · 2 Anmelden (signing in at the provider leaves
//               the page; back in Flowplan the account is a tile of step 1)
//   an account already connected  1 Art · 2 Synchronisieren · 3 Wo · 4 Übersicht
//
// with the choices beside the steps (wide screens). Errors in words in the
// step they belong to. The app password stays in a password field, goes
// once to the server and is dropped from memory when it was accepted; a
// CalDAV account this wizard connected is disconnected again when it is
// left without finishing. Saving the view's sync is calendarSync.map, then
// a first run.
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import {
  ArrowsClockwise,
  CalendarBlank,
  CalendarCheck,
  CheckCircle,
  Circle,
  CloudArrowDown,
  Database as DatabaseIcon,
  DeviceMobile,
  Key,
  Link as LinkIcon,
  Notebook,
  PlugsConnected,
} from "@phosphor-icons/react";
import { deviceCalendarSettings } from "@/modules/ui/native-app";
import { providerName, type CalendarInfo, datedViews, mappingState, sameCalendar, type CalendarSyncStatus } from "@/modules/calendar/calendar-sync-view";
import {
  ICS_REFRESH_MIN,
  NEW_DATABASE,
  SYNC_INTERVAL_MIN,
  caldavPayload,
  calendarProblems,
  calendarSteps,
  emptyCalendarDraft,
  icsAddress,
  icsPayload,
  kindTiles,
  mappingPayload,
  newDatabaseTitle,
  stepProblems,
  type CalendarDraft,
  type CalendarProblem,
  type CalendarStep,
  type KindTile,
} from "@/modules/calendar/calendar-connect";
import type { Field, View } from "@/modules/shared/types";
import { cn } from "@/modules/ui/cn";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, ApiError, friendlyError } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { showToast } from "@/modules/ui/ui/toast";
import { StepDialog, type StepDialogStep } from "@/modules/ui/ui/step-dialog";
import { CALENDAR_CHANGED_EVENT, type ConnectCalendar } from "./calendar-wizard-event";
import "@/modules/calendar/ui/scheduling-wizards.css";

type T = (de: string, en: string) => string;
type Connected = { id: string; account: string; calendars: CalendarInfo[]; created: boolean };
type Change = (patch: Partial<CalendarDraft>) => void;
export type CalendarWizardPage = { id: string; title: string };
export type CalendarWizardSpace = { id: string; name: string };

function stepLabel(t: T, step: CalendarStep, kind: CalendarDraft["kind"]) {
  return {
    kind: t("Art", "Kind"),
    address: kind === "caldav" ? t("Zugang", "Access") : t("Adresse", "Address"),
    signin: t("Anmelden", "Sign in"),
    sync: t("Synchronisieren", "Sync"),
    place: t("Wo", "Where"),
    summary: t("Übersicht", "Summary"),
  }[step];
}
function problemText(t: T, p: CalendarProblem) {
  return {
    url: t("Gib einen iCal-Link ein, der mit https:// oder webcal:// beginnt.", "Enter an iCal link starting with https:// or webcal://."),
    journal: t("Wähle das Journal, in dem die Termine erscheinen.", "Choose the journal the events appear in."),
    server: t("Gib die Adresse des CalDAV-Servers ein.", "Enter the CalDAV server's address."),
    username: t("Gib deinen Benutzernamen ein.", "Enter your username."),
    password: t("Gib das App-Passwort ein.", "Enter the app password."),
    connect: t("Prüf die Verbindung mit „Verbinden und prüfen“.", "Check the connection with “Connect and check”."),
    calendar: t("Wähle einen Kalender.", "Choose a calendar."),
    database: t("Wähle eine Datenbank.", "Choose a database."),
    view: t("Wähle eine Ansicht mit Datum.", "Choose a view with a date."),
    title: t("Gib der Datenbank einen Namen.", "Give the database a name."),
    space: t("Wähle einen Bereich.", "Choose a space."),
  }[p];
}
const tileName = (t: T, tile: KindTile) =>
  tile.kind === "ics"
    ? t("iCal-Link abonnieren", "Subscribe to an iCal link")
    : tile.kind === "account"
      ? `${providerName(tile.provider!)}${tile.account ? ` · ${tile.account}` : ""}`
      : tile.kind === "caldav"
        ? t("CalDAV-Konto", "CalDAV account")
        : tile.kind === "device"
          ? t("Kalender auf diesem Gerät", "Calendars on this device")
          : providerName(tile.kind);
const tileValue = (tile: KindTile) => (tile.kind === "account" ? `account:${tile.connectionId}` : tile.kind);

export function CalendarWizard({
  journals,
  databases,
  spaces,
  demo,
  initial = {},
  onClose,
}: {
  // Journals the person may change, databases they may edit.
  journals: readonly CalendarWizardPage[];
  databases: readonly CalendarWizardPage[];
  // Where a new database can go, the suggested one first.
  spaces: readonly CalendarWizardSpace[];
  demo: boolean;
  initial?: ConnectCalendar;
  onClose: () => void;
}) {
  const t = useT();
  const [status, setStatus] = useState<CalendarSyncStatus | null>(null);
  const [loadError, setLoadError] = useState("");
  const [start] = useState(() =>
    emptyCalendarDraft({
      journalId: initial.journalId ?? journals[0]?.id ?? "",
      // Without a database there is only a new one to choose.
      pageId: initial.pageId ?? (!databases.length && spaces.length ? NEW_DATABASE : ""),
      viewId: initial.viewId ?? "",
      newSpaceId: spaces[0]?.id ?? "",
    }),
  );
  const [draft, setDraft] = useState<CalendarDraft>(start);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [missing, setMissing] = useState<CalendarProblem[]>([]);
  const [tested, setTested] = useState<{ url: string; events: number } | null>(null);
  const [connected, setConnected] = useState<Connected | null>(null);
  const [calendars, setCalendars] = useState<CalendarInfo[] | null>(null);
  const [done, setDone] = useState<ReactNode>(null);
  const urlField = useRef<HTMLInputElement>(null);
  const touched = useRef(false);
  const finished = useRef(false);

  const readStatus = useCallback(async (signal: AbortSignal) => {
    if (!demo) return api<CalendarSyncStatus>("/api/calendar-sync/status", undefined, {}, signal);
  }, [demo]);
  useAbortableTask(readStatus, {
    onSuccess: (s) => {
      if (!s) return;
      setStatus(s);
      // Opened from a database (or without a journal for an iCal link):
      // an account first, when there is one.
      if ((initial.pageId || !journals.length) && !touched.current) {
        const first = s.connections.find((c) => c.sync !== false);
        if (first) setDraft((d) => ({ ...d, kind: "account", connectionId: first.id }));
        else if (s.providers.some((p) => p.id === "caldav" && p.configured)) setDraft((d) => ({ ...d, kind: "caldav" }));
      }
    },
    onError: (e) => setLoadError(friendlyError(e instanceof ApiError || e instanceof TypeError ? e : undefined)),
  });

  // The calendars of the account chosen (a connected CalDAV account brings its own).
  const connectionId = draft.connectionId;
  const readCalendars = useCallback(async (signal: AbortSignal) => {
    if (connectionId && draft.kind === "account")
      return api<{ calendars: CalendarInfo[] }>(`/api/calendar-sync/calendars?connection=${connectionId}`, undefined, {}, signal);
  }, [connectionId, draft.kind]);
  useAbortableTask(readCalendars, {
    onStart: () => {
      if (connectionId && draft.kind === "account") setCalendars(null);
    },
    onSuccess: (r) => {
      if (!r) return;
      setCalendars(r.calendars);
      const pick = r.calendars.find((c) => c.primary) ?? r.calendars[0];
      setDraft((d) => (d.calendarId || d.kind !== "account" || d.connectionId !== connectionId ? d : { ...d, calendarId: pick?.id ?? "", calendarName: pick?.name ?? "" }));
    },
    onError: (e) => {
      setCalendars([]);
      setError(friendlyError(e instanceof ApiError || e instanceof TypeError ? e : undefined));
    },
  });

  const ids = calendarSteps(draft.kind);
  const deviceSettings = deviceCalendarSettings();
  const current = ids[Math.min(step, ids.length - 1)];
  const tiles = kindTiles(status, { journals: journals.length, demo, device: !!deviceSettings });
  const dirty = !!done || JSON.stringify(draft) !== JSON.stringify(start) || !!connected;

  const change: Change = (patch) => {
    touched.current = true;
    setError("");
    setMissing([]);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const chooseKind = (tile: KindTile) => {
    touched.current = true;
    setError("");
    setMissing([]);
    setTested(null);
    setDraft((d) => ({
      ...emptyCalendarDraft({ kind: tile.kind, journalId: d.journalId, pageId: d.pageId, viewId: d.viewId, newSpaceId: d.newSpaceId }),
      icsUrl: d.icsUrl,
      // A CalDAV account connected here stays chosen while CalDAV is.
      ...(tile.kind === "account" ? { connectionId: tile.connectionId! } : tile.kind === "caldav" && connected ? { connectionId: connected.id, calendarId: d.calendarId, calendarName: d.calendarName } : {}),
    }));
  };

  // Leaving without finishing: an account connected here is disconnected again.
  const disconnect = (id: string) =>
    api("/api/command", { action: "calendarSync.disconnect", connectionId: id }).catch((e) => {
      showToast({
        tone: "error",
        text: `CalDAV · ${t("Trennen", "Disconnect")}`,
        detail: friendlyError(e instanceof ApiError || e instanceof TypeError ? e : undefined),
      });
    });
  const close = (then?: () => void) => {
    const finish = () => {
      window.dispatchEvent(new Event(CALENDAR_CHANGED_EVENT));
      onClose();
      then?.();
    };
    if (connected?.created && !finished.current) {
      setBusy(true);
      disconnect(connected.id).then(finish).catch((e) => {
        setBusy(false);
        setError(friendlyError(e instanceof Error ? e : undefined));
      });
    } else finish();
  };

  const testIcs = async () => {
    const { url, problem } = icsAddress(draft.icsUrl);
    if (problem) return setMissing(["url"]);
    setBusy(true);
    setError("");
    setTested(null);
    const work = async () => {
      const r = await api<{ url: string; events: number }>("/api/calendar-sync/ics-test", { url });
      setTested({ url: r.url, events: r.events });
      return r;
    };
    return await work().finally(() => {
      setBusy(false);
    });
  };
  const connectCaldav = async () => {
    const problems = stepProblems(draft, "address").filter((p) => p !== "connect");
    if (problems.length) return setMissing(problems);
    setBusy(true);
    setError("");
    const work = async () => {
      const r = await api<{ id: string; account: string; calendars: CalendarInfo[] }>("/api/calendar-sync/caldav", caldavPayload(draft));
      const created = !status?.connections.some((c) => c.id === r.id);
      // Another account than the one connected here before: that one goes again.
      if (connected?.created && connected.id !== r.id) await disconnect(connected.id);
      setConnected({ ...r, created: connected?.id === r.id ? connected.created : created });
      setCalendars(r.calendars);
      const pick = r.calendars.find((c) => c.primary) ?? r.calendars[0];
      // Accepted: the password is not kept any longer.
      setDraft((d) => ({ ...d, password: "", connectionId: r.id, calendarId: pick?.id ?? "", calendarName: pick?.name ?? "" }));
    };
    await work().finally(() => {
      setBusy(false);
    });
  };

  const submit = async () => {
    if (busy) return;
    // Chosen in the app's own settings, which open over the page.
    if (draft.kind === "device") {
      close(deviceSettings ?? undefined);
      return;
    }
    if (draft.kind === "google" || draft.kind === "microsoft") {
      finished.current = true;
      window.location.assign(`/api/calendar-sync/connect/${draft.kind}`);
      return;
    }
    const problems = step === 0 && draft.kind === "ics" ? [...stepProblems(draft, "kind").map((problem) => ({ problem, step: "kind" as const })), ...stepProblems(draft, "place").map((problem) => ({ problem, step: "place" as const }))] : calendarProblems(draft);
    if (problems.length) {
      setMissing(problems.map((p) => p.problem));
      const at = ids.indexOf(problems[0].step);
      if (at >= 0 && at !== step) setStep(at);
      if (problems[0].problem === "url" && step === 0) urlField.current?.focus();
      return;
    }
    setError("");
    if (draft.kind === "ics") {
      const ok = tested && tested.url === icsAddress(draft.icsUrl).url ? tested : await testIcs();
      if (!ok) return;
      setBusy(true);
      try {
        await api("/api/command", icsPayload(draft));
        finished.current = true;
        const journal = journals.find((j) => j.id === draft.journalId)?.title || t("Journal", "Journal");
        showToast({ text: t("Kalender verbunden.", "Calendar connected.") });
        setDone(
          <DoneView onDone={close}>
            {t(
              `Die Termine (${ok.events}) erscheinen in der Tagesleiste von „${journal}“ – K-Note holt sie höchstens alle ${ICS_REFRESH_MIN} Minuten neu. Ändern oder entfernen kannst du den Link in den Journal-Einstellungen unter „Termine aus“.`,
              `The events (${ok.events}) appear in the day bar of “${journal}” – K-Note fetches them again at most every ${ICS_REFRESH_MIN} minutes. Change or remove the link in the journal settings under “Appointments from”.`,
            )}
          </DoneView>,
        );
      } catch (e) {
        setError(`${friendlyError(e instanceof ApiError || e instanceof TypeError ? e : undefined)} ${t("Der Link wurde nicht gespeichert.", "The link was not saved.")}`);
      }
      setBusy(false);
      return;
    }
    // A view of a database with one of the account's calendars.
    setBusy(true);
    const taken = status?.mappings.find((m) => m.connectionId === draft.connectionId && sameCalendar(m.calendarId, draft.calendarId) && !(m.pageId === draft.pageId && m.viewId === draft.viewId));
    let saved: { id: string };
    try {
      saved = await api<{ id: string }>("/api/command", mappingPayload(draft, { move: !!taken }));
    } catch (e) {
      setBusy(false);
      setError(
        `${friendlyError(e instanceof ApiError || e instanceof TypeError ? e : undefined)} ${connected?.created ? t("Das Konto ist verbunden, die Ansicht wird aber nicht synchronisiert.", "The account is connected, but the view is not synced.") : t("Nichts wurde geändert.", "Nothing was changed.")}`,
      );
      return;
    }
    finished.current = true;
    let first = "";
    try {
      await api("/api/calendar-sync/run", { id: saved.id });
    } catch (e) {
      first = friendlyError(e instanceof ApiError || e instanceof TypeError ? e : undefined);
    }
    setBusy(false);
    showToast({ text: t("Kalender verbunden.", "Calendar connected.") });
    setDone(
      <DoneView onDone={close} failed={first}>
        {first
          ? t(
              `Verbunden – die erste Synchronisierung ist fehlgeschlagen. K-Note versucht es alle ${SYNC_INTERVAL_MIN} Minuten wieder; den Stand siehst du in der Datenbank unter „Kalender-Sync“.`,
              `Connected – the first sync failed. K-Note tries again every ${SYNC_INTERVAL_MIN} minutes; the database's “Calendar sync” shows where it stands.`,
            )
          : t(
              `Verbunden und synchronisiert. Ab jetzt alle ${SYNC_INTERVAL_MIN} Minuten in beide Richtungen; beenden kannst du es in der Datenbank unter „Kalender-Sync“ oder in den Einstellungen.`,
              `Connected and synced. From now on every ${SYNC_INTERVAL_MIN} minutes both ways; end it in the database's “Calendar sync” or in the settings.`,
            )}
      </DoneView>,
    );
  };

  const canGo = (s: CalendarStep) => stepProblems(draft, s).length === 0;
  const content = {
    kind: <KindStep tiles={tiles} draft={draft} change={change} choose={chooseKind} urlField={urlField} journals={journals} missing={missing} loading={!status && !demo && !loadError} />,
    address:
      draft.kind === "caldav" ? (
        <CaldavStep draft={draft} change={change} busy={busy} connected={connected} onConnect={() => {
          connectCaldav().catch((e) => setError(friendlyError(e instanceof ApiError || e instanceof TypeError ? e : undefined)));
        }} missing={missing} />
      ) : (
        <IcsStep draft={draft} change={change} busy={busy} tested={tested} onTest={async () => {
          try {
            return !!(await testIcs());
          } catch (e) {
            setError(friendlyError(e instanceof ApiError || e instanceof TypeError ? e : undefined));
            return false;
          }
        }} missing={missing} />
      ),
    signin: <SignInStep kind={draft.kind} />,
    sync: <SyncStep draft={draft} change={change} calendars={draft.kind === "caldav" ? (connected?.calendars ?? null) : calendars} status={status} />,
    place: <PlaceStep draft={draft} change={change} journals={journals} databases={databases} spaces={spaces} />,
    summary: <Choices draft={draft} journals={journals} databases={databases} status={status} connected={connected} calendars={draft.kind === "caldav" ? (connected?.calendars ?? null) : calendars} full />,
  } satisfies Record<CalendarStep, ReactNode>;
  const steps: StepDialogStep[] = ids.map((id) => ({
    id,
    label: stepLabel(t, id, draft.kind),
    content: content[id],
    canContinue: id === "kind" ? (draft.kind === "ics" ? !tiles[0]?.disabled : true) : canGo(id),
    skippable: id === "sync" && draft.kind === "ics",
  }));
  const signIn = draft.kind === "google" || draft.kind === "microsoft";
  return (
    <StepDialog
      title={t("Kalender verbinden", "Connect a calendar")}
      className="calendar-wizard calendar-narrow:[&_:is(input,select)]:text-[1rem]"
      steps={steps}
      step={Math.min(step, ids.length - 1)}
      onStepChange={(n) => {
        setMissing([]);
        setStep(n);
      }}
      firstFocus={draft.kind === "ics" ? urlField : undefined}
      quick={draft.kind === "ics" ? { continueLabel: t("Weiter einrichten", "Continue setting up"), submitLabel: t("Verbinden", "Connect") } : undefined}
      submitLabel={draft.kind === "device" ? t("App-Einstellungen öffnen", "Open app settings") : signIn ? t(`Bei ${providerName(draft.kind)} anmelden`, `Sign in with ${providerName(draft.kind)}`) : t("Verbinden", "Connect")}
      submitDisabled={draft.kind === "ics" && step === 0 && !draft.icsUrl.trim()}
      busy={busy}
      busyLabel={t("Verbinde …", "Connecting …")}
      dirty={dirty}
      {...(connected?.created
        ? {
            discardText: t("Abbrechen? Das CalDAV-Konto wird wieder getrennt, nichts wird synchronisiert.", "Cancel? The CalDAV account is disconnected again, nothing is synced."),
            discardLabel: t("Trennen", "Disconnect"),
          }
        : {})}
      onSubmit={() => {
        submit().catch((e) => setError(friendlyError(e instanceof ApiError || e instanceof TypeError ? e : undefined)));
      }}
      onClose={() => close()}
      aside={current !== "summary" && current !== "kind" ? <Choices draft={draft} journals={journals} databases={databases} status={status} connected={connected} calendars={draft.kind === "caldav" ? (connected?.calendars ?? null) : calendars} /> : undefined}
      note={
        error || loadError ? (
          <p className="step-dialog-failed m-0 py-fixed-10 px-fixed-12 bg-danger-soft text-danger text-sm-plus" role="alert">
            {error || loadError}
          </p>
        ) : missing.length ? (
          <p className="step-dialog-failed m-0 py-fixed-10 px-fixed-12 bg-danger-soft text-danger text-sm-plus" role="alert">
            {[...new Set(missing)].map((p) => problemText(t, p)).join(" ")}
          </p>
        ) : null
      }
      done={done ?? undefined}
    />
  );
}

type StepProps = { draft: CalendarDraft; change: Change };

const STEP = cn("display-grid min-w-0 gap-3.5");
const FIELD = cn("m-0 display-grid min-w-0 gap-1.5 font-[550]");
const FACT_ROW = cn("display-grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 calendar-narrow:grid-cols-1 calendar-narrow:gap-0.5");
const NOTE = cn("m-0 rounded-[0.5rem] border border-border bg-surface px-3 py-2.5 text-sm-plus text-secondary-text");

function KindStep({
  tiles,
  draft,
  change,
  choose,
  urlField,
  journals,
  missing,
  loading,
}: StepProps & { tiles: KindTile[]; choose: (tile: KindTile) => void; urlField: React.RefObject<HTMLInputElement | null>; journals: readonly CalendarWizardPage[]; missing: CalendarProblem[]; loading: boolean }) {
  const t = useT();
  const name = useId();
  const hint = useId();
  const chosen = draft.kind === "account" ? `account:${draft.connectionId}` : draft.kind;
  const icon = (tile: KindTile, on: boolean) => {
    const weight = on ? "fill" : "duotone";
    if (tile.kind === "ics") return <LinkIcon size={26} weight={weight} aria-hidden />;
    if (tile.kind === "caldav") return <Key size={26} weight={weight} aria-hidden />;
    if (tile.kind === "device") return <DeviceMobile size={26} weight={weight} aria-hidden />;
    if (tile.kind === "account") return <PlugsConnected size={26} weight={weight} aria-hidden />;
    return <CalendarCheck size={26} weight={weight} aria-hidden />;
  };
  const text = (tile: KindTile) =>
    tile.kind === "ics"
      ? journals.length
        ? t("Termine eines Kalenders in der Tagesleiste deines Journals – nur lesen.", "A calendar's events in your journal's day bar – read only.")
        : t("Dafür braucht es ein Journal, in dem du schreiben darfst.", "This needs a journal you may write in.")
      : tile.kind === "device"
        ? t("Nur lesen: Wähle sie in den App-Einstellungen aus.", "Read only: choose them in the app settings.")
        : tile.kind === "account"
        ? t("Schon verbunden: einen Kalender davon mit einer Ansicht synchronisieren.", "Connected already: sync one of its calendars with a view.")
        : tile.kind === "caldav"
          ? t("Nextcloud, iCloud, Fastmail, mailbox.org … – in beide Richtungen.", "Nextcloud, iCloud, Fastmail, mailbox.org … – both ways.")
          : t("Anmelden beim Anbieter – in beide Richtungen.", "Sign in with the provider – both ways.");
  return (
    <div className={STEP}>
      <fieldset className="m-0 display-grid min-w-0 gap-2.5 border-0 p-0">
        <legend className="wizard-hint text-secondary-text text-sm-plus leading-body mb-2.5 p-0">{t("Welche Art von Kalender?", "What kind of calendar?")}</legend>
        <div className="assistant-tiles display-grid gap-fixed-10 wizard-tiles calendar-narrow:grid-cols-1">
          {tiles.map((tile) => {
            const value = tileValue(tile);
            const on = chosen === value;
            return (
              <label key={value} className="assistant-tile relative gap-fixed-10 wizard-tile data-disabled:cursor-default data-disabled:opacity-60" data-checked={on || undefined} data-kind={tile.kind} data-disabled={tile.disabled || undefined}>
                <input type="radio" name={name} value={value} checked={on} disabled={tile.disabled} onChange={() => choose(tile)} />
                {icon(tile, on)}
                <span className="wizard-tile-text display-grid gap-fixed-2 min-w-0">
                  <span>{tileName(t, tile)}</span>
                  <small>{text(tile)}</small>
                </span>
                <span className="assistant-tile-check flex" aria-hidden>
                  {on ? <CheckCircle size={20} weight="fill" /> : <Circle size={20} />}
                </span>
              </label>
            );
          })}
        </div>
        {loading && <p className="wizard-hint text-secondary-text text-sm-plus leading-body">{t("Lädt die Konten …", "Loading the accounts …")}</p>}
      </fieldset>
      {draft.kind === "ics" && !tiles[0]?.disabled && (
        <div className="display-grid gap-2 pt-1">
          <label className={FIELD}>
            {t("iCal-Link", "iCal link")}
            <input
              ref={urlField}
              autoFocus
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              maxLength={1000}
              value={draft.icsUrl}
              aria-describedby={hint}
              aria-invalid={missing.includes("url") || undefined}
              placeholder="https://… .ics"
              onChange={(e) => change({ icsUrl: e.target.value })}
            />
          </label>
          <p id={hint} className="wizard-hint text-secondary-text text-sm-plus leading-body">
            {t(
              `Z. B. die „Geheime Adresse im iCal-Format“ aus Google Kalender. „Verbinden“ prüft den Link und zeigt die Termine im Journal „${journals.find((j) => j.id === draft.journalId)?.title || journals[0]?.title || ""}“ – „Weiter einrichten“ lässt dich das Journal wählen.`,
              `E.g. the “Secret address in iCal format” from Google Calendar. “Connect” checks the link and shows the events in the journal “${journals.find((j) => j.id === draft.journalId)?.title || journals[0]?.title || ""}” – “Continue setting up” lets you choose the journal.`,
            )}
          </p>
        </div>
      )}
    </div>
  );
}

function IcsStep({ draft, change, busy, tested, onTest, missing }: StepProps & { busy: boolean; tested: { url: string; events: number } | null; onTest: () => Promise<boolean>; missing: CalendarProblem[] }) {
  const t = useT();
  const current = tested && tested.url === icsAddress(draft.icsUrl).url;
  return (
    <div className={STEP}>
      <label className={FIELD}>
        {t("iCal-Link", "iCal link")}
        <input
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          maxLength={1000}
          value={draft.icsUrl}
          aria-invalid={missing.includes("url") || undefined}
          placeholder="https://… .ics"
          onChange={(e) => change({ icsUrl: e.target.value })}
        />
      </label>
      <p className="wizard-hint text-secondary-text text-sm-plus leading-body">
        {t(
          "Google Kalender: Einstellungen des Kalenders → „Geheime Adresse im iCal-Format“. Outlook: Kalender veröffentlichen → ICS-Link. Apple: Kalender teilen → Öffentlicher Kalender. Wer den Link hat, sieht die Termine – teile ihn sonst mit niemandem.",
          "Google Calendar: the calendar's settings → “Secret address in iCal format”. Outlook: publish a calendar → ICS link. Apple: share a calendar → public calendar. Whoever has the link sees the events – share it with nobody else.",
        )}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <ConfirmButton className="button" disabled={busy || !!icsAddress(draft.icsUrl).problem} icon={<CloudArrowDown size={15} aria-hidden />} done={t("Verbunden", "Connected")} onClick={onTest}>
          {t("Verbindung testen", "Test the connection")}
        </ConfirmButton>
        {current && (
          <p className="m-0 inline-flex items-center gap-1.5 text-sm-plus text-ok" role="status">
            <CheckCircle size={16} weight="fill" aria-hidden /> {t(`Erreichbar – ${tested!.events} Termine gefunden.`, `Reachable – ${tested!.events} events found.`)}
          </p>
        )}
      </div>
    </div>
  );
}

function CaldavStep({ draft, change, busy, connected, onConnect, missing }: StepProps & { busy: boolean; connected: Connected | null; onConnect: () => void; missing: CalendarProblem[] }) {
  const t = useT();
  const ok = connected && draft.connectionId === connected.id;
  return (
    <div className={STEP}>
      <label className={FIELD}>
        {t("Server-Adresse", "Server address")}
        <input
          type="text"
          inputMode="url"
          autoComplete="url"
          spellCheck={false}
          maxLength={2000}
          value={draft.server}
          disabled={busy}
          aria-invalid={missing.includes("server") || undefined}
          placeholder="https://cloud.example.org"
          onChange={(e) => change({ server: e.target.value, connectionId: "", calendarId: "" })}
        />
        <small className="wizard-hint text-secondary-text text-sm-plus leading-body font-normal">
          {t(
            "Die Adresse des Servers genügt meist (z. B. caldav.icloud.com, caldav.fastmail.com, dav.mailbox.org oder deine Nextcloud) – die Kalender werden gesucht.",
            "The server's address is usually enough (e.g. caldav.icloud.com, caldav.fastmail.com, dav.mailbox.org or your Nextcloud) – the calendars are looked up.",
          )}
        </small>
      </label>
      <label className={FIELD}>
        {t("Benutzername", "Username")}
        <input
          autoComplete="username"
          spellCheck={false}
          maxLength={300}
          value={draft.username}
          disabled={busy}
          aria-invalid={missing.includes("username") || undefined}
          onChange={(e) => change({ username: e.target.value, connectionId: "", calendarId: "" })}
        />
      </label>
      <label className={FIELD}>
        {t("App-Passwort", "App password")}
        <input
          type="password"
          autoComplete="new-password"
          maxLength={1000}
          value={draft.password}
          disabled={busy}
          aria-invalid={missing.includes("password") || undefined}
          placeholder={ok ? t("Gespeichert – nur zum Ändern neu eingeben", "Saved – enter again only to change it") : undefined}
          onChange={(e) => change({ password: e.target.value, ...(!ok && { connectionId: "", calendarId: "" }) })}
        />
        <small className="wizard-hint text-secondary-text text-sm-plus leading-body font-normal">
          {t(
            "Erstelle dafür beim Anbieter ein eigenes App-Passwort (bei iCloud Pflicht). K-Note speichert es verschlüsselt und nutzt es nur für die Synchronisierung.",
            "Create an app password of its own for this at your provider (required for iCloud). K-Note stores it encrypted and only uses it for the sync.",
          )}
        </small>
      </label>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button type="button" className="button" disabled={busy || (!!ok && !draft.password) || !draft.server.trim() || !draft.username.trim() || !draft.password} onClick={onConnect}>
          <PlugsConnected size={15} aria-hidden /> {busy ? t("Verbinde …", "Connecting …") : t("Verbinden und prüfen", "Connect and check")}
        </button>
        {ok && (
          <p className="m-0 inline-flex items-center gap-1.5 text-sm-plus text-ok" role="status">
            <CheckCircle size={16} weight="fill" aria-hidden /> {t(`${connected!.account} verbunden (${connected!.calendars.length} Kalender).`, `${connected!.account} connected (${connected!.calendars.length} calendars).`)}
          </p>
        )}
      </div>
    </div>
  );
}

function SignInStep({ kind }: { kind: CalendarDraft["kind"] }) {
  const t = useT();
  const name = kind === "google" || kind === "microsoft" ? providerName(kind) : "";
  return (
    <div className={STEP}>
      <p className="wizard-hint text-secondary-text text-sm-plus leading-body">
        {t(
          `Du meldest dich bei ${name} an und erlaubst den Zugriff auf deine Kalender. Danach bist du zurück in K-Note: Öffne „Kalender verbinden“ noch einmal, wähle das neue Konto und dann, welcher Kalender mit welcher Ansicht synchronisiert wird.`,
          `You sign in with ${name} and allow access to your calendars. Then you are back in K-Note: open “Connect a calendar” again, choose the new account and then which calendar is synced with which view.`,
        )}
      </p>
      <p className="wizard-hint text-secondary-text text-sm-plus leading-body">{t("K-Note sieht dein Passwort dort nie.", "K-Note never sees your password there.")}</p>
    </div>
  );
}

function SyncStep({ draft, change, calendars, status }: StepProps & { calendars: CalendarInfo[] | null; status: CalendarSyncStatus | null }) {
  const t = useT();
  if (draft.kind === "ics")
    return (
      <div className={STEP}>
        <dl className="m-0 display-grid gap-2.5">
          <div className={FACT_ROW}>
            <dt className="font-medium text-secondary-text">{t("Richtung", "Direction")}</dt>
            <dd className="m-0">{t("Nur lesen: vom Kalender ins Journal", "Read only: from the calendar into the journal")}</dd>
          </div>
          <div className={FACT_ROW}>
            <dt className="font-medium text-secondary-text">{t("Wie oft", "How often")}</dt>
            <dd className="m-0">{t(`Höchstens alle ${ICS_REFRESH_MIN} Minuten, wenn du das Journal öffnest`, `At most every ${ICS_REFRESH_MIN} minutes, when you open the journal`)}</dd>
          </div>
          <div className={FACT_ROW}>
            <dt className="font-medium text-secondary-text">{t("Was", "What")}</dt>
            <dd className="m-0">{t("Alle Termine des Links, auch Wiederholungen – in der Tagesleiste des jeweiligen Tages", "All events of the link, repeats included – in the day bar of their day")}</dd>
          </div>
        </dl>
        <p className="wizard-hint text-secondary-text text-sm-plus leading-body">{t("Termine in beide Richtungen synchronisierst du mit einem CalDAV-, Google- oder Microsoft-Konto.", "To sync events both ways, use a CalDAV, Google or Microsoft account.")}</p>
      </div>
    );
  const taken = status?.mappings.find((m) => m.connectionId === draft.connectionId && sameCalendar(m.calendarId, draft.calendarId) && !(m.pageId === draft.pageId && m.viewId === draft.viewId));
  return (
    <div className={STEP}>
      <label className={FIELD}>
        {t("Kalender", "Calendar")}
        <Select
          aria-label={t("Kalender", "Calendar")}
          value={draft.calendarId}
          disabled={!calendars?.length}
          onChange={(e) => change({ calendarId: e.target.value, calendarName: calendars?.find((c) => c.id === e.target.value)?.name ?? "" })}
        >
          {!calendars && <option value="">{t("Lädt …", "Loading …")}</option>}
          {(calendars ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </label>
      {taken && (
        <p className={NOTE} role="note">
          {t(
            `Dieser Kalender wird schon mit „${taken.pageTitle}${taken.viewName ? ` · ${taken.viewName}` : ""}“ synchronisiert – „Verbinden“ verschiebt die Synchronisierung hierher.`,
            `This calendar is already synced with “${taken.pageTitle}${taken.viewName ? ` · ${taken.viewName}` : ""}” – “Connect” moves the sync here.`,
          )}
          {mappingState(taken) === "error" && ` ${t("Dort gab es zuletzt einen Fehler.", "It last failed there.")}`}
        </p>
      )}
      <dl className="m-0 display-grid gap-2.5">
        <div className={FACT_ROW}>
          <dt className="font-medium text-secondary-text">{t("Richtung", "Direction")}</dt>
          <dd className="m-0">{t("In beide Richtungen: Einträge der Ansicht erscheinen im Kalender, und was du dort erstellst, verschiebst oder löschst, landet in der Datenbank", "Both ways: the view's records appear in the calendar, and what you add, move or delete there lands in the database")}</dd>
        </div>
        <div className={FACT_ROW}>
          <dt className="font-medium text-secondary-text">{t("Wie oft", "How often")}</dt>
          <dd className="m-0">{t(`Alle ${SYNC_INTERVAL_MIN} Minuten, und jederzeit mit „Jetzt synchronisieren“`, `Every ${SYNC_INTERVAL_MIN} minutes, and any time with “Sync now”`)}</dd>
        </div>
        <div className={FACT_ROW}>
          <dt className="font-medium text-secondary-text">{t("Was", "What")}</dt>
          <dd className="m-0">{t("Titel, Datum und Zeit; das Dokument eines Eintrags als Beschreibung. Nur Einträge, die du bearbeiten darfst.", "Title, date and time; a record's document as the description. Only records you may edit.")}</dd>
        </div>
      </dl>
    </div>
  );
}

function PlaceStep({ draft, change, journals, databases, spaces }: StepProps & { journals: readonly CalendarWizardPage[]; databases: readonly CalendarWizardPage[]; spaces: readonly CalendarWizardSpace[] }) {
  const t = useT();
  const [views, setViews] = useState<{ fields: Field[]; views: View[] } | null>(null);
  const [error, setError] = useState("");
  const fresh = draft.pageId === NEW_DATABASE;
  const pageId = draft.kind === "ics" || fresh ? "" : draft.pageId;
  const readViews = useCallback(async (signal: AbortSignal) => {
    if (pageId) return api<{ database?: { fields: Field[]; views: View[] } }>(`/api/pages/${pageId}`, undefined, {}, signal);
  }, [pageId]);
  useAbortableTask(readViews, {
    onStart: () => {
      setViews(null);
      setError("");
    },
    onSuccess: (r) => {
      if (!r) return;
      const d = r.database ?? { fields: [], views: [] };
      setViews(d);
      const dated = datedViews(d.fields, d.views);
      if (!dated.some((v) => v.id === draft.viewId)) change({ viewId: (dated.find((v) => v.type === "calendar") ?? dated[0])?.id ?? "" });
    },
    onError: (e) => setError(friendlyError(e instanceof ApiError || e instanceof TypeError ? e : undefined)),
  });
  const dated = views ? datedViews(views.fields, views.views) : [];
  if (draft.kind === "ics")
    return (
      <div className={STEP}>
        <label className={FIELD}>
          {t("Journal", "Journal")}
          <Select aria-label={t("Journal", "Journal")} value={draft.journalId} onChange={(e) => change({ journalId: e.target.value })}>
            {journals.map((j) => (
              <option key={j.id} value={j.id}>
                {j.title || t("Ohne Titel", "Untitled")}
              </option>
            ))}
          </Select>
        </label>
        <p className="wizard-hint text-secondary-text text-sm-plus leading-body">
          {t(
            "Die Termine erscheinen in der Tagesleiste jedes Tages, für alle, die das Journal bearbeiten dürfen. Ein Journal hat einen iCal-Link – ein neuer ersetzt den bisherigen.",
            "The events appear in each day's day bar, for everyone who may edit the journal. A journal has one iCal link – a new one replaces the one before.",
          )}
        </p>
      </div>
    );
  return (
    <div className={STEP}>
      <label className={FIELD}>
        {t("Datenbank", "Database")}
        <Select aria-label={t("Datenbank", "Database")} value={draft.pageId} onChange={(e) => change({ pageId: e.target.value, viewId: "" })}>
          <option value="">{t("Datenbank wählen …", "Choose a database …")}</option>
          {spaces.length > 0 && <option value={NEW_DATABASE}>{t("Neue Datenbank anlegen", "Create a new database")}</option>}
          {databases.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title || t("Ohne Titel", "Untitled")}
            </option>
          ))}
        </Select>
      </label>
      {fresh && (
        <>
          <label className={FIELD}>
            {t("Name der Datenbank", "Name of the database")}
            <input value={draft.newTitle ?? draft.calendarName} maxLength={300} onChange={(e) => change({ newTitle: e.target.value })} />
          </label>
          <label className={FIELD}>
            {t("Bereich", "Space")}
            <Select aria-label={t("Bereich", "Space")} value={draft.newSpaceId} onChange={(e) => change({ newSpaceId: e.target.value })}>
              {spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </label>
        </>
      )}
      {pageId && (
        <label className={FIELD}>
          {t("Ansicht", "View")}
          <Select aria-label={t("Ansicht", "View")} value={draft.viewId} disabled={!dated.length} onChange={(e) => change({ viewId: e.target.value })}>
            {!views && <option value="">{t("Lädt …", "Loading …")}</option>}
            {dated.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </Select>
        </label>
      )}
      {pageId && views && !dated.length && <p className={NOTE}>{t("Diese Datenbank hat keine Ansicht mit Datum – füg erst eine Datumseigenschaft hinzu.", "This database has no view with a date – add a date property first.")}</p>}
      {error && <p className={NOTE}>{error}</p>}
      <p className="wizard-hint text-secondary-text text-sm-plus leading-body">
        {fresh &&
          `${t(
            "Die Datenbank wird beim Verbinden angelegt, mit Datum, Ende, Ort und einer Kalender-Ansicht. Beschreibungen landen auf der Seite des Eintrags.",
            "The database is created when you connect, with date, end, location and a calendar view. Descriptions go to the record's page.",
          )} `}
        {t(
          "Die Termine erscheinen in allen Ansichten dieser Datenbank mit Datum – Kalender, Zeitleiste, Tabelle – und in deinem Kalender-Programm. Die Synchronisierung gehört dir: andere verbinden ihren eigenen Kalender.",
          "The events appear in every view of this database with a date – calendar, timeline, table – and in your calendar app. The sync is yours: others connect their own calendar.",
        )}
      </p>
    </div>
  );
}

// The choices so far: beside the steps, and as the last step.
function Choices({
  draft,
  journals,
  databases,
  status,
  connected,
  calendars,
  full = false,
}: {
  draft: CalendarDraft;
  journals: readonly CalendarWizardPage[];
  databases: readonly CalendarWizardPage[];
  status: CalendarSyncStatus | null;
  connected: Connected | null;
  calendars: CalendarInfo[] | null;
  full?: boolean;
}) {
  const t = useT();
  const ics = draft.kind === "ics";
  const connection = status?.connections.find((c) => c.id === draft.connectionId);
  const account = ics ? "" : connected && connected.id === draft.connectionId ? `CalDAV · ${connected.account}` : connection ? `${providerName(connection.provider)} · ${connection.account}` : "–";
  const address = ics ? icsAddress(draft.icsUrl) : null;
  const host = address && !address.problem ? new URL(address.url).host : "–";
  const calendar = calendars?.find((c) => c.id === draft.calendarId)?.name || draft.calendarName || "–";
  const rows: { key: string; icon: ReactNode; label: string; value: string }[] = ics
    ? [
        { key: "source", icon: <LinkIcon size={15} />, label: t("iCal-Link", "iCal link"), value: host },
        { key: "direction", icon: <ArrowsClockwise size={15} />, label: t("Richtung", "Direction"), value: t("Nur lesen", "Read only") },
        { key: "place", icon: <Notebook size={15} />, label: t("Journal", "Journal"), value: journals.find((j) => j.id === draft.journalId)?.title || "–" },
      ]
    : [
        { key: "account", icon: <Key size={15} />, label: t("Konto", "Account"), value: account },
        { key: "calendar", icon: <CalendarBlank size={15} />, label: t("Kalender", "Calendar"), value: calendar },
        { key: "direction", icon: <ArrowsClockwise size={15} />, label: t("Richtung", "Direction"), value: t(`Beide Richtungen, alle ${SYNC_INTERVAL_MIN} Min.`, `Both ways, every ${SYNC_INTERVAL_MIN} min`) },
        { key: "place", icon: <DatabaseIcon size={15} />, label: t("Datenbank", "Database"), value: draft.pageId === NEW_DATABASE ? `${newDatabaseTitle(draft) || "–"} (${t("neu", "new")})` : databases.find((d) => d.id === draft.pageId)?.title || "–" },
      ];
  return (
    <aside className={cn("mw-summary display-grid gap-fixed-6 min-w-0", full && "full")} aria-label={full ? undefined : t("Deine Auswahl", "Your choices")}>
      {!full && (
        <p className="wizard-preview-caption m-0 text-muted-foreground text-xs font-semibold tracking-label uppercase" aria-hidden>
          {t("Auswahl", "Choices")}
        </p>
      )}
      <div className="mw-card display-grid gap-fixed-10 bg-surface min-w-0">
        <strong className="mw-card-title text-md wrap-anywhere">{ics ? t("iCal-Link abonnieren", "Subscribe to an iCal link") : t("Kalender synchronisieren", "Sync a calendar")}</strong>
        <dl>
          {rows.map((r) => (
            <div key={r.key} data-row={r.key}>
              <dt>
                <span aria-hidden="true">{r.icon}</span>
                {r.label}
              </dt>
              <dd>{r.value}</dd>
            </div>
          ))}
        </dl>
        {full && <p className="mw-note m-0 text-muted-foreground text-sm">{t("„Verbinden“ speichert das und holt die Termine zum ersten Mal.", "“Connect” saves this and fetches the events for the first time.")}</p>}
      </div>
    </aside>
  );
}

function DoneView({ children, failed, onDone }: { children: ReactNode; failed?: string; onDone: () => void }) {
  const t = useT();
  return (
    <div className="wizard-created display-grid gap-fixed-12">
      <p>
        <CheckCircle className="mt-0.5 flex-none" size={20} weight="fill" aria-hidden /> {children}
      </p>
      {failed && (
        <p className="step-dialog-failed m-0 py-fixed-10 px-fixed-12 bg-danger-soft text-danger text-sm-plus flex items-start gap-2" role="alert">
          {failed}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="button primary" autoFocus onClick={onDone}>
          {t("Fertig", "Done")}
        </button>
      </div>
    </div>
  );
}

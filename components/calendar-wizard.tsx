"use client";
// "Kalender verbinden" as steps (on components/step-dialog.tsx). The quick
// path: paste an iCal link on the first step and "Verbinden": it is read
// once and becomes one of the person's own calendars (#1924), or shows in
// the day bar of the journal this was opened from. "Weiter einrichten" goes
// through, depending on the kind (lib/calendar-connect.ts):
//
//   iCal link   1 Art · 2 Adresse (with "Verbindung testen") · 3 Synchronisieren
//               (read only) · 4 Wo (one's own calendar with name and colour,
//               or a journal) · 5 Übersicht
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
// a first run on the server: the last view shows how far it is and may be
// closed.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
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
import { deviceCalendarSettings } from "@/lib/native-app";
import { datedViews, mappingState, sameCalendar, type CalendarSyncStatus } from "@/lib/calendar-sync-view";
import {
  ICAL_REFRESH_MIN,
  ICS_REFRESH_MIN,
  NEW_DATABASE,
  SYNC_INTERVAL_MIN,
  caldavPayload,
  calendarProblems,
  calendarSteps,
  emptyCalendarDraft,
  icsAddress,
  draftAddress,
  icalPayload,
  icsPayload,
  kindTiles,
  mappingPayload,
  newDatabaseTitle,
  nextIcalColor,
  ownIcal,
  stepProblems,
  type CalendarDraft,
  type CalendarProblem,
  type CalendarStep,
  type KindTile,
} from "@/lib/calendar-connect";
import { serverMessage } from "@/lib/server-message";
import type { Field, View } from "@/lib/types";
import { ConfirmButton } from "./confirm-button";
import { useT } from "./i18n";
import { api } from "./ui";
import { Select } from "./select";
import { showToast } from "./toast";
import { StepDialog, type StepDialogStep } from "./step-dialog";
import { SyncProgress, providerName, useSyncFollow, type SyncBefore } from "./calendar-sync-status";
import { CALENDAR_CHANGED_EVENT, type ConnectCalendar } from "./calendar-wizard-event";
import "@/app/scheduling-wizards.css";

type T = (de: string, en: string) => string;
type ExternalCalendar = { id: string; name: string; primary: boolean };
type Connected = { id: string; account: string; calendars: ExternalCalendar[]; created: boolean };
// `own`: tested as one's own calendar, not as a journal's link.
type Tested = { url: string; events: number; name?: string; own: boolean };
const testedNow = (tested: Tested | null, draft: CalendarDraft) => (tested && tested.url === draftAddress(draft).url && tested.own === ownIcal(draft) ? tested : null);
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
  workspaceId,
  journals,
  databases,
  spaces,
  demo,
  initial = {},
  onClose,
}: {
  // Where an iCal calendar of one's own is added.
  workspaceId: string;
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
      journalId: initial.journalId ?? "",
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
  const [tested, setTested] = useState<Tested | null>(null);
  const [connected, setConnected] = useState<Connected | null>(null);
  const [calendars, setCalendars] = useState<ExternalCalendar[] | null>(null);
  const [done, setDone] = useState<ReactNode>(null);
  const urlField = useRef<HTMLInputElement>(null);
  const touched = useRef(false);
  const finished = useRef(false);

  useEffect(() => {
    if (demo) return;
    api<CalendarSyncStatus>("/api/calendar-sync/status")
      .then((s) => {
        setStatus(s);
        // Opened from a database: an account first, when there is one.
        if (initial.pageId && !touched.current) {
          const first = s.connections.find((c) => c.sync !== false);
          if (first) setDraft((d) => ({ ...d, kind: "account", connectionId: first.id }));
          else if (s.providers.some((p) => p.id === "caldav" && p.configured)) setDraft((d) => ({ ...d, kind: "caldav" }));
        }
      })
      .catch((e) => setLoadError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The calendars of the account chosen (a connected CalDAV account brings its own).
  const connectionId = draft.connectionId;
  useEffect(() => {
    if (!connectionId || draft.kind !== "account") return;
    let gone = false;
    setCalendars(null);
    api<{ calendars: ExternalCalendar[] }>(`/api/calendar-sync/calendars?connection=${connectionId}`)
      .then((r) => {
        if (gone) return;
        setCalendars(r.calendars);
        const pick = r.calendars.find((c) => c.primary) ?? r.calendars[0];
        setDraft((d) => (d.calendarId ? d : { ...d, calendarId: pick?.id ?? "", calendarName: pick?.name ?? "" }));
      })
      .catch((e) => {
        if (gone) return;
        setCalendars([]);
        setError((e as Error).message);
      });
    return () => {
      gone = true;
    };
  }, [connectionId, draft.kind]);

  const ids = calendarSteps(draft.kind);
  const deviceSettings = deviceCalendarSettings();
  const current = ids[Math.min(step, ids.length - 1)];
  const tiles = kindTiles(status, { demo, device: !!deviceSettings });
  const icalColor = draft.icalColor || nextIcalColor(status?.subscriptions?.length ?? 0);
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
      icalName: d.icalName,
      icalColor: d.icalColor,
      // A CalDAV account connected here stays chosen while CalDAV is.
      ...(tile.kind === "account" ? { connectionId: tile.connectionId! } : tile.kind === "caldav" && connected ? { connectionId: connected.id, calendarId: d.calendarId, calendarName: d.calendarName } : {}),
    }));
  };

  // Leaving without finishing: an account connected here is disconnected again.
  const close = async () => {
    if (connected?.created && !finished.current) await api("/api/command", { action: "calendarSync.disconnect", connectionId: connected.id }).catch(() => {});
    window.dispatchEvent(new Event(CALENDAR_CHANGED_EVENT));
    onClose();
  };

  const testIcs = async () => {
    const { url, problem } = draftAddress(draft);
    if (problem) return setMissing(["url"]);
    const own = ownIcal(draft);
    setBusy(true);
    setError("");
    try {
      const r = await api<{ events: number; name?: string }>(`/api/calendar-sync/${own ? "ical-test" : "ics-test"}`, { url });
      const now = { url, events: r.events, name: r.name, own };
      setTested(now);
      return now;
    } catch (e) {
      setTested(null);
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  };
  const connectCaldav = async () => {
    const problems = stepProblems(draft, "address").filter((p) => p !== "connect");
    if (problems.length) return setMissing(problems);
    setBusy(true);
    setError("");
    try {
      const r = await api<{ id: string; account: string; calendars: ExternalCalendar[] }>("/api/calendar-sync/caldav", caldavPayload(draft));
      const created = !status?.connections.some((c) => c.id === r.id);
      // Another account than the one connected here before: that one goes again.
      if (connected?.created && connected.id !== r.id) await api("/api/command", { action: "calendarSync.disconnect", connectionId: connected.id }).catch(() => {});
      setConnected({ ...r, created: connected?.id === r.id ? connected.created : created });
      setCalendars(r.calendars);
      const pick = r.calendars.find((c) => c.primary) ?? r.calendars[0];
      // Accepted: the password is not kept any longer.
      setDraft((d) => ({ ...d, password: "", connectionId: r.id, calendarId: pick?.id ?? "", calendarName: pick?.name ?? "" }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (busy) return;
    // Chosen in the app's own settings, which open over the page.
    if (draft.kind === "device") {
      await close();
      deviceSettings?.();
      return;
    }
    if (draft.kind === "google" || draft.kind === "microsoft") {
      finished.current = true;
      window.location.href = `/api/calendar-sync/connect/${draft.kind}`;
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
    if (ownIcal(draft)) {
      setBusy(true);
      try {
        // The server reads the link once before it keeps it.
        const added = await api<{ id: string; name: string; events: number }>("/api/command", icalPayload({ ...draft, icalColor }, workspaceId));
        finished.current = true;
        showToast({ text: t("Kalender verbunden.", "Calendar connected.") });
        setDone(
          <DoneView onDone={() => void close()}>
            {t(
              `„${added.name}“ steht jetzt in „Alle Kalender“, in der Agenda der Startseite und im Kalender-Tab der Seitenleiste. Gefundene Termine: ${added.events}. Nur du siehst den Kalender. Umbenennen oder entfernen kannst du ihn in den Einstellungen unter „Verbundene Kalender“.`,
              `“${added.name}” is now in “All calendars”, in the start page's agenda and in the sidebar's Calendar tab. Events found: ${added.events}. Only you see the calendar. Rename or remove it in the settings under “Connected calendars”.`,
            )}
          </DoneView>,
        );
      } catch (e) {
        setError(`${(e as Error).message} ${t("Der Link wurde nicht gespeichert.", "The link was not saved.")}`);
      } finally {
        setBusy(false);
      }
      return;
    }
    if (draft.kind === "ics") {
      const ok = testedNow(tested, draft) ?? (await testIcs());
      if (!ok) return;
      setBusy(true);
      try {
        await api("/api/command", icsPayload(draft));
        finished.current = true;
        const journal = journals.find((j) => j.id === draft.journalId)?.title || t("Journal", "Journal");
        showToast({ text: t("Kalender verbunden.", "Calendar connected.") });
        setDone(
          <DoneView onDone={() => void close()}>
            {t(
              `Die Termine (${ok.events}) erscheinen in der Tagesleiste von „${journal}“ – Flowplan holt sie höchstens alle ${ICS_REFRESH_MIN} Minuten neu. Ändern oder entfernen kannst du den Link in den Journal-Einstellungen unter „Termine aus“.`,
              `The events (${ok.events}) appear in the day bar of “${journal}” – Flowplan fetches them again at most every ${ICS_REFRESH_MIN} minutes. Change or remove the link in the journal settings under “Appointments from”.`,
            )}
          </DoneView>,
        );
      } catch (e) {
        setError(`${(e as Error).message} ${t("Der Link wurde nicht gespeichert.", "The link was not saved.")}`);
      } finally {
        setBusy(false);
      }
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
        `${(e as Error).message} ${connected?.created ? t("Das Konto ist verbunden, die Ansicht wird aber nicht synchronisiert.", "The account is connected, but the view is not synced.") : t("Nichts wurde geändert.", "Nothing was changed.")}`,
      );
      return;
    }
    finished.current = true;
    let before: SyncBefore | null = null,
      failed = "";
    try {
      before = await api<SyncBefore>("/api/calendar-sync/run", { id: saved.id });
    } catch (e) {
      failed = (e as Error).message;
    }
    setBusy(false);
    showToast({ text: t("Kalender verbunden.", "Calendar connected.") });
    setDone(<FirstSync id={saved.id} before={before} failed={failed} onDone={() => void close()} />);
  };

  const calendarName = draft.icalName.trim() || testedNow(tested, draft)?.name || "";
  const canGo = (s: CalendarStep) => stepProblems(draft, s).length === 0;
  const content: Record<CalendarStep, ReactNode> = {
    kind: <KindStep tiles={tiles} draft={draft} change={change} choose={chooseKind} urlField={urlField} journals={journals} missing={missing} loading={!status && !demo && !loadError} />,
    address:
      draft.kind === "caldav" ? (
        <CaldavStep draft={draft} change={change} busy={busy} connected={connected} onConnect={() => void connectCaldav()} missing={missing} />
      ) : (
        <IcsStep draft={draft} change={change} busy={busy} tested={tested} onTest={async () => !!(await testIcs())} missing={missing} />
      ),
    signin: <SignInStep kind={draft.kind} />,
    sync: <SyncStep draft={draft} change={change} calendars={draft.kind === "caldav" ? (connected?.calendars ?? null) : calendars} status={status} />,
    place: <PlaceStep draft={draft} change={change} journals={journals} databases={databases} spaces={spaces} icalColor={icalColor} calendarName={testedNow(tested, draft)?.name ?? ""} />,
    summary: <Choices calendarName={calendarName} draft={draft} spaces={spaces} journals={journals} databases={databases} status={status} connected={connected} calendars={draft.kind === "caldav" ? (connected?.calendars ?? null) : calendars} full />,
  };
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
      className="calendar-wizard"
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
      onSubmit={submit}
      onClose={() => void close()}
      aside={current !== "summary" && current !== "kind" ? <Choices calendarName={calendarName} draft={draft} spaces={spaces} journals={journals} databases={databases} status={status} connected={connected} calendars={draft.kind === "caldav" ? (connected?.calendars ?? null) : calendars} /> : undefined}
      note={
        error || loadError ? (
          <p className="step-dialog-failed" role="alert">
            {error || loadError}
          </p>
        ) : missing.length ? (
          <p className="step-dialog-failed" role="alert">
            {[...new Set(missing)].map((p) => problemText(t, p)).join(" ")}
          </p>
        ) : null
      }
      done={done ?? undefined}
    />
  );
}

type StepProps = { draft: CalendarDraft; change: Change };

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
      ? t("Proton, Google, Feiertage, Müllabfuhr … Nur lesen, in deinen Kalendern oder in einem Journal.", "Proton, Google, public holidays, bin collection … Read only, in your calendars or in a journal.")
      : tile.kind === "device"
        ? t("Nur lesen: Wähle sie in den App-Einstellungen aus.", "Read only: choose them in the app settings.")
        : tile.kind === "account"
        ? t("Schon verbunden: einen Kalender davon mit einer Ansicht synchronisieren.", "Connected already: sync one of its calendars with a view.")
        : tile.kind === "caldav"
          ? t("Nextcloud, iCloud, Fastmail, mailbox.org … – in beide Richtungen.", "Nextcloud, iCloud, Fastmail, mailbox.org … – both ways.")
          : t("Anmelden beim Anbieter – in beide Richtungen.", "Sign in with the provider – both ways.");
  return (
    <div className="cw-kind">
      <fieldset className="cw-kinds">
        <legend className="wizard-hint">{t("Welche Art von Kalender?", "What kind of calendar?")}</legend>
        <div className="assistant-tiles wizard-tiles">
          {tiles.map((tile) => {
            const value = tileValue(tile);
            const on = chosen === value;
            return (
              <label key={value} className="assistant-tile wizard-tile" data-checked={on || undefined} data-kind={tile.kind} data-disabled={tile.disabled || undefined}>
                <input type="radio" name={name} value={value} checked={on} disabled={tile.disabled} onChange={() => choose(tile)} />
                {icon(tile, on)}
                <span className="wizard-tile-text">
                  <span>{tileName(t, tile)}</span>
                  <small>{text(tile)}</small>
                </span>
                <span className="assistant-tile-check" aria-hidden>
                  {on ? <CheckCircle size={20} weight="fill" /> : <Circle size={20} />}
                </span>
              </label>
            );
          })}
        </div>
        {loading && <p className="wizard-hint">{t("Konten werden geladen …", "Loading the accounts …")}</p>}
      </fieldset>
      {draft.kind === "ics" && !tiles[0]?.disabled && (
        <div className="cw-quick">
          <label className="cw-field">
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
          <p id={hint} className="wizard-hint">
            {draft.journalId
              ? t(
                  `Z. B. die „Geheime Adresse im iCal-Format“ aus Google Kalender. „Verbinden“ prüft den Link und zeigt die Termine im Journal „${journals.find((j) => j.id === draft.journalId)?.title || ""}“. Mit „Weiter einrichten“ wählst du ein anderes Ziel.`,
                  `E.g. the “Secret address in iCal format” from Google Calendar. “Connect” checks the link and shows the events in the journal “${journals.find((j) => j.id === draft.journalId)?.title || ""}”. “Continue setting up” lets you choose another place.`,
                )
              : t(
                  "Z. B. die „Geheime Adresse im iCal-Format“ aus Google Kalender. „Verbinden“ prüft den Link und zeigt die Termine in deinen Kalendern. Mit „Weiter einrichten“ wählst du Name und Farbe oder ein Journal.",
                  "E.g. the “Secret address in iCal format” from Google Calendar. “Connect” checks the link and shows the events in your calendars. “Continue setting up” lets you choose a name and a colour, or a journal.",
                )}
          </p>
        </div>
      )}
    </div>
  );
}

function IcsStep({ draft, change, busy, tested, onTest, missing }: StepProps & { busy: boolean; tested: Tested | null; onTest: () => Promise<boolean>; missing: CalendarProblem[] }) {
  const t = useT();
  const current = testedNow(tested, draft);
  return (
    <div className="cw-address">
      <label className="cw-field">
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
      <p className="wizard-hint">
        {t(
          "Google Kalender: Einstellungen des Kalenders → „Geheime Adresse im iCal-Format“. Outlook: Kalender veröffentlichen → ICS-Link. Apple: Kalender teilen → Öffentlicher Kalender. Wer den Link hat, sieht die Termine – teile ihn sonst mit niemandem.",
          "Google Calendar: the calendar's settings → “Secret address in iCal format”. Outlook: publish a calendar → ICS link. Apple: share a calendar → public calendar. Whoever has the link sees the events – share it with nobody else.",
        )}
      </p>
      <div className="cw-test">
        <ConfirmButton className="button" disabled={busy || !!draftAddress(draft).problem} icon={<CloudArrowDown size={15} aria-hidden />} done={t("Verbunden", "Connected")} onClick={onTest}>
          {t("Verbindung testen", "Test the connection")}
        </ConfirmButton>
        {current && (
          <p className="cw-ok" role="status">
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
    <div className="cw-address">
      <label className="cw-field">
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
        <small className="wizard-hint">
          {t(
            "Die Adresse des Servers genügt meist (z. B. caldav.icloud.com, caldav.fastmail.com, dav.mailbox.org oder deine Nextcloud) – die Kalender werden gesucht.",
            "The server's address is usually enough (e.g. caldav.icloud.com, caldav.fastmail.com, dav.mailbox.org or your Nextcloud) – the calendars are looked up.",
          )}
        </small>
      </label>
      <label className="cw-field">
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
      <label className="cw-field">
        {t("App-Passwort", "App password")}
        <input
          type="password"
          autoComplete="new-password"
          maxLength={1000}
          value={draft.password}
          disabled={busy}
          aria-invalid={missing.includes("password") || undefined}
          placeholder={ok ? t("Gespeichert – nur zum Ändern neu eingeben", "Saved – enter again only to change it") : undefined}
          onChange={(e) => change({ password: e.target.value, ...(ok ? {} : { connectionId: "", calendarId: "" }) })}
        />
        <small className="wizard-hint">
          {t(
            "Erstelle dafür beim Anbieter ein eigenes App-Passwort (bei iCloud Pflicht). Flowplan speichert es verschlüsselt und nutzt es nur für die Synchronisierung.",
            "Create an app password of its own for this at your provider (required for iCloud). Flowplan stores it encrypted and only uses it for the sync.",
          )}
        </small>
      </label>
      <div className="cw-test">
        <button type="button" className="button" disabled={busy || (!!ok && !draft.password) || !draft.server.trim() || !draft.username.trim() || !draft.password} onClick={onConnect}>
          <PlugsConnected size={15} aria-hidden /> {busy ? t("Verbinde …", "Connecting …") : t("Verbinden und prüfen", "Connect and check")}
        </button>
        {ok && (
          <p className="cw-ok" role="status">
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
    <div className="cw-signin">
      <p className="wizard-hint">
        {t(
          `Du meldest dich bei ${name} an und erlaubst den Zugriff auf deine Kalender. Danach bist du zurück in Flowplan: Öffne „Kalender verbinden“ noch einmal, wähle das neue Konto und dann, welcher Kalender mit welcher Ansicht synchronisiert wird.`,
          `You sign in with ${name} and allow access to your calendars. Then you are back in Flowplan: open “Connect a calendar” again, choose the new account and then which calendar is synced with which view.`,
        )}
      </p>
      <p className="wizard-hint">{t("Flowplan sieht dein Passwort dort nie.", "Flowplan never sees your password there.")}</p>
    </div>
  );
}

function SyncStep({ draft, change, calendars, status }: StepProps & { calendars: ExternalCalendar[] | null; status: CalendarSyncStatus | null }) {
  const t = useT();
  if (draft.kind === "ics")
    return (
      <div className="cw-sync">
        <dl className="cw-facts">
          <div>
            <dt>{t("Richtung", "Direction")}</dt>
            <dd>{ownIcal(draft) ? t("Nur lesen: vom Kalender nach Flowplan", "Read only: from the calendar into Flowplan") : t("Nur lesen: vom Kalender ins Journal", "Read only: from the calendar into the journal")}</dd>
          </div>
          <div>
            <dt>{t("Wie oft", "How often")}</dt>
            <dd>
              {ownIcal(draft)
                ? t(`Höchstens alle ${ICAL_REFRESH_MIN} Minuten, wenn du einen deiner Kalender öffnest`, `At most every ${ICAL_REFRESH_MIN} minutes, when you open one of your calendars`)
                : t(`Höchstens alle ${ICS_REFRESH_MIN} Minuten, wenn du das Journal öffnest`, `At most every ${ICS_REFRESH_MIN} minutes, when you open the journal`)}
            </dd>
          </div>
          <div>
            <dt>{t("Was", "What")}</dt>
            <dd>
              {ownIcal(draft)
                ? t("Alle Termine des Links, auch Wiederholungen", "All events of the link, repeats included")
                : t("Alle Termine des Links, auch Wiederholungen – in der Tagesleiste des jeweiligen Tages", "All events of the link, repeats included – in the day bar of their day")}
            </dd>
          </div>
        </dl>
        <p className="wizard-hint">{t("Termine in beide Richtungen synchronisierst du mit einem CalDAV-, Google- oder Microsoft-Konto.", "To sync events both ways, use a CalDAV, Google or Microsoft account.")}</p>
      </div>
    );
  const taken = status?.mappings.find((m) => m.connectionId === draft.connectionId && sameCalendar(m.calendarId, draft.calendarId) && !(m.pageId === draft.pageId && m.viewId === draft.viewId));
  return (
    <div className="cw-sync">
      <label className="cw-field">
        {t("Kalender", "Calendar")}
        <Select
          aria-label={t("Kalender", "Calendar")}
          value={draft.calendarId}
          disabled={!calendars?.length}
          onChange={(e) => change({ calendarId: e.target.value, calendarName: calendars?.find((c) => c.id === e.target.value)?.name ?? "" })}
        >
          {!calendars && <option value="">{t("Wird geladen …", "Loading …")}</option>}
          {(calendars ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </label>
      {taken && (
        <p className="cw-note" role="note">
          {t(
            `Dieser Kalender wird schon mit „${taken.pageTitle}${taken.viewName ? ` · ${taken.viewName}` : ""}“ synchronisiert – „Verbinden“ verschiebt die Synchronisierung hierher.`,
            `This calendar is already synced with “${taken.pageTitle}${taken.viewName ? ` · ${taken.viewName}` : ""}” – “Connect” moves the sync here.`,
          )}
          {mappingState(taken) === "error" && ` ${t("Dort gab es zuletzt einen Fehler.", "It last failed there.")}`}
        </p>
      )}
      <dl className="cw-facts">
        <div>
          <dt>{t("Richtung", "Direction")}</dt>
          <dd>{t("In beide Richtungen: Einträge der Ansicht erscheinen im Kalender, und was du dort erstellst, verschiebst oder löschst, landet in der Datenbank", "Both ways: the view's records appear in the calendar, and what you add, move or delete there lands in the database")}</dd>
        </div>
        <div>
          <dt>{t("Wie oft", "How often")}</dt>
          <dd>{t(`Alle ${SYNC_INTERVAL_MIN} Minuten, und jederzeit mit „Jetzt synchronisieren“`, `Every ${SYNC_INTERVAL_MIN} minutes, and any time with “Sync now”`)}</dd>
        </div>
        <div>
          <dt>{t("Was", "What")}</dt>
          <dd>{t("Titel, Datum und Zeit; das Dokument eines Eintrags als Beschreibung. Nur Einträge, die du bearbeiten darfst.", "Title, date and time; a record's document as the description. Only records you may edit.")}</dd>
        </div>
      </dl>
    </div>
  );
}

function PlaceStep({ draft, change, journals, databases, spaces, icalColor, calendarName }: StepProps & { icalColor: string; calendarName: string; journals: readonly CalendarWizardPage[]; databases: readonly CalendarWizardPage[]; spaces: readonly CalendarWizardSpace[] }) {
  const t = useT();
  const [views, setViews] = useState<{ fields: Field[]; views: View[] } | null>(null);
  const [error, setError] = useState("");
  const fresh = draft.pageId === NEW_DATABASE;
  const pageId = draft.kind === "ics" || fresh ? "" : draft.pageId;
  useEffect(() => {
    if (!pageId) return;
    let gone = false;
    setViews(null);
    setError("");
    api<{ database?: { fields: Field[]; views: View[] } }>(`/api/pages/${pageId}?rows=none`)
      .then((r) => {
        if (gone) return;
        const d = r.database ?? { fields: [], views: [] };
        setViews(d);
        const dated = datedViews(d.fields, d.views);
        if (!dated.some((v) => v.id === draft.viewId)) change({ viewId: (dated.find((v) => v.type === "calendar") ?? dated[0])?.id ?? "" });
      })
      .catch((e) => !gone && setError((e as Error).message));
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId]);
  const dated = useMemo(() => (views ? datedViews(views.fields, views.views) : []), [views]);
  if (draft.kind === "ics")
    return (
      <div className="cw-place">
        <label className="cw-field">
          {t("Anzeigen in", "Show in")}
          <Select aria-label={t("Anzeigen in", "Show in")} value={draft.journalId} onChange={(e) => change({ journalId: e.target.value })}>
            <option value="">{t("Meine Kalender", "My calendars")}</option>
            {journals.map((j) => (
              <option key={j.id} value={j.id}>
                {t(`Journal „${j.title || t("Ohne Titel", "Untitled")}“`, `Journal “${j.title || t("Ohne Titel", "Untitled")}”`)}
              </option>
            ))}
          </Select>
        </label>
        {!draft.journalId && (
          <div className="cw-ical">
            <label className="cw-field">
              {t("Name", "Name")}
              <input value={draft.icalName} maxLength={80} placeholder={calendarName || t("Name aus dem Kalender", "The calendar's own name")} onChange={(e) => change({ icalName: e.target.value })} />
            </label>
            <label className="cw-field">
              {t("Farbe", "Colour")}
              <input type="color" className="calendar-list-color" value={icalColor} onChange={(e) => change({ icalColor: e.target.value })} />
            </label>
          </div>
        )}
        <p className="wizard-hint">
          {draft.journalId
            ? t(
                "Die Termine erscheinen in der Tagesleiste jedes Tages und in „Alle Kalender“, für alle, die das Journal bearbeiten dürfen. Ein Journal hat einen iCal-Link – ein neuer ersetzt den bisherigen.",
                "The events appear in each day's day bar and in “All calendars”, for everyone who may edit the journal. A journal has one iCal link – a new one replaces the one before.",
              )
            : t("Die Termine stehen in „Alle Kalender“, in der Agenda der Startseite und im Kalender-Tab der Seitenleiste. Nur du siehst sie.", "The events are in “All calendars”, in the start page's agenda and in the sidebar's Calendar tab. Only you see them.")}
        </p>
      </div>
    );
  return (
    <div className="cw-place">
      <label className="cw-field">
        {t("Datenbank", "Database")}
        <Select aria-label={t("Datenbank", "Database")} value={draft.pageId} onChange={(e) => change({ pageId: e.target.value, viewId: "" })}>
          <option value="">{t("Datenbank wählen …", "Choose a database …")}</option>
          {spaces.length > 0 && <option value={NEW_DATABASE}>{t("Neue Datenbank erstellen", "Create a new database")}</option>}
          {databases.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title || t("Ohne Titel", "Untitled")}
            </option>
          ))}
        </Select>
      </label>
      {fresh && (
        <>
          <label className="cw-field">
            {t("Name der Datenbank", "Name of the database")}
            <input value={draft.newTitle ?? draft.calendarName} maxLength={300} onChange={(e) => change({ newTitle: e.target.value })} />
          </label>
          <label className="cw-field">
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
        <label className="cw-field">
          {t("Ansicht", "View")}
          <Select aria-label={t("Ansicht", "View")} value={draft.viewId} disabled={!dated.length} onChange={(e) => change({ viewId: e.target.value })}>
            {!views && <option value="">{t("Wird geladen …", "Loading …")}</option>}
            {dated.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </Select>
        </label>
      )}
      {pageId && views && !dated.length && <p className="cw-note">{t("Diese Datenbank hat keine Ansicht mit Datum – füg erst eine Datumseigenschaft hinzu.", "This database has no view with a date – add a date property first.")}</p>}
      {error && <p className="cw-note">{error}</p>}
      <p className="wizard-hint">
        {fresh &&
          `${t(
            "Die Datenbank wird beim Verbinden erstellt, mit Datum, Ende, Ort und einer Kalender-Ansicht. Beschreibungen landen auf der Seite des Eintrags.",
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
  calendarName,
  draft,
  journals,
  databases,
  status,
  connected,
  calendars,
  spaces,
  full = false,
}: {
  // The name of an iCal calendar of one's own, as far as it is known.
  calendarName: string;
  draft: CalendarDraft;
  spaces: readonly CalendarWizardSpace[];
  journals: readonly CalendarWizardPage[];
  databases: readonly CalendarWizardPage[];
  status: CalendarSyncStatus | null;
  connected: Connected | null;
  calendars: ExternalCalendar[] | null;
  full?: boolean;
}) {
  const t = useT();
  const ics = draft.kind === "ics";
  const connection = status?.connections.find((c) => c.id === draft.connectionId);
  const account = ics ? "" : connected && connected.id === draft.connectionId ? `CalDAV · ${connected.account}` : connection ? `${providerName(connection.provider)} · ${connection.account}` : "–";
  let host = "–";
  try {
    if (ics && draft.icsUrl.trim()) host = new URL(draftAddress(draft).url).host;
  } catch {}
  const calendar = calendars?.find((c) => c.id === draft.calendarId)?.name || draft.calendarName || "–";
  const rows: { key: string; icon: ReactNode; label: string; value: string }[] = ics
    ? [
        { key: "source", icon: <LinkIcon size={15} />, label: t("iCal-Link", "iCal link"), value: host },
        { key: "direction", icon: <ArrowsClockwise size={15} />, label: t("Richtung", "Direction"), value: t("Nur lesen", "Read only") },
        ...(ownIcal(draft)
          ? [
              { key: "calendar", icon: <CalendarBlank size={15} />, label: t("Name", "Name"), value: calendarName || t("Name aus dem Kalender", "The calendar's own name") },
              { key: "place", icon: <CalendarCheck size={15} />, label: t("Anzeigen in", "Show in"), value: t("Meine Kalender", "My calendars") },
            ]
          : [{ key: "place", icon: <Notebook size={15} />, label: t("Journal", "Journal"), value: journals.find((j) => j.id === draft.journalId)?.title || "–" }]),
      ]
    : [
        { key: "account", icon: <Key size={15} />, label: t("Konto", "Account"), value: account },
        { key: "calendar", icon: <CalendarBlank size={15} />, label: t("Kalender", "Calendar"), value: calendar },
        { key: "direction", icon: <ArrowsClockwise size={15} />, label: t("Richtung", "Direction"), value: t(`Beide Richtungen, alle ${SYNC_INTERVAL_MIN} Min.`, `Both ways, every ${SYNC_INTERVAL_MIN} min`) },
        { key: "place", icon: <DatabaseIcon size={15} />, label: t("Datenbank", "Database"), value: draft.pageId === NEW_DATABASE ? [`${newDatabaseTitle(draft) || "–"} (${t("neu", "new")})`, spaces.find((s) => s.id === draft.newSpaceId)?.name].filter(Boolean).join(" · ") : databases.find((d) => d.id === draft.pageId)?.title || "–" },
      ];
  return (
    <aside className={`mw-summary${full ? " full" : ""}`} aria-label={full ? undefined : t("Deine Auswahl", "Your choices")}>
      {!full && (
        <p className="wizard-preview-caption" aria-hidden>
          {t("Auswahl", "Choices")}
        </p>
      )}
      <div className="mw-card">
        <strong className="mw-card-title">{ics ? t("iCal-Link abonnieren", "Subscribe to an iCal link") : t("Kalender synchronisieren", "Sync a calendar")}</strong>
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
        {full && <p className="mw-note">{t("„Verbinden“ speichert das und holt die Termine zum ersten Mal.", "“Connect” saves this and fetches the events for the first time.")}</p>}
      </div>
    </aside>
  );
}

// The first sync after connecting, as the server goes through it; `before`:
// the state it started from, null when it did not start.
function FirstSync({ id, before, failed, onDone }: { id: string; before: SyncBefore | null; failed: string; onDone: () => void }) {
  const t = useT();
  const [status, setStatus] = useState<CalendarSyncStatus | null>(null);
  const [end, setEnd] = useState<{ failed: boolean; error: string } | null>(before ? null : { failed: true, error: failed });
  const load = useCallback(
    () =>
      api<CalendarSyncStatus>("/api/calendar-sync/status")
        .then((s) => (setStatus(s), s))
        .catch(() => null),
    [],
  );
  const follow = useSyncFollow(status, load);
  useEffect(() => {
    if (!before) return;
    void follow(id, before).then((r) => {
      if (r) setEnd({ failed: r.end === "failed", error: r.error ? serverMessage(r.error) : "" });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the sync just started
  }, []);
  if (!end)
    return (
      <DoneView onDone={onDone} progress={<SyncProgress syncing={status?.mappings.find((m) => m.id === id)?.syncing} />}>
        {t(
          "Verbunden. Die erste Synchronisierung läuft. Du kannst das Fenster schließen, sie geht dann weiter.",
          "Connected. The first sync is running. You can close this window and it carries on.",
        )}
      </DoneView>
    );
  return (
    <DoneView onDone={onDone} failed={end.error}>
      {end.failed
        ? t(
            `Verbunden – die erste Synchronisierung ist fehlgeschlagen. Flowplan versucht es alle ${SYNC_INTERVAL_MIN} Minuten wieder; den Stand siehst du in der Datenbank unter „Kalender-Sync“.`,
            `Connected – the first sync failed. Flowplan tries again every ${SYNC_INTERVAL_MIN} minutes; the database's “Calendar sync” shows where it stands.`,
          )
        : t(
            `Verbunden und synchronisiert. Ab jetzt alle ${SYNC_INTERVAL_MIN} Minuten in beide Richtungen; beenden kannst du es in der Datenbank unter „Kalender-Sync“ oder in den Einstellungen.`,
            `Connected and synced. From now on every ${SYNC_INTERVAL_MIN} minutes both ways; end it in the database's “Calendar sync” or in the settings.`,
          )}
    </DoneView>
  );
}

function DoneView({ children, progress, failed, onDone }: { children: ReactNode; progress?: ReactNode; failed?: string; onDone: () => void }) {
  const t = useT();
  return (
    <div className="wizard-created cw-done">
      <p>
        <CheckCircle size={20} weight="fill" aria-hidden /> {children}
      </p>
      {progress}
      {failed && (
        <p className="step-dialog-failed" role="alert">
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

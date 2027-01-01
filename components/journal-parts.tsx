"use client";
// Journal building blocks: settings (template, trackers, calendar, PIN),
// the review of a week or month, the bar above a day page (trackers, place,
// appointments) and the lock screen.
import { ConfirmButton, CopyButton, useConfirm } from "./confirm-button";
import { MeetingNoteButton } from "./meeting-note-button";
import { JournalDaysPanel } from "./journal-days-settings";
import { JournalOverviewPanel } from "./journal-overview-settings";
import { useAiAvailability, useAiBlockedHint } from "./ai-context";
import { AppUnlockButton, AppUnlockCancelled, AppUnlockOffer, acceptAppUnlockOffer, unlockWithApp, useAppUnlock, type AppUnlockInfo } from "./app-unlock-light";
import { useT } from "./i18n";
import { confirmDanger } from "./confirm-dialog";
import { showUndo } from "./toast";
import { Select } from "./select";
import { formatTimeOfDay } from "@/lib/clock";
import { LOCALE_TAG, PAGE_LOCALE, tr } from "@/lib/locale-tag";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadView } from "./load-view";
import { LoadState, useRetryBackOnline } from "./load-state";
import { useLoad } from "./use-load";
import {
  CalendarBlank,
  CaretLeft,
  ChartLineUp,
  Rows,
  SquaresFour,
  CaretRight,
  Check,
  Copy,
  Crosshair,
  ArrowSquareOut,
  FileText,
  Fingerprint,
  LockKey,
  MapPin,
  Plus,
  Sparkle,
  Trash,
} from "@phosphor-icons/react";
import { api, Modal, showNotice } from "./ui";
import { LockScreenIcon, PinField } from "./lock-screen";
import { ChoiceCards, SettingsBlock, SettingsDialog, SettingsFooter, SettingsGroup, SettingsRow, SettingsSection, SettingsToggle, type SettingsSectionItem } from "./settings-dialog";
import { post, StepUpDialog, type Pending } from "./sign-in-methods";
import type { StepUpMethods } from "@/lib/step-up";
import { DEFAULT_SIDEBAR_MODE, SIDEBAR_MODES, type SidebarMode } from "@/lib/journal-nav";
import { DAY_TITLE_FORMATS, MAX_DAY_TITLE_PATTERN, dayTitle, validDayTitlePattern, type DayTitleFormat } from "@/lib/journal-title";
import type { OverviewOptions } from "@/lib/journal-overview";
import type { PagePropertyDef } from "@/lib/page-properties";
import dynamic from "next/dynamic";
import { focusAdded, focusSoon } from "./focus-after";

// The AI summary of a review (Markdown rendering): loaded when asked for.
const JournalAiSummary = dynamic(() => loadView(() => import("./journal-ai-summary").then((m) => m.JournalAiSummary), { quiet: true }), { ssr: false });

export const moodFaces = ["😞", "🙁", "😐", "🙂", "😄"];
const moodNames = [tr("Schlecht", "Bad"), tr("Mäßig", "Poor"), "Okay", tr("Gut", "Good"), tr("Großartig", "Great")];
export type Tracker = {
  id: string;
  name: string;
  kind: "mood" | "scale" | "number" | "check";
  unit?: string;
};
export type JournalSettings = {
  template: string;
  trackers: Tracker[];
  locked: boolean;
  icsUrl?: string;
  // create: "Seite des Tages erstellen" – when the day starts or on the first write.
  // completed: "An diesem Tag erledigt" below each day (#169).
  // keepCompleted: days with nothing but that list are kept, not tidied (#547).
  // carried: where the open tasks of the day before go in a new day (#247).
  // carry: whether they move there or are copied (#469).
  options?: {
    place: boolean;
    events: boolean;
    completed?: boolean;
    keepCompleted?: boolean;
    create?: "auto" | "write";
    sidebar?: SidebarMode;
    carried?: CarriedMode;
    carriedHeading?: string;
    carry?: "move" | "copy";
    dayTitleFormat?: DayTitleFormat;
    dayTitleCustom?: string;
    // "Termine aus" (#830): the sources left out (database ids, "ics") and
    // the date property chosen per database.
    eventsOff?: string[];
    eventDates?: Record<string, string>;
  } & OverviewOptions;
};
// A database that can give appointments (GET /api/journals/{id}/event-sources).
type EventSource = { id: string; title: string; icon: string; space: string; dateFields: { id: string; name: string }[]; dateField: string };
// The journal's iCal calendar among the left-out sources (lib/journal-extras.ts EVENTS_ICS).
const EVENTS_ICS = "ics";
type CarriedMode = "top" | "end" | "heading";
// Today in the browser's time zone, for the preview of a day title pattern.
function todayIso(now = new Date()) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
// The template's top-level headings (their text, as the server compares it:
// lib/journal-place.ts), for "Übernommene Aufgaben".
function templateHeadings(html: string) {
  if (!html || typeof DOMParser === "undefined") return [];
  const body = new DOMParser().parseFromString(html, "text/html").body;
  const texts: string[] = [];
  for (const node of Array.from(body.children))
    if (/^H[1-6]$/.test(node.tagName)) {
      const text = (node.textContent || "").replace(/\s+/g, " ").trim();
      if (text && !texts.includes(text)) texts.push(text);
    }
  return texts;
}
export type DayEntry = {
  values: Record<string, number | boolean>;
  place: string;
  lat: number | null;
  lon: number | null;
};
const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const longDate = new Intl.DateTimeFormat(LOCALE_TAG, {
  weekday: "short",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const monthName = new Intl.DateTimeFormat(LOCALE_TAG, {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const shiftDay = (day: string, days: number) => {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
// The host of an iCal link, to name the calendar without its secret path.
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};
const message = (e: unknown) =>
  e instanceof Error ? e.message : tr("Das hat nicht geklappt.", "That did not work.");

export const templatePresets: { name: string; description: string; html: string }[] = [
  {
    name: tr("Dankbarkeit & Fokus", "Gratitude & focus"),
    description: tr("Drei Dinge, für die du dankbar bist, dein Fokus und ein Rückblick am Abend.", "Three things you are grateful for, your focus and a review in the evening."),
    html: tr(
      "<h3>Dankbar für</h3><ol><li><p></p></li><li><p></p></li><li><p></p></li></ol><h3>Fokus heute</h3><p></p><h3>Rückblick am Abend</h3><p></p>",
      "<h3>Grateful for</h3><ol><li><p></p></li><li><p></p></li><li><p></p></li></ol><h3>Focus today</h3><p></p><h3>Evening review</h3><p></p>",
    ),
  },
  {
    name: tr("5-Minuten-Journal", "5-minute journal"),
    description: tr("Morgens drei Fragen, abends zwei – kurz und regelmäßig.", "Three questions in the morning, two in the evening – short and regular."),
    html: tr(
      "<h3>☀️ Morgens</h3><p><strong>Wofür bin ich dankbar?</strong></p><p></p><p><strong>Was würde heute großartig machen?</strong></p><p></p><p><strong>Mein Satz für heute</strong></p><p></p><h3>🌙 Abends</h3><p><strong>Drei schöne Dinge heute</strong></p><ol><li><p></p></li><li><p></p></li><li><p></p></li></ol><p><strong>Was nehme ich mir für morgen vor?</strong></p><p></p>",
      "<h3>☀️ Morning</h3><p><strong>What am I grateful for?</strong></p><p></p><p><strong>What would make today great?</strong></p><p></p><p><strong>My line for today</strong></p><p></p><h3>🌙 Evening</h3><p><strong>Three good things today</strong></p><ol><li><p></p></li><li><p></p></li><li><p></p></li></ol><p><strong>What do I plan for tomorrow?</strong></p><p></p>",
    ),
  },
  {
    name: tr("Arbeitslog", "Work log"),
    description: tr("Was erledigt ist, was hakt und was morgen kommt.", "What is done, what is stuck and what comes tomorrow."),
    html: tr(
      "<h3>Erledigt</h3><ul><li><p></p></li></ul><h3>Blockiert</h3><p></p><h3>Morgen</h3><p></p><h3>Notizen</h3><p></p>",
      "<h3>Done</h3><ul><li><p></p></li></ul><h3>Blocked</h3><p></p><h3>Tomorrow</h3><p></p><h3>Notes</h3><p></p>",
    ),
  },
  {
    name: tr("Tagesrückblick", "Daily review"),
    description: tr("Drei Fragen für den Abend.", "Three questions for the evening."),
    html: tr(
      "<h3>Was ist heute passiert?</h3><p></p><h3>Was habe ich gelernt?</h3><p></p><h3>Worauf freue ich mich?</h3><p></p>",
      "<h3>What happened today?</h3><p></p><h3>What did I learn?</h3><p></p><h3>What am I looking forward to?</h3><p></p>",
    ),
  },
];

// ---- Settings ----

type SettingsTab = "template" | "trackers" | "bar" | "overview" | "days" | "lock";
const trackerSuggestions: Omit<Tracker, "id">[] = [
  { name: tr("Stimmung", "Mood"), kind: "mood" },
  { name: tr("Schlaf", "Sleep"), kind: "number", unit: "h" },
  { name: tr("Sport", "Exercise"), kind: "check" },
  { name: tr("Energie", "Energy"), kind: "scale" },
  { name: tr("Wasser", "Water"), kind: "number", unit: tr("Gläser", "glasses") },
];
const kindNames: Record<Tracker["kind"], string> = {
  mood: tr("Stimmung 😞–😄", "Mood 😞–😄"),
  scale: tr("Skala 1–5", "Scale 1–5"),
  number: tr("Zahl", "Number"),
  check: tr("Ja / Nein", "Yes / no"),
};

// A saved page template offered as the daily template (#316).
type SavedTemplate = { id: string; name: string; kind: string; deleted_at: string | null; shared?: boolean; space_id?: string | null; icon?: string };
export function JournalSettingsDialog({
  pageId,
  workspaceId,
  spaceId,
  settings,
  properties,
  todayId,
  onClose,
  onChanged,
  onError,
}: {
  pageId: string;
  // Where the journal lies: the saved templates that apply there (#316).
  workspaceId?: string;
  spaceId?: string;
  settings: JournalSettings;
  // The page properties of the journal's space, for its list (#2015).
  properties: PagePropertyDef[];
  todayId?: string;
  onClose: () => void;
  onChanged: () => Promise<unknown> | void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [tab, setTab] = useState<SettingsTab>("template");
  const [current, setCurrent] = useState(settings);
  const [trackers, setTrackers] = useState<Tracker[]>(settings.trackers);
  const [ics, setIcs] = useState(settings.icsUrl || "");
  const [pin, setPin] = useState("");
  const [pinAgain, setPinAgain] = useState("");
  const [oldPin, setOldPin] = useState("");
  const [busy, setBusy] = useState(false);
  // The custom day title pattern as typed, saved with its button (#571).
  const [dayPattern, setDayPattern] = useState(settings.options?.dayTitleCustom || "");
  // "Aus Vorlage wählen …" (#316): the saved document templates of the
  // journal's space and the whole workspace (and one's own private ones),
  // loaded when the picker opens; null: closed.
  const [saved, setSaved] = useState<SavedTemplate[] | null>(null);
  const [savedLoading, setSavedLoading] = useState(false);
  const openSaved = async () => {
    if (saved) return setSaved(null);
    if (!workspaceId) return;
    setSavedLoading(true);
    try {
      const list = await api<SavedTemplate[]>(`/api/templates?workspace=${workspaceId}`);
      setSaved(list.filter((item) => !item.deleted_at && item.kind === "document" && (item.shared || !item.space_id || item.space_id === spaceId)));
    } catch (e) {
      onError(message(e));
    } finally {
      setSavedLoading(false);
    }
  };
  const options = current.options || { place: true, events: true };
  // "Termine aus" (#830): the databases with a date one may read, loaded
  // when the day bar's tab opens with appointments on; null: not loaded.
  const [sources, setSources] = useState<EventSource[] | null>(null);
  const [sourcesError, setSourcesError] = useState("");
  const showSources = tab === "bar" && options.events;
  useEffect(() => {
    if (!showSources || sources) return;
    let live = true;
    api<{ databases: EventSource[] }>(`/api/journals/${pageId}/event-sources`)
      .then((r) => live && setSources(r.databases))
      .catch((e) => {
        if (!live) return;
        setSources([]);
        setSourcesError(message(e));
      });
    return () => {
      live = false;
    };
  }, [showSources, sources, pageId]);
  const eventsOff = options.eventsOff || [];
  const eventDates = options.eventDates || {};
  const setEventSource = async (sourceId: string, on: boolean) => {
    const next = on ? eventsOff.filter((id) => id !== sourceId) : [...eventsOff.filter((id) => id !== sourceId), sourceId];
    const before = current;
    setCurrent({ ...current, options: { ...options, eventsOff: next } });
    if (!(await save({ options: { eventsOff: next } }))) setCurrent(before);
  };
  const setEventDate = async (source: EventSource, fieldId: string) => {
    const next = { ...eventDates };
    if (fieldId === source.dateField) delete next[source.id];
    else next[source.id] = fieldId;
    const before = current;
    setCurrent({ ...current, options: { ...options, eventDates: next } });
    if (!(await save({ options: { eventDates: next } }))) setCurrent(before);
  };
  const newTracker = t("Neuer Tracker", "New tracker");
  // A new tracker without a name is left out; one that is there waits for its name.
  const isNewTracker = (tracker: Tracker) => !current.trackers.some((x) => x.id === tracker.id);
  const keptTrackers = trackers.filter((tracker) => tracker.name.trim() || !isNewTracker(tracker));
  const trackersChanged = JSON.stringify(keptTrackers) !== JSON.stringify(current.trackers);
  const save = async (body: Record<string, unknown>, done?: string) => {
    setBusy(true);
    try {
      const next = await api<JournalSettings>("/api/command", { action: "journal.settings", pageId, ...body });
      setCurrent(next);
      // The draft takes the saved trackers as the server wrote them (its
      // order of keys too), so "Nicht gespeichert" goes away.
      if (body.trackers) setTrackers(next.trackers);
      if (body.icsUrl !== undefined) setIcs(next.icsUrl || "");
      await onChanged();
      if (done) showNotice(done);
      return true;
    } catch (e) {
      onError(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  // Another template takes the place of the one there at once; that one is
  // offered back.
  const setTemplate = async (body: Record<string, unknown>, done: string) => {
    const before = current.template;
    const ok = await save(body, before ? undefined : done);
    if (ok && before) showUndo(done, () => save({ template: before }));
    return ok;
  };
  // Switches move at once; a failed save puts them back.
  const setOption = async (key: "place" | "events" | "completed" | "keepCompleted", value: boolean) => {
    const before = current;
    setCurrent({ ...current, options: { ...options, [key]: value } });
    if (!(await save({ options: { [key]: value } }))) setCurrent(before);
  };
  // "Übersicht" (#2015): what the journal's page and its list show.
  const setOverview = async (change: OverviewOptions) => {
    const before = current;
    setCurrent({ ...current, options: { ...options, ...change } });
    if (!(await save({ options: change }))) setCurrent(before);
  };
  // "Übernommene Aufgaben" (#247): one select – top, after the template, or
  // below one of its headings ("heading:<text>").
  const carried = options.carried || "top";
  const carriedHeading = options.carriedHeading || "";
  const headings = templateHeadings(current.template);
  const carriedValue = carried === "heading" ? `heading:${carriedHeading}` : carried;
  const setCarried = async (value: string) => {
    const next = value.startsWith("heading:") ? { carried: "heading" as const, carriedHeading: value.slice("heading:".length) } : { carried: value as CarriedMode, carriedHeading: "" };
    const before = current;
    setCurrent({ ...current, options: { ...options, ...next } });
    if (!(await save({ options: next }))) setCurrent(before);
  };
  // "Offene Aufgaben" (#469): move to the new day (the default) or copy.
  const carry = options.carry || "move";
  const setCarry = async (value: "move" | "copy") => {
    const before = current;
    setCurrent({ ...current, options: { ...options, carry: value } });
    if (!(await save({ options: { carry: value } }))) setCurrent(before);
  };
  // "Tage in der Seitenleiste" (#49): how the days show in the page tree.
  const sidebar = options.sidebar || DEFAULT_SIDEBAR_MODE;
  const setSidebar = async (value: SidebarMode) => {
    const before = current;
    setCurrent({ ...current, options: { ...options, sidebar: value } });
    if (!(await save({ options: { sidebar: value } }))) setCurrent(before);
  };
  const sidebarChoices: Record<SidebarMode, [string, string]> = {
    none: [t("Keine", "None"), t("Das Journal zeigt in der Seitenleiste keine Tage.", "The journal shows no days in the sidebar.")],
    recent: [t("Letzte 7 Tage", "Last 7 days"), t("Heute und die letzten sieben Tage, dazu „Alle Tage …“. Voreinstellung.", "Today and the last seven days, plus “All days …”. The default.")],
    grouped: [
      t("Nach Jahr und Monat gruppiert", "Grouped by year and month"),
      t("Wie „Letzte 7 Tage“, ältere Tage in Ordnern nach Jahr und Monat.", "Like “Last 7 days”, older days in folders by year and month."),
    ],
    all: [t("Alle", "All"), t("Jeder Tag einzeln – bei vielen Tagen eine lange Liste.", "Every single day – a long list once there are many.")],
  };
  // "Titel des Tages" (#560): the automatic title of new days.
  const dayTitleFormat = options.dayTitleFormat || "long";
  const setDayTitleFormat = async (value: DayTitleFormat) => {
    const before = current;
    setCurrent({ ...current, options: { ...options, dayTitleFormat: value } });
    if (!(await save({ options: { dayTitleFormat: value } }))) setCurrent(before);
  };
  const dayTitleChoices: Record<DayTitleFormat, [string, string]> = {
    long: [
      t("Lang", "Long"),
      t("Wochentag und Datum ausgeschrieben, etwa „Donnerstag, 26. November 2026“. Voreinstellung.", "Weekday and date written out, such as “Thursday, 26 November 2026”. The default."),
    ],
    short: [t("Kurz", "Short"), t("Wochentag und Monat abgekürzt, etwa „Do., 26. Nov. 2026“.", "Weekday and month abbreviated, such as “Thu, 26 Nov 2026”.")],
    iso: [
      t("Datum (ISO)", "Date (ISO)"),
      t("Nur das Datum als Jahr-Monat-Tag, etwa „2026-11-26“ – kurz und gut sortierbar.", "Only the date as year-month-day, such as “2026-11-26” – short and easy to sort."),
    ],
    "iso-weekday": [t("Datum (ISO) und Wochentag", "Date (ISO) and weekday"), t("Etwa „2026-11-26 Do.“ – sortierbar, mit Wochentag.", "Such as “2026-11-26 Thu” – sortable, with the weekday.")],
    "weekday-iso": [
      t("Wochentag und Datum (ISO)", "Weekday and date (ISO)"),
      t("Etwa „Do. 2026-11-26“ – der Wochentag vorn, gut zum Überfliegen.", "Such as “Thu 2026-11-26” – the weekday first, easy to scan."),
    ],
    custom: [t("Eigenes Muster", "Custom pattern"), t("Du legst selbst fest, wie der Titel aussieht, etwa „ddd DD.MM.YYYY“.", "You decide what the title looks like, such as “ddd DD.MM.YYYY”.")],
  };
  const dayTitleCustom = options.dayTitleCustom || "";
  const dayPatternValid = validDayTitlePattern(dayPattern);
  const dayPatternPreview = dayTitle(todayIso(), PAGE_LOCALE, "custom", dayPattern);
  const patternSaved = useConfirm();
  const saveDayPattern = () => void patternSaved.run(() => save({ options: { dayTitleCustom: dayPattern.trim() } }));
  const lock = async (next: string | null) => {
    if (next !== null && next !== pinAgain) return onError(t("Die PINs stimmen nicht überein.", "The PINs do not match."));
    setBusy(true);
    try {
      const result = await api<{ revoked?: number } | null>("/api/command", {
        action: "journal.lock",
        pageId,
        pin: next,
        ...(current.locked ? { current: oldPin } : {}),
      });
      setCurrent({ ...current, locked: next !== null });
      setPin("");
      setPinAgain("");
      setOldPin("");
      await onChanged();
      // Setting the PIN ended the journal's share links, publications and
      // public forms (lib/journal-extras.ts).
      const revoked = result?.revoked || 0;
      showNotice(
        next === null
          ? t("Sperre entfernt.", "Lock removed.")
          : revoked === 1
            ? t(
                "Journal ist mit PIN geschützt. 1 Freigabe (Link, Veröffentlichung oder öffentliches Formular) wurde widerrufen.",
                "Journal is protected with a PIN. 1 share (link, publication or public form) was revoked.",
              )
            : revoked > 1
              ? t(
                  `Journal ist mit PIN geschützt. ${revoked} Freigaben (Links, Veröffentlichungen oder öffentliche Formulare) wurden widerrufen.`,
                  `Journal is protected with a PIN. ${revoked} shares (links, publications or public forms) were revoked.`,
                )
              : t("Journal ist mit PIN geschützt.", "Journal is protected with a PIN."),
      );
    } catch (e) {
      onError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const idFor = (name: string) =>
    (name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 30) || "tracker") +
    "-" +
    Math.random().toString(36).slice(2, 6);
  const tabs: SettingsSectionItem<SettingsTab>[] = [
    { id: "template", label: t("Vorlage", "Template"), icon: FileText },
    { id: "trackers", label: t("Tracker", "Trackers"), icon: ChartLineUp },
    { id: "bar", label: t("Tagesleiste", "Day bar"), icon: Rows },
    { id: "overview", label: t("Übersicht", "Overview"), icon: SquaresFour },
    { id: "days", label: t("Tage", "Days"), icon: CalendarBlank },
    { id: "lock", label: t("Sperre", "Lock||setting"), icon: LockKey, badge: current.locked ? <LockKey size={12} weight="fill" className="js-locked" /> : undefined },
  ];
  return (
    <SettingsDialog
      title={t("Journal einrichten", "Set up journal")}
      onClose={onClose}
      dirty={trackersChanged || ics !== (current.icsUrl || "") || dayPattern.trim() !== dayTitleCustom}
      className="journal-settings"
      sections={tabs}
      section={tab}
      onSection={setTab}
      navLabel={t("Bereiche", "Sections")}
    >
      {tab === "template" && (
        <SettingsSection
          title={t("Vorlage", "Template")}
          hint={t("Jeder neue Tag beginnt mit diesem Inhalt. Aufgaben aus der Vorlage kommen jeden Tag neu.", "Every new day starts with this content. Tasks from the template come anew every day.")}
        >
          <SettingsGroup title={t("Aktuelle Vorlage", "Current template")} className="js-current">
            <SettingsBlock>
              {current.template ? (
                <div
                  className="journal-template-preview"
                  // Stored templates are sanitized by the server's document schema.
                  dangerouslySetInnerHTML={{ __html: current.template }}
                />
              ) : (
                <p className="journal-template-empty">{t("Keine Vorlage – neue Tage beginnen leer.", "No template – new days start empty.")}</p>
              )}
            </SettingsBlock>
            <SettingsBlock className="js-current-head">
              <span className="js-current-actions">
                {todayId && (
                  <button
                    type="button"
                    className="button compact"
                    disabled={busy}
                    title={t("Der Inhalt des heutigen Tages wird zur Vorlage für jeden neuen Tag.", "Today's content becomes the template for every new day.")}
                    onClick={() => void setTemplate({ templateFromDay: todayId }, t("Der heutige Tag ist jetzt die Vorlage.", "Today is now the template."))}
                  >
                    {t("Heute als Vorlage speichern", "Save today as template")}
                  </button>
                )}
                {workspaceId && (
                  <button type="button" className="button compact" disabled={busy || savedLoading} aria-expanded={!!saved} aria-controls="journal-saved-templates" onClick={() => void openSaved()}>
                    {t("Aus Vorlage wählen …", "Choose from templates …")}
                  </button>
                )}
                {current.template && (
                  <button type="button" className="button compact" disabled={busy} onClick={() => void setTemplate({ template: "" }, t("Vorlage entfernt.", "Template removed."))}>
                    {t("Entfernen", "Remove")}
                  </button>
                )}
              </span>
            </SettingsBlock>
          </SettingsGroup>
          {saved && (
            <SettingsGroup title={t("Deine Vorlagen", "Your templates")} className="journal-saved-templates" id="journal-saved-templates">
              <SettingsBlock>
                <small className="muted">
                  {t(
                    "Der Inhalt wird kopiert – spätere Änderungen an der Vorlage ändern das Journal erst, wenn du sie erneut wählst.",
                    "The content is copied – later changes to the template only reach the journal when you choose it again.",
                  )}
                </small>
                {saved.length ? (
                  <div className="journal-presets">
                    {saved.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="journal-preset"
                        disabled={busy}
                        onClick={async () => {
                          if (await setTemplate({ templateFromSaved: item.id }, t(`Vorlage „${item.name}“ gesetzt.`, `Template “${item.name}” set.`))) setSaved(null);
                        }}
                      >
                        <strong>
                          {item.icon && /^\p{Extended_Pictographic}/u.test(item.icon) ? `${item.icon} ` : ""}
                          {item.name}
                        </strong>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="journal-template-empty">{t("Keine gespeicherten Dokumentvorlagen für diesen Bereich.", "No saved document templates for this space.")}</p>
                )}
              </SettingsBlock>
            </SettingsGroup>
          )}
          <SettingsGroup title={t("Aufgaben", "Tasks")}>
            <SettingsRow
              label={t("Übernommene Aufgaben", "Carried-over tasks")}
              htmlFor="journal-carried"
              hint={t(
                "Wo die offenen Aufgaben des Vortags in einem neuen Tag stehen. Fehlt die Überschrift in der Vorlage, stehen sie nach der Vorlage.",
                "Where the open tasks of the day before go in a new day. If the template no longer has the heading, they go after the template.",
              )}
              wide
            >
              <Select id="journal-carried" value={carriedValue} disabled={busy} onChange={(e) => void setCarried(e.target.value)}>
                <option value="top">{t("Oben", "At the top")}</option>
                <option value="end">{t("Nach der Vorlage", "After the template")}</option>
                {headings.map((text) => (
                  <option key={text} value={`heading:${text}`}>
                    {t(`Unter der Überschrift „${text}“`, `Below the heading “${text}”`)}
                  </option>
                ))}
                {carried === "heading" && !headings.includes(carriedHeading) && (
                  <option value={carriedValue}>
                    {t(`Unter „${carriedHeading}“ (nicht in der Vorlage – nach der Vorlage)`, `Below “${carriedHeading}” (not in the template – after the template)`)}
                  </option>
                )}
              </Select>
            </SettingsRow>
            <SettingsRow
              label={t("Offene Aufgaben", "Open tasks")}
              htmlFor="journal-carry"
              hint={t(
                "Was mit den offenen Aufgaben des Vortags geschieht, wenn ein neuer Tag beginnt. Kopiert bleiben sie auch am Vortag stehen, als übernommen markiert – sie zählen dort nicht mehr als offen.",
                "What happens to the open tasks of the day before when a new day starts. Copied, they also stay on the day before, marked as carried over – they no longer count as open there.",
              )}
              wide
            >
              <Select id="journal-carry" value={carry} disabled={busy} onChange={(e) => void setCarry(e.target.value === "copy" ? "copy" : "move")}>
                <option value="move">{t("Verschieben (Standard)", "Move (default)")}</option>
                <option value="copy">{t("Kopieren", "Copy")}</option>
              </Select>
            </SettingsRow>
          </SettingsGroup>
          <SettingsGroup title={t("Fertige Vorlagen", "Ready-made templates")}>
            <SettingsBlock>
              <div className="journal-presets">
                {templatePresets.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    className="journal-preset"
                    disabled={busy}
                    onClick={() => void setTemplate({ template: preset.html }, t(`Vorlage „${preset.name}“ gesetzt.`, `Template “${preset.name}” set.`))}
                  >
                    <strong>{preset.name}</strong>
                    <span>{preset.description}</span>
                  </button>
                ))}
              </div>
            </SettingsBlock>
          </SettingsGroup>
        </SettingsSection>
      )}

      {tab === "trackers" && (
        <SettingsSection
          title={t("Tracker", "Trackers")}
          hint={t("Werte, die du jeden Tag festhältst. Der Verlauf erscheint auf der Journalseite.", "Values you record every day. The history appears on the journal page.")}
        >
          <SettingsGroup>
            <SettingsBlock>
              {trackers.length ? (
                <ul className="js-trackers">
                  {trackers.map((tracker, i) => (
                    <li key={tracker.id}>
                      <input
                        aria-label={t("Name des Trackers", "Tracker name")}
                        placeholder={newTracker}
                        autoFocus={!tracker.name && isNewTracker(tracker)}
                        value={tracker.name}
                        maxLength={40}
                        onChange={(e) => setTrackers(trackers.map((t, j) => (j === i ? { ...t, name: e.target.value } : t)))}
                      />
                      <Select
                        aria-label={t("Art", "Kind")}
                        value={tracker.kind}
                        onChange={(e) => setTrackers(trackers.map((t, j) => (j === i ? { ...t, kind: e.target.value as Tracker["kind"] } : t)))}
                      >
                        {(Object.keys(kindNames) as Tracker["kind"][]).map((kind) => (
                          <option key={kind} value={kind}>
                            {kindNames[kind]}
                          </option>
                        ))}
                      </Select>
                      {tracker.kind === "number" ? (
                        <input
                          aria-label={t("Einheit", "Unit")}
                          placeholder={t("Einheit", "Unit")}
                          value={tracker.unit || ""}
                          maxLength={12}
                          className="js-unit"
                          onChange={(e) => setTrackers(trackers.map((t, j) => (j === i ? { ...t, unit: e.target.value } : t)))}
                        />
                      ) : (
                        <span className="js-unit" aria-hidden="true" />
                      )}
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={t(`${tracker.name || newTracker} entfernen`, `Remove ${tracker.name || newTracker}`)}
                        onClick={() => setTrackers(trackers.filter((_, j) => j !== i))}
                      >
                        <Trash size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="journal-template-empty">{t("Noch keine Tracker.", "No trackers yet.")}</p>
              )}
              <div className="journal-tracker-add">
                {trackerSuggestions
                  .filter((suggestion) => !trackers.some((t) => t.name === suggestion.name))
                  .map((suggestion) => (
                    <button
                      key={suggestion.name}
                      type="button"
                      className="chip"
                      disabled={trackers.length >= 12}
                      onClick={(e) => {
                        // The chosen chip goes: on to the others.
                        const chips = e.currentTarget.parentElement;
                        focusSoon(() => chips?.querySelector("button:enabled"), document.body);
                        setTrackers([...trackers, { ...suggestion, id: idFor(suggestion.name) }]);
                      }}
                    >
                      <Plus size={12} /> {suggestion.name}
                    </button>
                  ))}
                <button
                  type="button"
                  className="chip"
                  disabled={trackers.length >= 12}
                  onClick={(e) => {
                    const block = e.currentTarget.closest(".journal-tracker-add")?.parentElement;
                    focusAdded(() => block?.querySelector(".js-trackers")?.children);
                    setTrackers([...trackers, { id: idFor("tracker"), name: "", kind: "scale" }]);
                  }}
                >
                  <Plus size={12} /> {t("Eigener", "Custom")}
                </button>
              </div>
            </SettingsBlock>
            {trackersChanged && (
              <SettingsFooter text={t("Nicht gespeichert", "Not saved")}>
                <button type="button" className="button" disabled={busy} onClick={() => setTrackers(current.trackers)}>
                  {t("Abbrechen", "Cancel")}
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={busy || keptTrackers.some((t) => !t.name.trim())}
                  onClick={() =>
                    void save(
                      {
                        trackers: keptTrackers.map((t) => ({
                          ...t,
                          name: t.name.trim(),
                          ...(t.kind === "number" && t.unit?.trim() ? { unit: t.unit.trim() } : { unit: undefined }),
                        })),
                      },
                      t("Tracker gespeichert.", "Trackers saved."),
                    )
                  }
                >
                  {t("Tracker speichern", "Save trackers")}
                </button>
              </SettingsFooter>
            )}
          </SettingsGroup>
        </SettingsSection>
      )}

      {tab === "bar" && (
        <SettingsSection
          title={t("Tagesleiste", "Day bar")}
          hint={t("Die Leiste über jedem Tag. Tracker stehen immer darin, sobald es welche gibt.", "The bar above every day. Trackers are always in it once there are some.")}
        >
          <SettingsGroup title={t("In der Leiste", "In the bar")}>
            <SettingsToggle
              role="switch"
              label={t("Ort", "Place")}
              hint={t("Ortsangabe und Standort pro Tag", "Place and location per day")}
              checked={options.place}
              onChange={(on) => void setOption("place", on)}
            />
            <SettingsToggle
              role="switch"
              label={t("Termine", "Events||calendar")}
              hint={t("Einträge aus Datenbanken mit Datum und aus einem Kalender", "Records from databases with a date and from a calendar")}
              checked={options.events}
              onChange={(on) => void setOption("events", on)}
            />
            <SettingsToggle
              role="switch"
              label={t("An diesem Tag erledigt", "Completed this day")}
              hint={t(
                "Unter jedem Tag die Einträge aus Datenbanken, die an diesem Tag erledigt wurden – nur solche, die du sehen darfst. Wird nicht in den Tag kopiert.",
                "Below each day the database records completed that day – only those you may see. Nothing is copied into the day.",
              )}
              checked={options.completed !== false}
              onChange={(on) => void setOption("completed", on)}
            />
            <SettingsToggle
              role="switch"
              label={t("Heatmap", "Heatmap")}
              hint={t("Über jedem Tag alle Tage als Kästchen, zum Aufklappen – so kommst du zu jedem Tag", "Above each day all days as squares, to unfold – so you can get to any day")}
              checked={options.dayOverview === true}
              onChange={(on) => void setOverview({ dayOverview: on })}
            />
          </SettingsGroup>
          {options.events && (
            <SettingsGroup labelled title={t("Termine aus", "Appointments from")} className="js-sources">
              <SettingsRow
                label={t("Kalender einbinden (optional)", "Connect a calendar (optional)")}
                hint={t("iCal-Link, z. B. die „Geheime Adresse im iCal-Format“ aus Google Kalender.", "iCal link, e.g. the “Secret address in iCal format” from Google Calendar.")}
                wide
              >
                <div className="journal-inline-form">
                  <input type="url" placeholder="https://… .ics" value={ics} onChange={(e) => setIcs(e.target.value)} aria-label={t("iCal-Adresse", "iCal address")} />
                  <ConfirmButton
                    className="button"
                    disabled={busy || ics === (current.icsUrl || "")}
                    done={t("Gespeichert", "Saved")}
                    onClick={() => save({ icsUrl: ics.trim() })}
                  >
                    {t("Speichern", "Save")}
                  </ConfirmButton>
                </div>
              </SettingsRow>
              <SettingsBlock>
                <small className="muted">
                  {t(
                    "Welche Datenbanken und Kalender Termine in die Tagesleiste bringen. Neue Datenbanken mit Datum zählen von selbst mit. Hier stehen nur Datenbanken, die du sehen darfst.",
                    "Which databases and calendars bring appointments into the day bar. New databases with a date count automatically. Only databases you may see are listed here.",
                  )}
                </small>
                {sourcesError && (
                  <p className="error small" role="alert">
                    {sourcesError}
                  </p>
                )}
                {sources === null ? (
                  <small className="muted">{t("Wird geladen …", "Loading …")}</small>
                ) : !sources.length && !current.icsUrl ? (
                  <small className="muted">{t("Noch keine Datenbank mit Datum und kein Kalender.", "No database with a date and no calendar yet.")}</small>
                ) : (
                  <ul className="js-sources-list">
                    {current.icsUrl && (
                      <li>
                        <label className="js-source">
                          <input type="checkbox" checked={!eventsOff.includes(EVENTS_ICS)} disabled={busy} onChange={(e) => void setEventSource(EVENTS_ICS, e.target.checked)} />
                          <span>
                            <strong>{t("Kalender (iCal-Link)", "Calendar (iCal link)")}</strong>
                            <small className="muted">{hostOf(current.icsUrl)}</small>
                          </span>
                        </label>
                      </li>
                    )}
                    {sources.map((source) => {
                      const on = !eventsOff.includes(source.id);
                      return (
                        <li key={source.id}>
                          <label className="js-source">
                            <input type="checkbox" checked={on} disabled={busy} onChange={(e) => void setEventSource(source.id, e.target.checked)} />
                            <span>
                              <strong>
                                {source.icon && /^\p{Extended_Pictographic}/u.test(source.icon) ? `${source.icon} ` : ""}
                                {source.title || t("Ohne Titel", "Untitled")}
                              </strong>
                              {source.space && <small className="muted">{source.space}</small>}
                            </span>
                          </label>
                          {on && source.dateFields.length > 1 && (
                            <Select
                              className="js-source-date"
                              value={eventDates[source.id] && source.dateFields.some((f) => f.id === eventDates[source.id]) ? eventDates[source.id] : source.dateField}
                              disabled={busy}
                              aria-label={t(`Datum für ${source.title}`, `Date for ${source.title}`)}
                              onChange={(e) => void setEventDate(source, e.target.value)}
                            >
                              {source.dateFields.map((field) => (
                                <option key={field.id} value={field.id}>
                                  {field.name}
                                </option>
                              ))}
                            </Select>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </SettingsBlock>
            </SettingsGroup>
          )}
        </SettingsSection>
      )}

      {tab === "overview" && <JournalOverviewPanel options={options} trackers={current.trackers} properties={properties} busy={busy} onChange={(change) => void setOverview(change)} />}

      {tab === "days" && (
        <SettingsSection
          title={t("Tage", "Days")}
          hint={t("Wie die Tage in der Seitenleiste stehen, wie sie heißen und wann sie erstellt werden.", "How the days show in the sidebar, what they are called and when they are created.")}
        >
          <SettingsGroup labelled title={t("Tage in der Seitenleiste", "Days in the sidebar")}>
            <SettingsBlock>
              <small className="muted">
                {t(
                  "Wie viele Tage unter dem Journal in der Seitenleiste stehen. Ein geöffneter Tag ist dort immer zu sehen.",
                  "How many days appear below the journal in the sidebar. An open day always shows there.",
                )}
              </small>
              <ChoiceCards
                compact
                name="journal-sidebar"
                label={t("Tage in der Seitenleiste", "Days in the sidebar")}
                value={sidebar}
                disabled={busy}
                onPick={(mode) => setSidebar(mode)}
                options={SIDEBAR_MODES.map((mode) => ({ value: mode, title: sidebarChoices[mode][0], hint: sidebarChoices[mode][1] }))}
              />
            </SettingsBlock>
          </SettingsGroup>
          <SettingsGroup labelled title={t("Titel des Tages", "Day title")}>
            <SettingsBlock>
              <small className="muted">
                {t(
                  "Wie neue Tage automatisch heißen. Bereits erstellte Tage behalten ihren Titel, umbenannte Tage bleiben umbenannt.",
                  "What new days are called automatically. Existing days keep their title, renamed days stay renamed.",
                )}
              </small>
              <ChoiceCards
                compact
                name="journal-day-title"
                label={t("Titel des Tages", "Day title")}
                value={dayTitleFormat}
                disabled={busy}
                onPick={(format) => setDayTitleFormat(format)}
                options={DAY_TITLE_FORMATS.map((format) => ({ value: format, title: dayTitleChoices[format][0], hint: dayTitleChoices[format][1] }))}
              />
            </SettingsBlock>
            {dayTitleFormat === "custom" && (
              <SettingsBlock>
                <div className="js-field">
                  <strong className="js-label" id="journal-day-pattern-label">
                    {t("Muster", "Pattern")}
                  </strong>
                  <div className="journal-inline-form">
                    <input
                      type="text"
                      value={dayPattern}
                      maxLength={MAX_DAY_TITLE_PATTERN}
                      placeholder="ddd DD.MM.YYYY"
                      spellCheck={false}
                      autoComplete="off"
                      aria-labelledby="journal-day-pattern-label"
                      aria-describedby="journal-day-pattern-hint"
                      onChange={(e) => setDayPattern(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !busy && dayPattern.trim() !== dayTitleCustom) saveDayPattern();
                      }}
                    />
                    <ConfirmButton className="button" state={patternSaved.state} done={t("Gespeichert", "Saved")} disabled={busy || dayPattern.trim() === dayTitleCustom} onClick={saveDayPattern}>
                      {t("Speichern", "Save")}
                    </ConfirmButton>
                  </div>
                  <small className="muted" aria-live="polite">
                    {dayPatternValid
                      ? t(`Heute: „${dayPatternPreview}“`, `Today: “${dayPatternPreview}”`)
                      : t(`Ohne Platzhalter heißen neue Tage lang: „${dayPatternPreview}“`, `Without a placeholder, new days get the long title: “${dayPatternPreview}”`)}
                  </small>
                  <small className="muted" id="journal-day-pattern-hint">
                    {t(
                      "Platzhalter: YYYY (2026), YY (26), MMMM (November), MMM (Nov.), MM (11), M (11), DD (05), D (5), dddd (Donnerstag), ddd (Do.). Anderer Text bleibt stehen, Text in [eckigen Klammern] genau so. Änderst du das Muster, zählen Tage mit dem alten Muster als umbenannt – sie werden nicht mehr als leer aufgeräumt.",
                      "Placeholders: YYYY (2026), YY (26), MMMM (November), MMM (Nov), MM (11), M (11), DD (05), D (5), dddd (Thursday), ddd (Thu). Other text stays as it is, text in [square brackets] exactly so. If you change the pattern, days with the old pattern count as renamed – they are no longer tidied away as empty.",
                    )}
                  </small>
                </div>
              </SettingsBlock>
            )}
          </SettingsGroup>
          <JournalDaysPanel
            pageId={pageId}
            mode={options.create || "auto"}
            keepCompleted={!!options.keepCompleted}
            onKeepCompleted={(value) => void setOption("keepCompleted", value)}
            busy={busy}
            onMode={(create) => {
              const before = current;
              setCurrent({ ...current, options: { ...options, create } });
              void save({ options: { create } }).then((ok) => !ok && setCurrent(before));
            }}
            onChanged={onChanged}
            onError={onError}
          />
        </SettingsSection>
      )}

      {tab === "lock" && (
        <SettingsSection title={t("Sperre", "Lock||setting")} hint={t("Eine PIN schützt das Journal vor Blicken.", "A PIN protects the journal from prying eyes.")}>
          <SettingsGroup title={t("PIN", "PIN")}>
            <SettingsBlock>
              <p className="js-status">
                <LockKey size={18} weight={current.locked ? "fill" : "regular"} />
                {current.locked ? t("Das Journal ist mit einer PIN geschützt.", "The journal is protected with a PIN.") : t("Das Journal ist nicht gesperrt.", "The journal is not locked.")}
              </p>
              <p className="js-intro">
                {t(
                  "Mit PIN zeigt das Journal seine Tage erst nach Eingabe – für alle, die es öffnen dürfen. Nach 15 Minuten sperrt es sich wieder. Nach fünf falschen Versuchen folgt eine Pause, und du bekommst eine Benachrichtigung, wenn jemand anderes rät. Das schützt vor Blicken, ist aber keine Verschlüsselung.",
                  "With a PIN the journal shows its days only after entering it – for everyone allowed to open it. After 15 minutes it locks again. Five wrong attempts cause a pause, and you get a notification when someone else keeps guessing. This protects against prying eyes but is not encryption.",
                )}
              </p>
              <p className="js-intro">
                {t(
                  "Eine PIN macht das Journal privat: Beim Sperren werden seine Freigabelinks, Veröffentlichungen und öffentlichen Formulare widerrufen, und neue lassen sich nicht erstellen.",
                  "A PIN makes the journal private: locking it revokes its share links, publications and public forms, and no new ones can be created.",
                )}
              </p>
            </SettingsBlock>
            <SettingsBlock>
              <div className="js-pin">
                {current.locked && (
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder={t("Bisherige PIN", "Current PIN")}
                    aria-label={t("Bisherige PIN", "Current PIN")}
                    value={oldPin}
                    onChange={(e) => setOldPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
                  />
                )}
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  placeholder={current.locked ? t("Neue PIN", "New PIN") : t("PIN (6–8 Ziffern)", "PIN (6–8 digits)")}
                  aria-label={t("Neue PIN", "New PIN")}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
                />
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  placeholder={t("PIN wiederholen", "Repeat PIN")}
                  aria-label={t("PIN wiederholen", "Repeat PIN")}
                  value={pinAgain}
                  onChange={(e) => setPinAgain(e.target.value.replace(/\D/g, "").slice(0, 8))}
                />
              </div>
            </SettingsBlock>
            <SettingsFooter>
              {current.locked && (
                <button type="button" className="button" disabled={busy || oldPin.length < 4} onClick={() => void lock(null)}>
                  {t("Sperre entfernen", "Remove lock")}
                </button>
              )}
              <button type="button" className="button primary" disabled={busy || pin.length < 6 || (current.locked && oldPin.length < 4)} onClick={() => void lock(pin)}>
                {current.locked ? t("PIN ändern", "Change PIN") : t("Sperren", "Lock")}
              </button>
            </SettingsFooter>
          </SettingsGroup>
        </SettingsSection>
      )}
    </SettingsDialog>
  );
}

// ---- Review ----

type Review = {
  from: string;
  to: string;
  days: { id: string; date: string; title: string }[];
  words: number;
  done: { text: string; date: string; dayId: string }[];
  open: number;
  openTasks?: { text: string; date: string; dayId: string }[];
  // A whole month: its summary page, when one was made (lib/journal-summary.ts).
  summaryId?: string | null;
  // The period's AI summary page, when one was saved (#170).
  aiSummaryId?: string | null;
  images: { src: string; date: string; dayId: string }[];
  places: string[];
  trackers: (Tracker & {
    count: number;
    average: number | null;
    values: { date: string; value: number | boolean }[];
  })[];
};
function period(mode: "week" | "month", anchor: string) {
  if (mode === "week") {
    const from = shiftDay(anchor, -((utc(anchor).getUTCDay() + 6) % 7));
    return { from, to: shiftDay(from, 6) };
  }
  const from = `${anchor.slice(0, 7)}-01`;
  const d = utc(from);
  const to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  return { from, to };
}
export function reviewText(review: Review, label: string) {
  const lines = [`# ${label}`, ""];
  lines.push(
    tr(
      `${review.days.length} Tage · ${review.words} Wörter · ${review.done.length} erledigte Aufgaben`,
      `${review.days.length} days · ${review.words} words · ${review.done.length} completed tasks`,
    ),
    "",
  );
  for (const tracker of review.trackers.filter((t) => t.count))
    lines.push(
      `- ${tracker.name}: ${
        tracker.kind === "check"
          ? tr(
              `${tracker.values.filter((v) => v.value === true).length} von ${tracker.count} Tagen`,
              `${tracker.values.filter((v) => v.value === true).length} of ${tracker.count} days`,
            )
          : `Ø ${(tracker.average ?? 0).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })}${tracker.unit ? ` ${tracker.unit}` : ""}`
      }`,
    );
  if (review.places.length) lines.push(`- ${tr("Orte", "Places")}: ${review.places.join(", ")}`);
  if (review.done.length) {
    lines.push("", tr("## Erledigt", "## Done"));
    for (const task of review.done) lines.push(`- [x] ${task.text}`);
  }
  return lines.join("\n");
}
export function JournalReview({
  pageId,
  today,
  editable = false,
  onChanged,
  onClose,
  onOpen,
  onError,
}: {
  pageId: string;
  today: string;
  // May create the month summary (a page below the journal).
  editable?: boolean;
  onChanged?: () => Promise<unknown> | void;
  onClose: () => void;
  onOpen: (id: string) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [mode, setMode] = useState<"week" | "month">("week");
  const [anchor, setAnchor] = useState(today);
  const [creating, setCreating] = useState(false);
  const range = period(mode, anchor);
  // The review of the period it was loaded for: after a switch of the
  // period the previous one's numbers never show under the new label, not
  // even for the render before the effect below starts the new load.
  const {
    data: review,
    error: failed,
    reload,
    set: setReview,
  } = useLoad(() => api<Review>(`/api/journals/${pageId}/review?from=${range.from}&to=${range.to}`), { key: `${pageId}:${range.from}:${range.to}` });
  // "Mit KI zusammenfassen" (#170): the period as an AI review, shown here
  // as a preview until it is saved or discarded.
  const ai = useAiAvailability("summarize", pageId);
  const aiBlockedHint = useAiBlockedHint();
  const [aiOpen, setAiOpen] = useState<string | null>(null);
  const aiPeriod = `${range.from}:${range.to}`;
  // "Monatszusammenfassung erstellen" (#49): once per month; asked again it
  // offers the page that is there (or, on purpose, a fresh one).
  const summarize = async (again = false) => {
    setCreating(true);
    try {
      const result = await api<{ id: string; existing: boolean }>("/api/command", {
        action: "journal.summary",
        pageId,
        month: range.from.slice(0, 7),
        ...(again ? { again: true } : {}),
      });
      if (result.existing) {
        setReview((r) => ({ ...r, summaryId: result.id }));
        return;
      }
      await onChanged?.();
      onOpen(result.id);
    } catch (e) {
      onError(message(e));
    } finally {
      setCreating(false);
    }
  };
  const label =
    mode === "week"
      ? t(`Woche vom ${longDate.format(utc(range.from))} bis ${longDate.format(utc(range.to))}`, `Week from ${longDate.format(utc(range.from))} to ${longDate.format(utc(range.to))}`)
      : monthName.format(utc(range.from));
  const move = (n: number) => {
    if (mode === "week") setAnchor(shiftDay(range.from, 7 * n));
    else {
      const d = utc(range.from);
      setAnchor(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).toISOString().slice(0, 10));
    }
  };
  return (
    <Modal open onClose={onClose} title={t("Rückblick", "Review")} wide sheet className="journal-review">
      <div className="journal-review-head">
        <div className="segmented" role="group" aria-label={t("Zeitraum", "Period")}>
          <button type="button" aria-pressed={mode === "week"} onClick={() => setMode("week")}>
            {t("Woche", "Week")}
          </button>
          <button type="button" aria-pressed={mode === "month"} onClick={() => setMode("month")}>
            {t("Monat", "Month")}
          </button>
        </div>
        <div className="journal-review-period">
          <button type="button" className="icon-button" aria-label={t("Früher", "Earlier")} onClick={() => move(-1)}>
            <CaretLeft size={16} />
          </button>
          <strong>{label}</strong>
          <button
            type="button"
            className="icon-button"
            aria-label={t("Später", "Later")}
            disabled={range.to >= today}
            onClick={() => move(1)}
          >
            <CaretRight size={16} />
          </button>
        </div>
      </div>
      {!review ? (
        <LoadState error={failed} onRetry={() => void reload()} size="sm">
          <p className="muted">{t("Wird zusammengestellt …", "Compiling …")}</p>
        </LoadState>
      ) : !review.days.length ? (
        <div className="sd-empty journal-review-empty">
          <CalendarBlank size={28} aria-hidden />
          <strong>{t("In diesem Zeitraum gibt es keine Einträge.", "There are no entries in this period.")}</strong>
          <p className="muted">
            {mode === "week"
              ? t("Der Rückblick zählt Tage, Wörter, erledigte Aufgaben und Tracker einer Woche.", "The review counts the days, words, done tasks and trackers of a week.")
              : t("Der Rückblick zählt Tage, Wörter, erledigte Aufgaben und Tracker eines Monats.", "The review counts the days, words, done tasks and trackers of a month.")}
          </p>
          <button type="button" className="button compact" onClick={() => move(-1)}>
            <CaretLeft size={14} aria-hidden /> {mode === "week" ? t("Vorige Woche", "Previous week") : t("Voriger Monat", "Previous month")}
          </button>
        </div>
      ) : (
        <div className="journal-review-body">
          <div className="journal-review-numbers">
            <span><strong>{review.days.length}</strong> {review.days.length === 1 ? t("Tag", "day") : t("Tage", "days")}</span>
            <span><strong>{review.words.toLocaleString(LOCALE_TAG)}</strong> {t("Wörter", "words")}</span>
            <span><strong>{review.done.length}</strong> {t("erledigt", "done")}</span>
            <span><strong>{review.open}</strong> {t("noch offen", "still open")}</span>
          </div>
          {review.trackers.some((t) => t.count) && (
            <div className="journal-review-trackers">
              {review.trackers
                .filter((t) => t.count)
                .map((tracker) => (
                  <div key={tracker.id}>
                    <small>{tracker.name}</small>
                    <strong>
                      {tracker.kind === "check"
                        ? `${tracker.values.filter((v) => v.value === true).length} / ${tracker.count}`
                        : tracker.kind === "mood"
                          ? `${moodFaces[Math.round(tracker.average ?? 3) - 1]} ${(tracker.average ?? 0).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })}`
                          : `${(tracker.average ?? 0).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })}${tracker.unit ? ` ${tracker.unit}` : ""}`}
                    </strong>
                    <span>{tracker.kind === "check" ? t("Tage", "days") : t("Durchschnitt", "Average")}</span>
                  </div>
                ))}
            </div>
          )}
          {review.places.length > 0 && (
            <p className="journal-review-places">
              <MapPin size={14} /> {review.places.join(" · ")}
            </p>
          )}
          {review.images.length > 0 && (
            <div className="journal-review-photos">
              {review.images.map((image) => (
                <button key={image.src} type="button" onClick={() => onOpen(image.dayId)} aria-label={t(`Tag ${image.date} öffnen`, `Open day ${image.date}`)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={image.src} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          )}
          {review.done.length > 0 && (
            <section>
              <h3>{t("Erledigt", "Done||state")}</h3>
              <ul className="journal-review-done">
                {review.done.map((task, i) => (
                  <li key={`${task.dayId}-${i}`}>
                    <Check size={14} />
                    <span>{task.text}</span>
                    <button type="button" className="text-button" onClick={() => onOpen(task.dayId)}>
                      {longDate.format(utc(task.date))}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <h3>{t("Tage", "Days")}</h3>
            <div className="journal-review-days">
              {review.days.map((day) => (
                <button key={day.id} type="button" className="chip" onClick={() => onOpen(day.id)}>
                  {longDate.format(utc(day.date))}
                </button>
              ))}
            </div>
          </section>
          {mode === "month" && editable && review.summaryId && (
            <p className="journal-summary-exists" role="status">
              {t(`Für ${label} gibt es schon eine Monatszusammenfassung.`, `There already is a monthly summary for ${label}.`)}
              <button type="button" className="text-button" disabled={creating} onClick={() => void summarize(true)}>
                {t("Trotzdem neu erstellen", "Create a new one anyway")}
              </button>
            </p>
          )}
          {aiOpen === aiPeriod && (
            <JournalAiSummary
              key={aiPeriod}
              pageId={pageId}
              from={range.from}
              to={range.to}
              label={label}
              editable={editable}
              existingId={review.aiSummaryId || null}
              onSaved={async (id) => {
                setReview((r) => ({ ...r, aiSummaryId: id }));
                await onChanged?.();
              }}
              onOpen={onOpen}
              onDiscard={() => setAiOpen(null)}
            />
          )}
          <div className="modal-actions">
            {ai !== "hidden" && aiOpen !== aiPeriod && (
              <button
                type="button"
                className="button"
                disabled={ai === "blocked"}
                title={ai === "blocked" ? aiBlockedHint : undefined}
                onClick={() => setAiOpen(aiPeriod)}
              >
                <Sparkle size={16} weight="fill" /> {t("Mit KI zusammenfassen", "Summarise with AI")}
              </button>
            )}
            {mode === "month" &&
              (review.summaryId ? (
                <button type="button" className="button primary" onClick={() => onOpen(review.summaryId!)}>
                  <ArrowSquareOut size={16} /> {t("Monatszusammenfassung öffnen", "Open monthly summary")}
                </button>
              ) : (
                editable && (
                  <button type="button" className="button primary" disabled={creating} onClick={() => void summarize()}>
                    <FileText size={16} /> {creating ? t("Wird erstellt …", "Creating …") : t("Monatszusammenfassung erstellen", "Create monthly summary")}
                  </button>
                )
              ))}
            <CopyButton className="button" icon={<Copy size={16} />} value={() => reviewText(review, label)}>
              {t("Als Markdown kopieren", "Copy as Markdown")}
            </CopyButton>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ---- Day bar ----

type DayEvent = {
  title: string;
  start: string;
  end: string;
  timed: boolean;
  source: string;
  pageId?: string;
  rowId?: string;
  uid?: string;
  attendees?: { email: string; name: string }[];
  noteId?: string;
};
export function JournalDayBar({
  pageId,
  trackers,
  entry,
  editable,
  onError,
  options = { place: true, events: true },
  ensure,
}: {
  // Which parts the journal shows (set up in the journal's settings).
  options?: { place: boolean; events: boolean };
  // A draft day: a tracker value or place creates it first (false: the
  // day opens elsewhere and the value is not stored here).
  ensure?: () => Promise<boolean>;
  pageId: string;
  trackers: Tracker[];
  entry: DayEntry;
  editable: boolean;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [values, setValues] = useState(entry.values);
  const [place, setPlace] = useState(entry.place);
  const [coords, setCoords] = useState(
    entry.lat !== null && entry.lon !== null ? { lat: entry.lat, lon: entry.lon } : null,
  );
  const [events, setEvents] = useState<DayEvent[] | null>(null);
  const [calendarError, setCalendarError] = useState("");
  // The place the server has: a save does not renew `entry`, only loading
  // the page again does.
  const savedPlace = useRef(entry.place);
  const placeField = useRef<HTMLInputElement>(null);
  const [eventsFailed, setEventsFailed] = useState(false);
  const [round, setRound] = useState(0);
  const retryEvents = () => setRound((n) => n + 1);
  useRetryBackOnline(() => eventsFailed && retryEvents(), eventsFailed);
  useEffect(() => {
    setValues(entry.values);
    const before = savedPlace.current;
    const typing = document.activeElement === placeField.current;
    savedPlace.current = entry.place;
    // What is being typed stays when the page is loaded again meanwhile.
    setPlace((now) => (typing && now !== before ? now : entry.place));
    setCoords(entry.lat !== null && entry.lon !== null ? { lat: entry.lat, lon: entry.lon } : null);
  }, [entry]);
  useEffect(() => {
    setEventsFailed(false);
    if (!options.events) return setEvents([]);
    let live = true;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    api<{ events: DayEvent[]; calendarError: string }>(
      `/api/journals/${pageId}/events?zone=${encodeURIComponent(zone)}`,
    )
      .then((r) => {
        if (!live) return;
        setEvents(r.events);
        setCalendarError(r.calendarError);
      })
      .catch((e) => {
        if (!live) return;
        setEvents([]);
        // A day the server does not have yet (written offline) has none.
        setEventsFailed((e as { status?: number }).status !== 404);
      });
    return () => {
      live = false;
    };
  }, [pageId, options.events, round]);
  const save = useCallback(
    async (patch: Partial<Omit<DayEntry, "values">> & { values?: Record<string, number | boolean | null> }) => {
      try {
        if (ensure && !(await ensure())) return false;
        await api("/api/command", { action: "journal.entry", pageId, entry: patch });
        return true;
      } catch (e) {
        onError(message(e));
        return false;
      }
    },
    [pageId, onError, ensure],
  );
  const savePlace = async () => {
    const before = savedPlace.current;
    if (place === before) return;
    savedPlace.current = place;
    if (!(await save({ place })) && savedPlace.current === place) savedPlace.current = before;
  };
  const setValue = (id: string, value: number | boolean | null) => {
    const next = { ...values };
    if (value === null) delete next[id];
    else next[id] = value;
    setValues(next);
    void save({ values: { [id]: value } });
  };
  const locate = () => {
    if (!navigator.geolocation) return onError(t("Standort wird nicht unterstützt.", "Location is not supported."));
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const next = {
          lat: Math.round(position.coords.latitude * 1e5) / 1e5,
          lon: Math.round(position.coords.longitude * 1e5) / 1e5,
        };
        setCoords(next);
        void save(next);
      },
      () => onError(t("Standort nicht verfügbar.", "Location not available.")),
      { timeout: 10_000, maximumAge: 300_000 },
    );
  };
  const eventTime = (event: DayEvent) =>
    event.timed ? formatTimeOfDay(new Date(event.start), LOCALE_TAG) : t("Ganztägig", "All day");
  // Nothing switched on and no appointments: no bar at all.
  if (!trackers.length && !options.place && !(events?.length || calendarError || eventsFailed)) return null;
  return (
    <div className="journal-daybar">
      {trackers.length > 0 && (
        <div className="journal-daybar-trackers">
          {trackers.map((tracker) => {
            const value = values[tracker.id];
            if (tracker.kind === "mood" || tracker.kind === "scale")
              return (
                <div className="journal-daybar-tracker" key={tracker.id} role="group" aria-label={tracker.name}>
                  <span>{tracker.name}</span>
                  <div className={`journal-scale ${tracker.kind}`}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        disabled={!editable}
                        aria-pressed={value === n}
                        aria-label={tracker.kind === "mood" ? moodNames[n - 1] : `${n}`}
                        title={tracker.kind === "mood" ? moodNames[n - 1] : `${n}`}
                        onClick={() => setValue(tracker.id, value === n ? null : n)}
                      >
                        {tracker.kind === "mood" ? moodFaces[n - 1] : n}
                      </button>
                    ))}
                  </div>
                </div>
              );
            if (tracker.kind === "check")
              return (
                <label className="journal-daybar-tracker check" key={tracker.id}>
                  <input
                    type="checkbox"
                    disabled={!editable}
                    checked={value === true}
                    onChange={(e) => setValue(tracker.id, e.target.checked ? true : null)}
                  />
                  <span>{tracker.name}</span>
                </label>
              );
            return (
              <label className="journal-daybar-tracker number" key={tracker.id}>
                <span>{tracker.name}</span>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  disabled={!editable}
                  defaultValue={typeof value === "number" ? value : ""}
                  key={`${tracker.id}-${String(value)}`}
                  onBlur={(e) => {
                    const raw = e.target.value.trim();
                    const next = raw === "" ? null : Number(raw.replace(",", "."));
                    if (next !== null && !Number.isFinite(next)) return;
                    if (next === (typeof value === "number" ? value : null)) return;
                    setValue(tracker.id, next);
                  }}
                />
                {tracker.unit && <small>{tracker.unit}</small>}
              </label>
            );
          })}
        </div>
      )}
      {options.place && (
      <div className="journal-daybar-place">
        <MapPin size={15} />
        <input
          ref={placeField}
          placeholder={t("Ort", "Place")}
          aria-label={t("Ort", "Place")}
          value={place}
          maxLength={120}
          disabled={!editable}
          onChange={(e) => setPlace(e.target.value)}
          onBlur={() => void savePlace()}
        />
        {coords ? (
          <>
            <a
              href={`https://www.openstreetmap.org/?mlat=${coords.lat}&mlon=${coords.lon}#map=15/${coords.lat}/${coords.lon}`}
              target="_blank"
              rel="noreferrer noopener"
            >
              {t("Karte", "Map")}
            </a>
            {editable && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setCoords(null);
                  void save({ lat: null, lon: null });
                }}
              >
                {t("Standort entfernen", "Remove location")}
              </button>
            )}
          </>
        ) : (
          editable && (
            <button type="button" className="text-button" onClick={locate}>
              <Crosshair size={14} /> {t("Standort", "Location")}
            </button>
          )
        )}
      </div>
      )}
      {(events?.length || calendarError || eventsFailed) ? (
        <div className="journal-daybar-events">
          <CalendarBlank size={15} aria-hidden="true" />
          <ul aria-label={t("Termine", "Events||calendar")}>
            {events?.map((event, i) => (
              <li key={`${event.rowId || event.title}-${i}`}>
                <time>{eventTime(event)}</time>
                {event.pageId && event.rowId ? (
                  <a href={`/#page=${event.pageId}&row=${event.rowId}`}>{event.title}</a>
                ) : (
                  <span>{event.title}</span>
                )}
                <small>{event.source}</small>
                {!ensure && <MeetingNoteButton dayId={pageId} event={event} editable={editable} onError={onError} />}
              </li>
            ))}
            {calendarError && <li className="muted">{calendarError}</li>}
            {eventsFailed && (
              <li className="muted">
                {t("Die Termine konnten nicht geladen werden.", "The events could not be loaded.")}{" "}
                <button type="button" className="text-button" onClick={retryEvents}>
                  {t("Erneut versuchen", "Try again")}
                </button>
              </li>
            )}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

// ---- Lock screen ----

export function JournalLockScreen({
  journalId,
  title = "",
  icon,
  digits,
  canReset = false,
  passkey = false,
  appUnlock,
  onUnlocked,
}: {
  journalId: string;
  // The journal's title and icon for the heading (without them: "Dieses
  // Journal ist gesperrt" and the lock).
  title?: string;
  icon?: string;
  // How many digits the PIN has (null: set before that was kept).
  digits?: number | null;
  // Owners of the workspace remove a PIN nobody knows any more.
  canReset?: boolean;
  // Whoever set the PIN (and has a passkey) may unlock with it instead,
  // where this window offers passkeys (components/passkey-unlock.ts).
  passkey?: boolean;
  // Face ID, Touch ID or the fingerprint in the app, for whoever set the
  // PIN (components/app-unlock.tsx).
  appUnlock?: AppUnlockInfo;
  onUnlocked: () => Promise<unknown> | void;
}) {
  const t = useT();
  const app = useAppUnlock(appUnlock);
  const [offer, setOffer] = useState(false);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const [passkeyHere, setPasskeyHere] = useState(false);
  // The WebAuthn helper loads only for the one who may use it.
  useEffect(() => {
    if (!passkey) return setPasskeyHere(false);
    let live = true;
    void import("./passkey-unlock").then((m) => live && setPasskeyHere(m.passkeyUsableHere()));
    return () => {
      live = false;
    };
  }, [passkey]);
  const withPasskey = async () => {
    setBusy(true);
    setError("");
    try {
      const { unlockWithPasskey } = await import("./passkey-unlock");
      await unlockWithPasskey("journal-passkey", { pageId: journalId });
      await onUnlocked();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  const withApp = async () => {
    setBusy(true);
    setError("");
    try {
      await unlockWithApp({ kind: "journal", id: journalId });
      await onUnlocked();
    } catch (err) {
      if (!(err instanceof AppUnlockCancelled)) setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  // The PIN, sent once its last box is filled (or with Enter).
  const submit = async (entered: string) => {
    // Enter before the last box would only cost an attempt.
    if (busy || entered.length < 4 || (digits && entered.length !== digits)) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/command", { action: "journal.unlock", pageId: journalId, pin: entered });
      if (offer && app.canOffer && appUnlock) await acceptAppUnlockOffer({ kind: "journal", id: journalId }, { pin: entered }, appUnlock, app.stored, app.name);
      await onUnlocked();
    } catch (err) {
      setError(message(err));
      setPin("");
      setShake((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };
  // The reset is confirmed once more (lib/step-up.ts), in the same dialog as
  // the sign-in methods: password, code from the app, passkey or a fresh
  // sign-in.
  const [stepUp, setStepUp] = useState<{ pending: Pending; methods: StepUpMethods } | null>(null);
  const reset = async () => {
    if (!(await confirmDanger(t("PIN entfernen? Das Journal ist dann für alle mit Zugriff wieder offen. Wer es erstellt hat, wird benachrichtigt.", "Remove the PIN? The journal is then open again to everyone with access. Whoever created it is notified."), t("Entfernen", "Remove"))))
      return;
    setBusy(true);
    setError("");
    try {
      const { confirm: methods } = await post("sign-in-methods");
      setStepUp({
        methods,
        pending: {
          title: t("PIN zurücksetzen", "Reset PIN"),
          text: t("Bestätige zur Sicherheit, dass du die PIN dieses Journals entfernen möchtest.", "For security, confirm that you want to remove this journal's PIN."),
          danger: true,
          button: t("PIN zurücksetzen", "Reset PIN"),
          run: async (confirm) => {
            await post("journal-pin-reset", { pageId: journalId, confirm });
            return t("PIN entfernt.", "PIN removed.");
          },
        },
      });
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
    <form
      method="post"
      action="/api/auth/no-script"
      className="journal-lock"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(pin);
      }}
    >
      <LockScreenIcon icon={icon} />
      <h2>{title.trim() ? t(`${title.trim()} ist gesperrt`, `${title.trim()} is locked`) : t("Dieses Journal ist gesperrt", "This journal is locked")}</h2>
      <p>{t("Gib die PIN ein, um die Einträge zu sehen.", "Enter the PIN to see the entries.")}</p>
      <PinField
        value={pin}
        onChange={(next) => {
          setPin(next);
          if (next) setError("");
        }}
        onComplete={(entered) => void submit(entered)}
        length={digits}
        label="PIN"
        busy={busy}
        shake={shake}
        describedBy={error ? "journal-lock-error" : undefined}
        autoFocus
      />
      {error && (
        <p className="journal-lock-error" id="journal-lock-error" role="alert">
          {error}
        </p>
      )}
      {app.canOffer && <AppUnlockOffer name={app.name} checked={offer} onChange={setOffer} />}
      {/* The PIN goes by itself once its last box is filled; a PIN set
          before its length was kept needs the button (or Enter). */}
      {!digits && (
        <button type="submit" className={`button${app.canUnlock || passkeyHere ? "" : " primary"}`} disabled={busy || pin.length < 4}>
          {t("Entsperren", "Unlock")}
        </button>
      )}
      {app.canUnlock && <AppUnlockButton name={app.name} face={app.face} primary disabled={busy} onClick={() => void withApp()} />}
      {passkeyHere && (
        <button type="button" className={`button${app.canUnlock ? "" : " primary"}`} disabled={busy} onClick={() => void withPasskey()}>
          <Fingerprint size={16} aria-hidden /> {t("Mit Passkey entsperren", "Unlock with passkey")}
        </button>
      )}
      {canReset && (
        <button type="button" className="lock-screen-link" disabled={busy} onClick={() => void reset()}>
          {t("PIN vergessen?", "Forgot PIN?")}
        </button>
      )}
    </form>
    {stepUp && (
      <StepUpDialog
        pending={stepUp.pending}
        methods={stepUp.methods}
        onClose={() => setStepUp(null)}
        onDone={() => {
          setStepUp(null);
          void onUnlocked();
        }}
      />
    )}
    </>
  );
}

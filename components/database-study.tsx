"use client";
// The view "Lernen" of a database (docs/specs/flashcards.md §2.4): the deck's
// overview for the person – what is left today (new · learning · due), the
// start of a session (components/study/focus.tsx), "Heute mehr lernen",
// their own limits – and, with write access, the card mapping ("Karten
// einrichten"). The mapping belongs to the database (settings.study); the
// view's filters only pick a subset of its cards, like a sub-deck. Reading
// is enough to study: the learning state is the person's own.
// Also here: the statistics of the deck (components/study/stats.tsx), the
// import of cards from text or a file (components/study/import.tsx, write
// access) and the CSV export of the cards, with the person's own learning
// state on request; the card list with the card actions
// (components/study/card-list.tsx, #811) and the deck options – the deck's
// in "Karten einrichten", the person's own in "Meine Einstellungen"
// (components/study/deck-options.tsx). "Benutzerdefiniert lernen" (#814):
// forgotten cards, reviewing ahead, previewing, cramming
// (components/study/custom-study.tsx).
import { clockOptions } from "@/lib/clock";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { loadView } from "./load-view";
import dynamic from "next/dynamic";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MenuContent } from "./menu-sheet";
import { Brain, CalendarCheck, ChartBar, ChatCircleText, Cards, CaretDown, Rows, DownloadSimple, GearSix, Lightning, ListBullets, Play, SlidersHorizontal, Sparkle, UploadSimple } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { confirmDiscard } from "./confirm-dialog";
import { DraftConflict, useStoredDraft } from "./settings-draft";
import { Modal, api, needsConnection, reportError } from "./ui";
import { Select } from "./select";
import { SettingsBlock, SettingsDialog, SettingsFooter, SettingsGroup, SettingsRow, SettingsSection, SettingsToggle, type SettingsSectionItem } from "./settings-dialog";
import { useAiAvailability } from "./ai-context";
import { safeCollisionPadding } from "./safe-area";
import { StudyFocus, studyZoneNow, type StudyOverview } from "./study/focus";
import { NotOffline, studyLoad, useStudyPending } from "./study/offline";
import { StudyPendingNote } from "./study/pending";
import { LOCALE_TAG, tr } from "@/lib/locale-tag";
import { formatNumber } from "@/lib/field-format";
import { StudyImport } from "./study/import";
import { StudyStatsPanel } from "./study/stats";
import { deriveCards, needsDocument } from "@/lib/study-content";
import { filterCount, effectiveFilterGroup } from "@/lib/database-filters";
import { DECK_OPTION_KEYS, STUDY_FIELD_TYPES, cardTypes, deckOptions, suggestStudySettings, studySettingsSchema, typeOfOption, type CardType, type DeckOptions, type StudySettings } from "@/lib/study-schema";
import type { Database, Page, Row, View } from "@/lib/types";
import { counted } from "@/lib/counted";

// "Parameter optimieren" with its Web Worker (components/study/optimize.tsx):
// loaded when opened.
const StudyOptimize = dynamic(() => loadView(() => import("./study/optimize")), { ssr: false });
// The card list (#811) and the deck options: loaded when opened.
const StudyCardList = dynamic(() => loadView(() => import("./study/card-list")), { ssr: false });
const DeckOptionsFields = dynamic(() => loadView(() => import("./study/deck-options")), { ssr: false });
// Custom study (#814): loaded when chosen.
const CustomStudyDialog = dynamic(() => loadView(() => import("./study/custom-study").then((m) => m.CustomStudyDialog)), { ssr: false });
const CustomStudyFocus = dynamic(() => loadView(() => import("./study/custom-study").then((m) => m.CustomStudyFocus)), { ssr: false });

// From the server, or offline from the device's copy of the deck
// (components/study/offline.ts).
export async function loadStudy(pageId: string, viewId: string | undefined, limit: number, userId?: string) {
  try {
    return await studyLoad<StudyOverview>(pageId, { viewId, limit, zone: studyZoneNow(), userId });
  } catch (error) {
    if (error instanceof NotOffline) throw new Error(tr("Dieser Stapel ist auf diesem Gerät nicht offline verfügbar.", "This deck is not available offline on this device."));
    throw error;
  }
}

export default function DatabaseStudy({
  page,
  database,
  view,
  rows,
  editable,
  act,
  onOpenRow,
  startSession,
  onSessionStarted,
}: {
  page: Page;
  database: Database;
  view: View;
  rows: Row[];
  editable: boolean;
  act: (b: Record<string, unknown>) => Promise<unknown>;
  onOpenRow?: (rowId: string) => void;
  // Opened by a link that starts the session (#340): once the deck is there.
  startSession?: boolean;
  onSessionStarted?: () => void;
}) {
  const t = useT();
  const mapping = database.settings?.study;
  // "Mit KI erstellen" (components/study/ai-cards.tsx, opened by workspace-app).
  const aiCards = useAiAvailability("flashcards", null);
  const [overview, setOverview] = useState<StudyOverview | null>(null),
    [error, setError] = useState(""),
    [setup, setSetup] = useState(false),
    [prefs, setPrefs] = useState(false),
    [optimizing, setOptimizing] = useState(false),
    [session, setSession] = useState(false),
    [importing, setImporting] = useState(false),
    [stats, setStats] = useState(false),
    [cardList, setCardList] = useState(false),
    [customOpen, setCustomOpen] = useState(false),
    [custom, setCustom] = useState<import("./study/custom-study").CustomStudyChoice | null>(null),
    [statsVersion, setStatsVersion] = useState(0),
    [notice, setNotice] = useState("");
  // Ratings made offline that wait on this device (components/study/offline.ts).
  const userRef = useRef<string | undefined>(undefined);
  const pending = useStudyPending(overview?.userId, page.id);
  const reload = useCallback(async () => {
    try {
      const next = await loadStudy(page.id, view.id, 0, userRef.current);
      userRef.current = next.userId ?? userRef.current;
      setOverview(next);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [page.id, view.id]);
  // Sent meanwhile: the counts again.
  const sentRef = useRef(pending);
  useEffect(() => {
    if (sentRef.current > pending) void reload();
    sentRef.current = pending;
  }, [pending, reload]);
  const mappingKey = JSON.stringify(mapping || null);
  const filterKey = JSON.stringify(effectiveFilterGroup(view));
  useEffect(() => {
    void reload();
  }, [reload, mappingKey, filterKey, database.version]);
  // Cards added elsewhere (the AI dialog, components/study/ai-cards.tsx).
  useEffect(() => {
    const changed = (event: Event) => {
      if ((event as CustomEvent<string>).detail === page.id) void reload();
    };
    window.addEventListener("flowplan:study-changed", changed);
    return () => window.removeEventListener("flowplan:study-changed", changed);
  }, [reload, page.id]);
  useEffect(() => {
    if (!startSession || !overview) return;
    if (overview.configured && overview.total > 0) setSession(true);
    onSessionStarted?.();
  }, [startSession, overview, onSessionStarted]);
  // A new study view of a database without a mapping opens the setup.
  useEffect(() => {
    if (!mapping && editable) setSetup(true);
  }, [mapping, editable]);
  const more = async (b: { new?: number; review?: number }) => {
    try {
      setOverview(await api<StudyOverview>("/api/command", { action: "study.prefs", pageId: page.id, zone: studyZoneNow(), more: b }));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const setupDialog = (
    <StudySetup
      open={setup}
      onClose={() => setSetup(false)}
      database={database}
      rows={rows}
      onSave={async (settings) => {
        const done = await act({ action: "study.settings", settings });
        if (done) {
          setSetup(false);
          await reload();
        }
      }}
    />
  );
  if (!mapping || (overview && !overview.configured))
    return (
      <div className="study-overview study-empty">
        <Cards size={32} aria-hidden />
        <h2>{t("Lernkarten aus dieser Datenbank", "Flashcards from this database")}</h2>
        <p className="muted">
          {t(
            "Jeder Eintrag wird zur Karte: Wähle, was auf die Vorderseite und was auf die Rückseite kommt. Flowplan plant die Wiederholungen für jede Person einzeln.",
            "Every record becomes a card: choose what goes on the front and what on the back. Flowplan schedules the reviews for each person on their own.",
          )}
        </p>
        {editable ? (
          <button className="button primary" onClick={() => setSetup(true)}>
            <GearSix aria-hidden /> {t("Karten einrichten", "Set up cards")}
          </button>
        ) : (
          <p className="muted">{t("Jemand mit Schreibrecht muss die Karten zuerst einrichten.", "Someone with write access has to set up the cards first.")}</p>
        )}
        {setupDialog}
      </div>
    );
  const counts = overview?.counts;
  const left = counts ? counts.new + counts.learning + counts.review : 0;
  const filters = filterCount(effectiveFilterGroup(view));
  return (
    <div className="study-overview">
      <section className="study-today">
        <h2>{t("Heute", "Today")}</h2>
        {error && <p className="study-error" role="alert">{error}</p>}
        <StudyPendingNote count={pending} />
        {overview?.blocked === "hidden" && (
          <p className="muted">{t("Eine Kartenseite ist eine Eigenschaft, die du nicht sehen darfst – hier gibt es für dich keine Karten.", "A side of the cards is a property you may not see – there are no cards for you here.")}</p>
        )}
        <ul className="study-counts" aria-live="polite">
          <li className="study-count new">
            <strong>{counts?.new ?? "–"}</strong> {t("neu", "new")}
          </li>
          <li className="study-count learning">
            <strong>{counts?.learning ?? "–"}</strong> {t("in der Lernphase", "learning")}
          </li>
          <li className="study-count review">
            <strong>{counts?.review ?? "–"}</strong> {t("fällig", "due||cards")}
          </li>
        </ul>
        <div className="study-actions">
          <button className="button primary" disabled={!overview || left === 0} onClick={() => setSession(true)}>
            <Play aria-hidden weight="fill" /> {t("Lernen starten", "Start studying")}
          </button>
          <Dropdown.Root>
            <Dropdown.Trigger asChild>
              <button className="button" disabled={!overview}>
                {t("Heute mehr lernen", "Study more today")} <CaretDown aria-hidden />
              </button>
            </Dropdown.Trigger>
            <Dropdown.Portal>
              <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown" align="start" sideOffset={4}>
                <Dropdown.Item className="dropdown-item" onSelect={() => void more({ new: 10 })}>
                  <span>{t("+10 neue Karten", "+10 new cards")}</span>
                </Dropdown.Item>
                <Dropdown.Item className="dropdown-item" onSelect={() => void more({ review: 50 })}>
                  <span>{t("+50 Wiederholungen", "+50 reviews")}</span>
                </Dropdown.Item>
              </MenuContent>
            </Dropdown.Portal>
          </Dropdown.Root>
          <button className="button" disabled={!overview?.configured || !overview.total} onClick={() => !needsConnection() && setCustomOpen(true)}>
            <Lightning aria-hidden /> {t("Benutzerdefiniert lernen", "Custom study")}
          </button>
        </div>
        {notice && (
          <p className="study-notice" role="status">
            {notice}
          </p>
        )}
        {overview && left === 0 && overview.total > 0 && (
          <p className="muted study-done-line">
            {overview.nextDue
              ? t(`Für jetzt geschafft – die nächste Karte ist um ${new Date(overview.nextDue).toLocaleTimeString([], clockOptions({ hour: "2-digit", minute: "2-digit" }))} dran.`, `Done for now – the next card is up at ${new Date(overview.nextDue).toLocaleTimeString([], clockOptions({ hour: "2-digit", minute: "2-digit" }))}.`)
              : t("Für heute geschafft.", "Done for today.")}
          </p>
        )}
        {overview && overview.total === 0 && overview.blocked !== "hidden" && (
          <p className="muted study-done-line">
            {t("Noch keine Karten: Erstelle Einträge mit Vorder- und Rückseite.", "No cards yet: add records with a front and a back.")}
          </p>
        )}
      </section>
      {overview?.configured && (
        <section className="study-deck" aria-label={t("Stapel", "Deck")}>
          <p className="muted">
            {counted(t, "cards", overview.total)} · {t(`${overview.states.new} neu`, `${overview.states.new} new`)} ·{" "}
            {t(`${overview.states.learning} in der Lernphase`, `${overview.states.learning} learning`)} · {t(`${overview.states.review} in Wiederholung`, `${overview.states.review} in review`)}
          </p>
          {(!!overview.states.suspended || !!overview.states.buried) && (
            <p className="muted">
              {[
                overview.states.suspended ? t(`${overview.states.suspended} ausgesetzt`, `${overview.states.suspended} suspended`) : "",
                overview.states.buried ? t(`${overview.states.buried} bis morgen zurückgestellt`, `${overview.states.buried} buried until tomorrow`) : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          <p className="muted">
            {t(
              `Pro Tag: ${overview.limits.new} neue, ${overview.limits.review} Wiederholungen · Behaltensrate ${Math.round(overview.params.retention * 100)} %`,
              `Per day: ${overview.limits.new} new, ${overview.limits.review} reviews · retention ${Math.round(overview.params.retention * 100)} %`,
            )}
          </p>
          {filters > 0 && <p className="muted">{t(`Diese Ansicht lernt nur Karten, die zu ihren ${filters} Filtern passen.`, `This view studies only cards that match its ${filters} filters.`)}</p>}
          <div className="study-deck-buttons">
            <button className="button compact" aria-expanded={stats} onClick={() => setStats((s) => !s)}>
              <ChartBar aria-hidden /> {t("Statistik", "Statistics")}
            </button>
            <button className="button compact" onClick={() => !needsConnection() && setCardList(true)}>
              <ListBullets aria-hidden /> {t("Kartenliste", "Card list")}
            </button>
            <button className="button compact" onClick={() => setPrefs(true)}>
              <SlidersHorizontal aria-hidden /> {t("Meine Einstellungen", "My settings")}
            </button>
            {editable && (
              <button className="button compact" onClick={() => setImporting(true)}>
                <UploadSimple aria-hidden /> {t("Karten importieren", "Import cards")}
              </button>
            )}
            {editable && aiCards !== "hidden" && (
              <button className="button compact" onClick={() => window.dispatchEvent(new CustomEvent("flowplan:flashcards-ai", { detail: { deckId: page.id } }))}>
                <Sparkle aria-hidden /> {t("Mit KI erstellen", "Create with AI")}
              </button>
            )}
            <Dropdown.Root>
              <Dropdown.Trigger asChild>
                <button className="button compact">
                  <DownloadSimple aria-hidden /> {t("Exportieren", "Export")} <CaretDown aria-hidden />
                </button>
              </Dropdown.Trigger>
              <Dropdown.Portal>
                <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown" align="start" sideOffset={4}>
                  <Dropdown.Item asChild className="dropdown-item">
                    <a href={`/api/pages/${page.id}/study/export?${new URLSearchParams({ zone: studyZoneNow(), view: view.id })}`} download onClick={(e) => needsConnection() && e.preventDefault()}>
                      <span>{t("Karten als CSV", "Cards as CSV")}</span>
                    </a>
                  </Dropdown.Item>
                  <Dropdown.Item asChild className="dropdown-item">
                    <a href={`/api/pages/${page.id}/study/export?${new URLSearchParams({ zone: studyZoneNow(), view: view.id, state: "1" })}`} download onClick={(e) => needsConnection() && e.preventDefault()}>
                      <span>{t("Karten mit meinem Lernstand als CSV", "Cards with my learning state as CSV")}</span>
                    </a>
                  </Dropdown.Item>
                  <Dropdown.Item asChild className="dropdown-item">
                    <a href={`/api/pages/${page.id}/study/export?${new URLSearchParams({ zone: studyZoneNow(), view: view.id, format: "apkg" })}`} download onClick={(e) => needsConnection() && e.preventDefault()}>
                      <span>{t("Als Anki-Paket (.apkg, ohne Lernstand)", "As an Anki package (.apkg, without learning state)")}</span>
                    </a>
                  </Dropdown.Item>
                </MenuContent>
              </Dropdown.Portal>
            </Dropdown.Root>
            {editable && (
              <button className="button compact" onClick={() => setSetup(true)}>
                <GearSix aria-hidden /> {t("Karten einrichten", "Set up cards")}
              </button>
            )}
          </div>
        </section>
      )}
      {overview?.configured && stats && (
        <section className="study-stats-panel" aria-label={t("Statistik", "Statistics")}>
          <h3>{t("Statistik", "Statistics")}</h3>
          <StudyStatsPanel pageId={page.id} version={statsVersion} />
        </section>
      )}
      {mapping && editable && (
        <StudyImport
          open={importing}
          onClose={() => setImporting(false)}
          database={database}
          settings={mapping}
          act={act}
          onDone={(count) => {
            setImporting(false);
            setNotice(count === 1 ? t("1 Eintrag importiert.", "1 record imported.") : t(`${count} Einträge importiert.`, `${count} records imported.`));
            void reload();
          }}
        />
      )}
      {setupDialog}
      {overview?.configured && (
        <StudyPrefs
          open={prefs}
          onClose={() => setPrefs(false)}
          overview={overview}
          onSave={async (b) => {
            try {
              setOverview(await api<StudyOverview>("/api/command", { action: "study.prefs", pageId: page.id, zone: studyZoneNow(), ...b }));
              setPrefs(false);
            } catch (e) {
              // In the dialog, which stays open with what was entered.
              reportError(e);
            }
          }}
          onOptimize={() => {
            if (needsConnection()) return;
            setPrefs(false);
            setOptimizing(true);
          }}
        />
      )}
      {optimizing && (
        <StudyOptimize
          open
          onClose={() => setOptimizing(false)}
          pageId={page.id}
          onApplied={(next, message) => {
            setOverview(next);
            setOptimizing(false);
            setNotice(message);
            setStatsVersion((v) => v + 1);
          }}
        />
      )}
      {cardList && (
        <StudyCardList
          pageId={page.id}
          viewId={view.id}
          onClose={() => setCardList(false)}
          onChanged={(next) => {
            setOverview(next);
            setStatsVersion((v) => v + 1);
          }}
          onEdit={
            onOpenRow
              ? (rowId) => {
                  setCardList(false);
                  onOpenRow(rowId);
                }
              : undefined
          }
        />
      )}
      {customOpen && (
        <CustomStudyDialog
          onClose={() => setCustomOpen(false)}
          onStart={(choice) => {
            setCustomOpen(false);
            setCustom(choice);
          }}
        />
      )}
      {custom && (
        <CustomStudyFocus
          pageId={page.id}
          viewId={view.id}
          title={page.title || t("Lernen", "Study")}
          choice={custom}
          onClose={() => {
            setCustom(null);
            setStatsVersion((v) => v + 1);
            void reload();
          }}
        />
      )}
      {session && (
        <StudyFocus
          pageId={page.id}
          viewId={view.id}
          title={page.title || t("Lernen", "Study")}
          onClose={() => {
            setSession(false);
            setStatsVersion((v) => v + 1);
            void reload();
          }}
          onEdit={
            onOpenRow
              ? (rowId) => {
                  setSession(false);
                  setStatsVersion((v) => v + 1);
                  void reload();
                  onOpenRow(rowId);
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

type SideChoice = string;
// A side as the value of a choice: "field:<id>" or "document:<part>".
const sideValue = (side: StudySettings["front"] | StudySettings["back"]) => ("field" in side ? `field:${side.field}` : `document:${side.document}`);
const sideOf = (value: SideChoice) => (value.startsWith("field:") ? { field: value.slice(6) } : { document: value.slice(9) });

type SetupSection = "fields" | "type" | "answers" | "limits" | "options";
// "Karten einrichten" (§2.2): front and back from properties or the record's
// document, hint and extra, the reverse card and the deck's defaults.
export function StudySetup({ open, onClose, database, rows, onSave }: { open: boolean; onClose: () => void; database: Database; rows: Row[]; onSave: (settings: StudySettings) => Promise<void> }) {
  const t = useT();
  // The cloze shortcut only where it can be pressed, written for this system.
  const keyHints = useKeyboardHints();
  const fields = database.fields.filter((f) => STUDY_FIELD_TYPES.has(f.type));
  const { draft, setDraft, dirty, stale, reload } = useStoredDraft<StudySettings>(database.settings?.study || suggestStudySettings(database.fields));
  const [busy, setBusy] = useState(false);
  const [optionsValid, setOptionsValid] = useState(true);
  const [section, setSection] = useState<SetupSection>("fields");
  const formId = useId();
  // Every opening starts with the fields, as they are saved.
  useEffect(() => {
    if (!open) return;
    reload();
    setOptionsValid(true);
    setSection("fields");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const same = sideValue(draft.front) === sideValue(draft.back);
  // The preview counts cards of properties; document sides are counted by
  // the server (the documents are not loaded here).
  const preview = useMemo(() => {
    if (!("field" in draft.front && "field" in draft.back)) return null;
    try {
      const settings = studySettingsSchema.parse(draft);
      // Image occlusion records count by their documents' masks.
      if (rows.some((r) => needsDocument(settings, r.cells))) return null;
      return rows.reduce((n, r) => n + deriveCards(settings, database.fields, r.cells, null).length, 0);
    } catch {
      return null;
    }
  }, [draft, rows, database.fields]);
  const number = (value: string, min: number, max: number, fallback: number) => {
    const n = Math.round(Number(value));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };

  // A property for a side of the card, or none.
  const optionalField = (key: "hint" | "extra" | "choices" | "tags" | "subdeck", label: string, none: string, types?: string[]) => (
    <Select
      aria-label={label}
      value={draft[key]?.field || ""}
      onChange={(e) => {
        const next = { ...draft };
        if (e.target.value) next[key] = { field: e.target.value };
        else delete next[key];
        setDraft(next);
      }}
    >
      <option value="">{none}</option>
      {fields
        .filter((f) => !types || types.includes(f.type))
        .map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
    </Select>
  );
  const sections: SettingsSectionItem<SetupSection>[] = [
    { id: "fields", label: t("Felder", "Fields"), icon: Rows },
    { id: "type", label: t("Kartentyp", "Card type"), icon: Cards },
    { id: "answers", label: t("Antworten", "Answers"), icon: ChatCircleText },
    { id: "limits", label: t("Tageslimits", "Daily limits"), icon: CalendarCheck },
    { id: "options", label: t("Lernschritte", "Learning steps"), icon: SlidersHorizontal },
  ];
  const hintLabel = t("Hinweis (vor dem Aufdecken)", "Hint (before revealing)"),
    extraLabel = t("Zusatz (nach dem Aufdecken)", "Extra (after revealing)"),
    choicesLabel = t("Antwortoptionen (Multiple Choice)", "Answer options (multiple choice)");
  if (!open) return null;
  return (
    <SettingsDialog
      title={t("Karten einrichten", "Set up cards")}
      onClose={onClose}
      dirty={(dirty || !optionsValid) && !busy}
      className="study-setup"
      sections={sections}
      section={section}
      onSection={setSection}
      onSubmit={async (e) => {
        e.preventDefault();
        if (same || !optionsValid || stale) return;
        setBusy(true);
        try {
          await onSave(studySettingsSchema.parse(draft));
        } finally {
          setBusy(false);
        }
      }}
      footer={
        <SettingsFooter
          text={
            <>
              {preview !== null
                ? t(`Vorschau: ${rows.length} Einträge → ${preview} Karten`, `Preview: ${rows.length} records → ${preview} cards`)
                : t("Karten aus Dokumenten zählt Flowplan nach dem Speichern.", "Flowplan counts cards from documents after saving.")}
              {" · "}
              {t("Dein Lernstand und der aller anderen bleibt erhalten.", "Your learning state and everyone else's is kept.")}
            </>
          }
        >
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || same || !fields.length || !optionsValid || stale}>
            {t("Speichern", "Save")}
          </button>
        </SettingsFooter>
      }
    >
      {stale && !busy && <DraftConflict onReload={reload} />}
      {section === "fields" && (
        <SettingsSection
          title={t("Felder", "Fields")}
          hint={
            <>
              {t(
                "Jeder Eintrag wird zur Karte. Eine Linie im Dokument teilt es in Frage oben und Antwort unten – für die Linie tippst du",
                "Every record becomes a card. A line in the document splits it into the question above and the answer below – for the line, type",
              )}{" "}
              <code className="study-code">---</code>
            </>
          }
        >
          {same && (
            <p className="study-error" role="alert">
              {t("Vorder- und Rückseite brauchen verschiedene Inhalte.", "Front and back need different content.")}
            </p>
          )}
          <SettingsGroup title={t("Karte", "Card")}>
            <SettingsRow label={t("Vorderseite", "Front")}>
              <Select aria-label={t("Vorderseite", "Front")} value={sideValue(draft.front)} onChange={(e) => setDraft({ ...draft, front: sideOf(e.target.value) as StudySettings["front"] })}>
                {fields.map((f) => (
                  <option key={f.id} value={`field:${f.id}`}>
                    {f.name}
                  </option>
                ))}
                <option value="document:above">{t("Dokument oberhalb der Linie (---)", "Document above the line (---)")}</option>
              </Select>
            </SettingsRow>
            <SettingsRow label={t("Rückseite", "Back||card")}>
              <Select aria-label={t("Rückseite", "Back||card")} value={sideValue(draft.back)} onChange={(e) => setDraft({ ...draft, back: sideOf(e.target.value) as StudySettings["back"] })}>
                {fields.map((f) => (
                  <option key={f.id} value={`field:${f.id}`}>
                    {f.name}
                  </option>
                ))}
                <option value="document:all">{t("Dokument des Eintrags", "The record's document")}</option>
                <option value="document:below">{t("Dokument unterhalb der Linie (---)", "Document below the line (---)")}</option>
              </Select>
            </SettingsRow>
            <SettingsRow label={hintLabel}>{optionalField("hint", hintLabel, t("— keiner —", "— none —"))}</SettingsRow>
            <SettingsRow label={extraLabel}>{optionalField("extra", extraLabel, t("— keiner —", "— none —"))}</SettingsRow>
          </SettingsGroup>
          <SettingsGroup title={t("Tags und Unterstapel", "Tags and sub-decks")}>
            <SettingsRow label="Tags">{optionalField("tags", "Tags", t("— keine —", "— none —"), ["multiselect", "select"])}</SettingsRow>
            {/* Sub-decks (#344): each value may get FSRS parameters of its own. */}
            <SettingsRow label={t("Unterstapel", "Sub-decks")}>{optionalField("subdeck", t("Unterstapel", "Sub-decks"), t("— keine —", "— none —"), ["select"])}</SettingsRow>
          </SettingsGroup>
        </SettingsSection>
      )}
      {section === "type" && (
        <SettingsSection
          title={t("Kartentyp", "Card type")}
          hint={t("Wie eine Karte abgefragt wird – für alle Einträge gleich oder aus einer Spalte.", "How a card is asked – the same for all records or from a property.")}
        >
          <SettingsGroup>
            <CardTypeSetting draft={draft} setDraft={setDraft} database={database} />
            <SettingsToggle
              label={t("Auch umgekehrt lernen (Rückseite → Vorderseite)", "Also study in reverse (back → front)")}
              checked={draft.reverse}
              onChange={(reverse) => setDraft({ ...draft, reverse })}
            />
            <SettingsBlock>
              <p className="muted">
                {t(
                  `Lücken: {{c1::Antwort}} in einem Textfeld oder Text im Dokument markieren → „Als Lücke“${keyHints.suffix("Mod+Alt+G")}. Jede Nummer wird eine eigene Karte.`,
                  `Clozes: {{c1::answer}} in a text property, or select text in the document → “As cloze”${keyHints.suffix("Mod+Alt+G")}. Every number becomes a card of its own.`,
                )}
              </p>
            </SettingsBlock>
          </SettingsGroup>
        </SettingsSection>
      )}
      {section === "answers" && (
        <SettingsSection
          title={t("Antworten", "Answers")}
          hint={t("Woher Multiple-Choice-Optionen kommen und wie getippte Antworten verglichen werden.", "Where multiple choice options come from and how typed answers are compared.")}
        >
          <SettingsGroup title={t("Multiple Choice", "Multiple choice")}>
            <SettingsRow label={choicesLabel}>{optionalField("choices", choicesLabel, t("— keine: aus anderen Karten —", "— none: from other cards —"), ["text", "multiselect"])}</SettingsRow>
          </SettingsGroup>
          <SettingsGroup labelled title={t("Antwort eintippen: beim Vergleich ignorieren", "Typed answers: ignore when comparing")}>
            {(
              [
                ["ignoreCase", t("Groß- und Kleinschreibung", "Upper and lower case")],
                ["ignoreAccents", t("Akzente (é = e)", "Accents (é = e)")],
                ["ignorePunctuation", t("Satzzeichen", "Punctuation")],
              ] as const
            ).map(([key, label]) => (
              <SettingsToggle
                key={key}
                label={label}
                checked={draft.typedCompare?.[key] ?? key !== "ignoreAccents"}
                onChange={(checked) => setDraft({ ...draft, typedCompare: { ...studySettingsSchema.shape.typedCompare.parse(draft.typedCompare), [key]: checked } })}
              />
            ))}
          </SettingsGroup>
        </SettingsSection>
      )}
      {section === "limits" && (
        <SettingsSection
          title={t("Tageslimits", "Daily limits")}
          hint={t("Wie viel an einem Tag drankommt und wie sicher du dich erinnern willst.", "How much comes up in a day and how surely you want to remember.")}
        >
          <SettingsGroup>
            <SettingsRow label={t("Neue Karten pro Tag", "New cards per day")} htmlFor={`${formId}-new`} inline>
              <input
                id={`${formId}-new`}
                className="study-number"
                type="number"
                min={0}
                max={9999}
                value={draft.newPerDay}
                onChange={(e) => setDraft({ ...draft, newPerDay: number(e.target.value, 0, 9999, 20) })}
              />
            </SettingsRow>
            <SettingsRow label={t("Wiederholungen pro Tag", "Reviews per day")} htmlFor={`${formId}-reviews`} inline>
              <input
                id={`${formId}-reviews`}
                className="study-number"
                type="number"
                min={0}
                max={99999}
                value={draft.reviewsPerDay}
                onChange={(e) => setDraft({ ...draft, reviewsPerDay: number(e.target.value, 0, 99999, 200) })}
              />
            </SettingsRow>
            <SettingsRow label={t("Behaltensrate (%)", "Retention (%)")} htmlFor={`${formId}-retention`} inline>
              <input
                id={`${formId}-retention`}
                className="study-number"
                type="number"
                min={70}
                max={99}
                value={Math.round(draft.retention * 100)}
                onChange={(e) => setDraft({ ...draft, retention: number(e.target.value, 70, 99, 90) / 100 })}
              />
            </SettingsRow>
          </SettingsGroup>
        </SettingsSection>
      )}
      {/* Kept while other sections show: it holds the steps as typed. */}
      <div hidden={section !== "options"}>
        <SettingsSection
          title={t("Lernschritte", "Learning steps")}
          hint={t(
            "Lernschritte, Lernbremsen, leichte Tage und Vorlesen – für alle, die mit diesem Stapel lernen.",
            "Learning steps, leeches, easy days and reading aloud – for everyone who studies this deck.",
          )}
        >
          <SettingsGroup className="sd-embed">
            <SettingsBlock>
              <DeckOptionsFields
                value={deckOptions(draft)}
                onChange={(value, valid) => {
                  setDraft((d) => ({ ...d, ...value }));
                  setOptionsValid(valid);
                }}
              />
            </SettingsBlock>
          </SettingsGroup>
        </SettingsSection>
      </div>
    </SettingsDialog>
  );
}

// The card type: the same for all records, or from a select property –
// its options mapped to types (suggested by their names).
function CardTypeSetting({ draft, setDraft, database }: { draft: StudySettings; setDraft: (s: StudySettings) => void; database: Database }) {
  const t = useT();
  const names: Record<CardType, string> = {
    basic: t("Vorder-/Rückseite", "Front/back"),
    cloze: t("Lückentext", "Cloze"),
    typed: t("Antwort eintippen", "Type the answer"),
    choice: t("Multiple Choice", "Multiple choice"),
    occlusion: t("Bildverdeckung", "Image occlusion"),
  };
  const selects = database.fields.filter((f) => f.type === "select");
  const fromField = "field" in draft.type ? draft.type : null;
  const field = fromField ? selects.find((f) => f.id === fromField.field) : undefined;
  const shown = cardTypes;
  const occlusion = (draft.type && "fixed" in draft.type && draft.type.fixed === "occlusion") || (!!field && (field.options || []).some((o) => typeOfOption(o, fromField?.map) === "occlusion"));
  return (
    <>
      <SettingsRow label={t("Kartentyp", "Card type")}>
        <Select
          aria-label={t("Kartentyp", "Card type")}
          value={fromField ? `field:${fromField.field}` : draft.type && "fixed" in draft.type ? draft.type.fixed : "basic"}
          onChange={(e) => {
            const value = e.target.value;
            setDraft({ ...draft, type: value.startsWith("field:") ? { field: value.slice(6) } : { fixed: value as CardType } });
          }}
        >
          {shown.map((c) => (
            <option key={c} value={c}>
              {t(`Für alle: ${names[c]}`, `For all: ${names[c]}`)}
            </option>
          ))}
          {selects.map((f) => (
            <option key={f.id} value={`field:${f.id}`}>
              {t(`Aus der Spalte „${f.name}“`, `From the property “${f.name}”`)}
            </option>
          ))}
        </Select>
      </SettingsRow>
      {fromField && field && (field.options || []).length > 0 && (
        <SettingsBlock>
          <div className="study-type-map" role="group" aria-label={t("Optionen zuordnen", "Map the options")}>
            {(field.options || []).map((option) => (
              <label key={option}>
                <span>{option}</span>
                <Select
                  aria-label={t(`Kartentyp für „${option}“`, `Card type for “${option}”`)}
                  value={typeOfOption(option, fromField.map)}
                  onChange={(e) => setDraft({ ...draft, type: { field: fromField.field, map: { ...(fromField.map || {}), [option]: e.target.value as CardType } } })}
                >
                  {shown.map((c) => (
                    <option key={c} value={c}>
                      {names[c]}
                    </option>
                  ))}
                </Select>
              </label>
            ))}
          </div>
        </SettingsBlock>
      )}
      {((draft.type && "fixed" in draft.type && draft.type.fixed === "choice") || fromField) && (
        <SettingsBlock>
          <p className="muted">
            {t(
              "Multiple Choice ist leichter als freies Erinnern – gut für den Einstieg, für das Behalten besser Vorder-/Rückseite oder Eintippen.",
              "Multiple choice is easier than free recall – good to start with; for remembering, front/back or typing works better.",
            )}
          </p>
        </SettingsBlock>
      )}
      {occlusion && (
        <SettingsBlock>
          <p className="muted study-occlusion-hint">
            {t(
              "Bildverdeckung: Füge im Dokument des Eintrags ein Bild ein und wähle bei den Bildwerkzeugen unter „…“ „Bildverdeckung bearbeiten“. Jede Maske oder Gruppe wird eine eigene Karte; die Vorderseite steht über dem Bild, die Rückseite kommt beim Aufdecken. Gib dem Bild einen Alternativtext, damit Screenreader es beschreiben.",
              "Image occlusion: add a picture to the record's document and choose “Edit image occlusion” under “…” in the image tools. Every mask or group becomes a card of its own; the front shows above the picture, the back when revealing. Give the picture an alternative text so screen readers can describe it.",
            )}
          </p>
        </SettingsBlock>
      )}
    </>
  );
}

// "Meine Einstellungen": the person's own limits and retention for this
// deck; empty keeps the deck's.
function StudyPrefs({
  open,
  onClose,
  overview,
  onSave,
  onOptimize,
}: {
  open: boolean;
  onClose: () => void;
  overview: Extract<StudyOverview, { configured: true }>;
  onSave: (b: { newPerDay: number | null; reviewsPerDay: number | null; retention: number | null; options: Record<string, unknown> }) => Promise<void>;
  onOptimize: () => void;
}) {
  const t = useT();
  const model = overview.model,
    note = overview.optimizer;
  const modelDate = model?.at ? new Date(model.at).toLocaleDateString(LOCALE_TAG, { day: "numeric", month: "long", year: "numeric" }) : "";
  const own = overview.prefs,
    deck = overview.deckDefaults;
  const { draft, setDraft, dirty, reload } = useStoredDraft({
    newPerDay: own.newPerDay === null ? "" : String(own.newPerDay),
    reviewsPerDay: own.reviewsPerDay === null ? "" : String(own.reviewsPerDay),
    retention: own.retention === null ? "" : String(Math.round(own.retention * 100)),
    // Own deck options (#811): a missing key keeps the deck's.
    options: (own.options ?? {}) as Partial<DeckOptions>,
  });
  const options = draft.options;
  const [optionsValid, setOptionsValid] = useState(true),
    [saving, setSaving] = useState(false);
  const unsaved = dirty || !optionsValid;
  useEffect(() => {
    if (!open) return;
    reload();
    setOptionsValid(true);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const parsed = (value: string, min: number, max: number) => {
    if (!value.trim()) return null;
    const n = Math.round(Number(value));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
  };
  return (
    <Modal open={open} onClose={onClose} title={t("Meine Einstellungen", "My settings")} sheet dirty={unsaved}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!optionsValid || saving) return;
          const retention = parsed(draft.retention, 70, 99);
          setSaving(true);
          void onSave({
            newPerDay: parsed(draft.newPerDay, 0, 9999),
            reviewsPerDay: parsed(draft.reviewsPerDay, 0, 99999),
            retention: retention === null ? null : retention / 100,
            options: Object.fromEntries(DECK_OPTION_KEYS.map((key) => [key, options[key] ?? null])),
          }).finally(() => setSaving(false));
        }}
      >
        <p className="muted">{t("Nur für dich. Leer lassen übernimmt die Vorgabe des Stapels.", "Only for you. Leave empty to use the deck's default.")}</p>
        <label>
          {t("Neue Karten pro Tag", "New cards per day")}
          <input type="number" min={0} max={9999} placeholder={String(deck.newPerDay)} value={draft.newPerDay} onChange={(e) => setDraft({ ...draft, newPerDay: e.target.value })} />
        </label>
        <label>
          {t("Wiederholungen pro Tag", "Reviews per day")}
          <input type="number" min={0} max={99999} placeholder={String(deck.reviewsPerDay)} value={draft.reviewsPerDay} onChange={(e) => setDraft({ ...draft, reviewsPerDay: e.target.value })} />
        </label>
        <label>
          {t("Behaltensrate (%)", "Retention (%)")}
          <input type="number" min={70} max={99} placeholder={String(Math.round(deck.retention * 100))} value={draft.retention} onChange={(e) => setDraft({ ...draft, retention: e.target.value })} />
        </label>
        <p className="muted">
          {t(
            "Eine höhere Behaltensrate heißt: öfter wiederholen, dafür seltener vergessen. 90 % passt für die meisten.",
            "A higher retention means reviewing more often and forgetting less. 90 % suits most people.",
          )}
        </p>
        {open && deck.options && (
          <DeckOptionsFields
            value={options}
            defaults={deck.options}
            onChange={(value, valid) => {
              setDraft((d) => ({ ...d, options: value }));
              setOptionsValid(valid);
            }}
          />
        )}
        <section className="study-model" aria-labelledby="study-model-title">
          <h4 id="study-model-title">{t("Gedächtnismodell (FSRS)", "Memory model (FSRS)")}</h4>
          <p className="muted">
            {model?.source === "deck"
              ? t(`Deine optimierten Parameter für diesen Stapel, vom ${modelDate}.`, `Your optimised parameters for this deck, of ${modelDate}.`)
              : model?.source === "all"
                ? t(`Deine optimierten Parameter für alle Stapel, vom ${modelDate}.`, `Your optimised parameters for all decks, of ${modelDate}.`)
                : t("Standardparameter von FSRS-6.", "FSRS-6's default parameters.")}
            {!!model?.groups &&
              ` ${model.groups === 1 ? t("Ein Teil des Stapels hat eigene Parameter.", "One part of the deck has parameters of its own.") : t(`${model.groups} Teile des Stapels haben eigene Parameter.`, `${model.groups} parts of the deck have parameters of their own.`)}`}
          </p>
          {note?.suggest && (
            <p className="study-model-note">
              {note.suggest === "first"
                ? t(
                    `Du hast hier ${formatNumber(note.reviews)} Wertungen – genug, um die Parameter an dein Gedächtnis anzupassen.`,
                    `You have ${formatNumber(note.reviews)} ratings here – enough to fit the parameters to your memory.`,
                  )
                : t(`Seit dem letzten Optimieren sind ${formatNumber(note.since ?? 0)} Wertungen dazugekommen – optimieren lohnt sich wieder.`, `${formatNumber(note.since ?? 0)} ratings since you last optimised – worth optimising again.`)}
            </p>
          )}
          <button type="button" className="button compact" onClick={async () => (!unsaved || (await confirmDiscard())) && onOptimize()}>
            <Brain aria-hidden /> {t("Parameter optimieren …", "Optimise parameters …")}
          </button>
        </section>
        <div className="modal-actions">
          <button
            type="button"
            className="button"
            onClick={() => {
              setDraft({ newPerDay: "", reviewsPerDay: "", retention: "", options: {} });
              setOptionsValid(true);
            }}
          >
            {t("Vorgaben des Stapels", "Deck defaults")}
          </button>
          <button className="button primary" disabled={!optionsValid || saving}>
            {saving ? t("Wird gespeichert …", "Saving …") : t("Speichern", "Save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

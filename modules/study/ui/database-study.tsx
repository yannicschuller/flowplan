"use client";
// The view "Lernen" of a database (docs/specs/flashcards.md §2.4): the deck's
// overview for the person – what is left today (new · learning · due), the
// start of a session (modules/study/ui/focus.tsx), "Heute mehr lernen",
// their own limits – and, with write access, the card mapping ("Karten
// einrichten"). The mapping belongs to the database (settings.study); the
// view's filters only pick a subset of its cards, like a sub-deck. Reading
// is enough to study: the learning state is the person's own.
// Also here: the statistics of the deck (modules/study/ui/stats.tsx), the
// import of cards from text or a file (modules/study/ui/import.tsx, write
// access) and the CSV export of the cards, with the person's own learning
// state on request; the card list with the card actions
// (modules/study/ui/card-list.tsx, #811) and the deck options – the deck's
// in "Karten einrichten", the person's own in "Meine Einstellungen"
// (modules/study/ui/deck-options.tsx). "Benutzerdefiniert lernen" (#814):
// forgotten cards, reviewing ahead, previewing, cramming
// (modules/study/ui/custom-study.tsx).
import { clockOptions } from "@/modules/ui/clock";
import { useCallback, useId, useMemo, useState } from "react";
import { isOneOf } from "@/modules/shared/is-one-of";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useQueryClient } from "@tanstack/react-query";
import { usePanelKey, usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { displayDate } from "@/modules/shared/display-date";
import dynamic from "@/modules/ui/ui/lazy-view";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { Brain, CalendarCheck, ChartBar, ChatCircleText, Cards, CaretDown, Rows, DownloadSimple, GearSix, Lightning, ListBullets, Play, SlidersHorizontal, Sparkle, UploadSimple } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { Modal, api, needsConnection } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { SettingsBlock, SettingsDialog, SettingsFooter, SettingsGroup, SettingsRow, SettingsSection, SettingsToggle, type SettingsSectionItem } from "@/modules/settings-kit/ui/settings-dialog";
import { useAiAvailability } from "@/modules/ui/ui/ai-context";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { StudyFocus } from "./focus";
import type { Ready, StudyOverview } from "./focus-core";
import { NotOffline, studyLoad, useStudyPending } from "./offline";
import { StudyPendingNote } from "./pending";
import { tr } from "@/modules/i18n/locale-tag";
import { formatNumber } from "@/modules/database-model/field-format";
import { StudyImport, type ImportRows } from "./import";
import { StudyStatsPanel } from "./stats";
import { deriveCards, needsDocument } from "@/modules/study/study-content";
import { filterCount, effectiveFilterGroup } from "@/modules/database-model/database-filters";
import { DECK_OPTION_KEYS, STUDY_FIELD_TYPES, cardTypes, deckOptions, suggestStudySettings, studySettingsSchema, typedCompareSchema, type studyPrefsInput, typeOfOption, type CardType, type DeckOptions, type StudySettings } from "@/modules/shared/study-schema";
import type { Database, Page, Row, View } from "@/modules/shared/types";
import { openFlashcardsAi } from "@/modules/ui/ui/flashcards-ai";
import { localZone } from "@/modules/ui/ui/format";

// "Parameter optimieren" with its Web Worker (modules/study/ui/optimize.tsx):
// loaded when opened.
const StudyOptimize = dynamic(() => import("./optimize"), { ssr: false });
// The card list (#811) and the deck options: loaded when opened.
const StudyCardList = dynamic(() => import("./card-list"), { ssr: false });
const DeckOptionsFields = dynamic(() => import("./deck-options"), { ssr: false });
// Custom study (#814): loaded when chosen.
const CustomStudyDialog = dynamic(() => import("./custom-study").then((m) => m.CustomStudyDialog), { ssr: false });
const CustomStudyFocus = dynamic(() => import("./custom-study").then((m) => m.CustomStudyFocus), { ssr: false });

// Tailwind (unit U4+). The overview: a column, less room above it in a
// narrow main area (study-main-narrow, the view "Lernen" of a database).
// study-overview, study-count with new/learning/review, study-deck,
// study-model and study-model-note stay as hooks of the browser specs;
// study-today, study-actions and study-notice are hooks of the specs too;
// study-error is a rule of app/study.css (also the notebooks').
const OVERVIEW = "study-overview flex flex-col gap-5.5 px-1 pt-4.5 pb-10 study-main-narrow:[.database.study-view_&]:pt-2";
// The main action of "Heute" fills its line in a narrow main area (was the
// @container main rule .study-today .study-actions > .primary of app/study.css).
const TODAY_START = "study-main-narrow:flex-[1_1_100%] study-main-narrow:justify-center study-main-narrow:min-h-12 study-main-narrow:text-lg";
const COUNT = "flex items-baseline gap-1.75 text-secondary-text";
const COUNT_NUMBER = "text-[1.75rem] font-semibold tabular-nums study-phone:text-[1.5rem]";
const DECK_LINE = "muted mx-0 mt-0 mb-2";
// "Karten einrichten" (the settings dialog's layout): a limit as a small number field.
const NUMBER = "w-[6.875rem]";

// From the server, or offline from the device's copy of the deck
// (modules/study/ui/offline.ts).
async function loadStudy(pageId: string, viewId: string, zone: string, signal: AbortSignal, userId?: string) {
  try {
    return await studyLoad(pageId, { viewId, limit: 0, zone, userId, signal });
  } catch (error) {
    if (error instanceof NotOffline) throw new Error(tr("Dieser Stapel ist auf diesem Gerät nicht offline verfügbar.", "This deck is not available offline on this device."));
    throw error;
  }
}

export default function DatabaseStudy<Result>({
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
  act: (command: ImportRows | { action: "study.settings"; settings: StudySettings }) => Promise<Result>;
  onOpenRow?: (rowId: string) => void;
  // Opened by a link that starts the session (#340): once the deck is there.
  startSession?: boolean;
  onSessionStarted?: () => void;
}) {
  const t = useT();
  const mapping = database.settings?.study;
  // "Mit KI erstellen" (modules/study/ui/ai-cards.tsx, opened by workspace-app).
  const aiCards = useAiAvailability("flashcards", null);
  // A new study view of a database without a mapping opens the setup.
  const needsSetup = !mapping && editable;
  const [autoSetup, setAutoSetup] = useState(needsSetup);
  const [setup, setSetup] = useState(needsSetup),
    [prefs, setPrefs] = useState<Ready | null>(null),
    [commandError, setError] = useState(""),
    [optimizing, setOptimizing] = useState(false),
    [session, setSession] = useState(false),
    [importing, setImporting] = useState(false),
    [stats, setStats] = useState(false),
    [cardList, setCardList] = useState(false),
    [customOpen, setCustomOpen] = useState(false),
    [custom, setCustom] = useState<import("./custom-study").CustomStudyChoice | null>(null),
    [statsVersion, setStatsVersion] = useState(0),
    [notice, setNotice] = useState("");
  if (autoSetup !== needsSetup) {
    setAutoSetup(needsSetup);
    if (needsSetup) setSetup(true);
  }

  const client = useQueryClient();
  const zone = localZone();
  const key = ["study-overview", page.id, view.id, zone, mapping, effectiveFilterGroup(view), database.version];
  const queryKey = usePanelKey(key);
  const { data: overview, error: loadError, refetch } = usePanelQuery(key, (signal) =>
    loadStudy(page.id, view.id, zone, signal, queryKey[1]),
  );
  const error = commandError || loadError?.message;
  const prefsOverview = prefs && (overview?.configured ? overview : prefs);
  const own = prefsOverview?.prefs;
  const setOverview = (next: StudyOverview) => {
    if (!client.getQueryState(queryKey)) return;
    const canceled = client.cancelQueries({ queryKey, exact: true });
    client.setQueryData(queryKey, next);
    setError("");
    return canceled;
  };
  const reload = () => {
    setError("");
    return refetch();
  };
  // Ratings made offline that wait on this device. Once sent, refresh the counts.
  const pending = useStudyPending(queryKey[1], page.id, false, reload);
  // Cards added elsewhere (the AI dialog, modules/study/ui/ai-cards.tsx).
  useSubscription(() => {
    const changed = (event: Event) => {
      if (event instanceof CustomEvent && event.detail === page.id) {
        setError("");
        return refetch();
      }
    };
    window.addEventListener("flowplan:study-changed", changed);
    return () => window.removeEventListener("flowplan:study-changed", changed);
  }, [refetch, page.id]);
  const openSession = useCallback((node: HTMLDivElement | null) => {
    if (!node || !startSession || !overview) return;
    if (overview.configured && overview.total > 0) setSession(true);
    onSessionStarted?.();
  }, [startSession, overview, onSessionStarted]);
  const more = async (b: { new?: number; review?: number }) => {
    try {
      await setOverview(await api<StudyOverview>("/api/command", { action: "study.prefs", pageId: page.id, zone: localZone(), more: b }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const setupDialog = setup && editable && (
    <StudySetup
      key={JSON.stringify([mapping, database.fields])}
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
      <div ref={openSession} className={`${OVERVIEW} items-center text-center mx-auto mt-10 mb-0 max-w-130 text-muted-foreground`}>
        <Cards size={32} aria-hidden />
        <h3 className="text-foreground m-0">{t("Lernkarten aus dieser Datenbank", "Flashcards from this database")}</h3>
        <p className="muted">
          {t(
            "Jeder Eintrag wird zur Karte: Wähle, was auf die Vorderseite und was auf die Rückseite kommt. K-Note plant die Wiederholungen für jede Person einzeln.",
            "Every record becomes a card: choose what goes on the front and what on the back. K-Note schedules the reviews for each person on their own.",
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
    <div ref={openSession} className={`${OVERVIEW} max-w-190`}>
      <section className="study-today" aria-labelledby={`study-today-${view.id}`}>
        <h3 id={`study-today-${view.id}`} className="mx-0 mt-0 mb-2.5 text-lg">{t("Heute", "Today")}</h3>
        {error && <p className="study-error" role="alert">{error}</p>}
        <StudyPendingNote count={pending} />
        {overview?.blocked === "hidden" && (
          <p className="muted">{t("Eine Kartenseite ist eine Eigenschaft, die du nicht sehen darfst – hier gibt es für dich keine Karten.", "A side of the cards is a property you may not see – there are no cards for you here.")}</p>
        )}
        <ul className="mx-0 mt-0 mb-4 flex list-none flex-wrap gap-x-6.5 gap-y-2.5 p-0 study-phone:gap-x-4.5 study-phone:gap-y-2" aria-live="polite">
          <li className={`study-count new ${COUNT}`}>
            <strong className={`${COUNT_NUMBER} text-study-new`}>{counts?.new ?? "–"}</strong> {t("neu", "new")}
          </li>
          <li className={`study-count learning ${COUNT}`}>
            <strong className={`${COUNT_NUMBER} text-study-learning`}>{counts?.learning ?? "–"}</strong> {t("in der Lernphase", "learning")}
          </li>
          <li className={`study-count review ${COUNT}`}>
            <strong className={`${COUNT_NUMBER} text-study-review`}>{counts?.review ?? "–"}</strong> {t("fällig", "due")}
          </li>
        </ul>
        <div className="study-actions flex flex-wrap gap-2.25">
          <button className={`button primary ${TODAY_START}`} disabled={!overview || left === 0} onClick={() => setSession(true)}>
            <Play aria-hidden weight="fill" /> {t("Lernen starten", "Start studying")}
          </button>
          <Dropdown.Root>
            <Dropdown.Trigger asChild>
              <button className="button" disabled={!overview}>
                {t("Heute mehr lernen", "Study more today")} <CaretDown aria-hidden />
              </button>
            </Dropdown.Trigger>
            <Dropdown.Portal>
              <Dropdown.Content collisionPadding={safeCollisionPadding()} className="dropdown" align="start" sideOffset={4}>
                <Dropdown.Item className="dropdown-item" onSelect={() => more({ new: 10 })}>
                  <span>{t("+10 neue Karten", "+10 new cards")}</span>
                </Dropdown.Item>
                <Dropdown.Item className="dropdown-item" onSelect={() => more({ review: 50 })}>
                  <span>{t("+50 Wiederholungen", "+50 reviews")}</span>
                </Dropdown.Item>
              </Dropdown.Content>
            </Dropdown.Portal>
          </Dropdown.Root>
          <button className="button" disabled={!overview?.configured || !overview.total} onClick={() => !needsConnection() && setCustomOpen(true)}>
            <Lightning aria-hidden /> {t("Benutzerdefiniert lernen", "Custom study")}
          </button>
        </div>
        {notice && (
          <p className="study-notice mx-0 mt-2 mb-0 text-study-good" role="status">
            {notice}
          </p>
        )}
        {overview && left === 0 && overview.total > 0 && (
          <p className="muted mx-0 mt-3 mb-0">
            {overview.nextDue
              ? t(`Für jetzt geschafft – die nächste Karte ist um ${new Date(overview.nextDue).toLocaleTimeString([], clockOptions({ hour: "2-digit", minute: "2-digit" }))} dran.`, `Done for now – the next card is up at ${new Date(overview.nextDue).toLocaleTimeString([], clockOptions({ hour: "2-digit", minute: "2-digit" }))}.`)
              : t("Für heute geschafft.", "Done for today.")}
          </p>
        )}
        {overview && overview.total === 0 && overview.blocked !== "hidden" && (
          <p className="muted mx-0 mt-3 mb-0">
            {t("Noch keine Karten: Lege Einträge mit Vorder- und Rückseite an.", "No cards yet: add records with a front and a back.")}
          </p>
        )}
      </section>
      {overview?.configured && (
        <section className="study-deck border-t border-t-border pt-3.5" aria-label={t("Stapel", "Deck")}>
          <p className={DECK_LINE}>
            {t(`${overview.total} Karten`, `${overview.total} cards`)} · {t(`${overview.states.new} neu`, `${overview.states.new} new`)} ·{" "}
            {t(`${overview.states.learning} in der Lernphase`, `${overview.states.learning} learning`)} · {t(`${overview.states.review} in Wiederholung`, `${overview.states.review} in review`)}
          </p>
          {(!!overview.states.suspended || !!overview.states.buried) && (
            <p className={DECK_LINE}>
              {[
                overview.states.suspended ? t(`${overview.states.suspended} ausgesetzt`, `${overview.states.suspended} suspended`) : "",
                overview.states.buried ? t(`${overview.states.buried} bis morgen zurückgestellt`, `${overview.states.buried} buried until tomorrow`) : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          <p className={DECK_LINE}>
            {t(
              `Pro Tag: ${overview.limits.new} neue, ${overview.limits.review} Wiederholungen · Behaltensrate ${Math.round(overview.params.retention * 100)} %`,
              `Per day: ${overview.limits.new} new, ${overview.limits.review} reviews · retention ${Math.round(overview.params.retention * 100)} %`,
            )}
          </p>
          {filters > 0 && <p className={DECK_LINE}>{t(`Diese Ansicht lernt nur Karten, die zu ihren ${filters} Filtern passen.`, `This view studies only cards that match its ${filters} filters.`)}</p>}
          <div className="flex flex-wrap gap-2.25">
            <button className="button compact" aria-expanded={stats} onClick={() => setStats((s) => !s)}>
              <ChartBar aria-hidden /> {t("Statistik", "Statistics")}
            </button>
            <button className="button compact" onClick={() => !needsConnection() && setCardList(true)}>
              <ListBullets aria-hidden /> {t("Kartenliste", "Card list")}
            </button>
            <button className="button compact" onClick={() => setPrefs(overview)}>
              <SlidersHorizontal aria-hidden /> {t("Meine Einstellungen", "My settings")}
            </button>
            {editable && (
              <button className="button compact" onClick={() => setImporting(true)}>
                <UploadSimple aria-hidden /> {t("Karten importieren", "Import cards")}
              </button>
            )}
            {editable && aiCards !== "hidden" && (
              <button className="button compact" onClick={() => openFlashcardsAi({ deckId: page.id })}>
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
                <Dropdown.Content collisionPadding={safeCollisionPadding()} className="dropdown" align="start" sideOffset={4}>
                  <Dropdown.Item asChild className="dropdown-item">
                    <a href={`/api/pages/${page.id}/study/export?${new URLSearchParams({ zone: localZone(), view: view.id })}`} download onClick={(e) => needsConnection() && e.preventDefault()}>
                      <span>{t("Karten als CSV", "Cards as CSV")}</span>
                    </a>
                  </Dropdown.Item>
                  <Dropdown.Item asChild className="dropdown-item">
                    <a href={`/api/pages/${page.id}/study/export?${new URLSearchParams({ zone: localZone(), view: view.id, state: "1" })}`} download onClick={(e) => needsConnection() && e.preventDefault()}>
                      <span>{t("Karten mit meinem Lernstand als CSV", "Cards with my learning state as CSV")}</span>
                    </a>
                  </Dropdown.Item>
                  <Dropdown.Item asChild className="dropdown-item">
                    <a href={`/api/pages/${page.id}/study/export?${new URLSearchParams({ zone: localZone(), view: view.id, format: "apkg" })}`} download onClick={(e) => needsConnection() && e.preventDefault()}>
                      <span>{t("Als Anki-Paket (.apkg, ohne Lernstand)", "As an Anki package (.apkg, without learning state)")}</span>
                    </a>
                  </Dropdown.Item>
                </Dropdown.Content>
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
        <section aria-label={t("Statistik", "Statistics")}>
          <h3 className="mx-0 mt-0 mb-3 flex items-center gap-1.5 text-lg">{t("Statistik", "Statistics")}</h3>
          <StudyStatsPanel pageId={page.id} version={statsVersion} />
        </section>
      )}
      {mapping && editable && importing && (
        <StudyImport
          onClose={() => setImporting(false)}
          database={database}
          settings={mapping}
          act={act}
          onDone={(count) => {
            setImporting(false);
            setNotice(count === 1 ? t("1 Eintrag importiert.", "1 record imported.") : t(`${count} Einträge importiert.`, `${count} records imported.`));
            return reload();
          }}
        />
      )}
      {setupDialog}
      {prefsOverview && own && (
        <StudyPrefs
          onClose={() => setPrefs(null)}
          overview={prefsOverview}
          key={JSON.stringify([own.newPerDay, own.reviewsPerDay, own.retention, own.options])}
          onSave={async (b) => {
            try {
              await setOverview(await api<StudyOverview>("/api/command", { action: "study.prefs", pageId: page.id, zone: localZone(), ...b }));
              setPrefs(null);
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
            }
          }}
          onOptimize={() => {
            if (needsConnection()) return;
            setPrefs(null);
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
            const updated = setOverview(next);
            setOptimizing(false);
            setNotice(message);
            setStatsVersion((v) => v + 1);
            return updated;
          }}
        />
      )}
      {cardList && (
        <StudyCardList
          pageId={page.id}
          viewId={view.id}
          onClose={() => setCardList(false)}
          onChanged={(next) => {
            const updated = setOverview(next);
            setStatsVersion((v) => v + 1);
            return updated;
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
            return reload();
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
            return reload();
          }}
          onEdit={
            onOpenRow
              ? (rowId) => {
                  setSession(false);
                  setStatsVersion((v) => v + 1);
                  const updated = reload();
                  onOpenRow(rowId);
                  return updated;
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

const sideValue = (side: StudySettings["front"] | StudySettings["back"]) => ("field" in side ? `field:${side.field}` : `document:${side.document}`);
const frontOf = (value: string): StudySettings["front"] => value.startsWith("field:") ? { field: value.slice(6) } : { document: "above" };
const backOf = (value: string): StudySettings["back"] => value.startsWith("field:") ? { field: value.slice(6) } : { document: value === "document:below" ? "below" : "all" };

type SetupSection = "fields" | "type" | "answers" | "limits" | "options";
// "Karten einrichten" (§2.2): front and back from properties or the record's
// document, hint and extra, the reverse card and the deck's defaults.
function StudySetup({ onClose, database, rows, onSave }: { onClose: () => void; database: Database; rows: Row[]; onSave: (settings: StudySettings) => Promise<void> }) {
  const t = useT();
  // The cloze shortcut only where it can be pressed, written for this system.
  const keyHints = useKeyboardHints();
  const fields = database.fields.filter((f) => STUDY_FIELD_TYPES.has(f.type));
  const initial = database.settings?.study || suggestStudySettings(database.fields);
  const [draft, setDraft] = useState<StudySettings>(initial);
  const [busy, setBusy] = useState(false);
  const [optionsValid, setOptionsValid] = useState(true);
  const [section, setSection] = useState<SetupSection>("fields");
  const formId = useId();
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
  return (
    <SettingsDialog
      title={t("Karten einrichten", "Set up cards")}
      onClose={onClose}
      className="study-setup"
      sections={sections}
      section={section}
      onSection={setSection}
      onSubmit={async (e) => {
        e.preventDefault();
        if (same || !optionsValid) return;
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
                : t("Karten aus Dokumenten zählt K-Note nach dem Speichern.", "K-Note counts cards from documents after saving.")}
              {" · "}
              {t("Dein Lernstand und der aller anderen bleibt erhalten.", "Your learning state and everyone else's is kept.")}
            </>
          }
        >
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || same || !fields.length || !optionsValid}>
            {t("Speichern", "Save")}
          </button>
        </SettingsFooter>
      }
    >
      {section === "fields" && (
        <SettingsSection
          title={t("Felder", "Fields")}
          hint={
            <>
              {t(
                "Jeder Eintrag wird zur Karte. Eine Linie im Dokument teilt es in Frage oben und Antwort unten – für die Linie tippst du",
                "Every record becomes a card. A line in the document splits it into the question above and the answer below – for the line, type",
              )}{" "}
              <code className="font-code text-[0.92em] whitespace-nowrap">---</code>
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
              <Select aria-label={t("Vorderseite", "Front")} value={sideValue(draft.front)} onChange={(e) => setDraft({ ...draft, front: frontOf(e.target.value) })}>
                {fields.map((f) => (
                  <option key={f.id} value={`field:${f.id}`}>
                    {f.name}
                  </option>
                ))}
                <option value="document:above">{t("Dokument oberhalb der Linie (---)", "Document above the line (---)")}</option>
              </Select>
            </SettingsRow>
            <SettingsRow label={t("Rückseite", "Back")}>
              <Select aria-label={t("Rückseite", "Back")} value={sideValue(draft.back)} onChange={(e) => setDraft({ ...draft, back: backOf(e.target.value) })}>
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
                onChange={(checked) => setDraft({ ...draft, typedCompare: { ...typedCompareSchema.parse(draft.typedCompare ?? {}), [key]: checked } })}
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
                className={NUMBER}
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
                className={NUMBER}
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
                className={NUMBER}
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
  const names = {
    basic: t("Vorder-/Rückseite", "Front/back"),
    cloze: t("Lückentext", "Cloze"),
    typed: t("Antwort eintippen", "Type the answer"),
    choice: t("Multiple Choice", "Multiple choice"),
    occlusion: t("Bildverdeckung", "Image occlusion"),
  } satisfies Record<CardType, string>;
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
            if (value.startsWith("field:")) setDraft({ ...draft, type: { field: value.slice(6) } });
            else if (isOneOf(cardTypes, value)) setDraft({ ...draft, type: { fixed: value } });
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
          <div className="mx-0 mt-1 mb-2 display-grid grid-cols-[repeat(auto-fill,minmax(12.5rem,1fr))] gap-x-3.5 gap-y-2 [&_label]:display-grid [&_label]:gap-0.75" role="group" aria-label={t("Optionen zuordnen", "Map the options")}>
            {(field.options || []).map((option) => (
              <label key={option}>
                <span>{option}</span>
                <Select
                  aria-label={t(`Kartentyp für „${option}“`, `Card type for “${option}”`)}
                  value={typeOfOption(option, fromField.map)}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (isOneOf(cardTypes, value)) setDraft({ ...draft, type: { field: fromField.field, map: { ...fromField.map, [option]: value } } });
                  }}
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
          <p className="muted">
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
  onClose,
  overview,
  onSave,
  onOptimize,
}: {
  onClose: () => void;
  overview: Ready;
  onSave: (b: Required<ReturnType<typeof studyPrefsInput.parse>>) => Promise<void>;
  onOptimize: () => void;
}) {
  const t = useT();
  const model = overview.model,
    note = overview.optimizer;
  const modelDate = model?.at ? displayDate(model.at) : "";
  const own = overview.prefs,
    deck = overview.deckDefaults;
  const [draft, setDraft] = useState(() => ({
    newPerDay: own.newPerDay === null ? "" : String(own.newPerDay),
    reviewsPerDay: own.reviewsPerDay === null ? "" : String(own.reviewsPerDay),
    retention: own.retention === null ? "" : String(Math.round(own.retention * 100)),
  }));
  // Own deck options (#811): a missing key keeps the deck's.
  const [options, setOptions] = useState<Partial<DeckOptions>>(own.options ?? {}),
    [optionsValid, setOptionsValid] = useState(true),
    [reset, setReset] = useState(0);
  const parsed = (value: string, min: number, max: number) => {
    if (!value.trim()) return null;
    const n = Math.round(Number(value));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
  };
  return (
    <Modal open onClose={onClose} title={t("Meine Einstellungen", "My settings")} sheet>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!optionsValid) return;
          const retention = parsed(draft.retention, 70, 99);
          return onSave({
            newPerDay: parsed(draft.newPerDay, 0, 9999),
            reviewsPerDay: parsed(draft.reviewsPerDay, 0, 99999),
            retention: retention === null ? null : retention / 100,
            options: Object.fromEntries(DECK_OPTION_KEYS.map((key) => [key, options[key] ?? null])),
          });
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
        {deck.options && (
          <DeckOptionsFields
            key={reset}
            value={options}
            defaults={deck.options}
            onChange={(value, valid) => {
              setOptions(value);
              setOptionsValid(valid);
            }}
          />
        )}
        <section className="study-model mt-3.5 display-grid justify-items-start gap-1.5 border-t border-t-border pt-3 [&_p]:m-0" aria-labelledby="study-model-title">
          <h4 id="study-model-title" className="m-0 text-md">{t("Gedächtnismodell (FSRS)", "Memory model (FSRS)")}</h4>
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
            <p className="study-model-note rounded-[0.5rem] px-2.5 py-2 text-foreground [background:var(--surface)]">
              {note.suggest === "first"
                ? t(
                    `Du hast hier ${formatNumber(note.reviews)} Wertungen – genug, um die Parameter an dein Gedächtnis anzupassen.`,
                    `You have ${formatNumber(note.reviews)} ratings here – enough to fit the parameters to your memory.`,
                  )
                : t(`Seit dem letzten Optimieren sind ${formatNumber(note.since ?? 0)} Wertungen dazugekommen – optimieren lohnt sich wieder.`, `${formatNumber(note.since ?? 0)} ratings since you last optimised – worth optimising again.`)}
            </p>
          )}
          <button type="button" className="button compact" onClick={onOptimize}>
            <Brain aria-hidden /> {t("Parameter optimieren …", "Optimise parameters …")}
          </button>
        </section>
        <div className="modal-actions">
          <button
            type="button"
            className="button"
            onClick={() => {
              setDraft({ newPerDay: "", reviewsPerDay: "", retention: "" });
              setOptions({});
              setReset((n) => n + 1);
              setOptionsValid(true);
            }}
          >
            {t("Vorgaben des Stapels", "Deck defaults")}
          </button>
          <button className="button primary" disabled={!optionsValid}>
            {t("Speichern", "Save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

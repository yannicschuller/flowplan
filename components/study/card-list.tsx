"use client";
// "Kartenliste" (#811, docs/specs/flashcards.md §6.6): the cards of a deck
// (or of the study view's filters) with the person's own state – loaded
// when opened from the view "Lernen". Filter by state or mark, search the
// front and back, and act on one card (its menu: edit, card info, bury,
// suspend, flags, due date, reset) or on the selected ones at once; the
// last action can be undone. A table on wide screens, a list of cards on
// a phone (app/study.css).
import { LOCALE_TAG } from "@/lib/locale-tag";
import { handwritingText } from "@/lib/study-handwriting";
// Search by learning state (#814, lib/study-search.ts): the search field
// takes words and terms like is:due, tag:bio, prop:lapses>2; the state
// columns (due, interval, lapses and, chosen under "Spalten", stability,
// difficulty, reviews, tags) sort the list by a click on their heading.
// The chosen columns stay on this device.
import { useCallback, useEffect, useMemo, useState } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MenuContent } from "../menu-sheet";
import * as PageMenu from "../page-menu";
import { useMedia } from "../use-media";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import { CaretDown, Check, Columns, DotsThree, Flag, SortAscending, SortDescending } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { ApiError, Modal, api } from "../ui";
import { Select } from "../select";
import { safeCollisionPadding } from "../safe-area";
import { inBatches } from "@/lib/batches";
import { FLAGS, FLAG_NAMES, MAX_CARD_ACTION } from "@/lib/study-actions";
import { UploadBar } from "../upload-bar";
import { useToolbarKeys } from "../toolbar-keys";
import { CardMenuItems, type CardOpRequest } from "./card-menu";
import { CardInfoDialog, DueDateDialog, dueText, useStateNames } from "./card-dialogs";
import { studyZoneNow, type StudyOverview } from "./focus-core";
import { StudySearchHelp } from "./search-help";
import { matchesCardQuery, parseCardQuery, sortCards, type SortColumn } from "@/lib/study-search";
import { counted } from "@/lib/counted";

type ListedCard = {
  rowId: string;
  sub: string;
  kind: string;
  front: string;
  back: string;
  state: "new" | "learning" | "review" | "relearning";
  due: string | number | null;
  dueIn: number | null;
  tags?: string[];
  interval: number | null;
  stability: number | null;
  difficulty: number | null;
  reps: number;
  lapses: number;
  suspended: boolean;
  buried: boolean;
  flag: number;
  leech: boolean;
};
type Listing = {
  day: string;
  total: number;
  truncated: boolean;
  cards: ListedCard[];
};
type Filter = "all" | "new" | "learning" | "review" | "suspended" | "buried" | "flagged" | "leech";
const PAGE = 200;
// Columns a person may add (the others are always there).
const EXTRA_COLUMNS = ["stability", "difficulty", "reps", "tags"] as const;
type ExtraColumn = (typeof EXTRA_COLUMNS)[number];
const COLUMNS_KEY = "flowplan-study-list-columns";
function storedColumns(): Set<ExtraColumn> {
  try {
    const raw = JSON.parse(localStorage.getItem(COLUMNS_KEY) || "[]");
    return new Set((Array.isArray(raw) ? raw : []).filter((c): c is ExtraColumn => (EXTRA_COLUMNS as readonly string[]).includes(c)));
  } catch {
    return new Set();
  }
}
function storeColumns(columns: Set<ExtraColumn>) {
  try {
    localStorage.setItem(COLUMNS_KEY, JSON.stringify([...columns]));
  } catch {
    // Without storage the choice lasts while the list is open.
  }
}
const keyOf = (c: { rowId: string; sub: string }) => `${c.rowId}\u0000${c.sub}`;

export default function StudyCardList({
  pageId,
  viewId,
  onClose,
  onEdit,
  onChanged,
}: {
  pageId: string;
  viewId?: string;
  onClose: () => void;
  onEdit?: (rowId: string) => void;
  onChanged: (overview: StudyOverview) => void;
}) {
  const t = useT();
  const sheetMenus = useMedia(SHEET_MEDIA);
  const states = useStateNames();
  const toolbarKeys = useToolbarKeys<HTMLDivElement>();
  const [listing, setListing] = useState<Listing | null>(null),
    [error, setError] = useState(""),
    [filter, setFilter] = useState<Filter>("all"),
    [search, setSearch] = useState(""),
    [selected, setSelected] = useState<Set<string>>(new Set()),
    [shownCount, setShownCount] = useState(PAGE),
    [info, setInfo] = useState<ListedCard | null>(null),
    [due, setDue] = useState<ListedCard[] | null>(null),
    [last, setLast] = useState<{ ids: string[]; changed: number; text: string } | null>(null),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState<{ done: number; total: number } | null>(null),
    [sort, setSort] = useState<{ column: SortColumn; descending: boolean }>({ column: "position", descending: false }),
    [extra, setExtra] = useState<Set<ExtraColumn>>(() => storedColumns());
  const load = useCallback(async () => {
    try {
      const answer = await api<Listing>("/api/command", {
        action: "study.cards",
        pageId,
        zone: studyZoneNow(),
        ...(viewId ? { viewId } : {}),
      });
      // Handwritten sides as "[Handschrift]" in the person's language (#812).
      const label = t("[Handschrift]", "[Handwriting]");
      setListing({ ...answer, cards: answer.cards.map((c) => ({ ...c, front: handwritingText(c.front, label), back: handwritingText(c.back, label) })) });
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [pageId, viewId, t]);
  useEffect(() => {
    void load();
  }, [load]);
  const query = useMemo(() => parseCardQuery(search), [search]);
  const visible = useMemo(() => {
    const found = (listing?.cards ?? []).filter((c) => {
      if (!matchesCardQuery(c, query)) return false;
      switch (filter) {
        case "all":
          return true;
        case "learning":
          return !c.suspended && (c.state === "learning" || c.state === "relearning");
        case "new":
        case "review":
          return !c.suspended && c.state === filter;
        case "suspended":
          return c.suspended;
        case "buried":
          return c.buried;
        case "flagged":
          return c.flag > 0;
        case "leech":
          return c.leech;
      }
    });
    return sortCards(found, sort.column, sort.descending);
  }, [listing, filter, query, sort]);
  const chosen = visible.filter((c) => selected.has(keyOf(c)));
  const allChosen = visible.length > 0 && chosen.length === visible.length;
  const said = (request: CardOpRequest, n: number) => {
    const cards = n === 1 ? t("1 Karte", "1 card") : t(`${n} Karten`, `${n} cards`);
    switch (request.op) {
      case "suspend":
        return t(`${cards} ausgesetzt.`, `${cards} suspended.`);
      case "unsuspend":
        return t(`${cards} wieder aufgenommen.`, `${cards} unsuspended.`);
      case "bury":
        return t(`${cards} bis morgen zurückgestellt.`, `${cards} buried until tomorrow.`);
      case "unbury":
        return t(`${cards} zurückgeholt.`, `${cards} unburied.`);
      case "flag":
        return request.flag ? t(`${cards} markiert.`, `${cards} flagged.`) : t(`Markierung von ${cards} entfernt.`, `Flag removed from ${cards}.`);
      case "reset":
        return t(`${cards} zurückgesetzt.`, `${cards} reset.`);
      case "due":
        return t(`Fälligkeit von ${cards} festgelegt.`, `Due date of ${cards} set.`);
    }
  };
  // What takes several requests: the parts one after another with their
  // progress, the list once at the end. Parts that went through before one
  // failed stay done – and can be undone.
  const inParts = async <T,>(items: T[], size: number, part: (some: T[]) => Promise<unknown>) => {
    setBusy(true);
    let failed = "";
    try {
      await inBatches(items, size, part);
    } catch (e) {
      failed = (e as Error).message;
    }
    await load();
    if (failed) setError(failed);
    setProgress(null);
    setBusy(false);
    return !failed;
  };
  const run = async (cards: ListedCard[], request: CardOpRequest) => {
    if (!cards.length || busy) return;
    const ids: string[] = [];
    let changed = 0,
      sent = 0;
    const at = (done: number) => setProgress(cards.length > MAX_CARD_ACTION ? { done, total: cards.length } : null);
    at(0);
    const through = await inParts(cards, MAX_CARD_ACTION, async (some) => {
      const answer = await api<
        StudyOverview & {
          action: { id: string | null; changed: number; skipped: number };
        }
      >("/api/command", {
        action: "study.card",
        pageId,
        op: request.op,
        cards: some.map((c) => ({ rowId: c.rowId, sub: c.sub })),
        ...(request.flag !== undefined ? { flag: request.flag } : {}),
        ...(request.due ? { due: request.due } : {}),
        zone: studyZoneNow(),
        ...(viewId ? { viewId } : {}),
      });
      onChanged(answer);
      if (answer.action.id) ids.push(answer.action.id);
      changed += answer.action.changed;
      at((sent += some.length));
    });
    if (ids.length) setLast({ ids, changed, text: said(request, changed) });
    else if (through) setLast({ ids: [], changed: 0, text: t("Nichts geändert.", "Nothing changed.") });
  };
  const undo = async () => {
    if (!last?.ids.length || busy) return;
    const left = [...last.ids];
    let undone = 0,
      refusal = "";
    const at = () => setProgress(last.ids.length > 1 ? { done: undone, total: last.changed } : null);
    at();
    await inParts([...left].reverse(), 1, async ([id]) => {
      try {
        const answer = await api<StudyOverview & { cards: unknown[] }>("/api/command", {
          action: "study.card.undo",
          pageId,
          id,
          zone: studyZoneNow(),
          ...(viewId ? { viewId } : {}),
        });
        onChanged(answer);
        undone += answer.cards.length;
      } catch (e) {
        // Taken back already (an answer that got lost) or too long ago:
        // trying again changes nothing, and the other parts go on.
        if (!(e instanceof ApiError) || ![404, 409].includes(e.status)) throw e;
        refusal = e.message;
      }
      left.splice(left.indexOf(id), 1);
      at();
    });
    if (refusal) setError(refusal);
    // What could not be taken back can be tried again.
    setLast(left.length ? { ids: left, changed: last.changed - undone, text: last.text } : undone || !refusal ? { ids: [], changed: 0, text: t("Rückgängig gemacht.", "Undone.") } : null);
  };
  const toggle = (c: ListedCard) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(keyOf(c))) next.delete(keyOf(c));
      else next.add(keyOf(c));
      return next;
    });
  const progressText = progress ? t(`${progress.done.toLocaleString(LOCALE_TAG)} von ${progress.total.toLocaleString(LOCALE_TAG)} Karten`, `${progress.done.toLocaleString(LOCALE_TAG)} of ${progress.total.toLocaleString(LOCALE_TAG)} cards`) : "";
  const filters: [Filter, string][] = [
    ["all", t("Alle Karten", "All cards")],
    ["new", t("Neu", "New")],
    ["learning", t("Lernphase", "Learning")],
    ["review", t("Wiederholung", "Review||card state")],
    ["suspended", t("Ausgesetzt", "Suspended")],
    ["buried", t("Zurückgestellt", "Buried")],
    ["flagged", t("Markiert", "Flagged")],
    ["leech", t("Lernbremsen", "Leeches")],
  ];
  const cardName = (c: ListedCard) => (c.sub === "r" ? t(`${c.front} (umgekehrt)`, `${c.front} (reverse)`) : /^c\d+$/.test(c.sub) ? `${c.front} (${c.sub})` : c.front);
  const days = (n: number) => (n === 1 ? t("1 Tag", "1 day") : t(`${n} Tage`, `${n} days`));
  const number = (n: number | null) => (n === null ? "–" : n.toLocaleString(LOCALE_TAG, { maximumFractionDigits: 2 }));
  const columnNames: Record<ExtraColumn, string> = {
    stability: t("Stabilität", "Stability"),
    difficulty: t("Schwierigkeit", "Difficulty"),
    reps: t("Wiederholungen", "Reviews"),
    tags: t("Tags", "Tags"),
  };
  // A heading that sorts by its column: first ascending, then descending,
  // then back to the order added.
  const sortHead = (column: SortColumn, label: string) => {
    const active = sort.column === column;
    return (
      <th scope="col" aria-sort={active ? (sort.descending ? "descending" : "ascending") : "none"}>
        <button
          type="button"
          className={`study-list-sort${active ? " is-active" : ""}`}
          onClick={() => setSort(!active ? { column, descending: false } : !sort.descending ? { column, descending: true } : { column: "position", descending: false })}
        >
          {label}
          {active && (sort.descending ? <SortDescending aria-hidden size={14} /> : <SortAscending aria-hidden size={14} />)}
        </button>
      </th>
    );
  };
  return (
    <Modal open onClose={onClose} title={t("Kartenliste", "Card list")} wide sheet className="study-card-list">
      <div className="study-list-tools">
        <label className="study-list-filter">
          <span className="sr-only">{t("Zeigen", "Show")}</span>
          <Select aria-label={t("Zeigen", "Show")} value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
            {filters.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        <input
          type="search"
          className="study-list-search"
          placeholder={t("Karten durchsuchen", "Search cards")}
          aria-label={t("Karten durchsuchen", "Search cards")}
          value={search}
          spellCheck={false}
          autoCapitalize="off"
          onChange={(e) => setSearch(e.target.value)}
        />
        <Dropdown.Root>
          <Dropdown.Trigger asChild>
            <button className="button" aria-label={t("Spalten wählen", "Choose columns")}>
              <Columns aria-hidden /> {t("Spalten", "Columns")} <CaretDown aria-hidden />
            </button>
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
              {EXTRA_COLUMNS.map((column) => (
                <Dropdown.CheckboxItem
                  key={column}
                  className="dropdown-item"
                  checked={extra.has(column)}
                  onSelect={(e) => e.preventDefault()}
                  onCheckedChange={(on) =>
                    setExtra((current) => {
                      const next = new Set(current);
                      if (on) next.add(column);
                      else next.delete(column);
                      storeColumns(next);
                      return next;
                    })
                  }
                >
                  <span>{columnNames[column]}</span>
                  <Dropdown.ItemIndicator className="study-list-column-check">
                    <Check size={14} aria-hidden />
                  </Dropdown.ItemIndicator>
                </Dropdown.CheckboxItem>
              ))}
            </MenuContent>
          </Dropdown.Portal>
        </Dropdown.Root>
      </div>
      <StudySearchHelp />
      {error && (
        <p className="study-error" role="alert">
          {error}
        </p>
      )}
      {progress && (
        <p className="study-list-notice study-list-progress" role="status">
          <UploadBar share={progress.done / progress.total} label={t("Ausgewählte Karten", "Selected cards")} text={progressText} /> {progressText}
        </p>
      )}
      {last && !progress && (
        <p className="study-notice study-list-notice" role="status">
          {last.text}{" "}
          {last.ids.length > 0 && (
            <button className="button compact" onClick={() => void undo()} disabled={busy}>
              {t("Rückgängig", "Undo")}
            </button>
          )}
        </p>
      )}
      {chosen.length > 0 && (
        <div ref={toolbarKeys} className="study-list-bulk" role="toolbar" aria-label={t("Ausgewählte Karten", "Selected cards")}>
          <span className="study-list-count">{chosen.length === 1 ? t("1 ausgewählt", "1 selected") : t(`${chosen.length} ausgewählt`, `${chosen.length} selected`)}</span>
          <button className="button compact" disabled={busy} onClick={() => void run(chosen, { op: "suspend" })}>
            {t("Aussetzen", "Suspend")}
          </button>
          <button className="button compact" disabled={busy} onClick={() => void run(chosen, { op: "unsuspend" })}>
            {t("Wieder aufnehmen", "Unsuspend")}
          </button>
          <button className="button compact" disabled={busy} onClick={() => void run(chosen, { op: "bury" })}>
            {t("Zurückstellen", "Bury")}
          </button>
          <Dropdown.Root>
            <Dropdown.Trigger asChild>
              <button className="button compact" disabled={busy}>
                {t("Markieren", "Flag||action")} <CaretDown aria-hidden />
              </button>
            </Dropdown.Trigger>
            <Dropdown.Portal>
              <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown" align="start" sideOffset={4}>
                {FLAGS.map((flag) => (
                  <Dropdown.Item key={flag} className="dropdown-item" onSelect={() => void run(chosen, { op: "flag", flag })}>
                    <Flag aria-hidden weight="fill" className={`study-flag flag-${flag}`} /> <span>{t(FLAG_NAMES[flag].de, FLAG_NAMES[flag].en)}</span>
                  </Dropdown.Item>
                ))}
                <Dropdown.Item className="dropdown-item" onSelect={() => void run(chosen, { op: "flag", flag: 0 })}>
                  <Flag aria-hidden /> <span>{t("Markierung entfernen", "Remove flag")}</span>
                </Dropdown.Item>
              </MenuContent>
            </Dropdown.Portal>
          </Dropdown.Root>
          <button className="button compact" disabled={busy} onClick={() => setDue(chosen)}>
            {t("Fälligkeit …", "Due date …")}
          </button>
          <button className="button compact" disabled={busy} onClick={() => void run(chosen, { op: "reset" })}>
            {t("Zurücksetzen", "Reset")}
          </button>
          <button className="button compact" onClick={() => setSelected(new Set())}>
            {t("Auswahl aufheben", "Clear selection")}
          </button>
        </div>
      )}
      {!listing && !error && <p className="muted">{t("Wird geladen …", "Loading …")}</p>}
      {listing && (
        <>
          <div className="study-list-summary">
            {/* Above the table, so a phone (no table head) has it too. */}
            <label className="checkbox-label">
              <input
                type="checkbox"
                aria-label={t("Alle gezeigten auswählen", "Select all shown")}
                checked={allChosen}
                disabled={!visible.length}
                onChange={() => setSelected(allChosen ? new Set() : new Set(visible.map(keyOf)))}
              />
              <span className="muted">
                {visible.length === listing.cards.length
                  ? counted(t, "cards", listing.cards.length)
                  : t(`${visible.length} von ${listing.cards.length} Karten`, `${visible.length} of ${listing.cards.length} cards`)}
                {listing.truncated && t(" · die ersten 5.000", " · the first 5,000")}
              </span>
            </label>
          </div>
          <div className="study-list-scroll">
            <table className="study-list-table">
              <thead>
                <tr>
                  <th scope="col" className="study-list-check">
                    <span className="sr-only">{t("Auswahl", "Selection")}</span>
                  </th>
                  <th scope="col">{t("Karte", "Card")}</th>
                  <th scope="col">{t("Zustand", "State")}</th>
                  {sortHead("due", t("Fällig", "Due||cards"))}
                  {sortHead("interval", t("Intervall", "Interval"))}
                  {sortHead("lapses", t("Vergessen", "Lapses"))}
                  {extra.has("stability") && sortHead("stability", columnNames.stability)}
                  {extra.has("difficulty") && sortHead("difficulty", columnNames.difficulty)}
                  {extra.has("reps") && sortHead("reps", columnNames.reps)}
                  {extra.has("tags") && <th scope="col">{columnNames.tags}</th>}
                  <th scope="col">
                    <span className="sr-only">{t("Aktionen", "Actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.slice(0, shownCount).map((c) => (
                  <tr key={keyOf(c)} className={c.suspended ? "is-suspended" : undefined}>
                    <td className="study-list-check">
                      <label className="hit-check">
                        <input type="checkbox" aria-label={t(`„${cardName(c)}“ auswählen`, `Select “${cardName(c)}”`)} checked={selected.has(keyOf(c))} onChange={() => toggle(c)} />
                      </label>
                    </td>
                    <td className="study-list-card">
                      <span className="study-list-front">
                        {c.flag > 0 && (
                          <Flag
                            weight="fill"
                            className={`study-flag flag-${c.flag}`}
                            aria-label={t(`Markiert: ${t(FLAG_NAMES[c.flag as 1].de, FLAG_NAMES[c.flag as 1].en)}`, `Flagged: ${t(FLAG_NAMES[c.flag as 1].de, FLAG_NAMES[c.flag as 1].en)}`)}
                          />
                        )}{" "}
                        {cardName(c) || "–"}
                      </span>
                      {c.back && <span className="muted study-list-back">{c.back}</span>}
                      {(c.suspended || c.buried || c.leech) && (
                        <span className="study-marks">
                          {c.suspended && <span className="study-badge">{t("Ausgesetzt", "Suspended")}</span>}
                          {c.buried && <span className="study-badge">{t("Zurückgestellt", "Buried")}</span>}
                          {c.leech && <span className="study-badge leech">{t("Lernbremse", "Leech")}</span>}
                        </span>
                      )}
                    </td>
                    <td data-label={t("Zustand", "State")}>{states[c.state]}</td>
                    <td data-label={t("Fällig", "Due||cards")}>{dueText(c.due)}</td>
                    <td data-label={t("Intervall", "Interval")}>{c.interval === null ? "–" : days(c.interval)}</td>
                    <td data-label={t("Vergessen", "Lapses")}>{c.lapses}</td>
                    {extra.has("stability") && <td data-label={columnNames.stability}>{c.stability === null ? "–" : days(Math.round(c.stability))}</td>}
                    {extra.has("difficulty") && <td data-label={columnNames.difficulty}>{number(c.difficulty)}</td>}
                    {extra.has("reps") && <td data-label={columnNames.reps}>{c.reps}</td>}
                    {extra.has("tags") && <td data-label={columnNames.tags}>{c.tags?.length ? c.tags.join(", ") : "–"}</td>}
                    <td className="study-list-actions">
                      <Dropdown.Root>
                        <Dropdown.Trigger asChild>
                          <button className="icon-button" aria-label={t(`Aktionen für „${cardName(c)}“`, `Actions for “${cardName(c)}”`)}>
                            <DotsThree size={18} weight="bold" />
                          </button>
                        </Dropdown.Trigger>
                        <Dropdown.Portal>
                          <PageMenu.Content sheet={sheetMenus} collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
                            <CardMenuItems
                              card={{
                                studied: c.state !== "new",
                                flag: c.flag,
                                suspended: c.suspended,
                                buried: c.buried,
                              }}
                              run={(request) => void run([c], request)}
                              onInfo={() => setInfo(c)}
                              onEdit={onEdit ? () => onEdit(c.rowId) : undefined}
                              onDue={() => setDue([c])}
                            />
                          </PageMenu.Content>
                        </Dropdown.Portal>
                      </Dropdown.Root>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {visible.length > shownCount && (
            <button className="button compact study-list-more" onClick={() => setShownCount((n) => n + PAGE)}>
              {t(`${Math.min(PAGE, visible.length - shownCount)} weitere zeigen`, `Show ${Math.min(PAGE, visible.length - shownCount)} more`)}
            </button>
          )}
        </>
      )}
      {info && <CardInfoDialog pageId={pageId} rowId={info.rowId} sub={info.sub} onClose={() => setInfo(null)} />}
      {due && listing && (
        <DueDateDialog
          count={due.filter((c) => c.state !== "new").length}
          today={listing.day}
          onClose={() => setDue(null)}
          onSubmit={async (value) => {
            const cards = due;
            setDue(null);
            await run(cards, { op: "due", due: value });
          }}
        />
      )}
    </Modal>
  );
}

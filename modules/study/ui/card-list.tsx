"use client";
// "Kartenliste" (#811, docs/specs/flashcards.md §6.6): the cards of a deck
// (or of the study view's filters) with the person's own state – loaded
// when opened from the view "Lernen". Filter by state or mark, search the
// front and back, and act on one card (its menu: edit, card info, bury,
// suspend, flags, due date, reset) or on the selected ones at once; the
// last action can be undone. A table on wide screens, a list of cards on
// a phone.
import { handwritingText } from "@/modules/study/study-handwriting";
// Search by learning state (#814, modules/study/study-search.ts): the search field
// takes words and terms like is:due, tag:bio, prop:lapses>2; the state
// columns (due, interval, lapses and, chosen under "Spalten", stability,
// difficulty, reviews, tags) sort the list by a click on their heading.
// The chosen columns stay on this device.
import { useMemo, useState } from "react";
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { CaretDown, Check, Columns, DotsThree, Flag, SortAscending, SortDescending } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, api } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { isOneOf } from "@/modules/shared/is-one-of";
import { FLAGS, FLAG_NAMES, type Flag as CardFlag } from "@/modules/study/study-actions";
import { CardMenuItems, type CardOpRequest } from "./card-menu";
import { CardInfoDialog, DueDateDialog, dueText, useStateNames } from "./card-dialogs";
import { type StudyOverview } from "./focus-core";
import { StudySearchHelp } from "./search-help";
import { matchesCardQuery, parseCardQuery, sortCards, type SortColumn } from "@/modules/study/study-search";
import { localZone } from "@/modules/ui/ui/format";
import { FLAG_COLOR } from "./flag-color";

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
  flag: CardFlag;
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

// Tailwind (unit U4+). The table: a line under each cell, the head muted; on a
// phone (study-phone) each card a block of its own, the columns as labelled
// lines, the checkbox and the menu at its corners. The phone's rules sit on
// each cell, not on the table, so a cell's own (the checkbox's) wins as in
// app/study.css. `no-select` where the old class took a chrome rule of
// app/globals.css ([class*="-actions"], [class*="badge"]). A sorting heading takes the
// old reset's hover colour (`button:hover` beat `.study-list-sort { background: none }`).
const CELL = "border-b border-b-border px-2 py-1.5 text-left align-top";
const HEAD = `${CELL} whitespace-nowrap font-medium text-muted-foreground`;
const FLAT = "study-phone:w-full study-phone:[border:0] study-phone:px-0 study-phone:py-px";
const TD = `${CELL} study-phone:block ${FLAT}`;
const LABELLED = `${CELL} study-phone:flex study-phone:gap-1.5 study-phone:text-sm study-phone:before:text-muted-foreground study-phone:before:content-[attr(data-label)_':'] ${FLAT}`;
const CORNER = "study-phone:absolute study-phone:block study-phone:w-auto study-phone:[border:0] study-phone:px-0 study-phone:py-px";
const CHECK_TD = `${CELL} w-8 ${CORNER} study-phone:top-2 study-phone:left-1.5`;
// Left-aligned, as `.study-list-table td` beat the old `.study-list-actions { text-align: right }`.
const ACTIONS_TD = `${CELL} no-select w-10 ${CORNER} study-phone:top-1 study-phone:right-1`;
const ROW = "study-phone:relative study-phone:block study-phone:w-full study-phone:border-b study-phone:border-b-border study-phone:pt-2 study-phone:pr-11 study-phone:pb-2 study-phone:pl-9";
const BLOCK = "study-phone:block study-phone:w-full";
const HIDDEN_HEAD = "study-phone:absolute study-phone:h-px study-phone:w-px study-phone:overflow-hidden study-phone:[clip-path:inset(50%)]";
const SORT =
  "inline-flex cursor-pointer items-center gap-1 p-0 font-list-sort [background:none] [border:0] [&:hover]:text-foreground hover:[background:var(--hover)] focus-visible:rounded-[0.25rem] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
// A mark of the card as a pill (as in ./card-dialogs.tsx).
const BADGE = "no-select inline-block rounded-control border px-1.75 py-px text-sm";
const BADGE_PLAIN = `${BADGE} border-border text-muted-foreground`;
const BADGE_LEECH = `${BADGE} border-current text-study-again`;
// Columns a person may add (the others are always there).
const EXTRA_COLUMNS = ["stability", "difficulty", "reps", "tags"] as const;
type ExtraColumn = (typeof EXTRA_COLUMNS)[number];
const COLUMNS_KEY = "flowplan-study-list-columns";
function storedColumns(): Set<ExtraColumn> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(COLUMNS_KEY) || "[]");
    return new Set((Array.isArray(raw) ? raw : []).filter((c): c is ExtraColumn => isOneOf(EXTRA_COLUMNS, c)));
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
  const states = useStateNames();
  const [actionError, setError] = useState(""),
    [filter, setFilter] = useState<Filter>("all"),
    [search, setSearch] = useState(""),
    [selected, setSelected] = useState<Set<string>>(new Set()),
    [shownCount, setShownCount] = useState(PAGE),
    [info, setInfo] = useState<ListedCard | null>(null),
    [due, setDue] = useState<ListedCard[] | null>(null),
    [last, setLast] = useState<{ id: string; text: string } | null>(null),
    [busy, setBusy] = useState(false),
    [sort, setSort] = useState<{ column: SortColumn; descending: boolean }>({ column: "position", descending: false }),
    [extra, setExtra] = useState<Set<ExtraColumn>>(() => storedColumns());
  const zone = localZone();
  const { data: listing, error: loadError, refetch } = usePanelQuery(["study-cards", pageId, viewId, zone], async (signal) => {
    const answer = await api<Listing>("/api/command", { action: "study.cards", pageId, zone, viewId }, {}, signal);
    // Handwritten sides as "[Handschrift]" in the person's language (#812).
    const label = t("[Handschrift]", "[Handwriting]");
    return { ...answer, cards: answer.cards.map((c) => ({ ...c, front: handwritingText(c.front, label), back: handwritingText(c.back, label) })) };
  });
  const error = actionError || loadError?.message;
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
  const run = async (cards: ListedCard[], request: CardOpRequest) => {
    if (!cards.length || busy) return;
    setBusy(true);
    try {
      const answer = await api<
        StudyOverview & {
          action: { id: string | null; changed: number; skipped: number };
        }
      >("/api/command", {
        action: "study.card",
        pageId,
        op: request.op,
        cards: cards.slice(0, 500).map((c) => ({ rowId: c.rowId, sub: c.sub })),
        flag: request.flag,
        due: request.due || undefined,
        zone: localZone(),
        viewId: viewId || undefined,
      });
      onChanged(answer);
      setLast(answer.action.id ? { id: answer.action.id, text: said(request, answer.action.changed) } : { id: "", text: t("Nichts geändert.", "Nothing changed.") });
      setError("");
      await refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const undo = async () => {
    if (!last?.id || busy) return;
    setBusy(true);
    try {
      onChanged(
        await api<StudyOverview>("/api/command", {
          action: "study.card.undo",
          pageId,
          id: last.id,
          zone: localZone(),
          viewId: viewId || undefined,
        }),
      );
      setLast({ id: "", text: t("Rückgängig gemacht.", "Undone.") });
      setError("");
      await refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const toggle = (c: ListedCard) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(keyOf(c))) next.delete(keyOf(c));
      else next.add(keyOf(c));
      return next;
    });
  const filters: [Filter, string][] = [
    ["all", t("Alle Karten", "All cards")],
    ["new", t("Neu", "New")],
    ["learning", t("Lernphase", "Learning")],
    ["review", t("Wiederholung", "Review")],
    ["suspended", t("Ausgesetzt", "Suspended")],
    ["buried", t("Zurückgestellt", "Buried")],
    ["flagged", t("Markiert", "Flagged")],
    ["leech", t("Lernbremsen", "Leeches")],
  ];
  const cardName = (c: ListedCard) => (c.sub === "r" ? t(`${c.front} (umgekehrt)`, `${c.front} (reverse)`) : /^c\d+$/.test(c.sub) ? `${c.front} (${c.sub})` : c.front);
  const days = (n: number) => (n === 1 ? t("1 Tag", "1 day") : t(`${n} Tage`, `${n} days`));
  const number = (n: number | null) => (n === null ? "–" : n.toLocaleString(undefined, { maximumFractionDigits: 2 }));
  const columnNames = {
    stability: t("Stabilität", "Stability"),
    difficulty: t("Schwierigkeit", "Difficulty"),
    reps: t("Wiederholungen", "Reviews"),
    tags: t("Schlagwörter", "Tags"),
  } satisfies Record<ExtraColumn, string>;
  // A heading that sorts by its column: first ascending, then descending,
  // then back to the order added.
  const sortHead = (column: SortColumn, label: string) => {
    const active = sort.column === column;
    return (
      <th scope="col" className={HEAD} aria-sort={active ? (sort.descending ? "descending" : "ascending") : "none"}>
        <button
          type="button"
          className={`${SORT} ${active ? "text-foreground" : "text-inherit"}`}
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
      <div className="flex flex-wrap items-center gap-2">
        <label>
          <span className="sr-only">{t("Zeigen", "Show")}</span>
          <Select aria-label={t("Zeigen", "Show")} value={filter} onChange={(e) => setFilter(filters.find(([value]) => value === e.target.value)?.[0] ?? filter)}>
            {filters.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        <input
          type="search"
          className="min-w-0 flex-[1_1_12.5rem]"
          placeholder={t("Suchen, z. B. is:due tag:bio prop:lapses>2", "Search, e.g. is:due tag:bio prop:lapses>2")}
          aria-label={t("Karten durchsuchen", "Search cards")}
          value={search}
          spellCheck={false}
          autoCapitalize="off"
          onChange={(e) => setSearch(e.target.value)}
        />
        <Dropdown.Root>
          <Dropdown.Trigger asChild>
            <button className="button compact" aria-label={t("Spalten wählen", "Choose columns")}>
              <Columns aria-hidden /> {t("Spalten", "Columns")} <CaretDown aria-hidden />
            </button>
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <Dropdown.Content collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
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
                  <Dropdown.ItemIndicator className="ml-auto inline-flex">
                    <Check size={14} aria-hidden />
                  </Dropdown.ItemIndicator>
                </Dropdown.CheckboxItem>
              ))}
            </Dropdown.Content>
          </Dropdown.Portal>
        </Dropdown.Root>
      </div>
      <StudySearchHelp />
      {error && (
        <p className="study-error" role="alert">
          {error}
        </p>
      )}
      {last && (
        <p className="study-notice study-list-notice mx-0 mt-2 mb-0 text-study-good flex flex-wrap items-center gap-2" role="status">
          {last.text}{" "}
          {last.id && (
            <button className="button compact" onClick={undo} disabled={busy}>
              {t("Rückgängig", "Undo")}
            </button>
          )}
        </p>
      )}
      {chosen.length > 0 && (
        <div className="mx-0 mt-2.5 mb-0 flex flex-wrap items-center gap-1.5 rounded-[0.5625rem] border border-border p-2 [background:var(--surface)]" role="toolbar" aria-label={t("Ausgewählte Karten", "Selected cards")}>
          <span className="mr-1.5 font-semibold">{chosen.length === 1 ? t("1 ausgewählt", "1 selected") : t(`${chosen.length} ausgewählt`, `${chosen.length} selected`)}</span>
          <button className="button compact" disabled={busy} onClick={() => run(chosen, { op: "suspend" })}>
            {t("Aussetzen", "Suspend")}
          </button>
          <button className="button compact" disabled={busy} onClick={() => run(chosen, { op: "unsuspend" })}>
            {t("Wieder aufnehmen", "Unsuspend")}
          </button>
          <button className="button compact" disabled={busy} onClick={() => run(chosen, { op: "bury" })}>
            {t("Zurückstellen", "Bury")}
          </button>
          <Dropdown.Root>
            <Dropdown.Trigger asChild>
              <button className="button compact" disabled={busy}>
                {t("Markieren", "Flag")} <CaretDown aria-hidden />
              </button>
            </Dropdown.Trigger>
            <Dropdown.Portal>
              <Dropdown.Content collisionPadding={safeCollisionPadding()} className="dropdown" align="start" sideOffset={4}>
                {FLAGS.map((flag) => (
                  <Dropdown.Item key={flag} className="dropdown-item" onSelect={() => run(chosen, { op: "flag", flag })}>
                    <Flag aria-hidden weight="fill" className={`study-flag flag-${flag} ${FLAG_COLOR[flag]}`} /> <span>{t(FLAG_NAMES[flag].de, FLAG_NAMES[flag].en)}</span>
                  </Dropdown.Item>
                ))}
                <Dropdown.Item className="dropdown-item" onSelect={() => run(chosen, { op: "flag", flag: 0 })}>
                  <Flag aria-hidden /> <span>{t("Markierung entfernen", "Remove flag")}</span>
                </Dropdown.Item>
              </Dropdown.Content>
            </Dropdown.Portal>
          </Dropdown.Root>
          <button className="button compact" disabled={busy} onClick={() => setDue(chosen)}>
            {t("Fälligkeit …", "Due date …")}
          </button>
          <button className="button compact" disabled={busy} onClick={() => run(chosen, { op: "reset" })}>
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
          <div className="mx-0 mt-2.5 mb-1">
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
                  ? t(`${listing.cards.length} Karten`, `${listing.cards.length} cards`)
                  : t(`${visible.length} von ${listing.cards.length} Karten`, `${visible.length} of ${listing.cards.length} cards`)}
                {listing.truncated && t(" · die ersten 5.000", " · the first 5,000")}
              </span>
            </label>
          </div>
          <div className="max-w-full overflow-x-auto">
            <table className={`study-list-table w-full border-collapse text-md ${BLOCK}`}>
              <thead className={HIDDEN_HEAD}>
                <tr className={ROW}>
                  <th scope="col" className={`${HEAD} w-8`}>
                    <span className="sr-only">{t("Auswahl", "Selection")}</span>
                  </th>
                  <th scope="col" className={HEAD}>
                    {t("Karte", "Card")}
                  </th>
                  <th scope="col" className={HEAD}>
                    {t("Zustand", "State")}
                  </th>
                  {sortHead("due", t("Fällig", "Due"))}
                  {sortHead("interval", t("Intervall", "Interval"))}
                  {sortHead("lapses", t("Vergessen", "Lapses"))}
                  {extra.has("stability") && sortHead("stability", columnNames.stability)}
                  {extra.has("difficulty") && sortHead("difficulty", columnNames.difficulty)}
                  {extra.has("reps") && sortHead("reps", columnNames.reps)}
                  {extra.has("tags") && (
                    <th scope="col" className={HEAD}>
                      {columnNames.tags}
                    </th>
                  )}
                  <th scope="col" className={HEAD}>
                    <span className="sr-only">{t("Aktionen", "Actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody className={BLOCK}>
                {visible.slice(0, shownCount).map((c) => (
                  <tr key={keyOf(c)} className={c.suspended ? `is-suspended ${ROW}` : ROW}>
                    <td className={CHECK_TD}>
                      <input type="checkbox" aria-label={t(`„${cardName(c)}“ auswählen`, `Select “${cardName(c)}”`)} checked={selected.has(keyOf(c))} onChange={() => toggle(c)} />
                    </td>
                    <td className={`${TD} min-w-50 study-phone:min-w-0`}>
                      <span className="inline-flex items-center gap-1 wrap-anywhere [tr.is-suspended_&]:text-muted-foreground">
                        {!!c.flag && (
                          <Flag
                            weight="fill"
                            className={`study-flag flag-${c.flag} ${FLAG_COLOR[c.flag]}`}
                            aria-label={t(`Markiert: ${t(FLAG_NAMES[c.flag].de, FLAG_NAMES[c.flag].en)}`, `Flagged: ${t(FLAG_NAMES[c.flag].de, FLAG_NAMES[c.flag].en)}`)}
                          />
                        )}{" "}
                        {cardName(c) || "–"}
                      </span>
                      {c.back && <span className="muted block text-sm wrap-anywhere">{c.back}</span>}
                      {(c.suspended || c.buried || c.leech) && (
                        <span className="mx-0 mt-1 mb-0 inline-flex flex-wrap gap-1">
                          {c.suspended && <span className={BADGE_PLAIN}>{t("Ausgesetzt", "Suspended")}</span>}
                          {c.buried && <span className={BADGE_PLAIN}>{t("Zurückgestellt", "Buried")}</span>}
                          {c.leech && <span className={BADGE_LEECH}>{t("Lernbremse", "Leech")}</span>}
                        </span>
                      )}
                    </td>
                    <td className={LABELLED} data-label={t("Zustand", "State")}>{states[c.state]}</td>
                    <td className={LABELLED} data-label={t("Fällig", "Due")}>{dueText(c.due)}</td>
                    <td className={LABELLED} data-label={t("Intervall", "Interval")}>{c.interval === null ? "–" : days(c.interval)}</td>
                    <td className={LABELLED} data-label={t("Vergessen", "Lapses")}>{c.lapses}</td>
                    {extra.has("stability") && <td className={LABELLED} data-label={columnNames.stability}>{c.stability === null ? "–" : days(Math.round(c.stability))}</td>}
                    {extra.has("difficulty") && <td className={LABELLED} data-label={columnNames.difficulty}>{number(c.difficulty)}</td>}
                    {extra.has("reps") && <td className={LABELLED} data-label={columnNames.reps}>{c.reps}</td>}
                    {extra.has("tags") && <td className={LABELLED} data-label={columnNames.tags}>{c.tags?.length ? c.tags.join(", ") : "–"}</td>}
                    <td className={ACTIONS_TD}>
                      <Dropdown.Root>
                        <Dropdown.Trigger asChild>
                          <button className="icon-button" aria-label={t(`Aktionen für „${cardName(c)}“`, `Actions for “${cardName(c)}”`)}>
                            <DotsThree size={18} weight="bold" />
                          </button>
                        </Dropdown.Trigger>
                        <Dropdown.Portal>
                          <Dropdown.Content collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
                            <CardMenuItems
                              card={{
                                studied: c.state !== "new",
                                flag: c.flag,
                                suspended: c.suspended,
                                buried: c.buried,
                              }}
                              run={(request) => run([c], request)}
                              onInfo={() => setInfo(c)}
                              onEdit={onEdit ? () => onEdit(c.rowId) : undefined}
                              onDue={() => setDue([c])}
                            />
                          </Dropdown.Content>
                        </Dropdown.Portal>
                      </Dropdown.Root>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {visible.length > shownCount && (
            <button className="button compact mt-2.5" onClick={() => setShownCount((n) => n + PAGE)}>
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

"use client";
// Where a page goes (#929): a search field over the destinations of
// modules/database-model/move-targets.ts – spaces, sub-spaces, pages, databases (and records,
// when given). With the field empty, "Zuletzt benutzt" (the destinations
// used last in this browser and workspace) and then the whole tree; while
// typing, the matches as a flat list with their path, the found words
// marked. A combobox: the focus stays in the field, ArrowUp/Down move the
// highlight, Enter chooses it (onConfirm), Escape first empties the field
// (the dialog passes `searchHoldsEscape` to its Modal) and then closes the
// dialog. A click or tap chooses (onChange). The list scrolls inside the
// dialog (app/move-target-picker.css).
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useId, useMemo, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { CalendarCheck, Check, ClockCounterClockwise, FileText, Folder, FolderSimple, MagnifyingGlass, Rows, Table } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { markMatches, queryWords, readRecent, recentTargets, searchMoveTargets, type MoveTarget } from "@/modules/database-model/move-targets";

// A finger is the main input: no focus on opening (no keyboard popping up).
export const TOUCH_INPUT = "(hover: none) and (pointer: coarse)";
export const touchInput = () => globalThis.window !== undefined && !!window.matchMedia?.(TOUCH_INPUT).matches;

// For the Modal's onEscapeKeyDown: Escape in a search with text empties
// it (the picker does) and keeps the dialog open.
export function searchHoldsEscape(event: KeyboardEvent | globalThis.KeyboardEvent) {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.closest(".move-target-picker") && target.value) event.preventDefault();
}

const ICONS = { space: FolderSimple, page: FileText, database: Table, record: Rows, journal: CalendarCheck, folder: Folder } as const;
const LEVELS = 12;

type Row = { option: MoveTarget; section: "recent" | "tree" | "results" };

export function MoveTargetPicker({
  options,
  value,
  onChange,
  onConfirm,
  workspaceId,
  label,
  disabled = false,
  inputRef,
}: {
  options: readonly MoveTarget[];
  // The chosen destination ("" for none).
  value: string;
  onChange: (value: string) => void;
  // Enter on a destination: chosen and confirmed (e.g. move at once).
  onConfirm?: (value: string) => void;
  // Whose "Zuletzt benutzt" (modules/database-model/move-targets.ts, rememberMoveTarget).
  workspaceId: string;
  // The field's name ("Ziel suchen").
  label?: string;
  // While the destinations load.
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const t = useT();
  const id = useId();
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState<Row>();
  const list = useRef<HTMLDivElement>(null);
  // Read once per workspace (and again when the options change, e.g. after
  // the destinations of another workspace arrived).
  const recent = useMemo(() => recentTargets(readRecent(workspaceId), options), [workspaceId, options]);
  const words = useMemo(() => queryWords(query), [query]);
  const found = useMemo(() => searchMoveTargets(options, query), [options, query]);
  const searching = words.length > 0;
  const total = found.results.length + found.more;
  const rows: Row[] = searching
    ? found.results.map((option) => ({ option, section: "results" }))
    : [...recent.map((option) => ({ option, section: "recent" as const })), ...options.map((option) => ({ option, section: "tree" as const }))];
  // Typing highlights the best match; the empty field nothing.
  const active = highlight
    ? rows.findIndex(({ option, section }) => section === highlight.section && option.value === highlight.option.value && !option.disabled)
    : found.results.findIndex((option) => !option.disabled);
  const changeQuery = (text: string) => {
    setHighlight(undefined);
    setQuery(text);
  };
  const optionId = (i: number) => `${id}-o${i}`;
  // Only the list scrolls (scrollIntoView would move the dialog or the
  // page as well, on phones under the keyboard).
  const reveal = (el: HTMLElement | null | undefined, center: boolean) => {
    const box = list.current;
    if (!box || !el) return;
    const top = el.offsetTop,
      bottom = top + el.offsetHeight;
    if (center) box.scrollTop = Math.max(0, top - (box.clientHeight - el.offsetHeight) / 2);
    else if (top < box.scrollTop) box.scrollTop = top;
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
  };
  useLayoutSync(() => {
    if (active >= 0) reveal(document.getElementById(`${id}-o${active}`), false);
  }, [active, id]);
  // On opening, the chosen destination in view (in the tree).
  useLayoutSync(() => {
    if (options.length) reveal(list.current?.querySelector<HTMLElement>('[data-section="tree"][aria-selected="true"]'), true);
  }, [options]);
  const move = (from: number, step: number) => {
    for (let i = from + step; i >= 0 && i < rows.length; i += step) if (!rows[i].option.disabled) return i;
    return from;
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (disabled || e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const from = active < 0 && e.key === "ArrowUp" ? rows.length : active;
      setHighlight(rows[move(from, e.key === "ArrowDown" ? 1 : -1)]);
    } else if ((e.key === "Home" || e.key === "End") && e.ctrlKey) {
      e.preventDefault();
      setHighlight(rows[e.key === "Home" ? move(-1, 1) : move(rows.length, -1)]);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = rows[active];
      if (!row || row.option.disabled) return;
      onChange(row.option.value);
      onConfirm?.(row.option.value);
    } else if (e.key === "Escape" && query) {
      // The dialog stays open (searchHoldsEscape); the next Escape closes it.
      changeQuery("");
    }
  };
  const marked = (text: string) =>
    searching
      ? markMatches(text, words).map((piece, i) =>
          piece.hit ? (
            <mark key={i} className="move-target-hit p-[0] rounded-[theme(--spacing-fixed-2)] [background:var(--mark-bg)] text-(--mark-fg)">
              {piece.text}
            </mark>
          ) : (
            piece.text
          ),
        )
      : text;
  const option = (row: Row, i: number) => {
    const { option: o, section } = row;
    const Icon = ICONS[o.kind];
    const selected = o.value === value;
    return (
      <div
        key={`${section}:${o.value}`}
        id={optionId(i)}
        role="option"
        aria-selected={selected}
        aria-disabled={disabled || o.disabled || undefined}
        data-section={section}
        data-level={section === "tree" ? Math.min(o.level, LEVELS) : undefined}
        data-kind={o.kind}
        className={`move-target-option items-center gap-fixed-8 [user-select:none]${i === active ? " active" : ""}`}
        // The focus stays in the search field.
        onMouseDown={(e) => e.preventDefault()}
        onMouseMove={() => i !== active && !disabled && !o.disabled && setHighlight(row)}
        onClick={() => {
          if (disabled || o.disabled) return;
          setHighlight(row);
          onChange(o.value);
        }}
      >
        <Icon className="move-target-icon" size={16} aria-hidden="true" />
        <span className="move-target-text display-grid flex-1 min-w-[0]">
          <span className="move-target-label">
            {marked(o.label)}
            {o.kind === "space" && <span className="move-target-hint"> · {t("Oberste Ebene", "Top level")}</span>}
          </span>
          {section !== "tree" && o.path.length > 0 && <span className="move-target-path">{marked(o.path.join(" / "))}</span>}
        </span>
        {selected && <Check className="move-target-check" size={16} aria-hidden="true" />}
      </div>
    );
  };
  const name = label ?? t("Ziel suchen", "Search destination");
  return (
    <div className="move-target-picker">
      <div className="move-target-search flex items-center gap-fixed-8 p-[0_theme(--spacing-fixed-10)] [background:var(--surface)] text-muted-foreground">
        <MagnifyingGlass size={16} aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-label={name}
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? optionId(active) : undefined}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="go"
          disabled={disabled}
          value={query}
          placeholder={t("Seite oder Bereich suchen …", "Search a page or space …")}
          onChange={(e) => changeQuery(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className="move-target-list relative display-grid [align-content:start] gap-fixed-1 overflow-y-auto overscroll-contain p-fixed-4 [background:var(--surface)]" role="listbox" id={`${id}-list`} aria-label={t("Ziele", "Destinations")} ref={list}>
        {searching ? (
          <>
            {rows.map(option)}
            {!rows.length && (
              <p className="move-target-empty muted" role="presentation">
                {t("Nichts gefunden.", "Nothing found.")}
              </p>
            )}
            {found.more > 0 && (
              <p className="move-target-empty muted" role="presentation">
                {t(`${found.more} weitere – gib mehr ein, um sie zu finden.`, `${found.more} more – type more to find them.`)}
              </p>
            )}
          </>
        ) : (
          <>
            {recent.length > 0 && (
              <div role="group" aria-labelledby={`${id}-recent`} className="move-target-group display-grid gap-fixed-1">
                <div className="move-target-heading flex items-center gap-fixed-6 p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-8)_theme(--spacing-fixed-2)] [font-size:var(--text-sm)] [font-weight:600] text-muted-foreground" id={`${id}-recent`} role="presentation">
                  <ClockCounterClockwise size={14} aria-hidden="true" />
                  {t("Zuletzt benutzt", "Recently used")}
                </div>
                {rows.slice(0, recent.length).map(option)}
              </div>
            )}
            <div
              role="group"
              className="move-target-group display-grid gap-fixed-1"
              {...(recent.length > 0 ? { "aria-labelledby": `${id}-all` } : { "aria-label": t("Alle Ziele", "All destinations") })}
            >
              {recent.length > 0 && (
                <div className="move-target-heading flex items-center gap-fixed-6 p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-8)_theme(--spacing-fixed-2)] [font-size:var(--text-sm)] [font-weight:600] text-muted-foreground" id={`${id}-all`} role="presentation">
                  {t("Alle Ziele", "All destinations")}
                </div>
              )}
              {rows.slice(recent.length).map((row, i) => option(row, i + recent.length))}
            </div>
          </>
        )}
      </div>
      <p className="sr-only" aria-live="polite">
        {!searching ? "" : total === 0 ? t("Nichts gefunden.", "Nothing found.") : total === 1 ? t("1 Treffer", "1 result") : t(`${total} Treffer`, `${total} results`)}
      </p>
    </div>
  );
}

"use client";
// Databases on phones (#992): the parts of the phone presentation that
// components/database-view.tsx puts together – the tools every view shows
// (#1605), and for table views the cards with
// their swipes and long press, the folding group headers, the tools as
// chips and bottom sheets, quick add, the bar of a multi-selection and the
// pager of the full-screen record. The rules (which properties, which way a
// swipe goes, what it changes) are pure and live in lib/database-phone.ts.
// Desktop never renders any of this: the view asks only in the phone layout
// (lib/phone-media.ts).
import { showDescription } from "./description-tip";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import {
  ArrowRight,
  CalendarBlank,
  Cards,
  CaretDown,
  CaretLeft,
  CaretRight,
  Check,
  CheckCircle,
  Copy,
  DotsThree,
  DotsThreeOutline,
  DotsThreeVertical,
  Funnel,
  MagnifyingGlass,
  Plus,
  Rows,
  SlidersHorizontal,
  SortAscending,
  Table,
  Trash,
  User,
  X,
} from "@phosphor-icons/react";
import { useT } from "./i18n";
import { focusOpener } from "./focus-after";
import { useRegisterPhoneNew } from "./phone-new-action";
import { Modal, api } from "./ui";
import { RecordMenu, useRecordMenu, type RecordMenuActions, type RecordMenuEntry } from "./record-menu";
import { ScrollFade } from "./scroll-fade";
import { useToolbarKeys } from "./toolbar-keys";
import { ContextMenuSheet } from "./context-menu-sheet";
import { addBackCloser } from "@/lib/app-back";
import { haptic } from "@/lib/haptics";
import { LONG_PRESS_MS, useLongPress } from "./long-press";
import { appCache, pageKey } from "@/lib/swr-cache";
import { feedViewFoldsOf, type FeedFolds, type FeedViewFolds } from "@/lib/feed-folds";
import type { ViewTool } from "@/lib/view-toolbar";
import {
  PHONE_TABLE_KEY,
  groupFoldKey,
  groupFoldsView,
  phoneTableViews,
  swipeAxis,
  swipeOutcome,
  withPhoneTable,
  type FilterChip,
} from "@/lib/database-phone";

// ---- "Tabelle" per view on this device ----

const tableListeners = new Set<() => void>();
let tableCache: { raw: string | null; views: string[] } = { raw: null, views: [] };
function readTables() {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(PHONE_TABLE_KEY);
  } catch {}
  if (raw !== tableCache.raw) tableCache = { raw, views: phoneTableViews(raw) };
  return tableCache.views;
}
const noTables: string[] = [];

/** The views this device shows as their real table, and the switch. */
export function usePhoneTables() {
  const views = useSyncExternalStore(
    (change) => {
      tableListeners.add(change);
      const storage = (e: StorageEvent) => e.key === PHONE_TABLE_KEY && change();
      window.addEventListener("storage", storage);
      return () => {
        tableListeners.delete(change);
        window.removeEventListener("storage", storage);
      };
    },
    readTables,
    () => noTables,
  );
  const setTable = useCallback((viewId: string, table: boolean) => {
    const next = withPhoneTable(readTables(), viewId, table);
    try {
      if (next.length) localStorage.setItem(PHONE_TABLE_KEY, JSON.stringify(next));
      else localStorage.removeItem(PHONE_TABLE_KEY);
    } catch {}
    tableCache = { raw: next.length ? JSON.stringify(next) : null, views: next };
    for (const listener of tableListeners) listener();
  }, []);
  return [views, setTable] as const;
}

// ---- Folded groups per person ----

// Changes made in this tab, ahead of database data that may be older.
const sessionGroupFolds = new Map<string, FeedViewFolds>();
let foldQueue: Promise<unknown> = Promise.resolve();

/**
 * Which groups of a view this person folded on the phone (#992): kept in
 * the account with the feed's folds (lib/feed-folds.ts, command
 * `database.feedFolds`, under "groups:<view id>"), so every phone shows the
 * same. Stored are the groups that differ from the view's own folding
 * (`viewFolded`), so nothing stored means the view's choice.
 */
export function usePhoneGroupFolds(databaseId: string, viewId: string, stored: FeedFolds | undefined, viewFolded: (key: string) => boolean) {
  const entry = groupFoldsView(viewId);
  const key = `${databaseId}:${entry}`;
  const [local, setLocal] = useState<{ key: string; folds: FeedViewFolds } | null>(null);
  const folds = (local?.key === key ? local.folds : null) ?? sessionGroupFolds.get(key) ?? feedViewFoldsOf(stored?.[entry]);
  const folded = (group: string) => viewFolded(group) !== folds.rows.includes(groupFoldKey(group));
  const setFolded = (group: string, value: boolean) => {
    const id = groupFoldKey(group);
    const differs = value !== viewFolded(group);
    const rows = folds.rows.filter((r) => r !== id);
    const next: FeedViewFolds = { all: false, rows: (differs ? [...rows, id] : rows).slice(-500) };
    sessionGroupFolds.set(key, next);
    setLocal({ key, folds: next });
    const cache = appCache();
    const kept = cache.get<Record<string, unknown>>(pageKey(databaseId));
    if (kept) {
      const before = (kept.value.feedFolds as FeedFolds | undefined) ?? {};
      cache.set(pageKey(databaseId), { ...kept.value, feedFolds: { ...before, [entry]: next } }, { version: kept.version, policy: kept.persist ? "persist" : "memory" });
    }
    foldQueue = foldQueue
      .then(() => api("/api/command", { action: "database.feedFolds", pageId: databaseId, viewId: entry, folds: next }))
      .catch(() => {});
  };
  return { folded, setFolded };
}

// ---- "Auf dem Handy zeigen" (the view's settings) ----

/**
 * Which properties the view's cards show on phones: chosen automatically
 * (the view stores nothing) or by hand, at most `max`.
 */
export function PhoneFieldsSetting({
  fields,
  chosen,
  automatic,
  max,
  disabled,
  onChange,
}: {
  fields: { id: string; name: string; icon: ReactNode }[];
  chosen: string[] | undefined;
  // What the automatic choice shows now.
  automatic: string[];
  max: number;
  disabled: boolean;
  onChange: (chosen: string[] | undefined) => void;
}) {
  const t = useT();
  const own = Array.isArray(chosen);
  const list = own ? chosen.filter((id) => fields.some((f) => f.id === id)) : automatic;
  return (
    <fieldset className="phone-fields-setting" disabled={disabled}>
      <legend className="sr-only">{t("Auf dem Handy zeigen", "Show on phones")}</legend>
      <p className="muted phone-fields-hint">
        {t(
          `Auf dem Handy zeigt diese Tabelle Karten mit dem Titel und bis zu ${max} Eigenschaften.`,
          `On phones this table shows cards with the title and up to ${max} properties.`,
        )}
      </p>
      <label className="phone-fields-auto">
        <input type="checkbox" checked={!own} onChange={(e) => onChange(e.target.checked ? undefined : automatic.slice(0, max))} />
        {t("Automatisch wählen", "Choose automatically")}
      </label>
      <ul className="phone-fields-list">
        {fields.map((f) => {
          const on = list.includes(f.id);
          return (
            <li key={f.id}>
              <label>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!own || (!on && list.length >= max)}
                  onChange={(e) => onChange(e.target.checked ? [...list, f.id].slice(0, max) : list.filter((id) => id !== f.id))}
                />
                {f.icon}
                <span>{f.name}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

// ---- Cards ----

export type CardAction = { id: string; label: string; icon: ReactNode; danger?: boolean; run: () => void };

/** How wide one of a card's More actions is behind it. */
const REVEAL_ACTION_PX = 88;

/**
 * One record as a card: the title and its chips. A tap opens it (or, while
 * records are selected, selects it); a long press selects it; a swipe to
 * the right runs `primary` (complete, next status), to the left reveals
 * `actions`. The ⋯ menu (`menu`, components/record-menu.tsx) offers all of
 * them without gestures.
 */
export function PhoneCard({
  id,
  groupKey,
  title,
  icon,
  chips,
  selected,
  selecting,
  docked,
  primary,
  actions,
  menu: menuActions,
  onOpen,
  onSelect,
  status,
  buttons,
}: {
  id: string;
  groupKey?: string;
  title: string;
  icon?: ReactNode;
  chips: ReactNode[];
  selected: boolean;
  selecting: boolean;
  docked?: boolean;
  // A swipe to the right: what it says on the card's background and does.
  // `menu`: how the ⋯ menu names it (left out: only the swipe).
  primary: { label: string; menu?: string; done: boolean; run: () => void } | null;
  // "Status ändern …" in the ⋯ menu: the property's choice in a sheet.
  status?: { label: string; name: string; editor: (done: () => void) => ReactNode } | null;
  actions: CardAction[];
  menu: RecordMenuActions;
  onOpen: () => void;
  onSelect: (selected: boolean) => void;
  // The record's button properties (#2087), below its values.
  buttons?: ReactNode;
}) {
  const t = useT();
  const about = useId();
  const wrap = useRef<HTMLDivElement>(null),
    card = useRef<HTMLDivElement>(null);
  // How far the card slides open: as wide as its actions.
  const REVEAL_PX = actions.length * REVEAL_ACTION_PX + 12;
  const [revealed, setRevealed] = useState(false);
  const [sliding, setSliding] = useState<"right" | "left" | null>(null);
  // The ⋯ menu opens on a tap (click), not when a finger comes down on it:
  // a swipe may start there.
  const [menu, setMenu] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const gesture = useRef<{
    pointer: number;
    x: number;
    y: number;
    time: number;
    axis: "x" | "y" | null;
    dx: number;
    timer: ReturnType<typeof setTimeout> | null;
    pressed: boolean;
  } | null>(null);
  // The click that ends a swipe or a long press does not open the record.
  const swallowClick = useRef(false);
  const lastPointer = useRef<string>("mouse");
  const move = (x: number) => card.current?.style.setProperty("--swipe-x", `${Math.round(x)}px`);
  const settle = (x: number) => {
    const el = card.current;
    if (!el) return;
    el.classList.add("phone-card-settling");
    move(x);
    const done = () => el.classList.remove("phone-card-settling");
    el.addEventListener("transitionend", done, { once: true });
    setTimeout(done, 300);
  };
  useEffect(() => {
    if (!revealed) return;
    // A tap elsewhere closes the revealed actions.
    const away = (e: PointerEvent) => {
      if (wrap.current?.contains(e.target as Node)) return;
      setRevealed(false);
      settle(0);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [revealed]);
  const clear = () => {
    const g = gesture.current;
    if (g?.timer) clearTimeout(g.timer);
    gesture.current = null;
    setSliding(null);
  };
  const swipes = !selecting;
  return (
    <div
      ref={wrap}
      className={`phone-card-wrap${selected ? " selected" : ""}${revealed ? " revealed" : ""}${sliding ? ` sliding-${sliding}` : ""}`}
      data-row-id={id}
      data-row-group={groupKey}
      data-docked={docked ? "" : undefined}
    >
      {primary && (
        <div className={`phone-card-under phone-card-under-right${primary.done ? " done" : ""}`} aria-hidden="true">
          <CheckCircle size={20} weight="fill" />
          <span>{primary.label}</span>
        </div>
      )}
      {actions.length > 0 && (
        <div className="phone-card-under phone-card-under-left">
          {actions.map((a) => (
            <button
              key={a.id}
              type="button"
              className={`phone-card-reveal-action${a.danger ? " phone-card-reveal-delete" : ""}`}
              tabIndex={revealed ? 0 : -1}
              aria-hidden={!revealed}
              onClick={() => {
                setRevealed(false);
                settle(0);
                a.run();
              }}
            >
              {a.icon}
              <span>{a.label}</span>
            </button>
          ))}
        </div>
      )}
      <div
        ref={card}
        className="phone-card"
        onPointerDown={(e) => {
          lastPointer.current = e.pointerType;
          // A new gesture: what the last swipe or long press swallowed is over
          // (a browser may send no click after them).
          swallowClick.current = false;
          if (e.pointerType === "mouse" || !e.isPrimary) return;
          const start = { pointer: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp, axis: null, dx: 0, timer: null, pressed: false } as NonNullable<typeof gesture.current>;
          start.timer = setTimeout(() => {
            const g = gesture.current;
            if (!g || g.axis) return;
            g.pressed = true;
            swallowClick.current = true;
            haptic("light");
            onSelect(!selected);
          }, LONG_PRESS_MS);
          gesture.current = start;
        }}
        onPointerMove={(e) => {
          const g = gesture.current;
          if (!g || g.pointer !== e.pointerId || g.pressed) return;
          const dx = e.clientX - g.x,
            dy = e.clientY - g.y;
          if (!g.axis) {
            g.axis = swipeAxis(dx, dy);
            if (!g.axis) return;
            if (g.timer) clearTimeout(g.timer);
            g.timer = null;
            if (g.axis === "y" || !swipes) {
              // A scroll: this gesture never swipes (direction lock).
              g.axis = "y";
              return;
            }
            card.current?.setPointerCapture?.(e.pointerId);
          }
          if (g.axis !== "x") return;
          const base = revealed ? -REVEAL_PX : 0;
          // Only as far as there is something behind the card.
          let x = base + dx;
          if (!primary) x = Math.min(x, 0);
          if (!actions.length) x = Math.max(x, 0);
          x = x > 0 ? Math.min(x, 220) : Math.max(x, -REVEAL_PX - 40);
          g.dx = x;
          setSliding(x > 0 ? "right" : x < 0 ? "left" : null);
          move(x);
        }}
        onPointerUp={(e) => {
          const g = gesture.current;
          if (!g || g.pointer !== e.pointerId) return clear();
          if (g.axis === "x") {
            swallowClick.current = true;
            const width = card.current?.offsetWidth || 360;
            const velocity = (g.dx - (revealed ? -REVEAL_PX : 0)) / Math.max(1, e.timeStamp - g.time);
            const outcome = swipeOutcome(g.dx, width, velocity);
            if (outcome === "primary" && primary) {
              setRevealed(false);
              settle(0);
              haptic("success");
              primary.run();
            } else if (outcome === "reveal" || (revealed && g.dx < -REVEAL_PX / 2)) {
              setRevealed(true);
              settle(-REVEAL_PX);
              haptic("light");
            } else {
              setRevealed(false);
              settle(0);
            }
          }
          clear();
        }}
        onPointerCancel={() => {
          const g = gesture.current;
          if (g?.axis === "x") settle(revealed ? -REVEAL_PX : 0);
          clear();
        }}
        onContextMenu={(e) => {
          // A long press on Android: our selection, not the record menu.
          if (lastPointer.current !== "mouse") {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        {/* The title is the button, the links of the chips stand beside it
            (#2081); a tap on the rest of the card is one on it. */}
        <div
          className="phone-card-main opener-area"
          onClick={(e) => {
            if (swallowClick.current) {
              swallowClick.current = false;
              return;
            }
            if (revealed) {
              setRevealed(false);
              settle(0);
              return;
            }
            focusOpener(e);
            if (selecting) onSelect(!selected);
            else onOpen();
          }}
        >
          {selecting && (
            <span className={`phone-card-check${selected ? " checked" : ""}`} aria-hidden="true">
              {selected && <Check size={13} weight="bold" />}
            </span>
          )}
          <span className="phone-card-body">
            <strong className="phone-card-title">
              {icon}
              <button type="button" className="card-opener" aria-pressed={selecting ? selected : undefined} aria-describedby={chips.length > 0 ? about : undefined}>
                {title}
              </button>
            </strong>
            {chips.length > 0 && (
              <span className="phone-card-chips" id={about}>
                {chips}
              </span>
            )}
          </span>
        </div>
        <Dropdown.Root open={menu} onOpenChange={setMenu}>
          <Dropdown.Trigger asChild>
            <button
              type="button"
              className="icon-button phone-card-more"
              aria-label={t(`Aktionen für „${title}“`, `Actions for “${title}”`)}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                if (swallowClick.current) {
                  swallowClick.current = false;
                  return;
                }
                setMenu((open) => !open);
              }}
            >
              <DotsThreeVertical size={18} weight="bold" />
            </button>
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <RecordMenu
              align="end"
              actions={{
                ...menuActions,
                done: primary?.menu
                  ? {
                      label: primary.menu,
                      run: () => {
                        // The same tick as the swipe that does it.
                        haptic("success");
                        primary.run();
                      },
                    }
                  : undefined,
                status: status ? { label: status.label, run: () => setChoosing(true) } : undefined,
                select: { on: selected, run: () => onSelect(!selected) },
              }}
            />
          </Dropdown.Portal>
        </Dropdown.Root>
        {buttons}
      </div>
      {choosing && status && (
        <Modal sheet open title={status.name} subtitle={title} onClose={() => setChoosing(false)} className="phone-quick-field-sheet">
          <div className="phone-sheet-body">{status.editor(() => setChoosing(false))}</div>
        </Modal>
      )}
    </div>
  );
}

/** What a swipe to the left reveals: three fit behind a card, in few words. */
export function cardActions(
  t: (de: string, en: string) => string,
  run: Pick<RecordMenuActions, "move" | "duplicate" | "remove">,
): CardAction[] {
  const list: CardAction[] = [];
  if (run.move) list.push({ id: "move", label: t("Verschieben", "Move"), icon: <ArrowRight size={16} />, run: run.move });
  if (run.duplicate) list.push({ id: "duplicate", label: t("Duplizieren", "Duplicate"), icon: <Copy size={16} />, run: run.duplicate });
  if (run.remove) list.push({ id: "delete", label: t("In den Papierkorb", "Move to trash"), icon: <Trash size={16} />, danger: true, run: run.remove });
  return list;
}

/** A group's header that folds its cards, with the count. */
export function PhoneGroupHeader({
  label,
  count,
  folded,
  onFold,
  chip,
}: {
  label: string;
  count: number;
  folded: boolean;
  onFold: (folded: boolean) => void;
  chip?: ReactNode;
}) {
  const t = useT();
  return (
    <h2 className="phone-group-head">
      <button type="button" aria-expanded={!folded} onClick={() => onFold(!folded)}>
        <CaretDown size={14} className="phone-group-caret" aria-hidden />
        <span className="phone-group-label">{chip ?? label}</span>
        <span className="phone-group-count" aria-hidden="true">
          {count}
        </span>
        <span className="sr-only">{count === 1 ? t("1 Eintrag", "1 record") : t(`${count} Einträge`, `${count} records`)}</span>
      </button>
    </h2>
  );
}

// ---- Tools ----

/** The tools bar folds away while the list scrolls down, back on the way up. */
// `mark` sits where the bar starts: only a bar that sticks to the top
// (its mark scrolled away above) folds; at its own place it stays.
function useHideOnScroll(ref: React.RefObject<HTMLElement | null>, mark: React.RefObject<HTMLElement | null>) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const scroller: HTMLElement | Window = el.closest<HTMLElement>(".main-scroll") || window;
    const top = () => (scroller instanceof Window ? scroller.scrollY : scroller.scrollTop);
    const stuck = () => {
      const view = scroller instanceof Window ? 0 : scroller.getBoundingClientRect().top;
      return (mark.current?.getBoundingClientRect().top ?? 0) < view - (el.offsetHeight || 0);
    };
    let last = top();
    const onScroll = () => {
      const now = top();
      if (!stuck()) setHidden(false);
      else if (now > last + 6) setHidden(true);
      else if (now < last - 6) setHidden(false);
      last = now;
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [ref]);
  return hidden;
}

export type PhoneSheet = "search" | ViewTool | null;

/**
 * The sheet of a view's tool: search, filter, sort, group or the properties
 * shown, each the toolbar's own panel (`children`).
 */
export function PhoneToolSheet({
  sheet,
  onClose,
  query,
  onQuery,
  onReset,
  children,
}: {
  sheet: Exclude<PhoneSheet, null>;
  onClose: () => void;
  query: string;
  onQuery: (query: string) => void;
  // At the foot of the sort sheet ("Alle entfernen", as on the desktop) and
  // the group sheet ("Zurücksetzen"); the filter sheet has its own
  // (components/database-toolbar.tsx).
  onReset?: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const titles: Record<Exclude<PhoneSheet, null>, string> = {
    search: t("Suchen", "Search"),
    filter: t("Filter", "Filters"),
    sort: t("Sortierung", "Sorting"),
    group: t("Gruppierung", "Grouping"),
    properties: t("Sichtbare Eigenschaften", "Visible properties"),
  };
  return (
    <Modal sheet open title={titles[sheet]} onClose={onClose} className="phone-tool-sheet">
      {sheet === "search" ? (
        <form
          className="phone-search"
          onSubmit={(e) => {
            e.preventDefault();
            onClose();
          }}
        >
          <input
            type="search"
            autoFocus
            aria-label={t("Datenbank durchsuchen", "Search database")}
            placeholder={t("Suchen …", "Search …")}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            enterKeyHint="search"
          />
          {children}
          <div className="phone-sheet-footer">
            {query && (
              <button type="button" className="button" onClick={() => onQuery("")}>
                {t("Leeren", "Clear")}
              </button>
            )}
            <button type="submit" className="button primary">
              {t("Fertig", "Done")}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="phone-sheet-body">{children}</div>
          {sheet !== "filter" && (
            <div className="phone-sheet-footer">
              {onReset && (
                <button type="button" className="button" onClick={onReset}>
                  {sheet === "sort" ? t("Alle entfernen", "Remove all") : t("Zurücksetzen", "Reset")}
                </button>
              )}
              <button type="button" className="button primary" onClick={onClose}>
                {t("Fertig", "Done")}
              </button>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

/**
 * The views as chips, then a row with search, filter, sort and group (each
 * a bottom sheet), the switch between the cards and the table and the
 * view settings; below them the active filters as chips that remove
 * themselves. The cards and the table show the same (#1013).
 */
export function PhoneTools({
  views,
  current,
  onView,
  onAddView,
  sheet,
  onSheet,
  sheetBody,
  active,
  filterChips,
  onRemoveFilter,
  query,
  onQuery,
  onConfigure,
  table,
  onTable,
  onReset,
  extra,
  pinned,
  onViewMenu,
  without = [],
}: {
  views: { id: string; name: string; description?: string; icon: ReactNode }[];
  current: string;
  onView: (id: string) => void;
  onAddView?: () => void;
  // A view's menu (rename, duplicate, delete …): a long press on its chip,
  // or a tap on the current view's chip, which shows a ⋯ for it. Only for
  // those who may change the views.
  onViewMenu?: (id: string) => void;
  sheet: PhoneSheet;
  onSheet: (sheet: PhoneSheet) => void;
  // The body of the open sheet (filter, sort, group: the toolbar's own).
  sheetBody: (sheet: Exclude<PhoneSheet, null>) => ReactNode;
  active: { filter: boolean; sort: boolean; group: boolean };
  filterChips: (FilterChip & { text: string })[];
  onRemoveFilter?: (index: number) => void;
  query: string;
  onQuery: (query: string) => void;
  // Left out (with the Group tool) for those who may not change the view
  // (#1347): its panels would only be disabled.
  onConfigure?: () => void;
  // Cards or the real table (#1013): the same tools in both, and one
  // button in their row that switches to the other.
  // Left out for views that are no table (#1605).
  table?: boolean;
  onTable?: (table: boolean) => void;
  // Empties what the open sheet has set (PhoneToolSheet).
  onReset?: () => void;
  extra?: ReactNode;
  // The database's ⋯, at the right edge: the row scrolls beside it.
  pinned?: ReactNode;
  // Tools this view has no use for (a study view neither searches nor sorts).
  without?: Exclude<PhoneSheet, null>[];
}) {
  const t = useT();
  const bar = useRef<HTMLDivElement>(null),
    mark = useRef<HTMLDivElement>(null);
  const hidden = useHideOnScroll(bar, mark);
  const toolbarKeys = useToolbarKeys<HTMLDivElement>();
  const chipRow = useRef<HTMLDivElement>(null);
  const pressChip = useLongPress((id) => onViewMenu?.(id));
  // The current view's chip in sight.
  useEffect(() => {
    chipRow.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView?.({ block: "nearest", inline: "center" });
  }, [current]);
  const tool = (id: Exclude<PhoneSheet, null>, icon: ReactNode, label: string, on: boolean) => (
    <button type="button" className={`phone-tool${on ? " active" : ""}`} aria-haspopup="dialog" aria-expanded={sheet === id} onClick={() => onSheet(id)}>
      {icon}
      <span>{label}</span>
    </button>
  );
  return (
    <>
    <div ref={mark} className="phone-tools-mark" aria-hidden="true" />
    <div ref={bar} className={`phone-tools${hidden ? " phone-tools-hidden" : ""}`}>
      <ScrollFade className="phone-view-chips" role="group" aria-label={t("Ansichten", "Views")}>
        <div ref={chipRow} className="phone-view-chip-row">
          {views.map((v) => {
            const here = v.id === current;
            const menu = here && !!onViewMenu;
            return (
              <button
                key={v.id}
                type="button"
                className={`phone-view-chip${menu ? " phone-view-chip-menu" : ""}`}
                data-view-id={v.id}
                aria-current={here ? "true" : undefined}
                aria-haspopup={menu ? "dialog" : undefined}
                {...(onViewMenu ? pressChip.bind(v.id) : {})}
                aria-description={v.description}
                onClick={(e) => {
                  if (pressChip.swallowed()) return;
                  // Its menu shows the description too (#2136).
                  if (here && onViewMenu) onViewMenu(v.id);
                  else if (here) {
                    if (v.description) showDescription(e.currentTarget, v.name, v.description);
                  }
                  else onView(v.id);
                }}
              >
                {v.icon}
                {v.name}
                {menu && <DotsThree className="phone-view-chip-more" size={15} weight="bold" aria-hidden />}
              </button>
            );
          })}
          {onAddView && (
            <button type="button" className="phone-view-chip phone-view-add" aria-label={t("Ansicht hinzufügen", "Add view")} onClick={onAddView}>
              <Plus size={15} />
            </button>
          )}
        </div>
      </ScrollFade>
      <div ref={toolbarKeys} className="phone-tool-bar" role="toolbar" aria-label={t("Werkzeuge der Ansicht", "View tools")}>
      <div className="phone-tool-row">
        {!without.includes("search") && tool("search", <MagnifyingGlass size={17} />, query ? t(`„${query}“`, `“${query}”`) : t("Suchen", "Search"), !!query)}
        {tool("filter", <Funnel size={17} />, t("Filter", "Filter||noun"), active.filter)}
        {!without.includes("sort") && tool("sort", <SortAscending size={17} />, t("Sortieren", "Sort"), active.sort)}
        {onConfigure && !without.includes("group") && tool("group", <Rows size={17} />, t("Gruppieren", "Group||action"), active.group)}
        <span className="phone-tool-gap" />
        {onTable && (
          <button
            type="button"
            className="icon-button phone-tool-icon"
            aria-label={table ? t("Als Karten zeigen", "Show as cards") : t("Als Tabelle zeigen", "Show as a table")}
            title={table ? t("Als Karten zeigen", "Show as cards") : t("Als Tabelle zeigen", "Show as a table")}
            onClick={() => onTable(!table)}
          >
            {table ? <Cards size={18} /> : <Table size={18} />}
          </button>
        )}
        {onConfigure && (
          <button type="button" className="icon-button phone-tool-icon" aria-label={t("Ansicht und Eigenschaften", "View and properties")} title={t("Ansicht und Eigenschaften", "View and properties")} onClick={onConfigure}>
            <SlidersHorizontal size={18} />
          </button>
        )}
        {extra}
      </div>
      {pinned && <span className="phone-tool-extra phone-tool-pinned">{pinned}</span>}
      </div>
      {filterChips.length > 0 && (
        <ScrollFade className="phone-filter-chips" role="group" aria-label={t("Aktive Filter", "Active filters")}>
          <div className="phone-view-chip-row">
            {filterChips.map((chip) => (
              <span key={chip.index} className="phone-filter-chip">
                <Funnel size={13} aria-hidden />
                <span>{chip.text}</span>
                {onRemoveFilter && (
                  <button type="button" aria-label={t(`Filter „${chip.text}“ entfernen`, `Remove filter “${chip.text}”`)} onClick={() => onRemoveFilter(chip.index)}>
                    <X size={12} />
                  </button>
                )}
              </span>
            ))}
          </div>
        </ScrollFade>
      )}
      {sheet && (
        <PhoneToolSheet sheet={sheet} onClose={() => onSheet(null)} query={query} onQuery={onQuery} onReset={onReset}>
          {sheetBody(sheet)}
        </PhoneToolSheet>
      )}
    </div>
    </>
  );
}

// ---- A view's menu ----

/** A view's menu on a phone (#1013): the context menu's sheet (components/context-menu.tsx). */
export const PhoneViewMenu = ContextMenuSheet;

/** Renaming a view on a phone: its name in a small sheet. */
export function PhoneViewRename({ name, onSave, onClose }: { name: string; onSave: (name: string) => void; onClose: () => void }) {
  const t = useT();
  const [value, setValue] = useState(name);
  return (
    <Modal sheet open title={t("Ansicht umbenennen", "Rename view")} onClose={onClose} className="phone-tool-sheet phone-view-rename">
      <form
        className="phone-search"
        onSubmit={(e) => {
          e.preventDefault();
          const next = value.trim();
          onClose();
          if (next && next !== name) onSave(next);
        }}
      >
        <input
          type="text"
          autoFocus
          aria-label={t("Name der Ansicht", "View name")}
          value={value}
          maxLength={80}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setValue(e.target.value)}
          enterKeyHint="done"
        />
        <div className="phone-sheet-footer">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="submit" className="button primary" disabled={!value.trim()}>
            {t("Speichern", "Save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---- Quick add ----

/**
 * The sheet of the bottom bar's "+" (#1606: the only one; it covers no
 * record): the title, large and
 * focused, then the most important properties as rows that open their own
 * sheet; "Speichern" closes, "Speichern & nächster" empties it for the next
 * record. Both stay at the sheet's foot, above the keyboard.
 */
export function PhoneQuickAdd({
  fields,
  titleName,
  editor,
  preview,
  templates,
  onSave,
}: {
  fields: { id: string; name: string; icon: ReactNode }[];
  titleName: string;
  // The property's own editor, as in the record; `done` closes its sheet
  // (after one choice, or "Fertig" in the date sheet).
  editor: (fieldId: string, value: unknown, onChange: (value: unknown) => void, done: () => void) => ReactNode;
  // A chosen value as the row shows it (null: none yet).
  preview: (fieldId: string, value: unknown) => ReactNode | null;
  // The row that chooses a record template (#2004); missing without any.
  // undefined: the view's default, null: an empty record.
  templates?: (chosen: string | null | undefined, choose: (templateId: string | null) => void) => ReactNode;
  onSave: (title: string, values: Record<string, unknown>, template?: string | null) => Promise<unknown>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  // Stays for "Save & next".
  const [template, setTemplate] = useState<string | null>();
  const input = useRef<HTMLInputElement>(null);
  const reset = () => {
    setTitle("");
    setValues({});
  };
  const save = async (next: boolean) => {
    if (!title.trim() || busy) return;
    setBusy(true);
    const result = await onSave(title, values, template).catch(() => null);
    setBusy(false);
    if (!result) return;
    // A record made: the tick a completed one gets.
    haptic("success");
    setSaved((n) => n + 1);
    reset();
    if (next) requestAnimationFrame(() => input.current?.focus());
    else setOpen(false);
  };
  const field = fields.find((f) => f.id === editing);
  useRegisterPhoneNew(() => {
    reset();
    setTemplate(undefined);
    setSaved(0);
    setOpen(true);
  });
  return (
    <>
      {open && (
        <Modal sheet open title={t("Neuer Eintrag", "New record")} onClose={() => setOpen(false)} className="phone-quick-add"
          dirty={!busy && (!!title.trim() || Object.values(values).some((v) => v !== undefined && v !== null && v !== ""))}
          // The title takes the focus, not the sheet: one types it first.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            input.current?.focus({ preventScroll: true });
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save(false);
            }}
          >
            <input
              ref={input}
              className="phone-quick-title"
              autoFocus
              value={title}
              placeholder={titleName}
              aria-label={titleName}
              maxLength={2000}
              onChange={(e) => setTitle(e.target.value)}
              enterKeyHint="done"
            />
            {(fields.length > 0 || templates) && (
              <div className="phone-rows" role="group" aria-label={t("Eigenschaften", "Properties")}>
                {templates?.(template, setTemplate)}
                {fields.map((f) => {
                  const shown = values[f.id] === undefined ? null : preview(f.id, values[f.id]);
                  return (
                    <button key={f.id} type="button" className="phone-row phone-row-button" aria-haspopup="dialog" onClick={() => setEditing(f.id)}>
                      <span className="phone-row-label">
                        {f.icon}
                        <span>{f.name}</span>
                      </span>
                      <span className={`phone-row-value${shown ? "" : " empty"}`}>{shown ?? t("Hinzufügen", "Add")}</span>
                      <CaretRight size={15} className="phone-row-chevron" aria-hidden />
                    </button>
                  );
                })}
              </div>
            )}
            {saved > 0 && (
              <p className="phone-quick-saved" role="status">
                <CheckCircle size={16} weight="fill" aria-hidden />
                {saved === 1 ? t("1 Eintrag gespeichert", "1 record saved") : t(`${saved} Einträge gespeichert`, `${saved} records saved`)}
              </p>
            )}
            <div className="phone-sheet-footer">
              <button type="button" className="button" disabled={!title.trim() || busy} onClick={() => void save(true)}>
                {t("Speichern & nächster", "Save & next")}
              </button>
              <button type="submit" className="button primary" disabled={!title.trim() || busy}>
                {t("Speichern", "Save")}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {open && field && (
        <Modal sheet open title={field.name} onClose={() => setEditing(null)} className="phone-quick-field-sheet">
          <div className="phone-sheet-body">
            {editor(field.id, values[field.id], (value) => setValues((v) => ({ ...v, [field.id]: value })), () => setEditing(null))}
          </div>
        </Modal>
      )}
    </>
  );
}

// ---- Multi-selection ----

export type BulkField = { kind: "status" | "person" | "date"; fieldId: string; name: string };

/**
 * The bar at the bottom while records are selected: status, person, date
 * (each a sheet with the property's editor), move and delete.
 */
export function PhoneSelectBar({
  count,
  fields,
  editor,
  busy,
  tooMany,
  onApply,
  onMove,
  onDelete,
  onClear,
}: {
  count: number;
  fields: BulkField[];
  editor: (fieldId: string, value: unknown, onChange: (value: unknown) => void) => ReactNode;
  busy: boolean;
  tooMany: boolean;
  onApply: (fieldId: string, value: unknown) => Promise<unknown>;
  onMove?: () => void;
  onDelete?: () => void;
  onClear: () => void;
}) {
  const t = useT();
  const toolbarKeys = useToolbarKeys<HTMLDivElement>();
  const [open, setOpen] = useState<BulkField | null>(null);
  const [value, setValue] = useState<unknown>(undefined);
  const icons = { status: <CheckCircle size={18} />, person: <User size={18} />, date: <CalendarBlank size={18} /> };
  const labels = { status: t("Status", "Status"), person: t("Person", "Person"), date: t("Datum", "Date") };
  return (
    <>
      <div ref={toolbarKeys} className="phone-select-bar" role="toolbar" aria-label={t("Ausgewählte Einträge", "Selected records")}>
        <button type="button" className="icon-button" aria-label={t("Auswahl aufheben", "Clear selection")} onClick={onClear}>
          <X size={18} />
        </button>
        <span className="phone-select-count" role="status">
          {t(`${count} ausgewählt`, `${count} selected`)}
        </span>
        <div className="phone-select-actions">
          {fields.map((f) => (
            <button
              key={f.kind}
              type="button"
              disabled={busy || tooMany}
              onClick={() => {
                setValue(undefined);
                setOpen(f);
              }}
            >
              {icons[f.kind]}
              <span>{labels[f.kind]}</span>
            </button>
          ))}
          {onMove && (
            <button type="button" disabled={busy || tooMany} onClick={onMove}>
              <ArrowRight size={18} />
              <span>{t("Verschieben", "Move")}</span>
            </button>
          )}
          {onDelete && (
            <button type="button" className="danger" disabled={busy || tooMany} onClick={onDelete}>
              <Trash size={18} />
              <span>{t("In den Papierkorb", "Move to trash")}</span>
            </button>
          )}
        </div>
      </div>
      {open && (
        <Modal sheet open title={count === 1 ? t(`${open.name} für 1 Eintrag`, `${open.name} for 1 record`) : t(`${open.name} für ${count} Einträge`, `${open.name} for ${count} records`)} onClose={() => setOpen(null)} className="phone-bulk-sheet">
          <div className="phone-sheet-body">
            {editor(open.fieldId, value, setValue)}
            <div className="phone-sheet-actions">
              <button type="button" className="button" onClick={() => setOpen(null)}>
                {t("Abbrechen", "Cancel")}
              </button>
              <button
                type="button"
                className="button primary"
                // Nothing chosen yet: applying would empty the property.
                disabled={busy || value === undefined}
                onClick={async () => {
                  const done = await onApply(open.fieldId, value);
                  if (done) setOpen(null);
                }}
              >
                {t("Übernehmen", "Apply")}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

// ---- The full-screen record ----

/** "3 von 24" with the record before and after; swipes go the same way. */
export function PhoneRecordPager({
  index,
  total,
  onPrevious,
  onNext,
}: {
  index: number;
  total: number;
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
}) {
  const t = useT();
  return (
    <nav className="phone-record-pager" aria-label={t("Einträge der Ansicht", "Records of the view")}>
      <button type="button" className="icon-button" disabled={!onPrevious} aria-label={t("Vorheriger Eintrag", "Previous record")} onClick={() => onPrevious?.()}>
        <CaretLeft size={18} />
      </button>
      <span className="phone-record-position" aria-live="polite">
        {t(`${index + 1} von ${total}`, `${index + 1} of ${total}`)}
      </span>
      <button type="button" className="icon-button" disabled={!onNext} aria-label={t("Nächster Eintrag", "Next record")} onClick={() => onNext?.()}>
        <CaretRight size={18} />
      </button>
    </nav>
  );
}

// A large button on top of the sheet; `active`: a state that is on (favourite).
export type SheetAction = { id: string; icon: ReactNode; label: string; run: () => void; active?: boolean };

/**
 * The ⋯ of the full-screen record: favourite, link and share as large
 * buttons on top, below them the record's menu (components/record-menu.tsx)
 * with "Mehr" as a level of its own in the same sheet.
 */
export function PhoneRecordMenu({ title, quick, actions }: { title: string; quick: SheetAction[]; actions: RecordMenuActions }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const { menu } = useRecordMenu(actions);
  // Back leaves the level first, then closes the sheet.
  useEffect(() => (more ? addBackCloser(() => setMore(false)) : undefined), [more]);
  // The row chosen is gone: the focus goes to the way back, and after it to
  // "Mehr" again.
  const step = useRef<HTMLButtonElement>(null);
  const was = useRef(more);
  useEffect(() => {
    if (was.current === more) return;
    was.current = more;
    step.current?.focus();
  }, [more]);
  const close = () => {
    setOpen(false);
    setMore(false);
  };
  // The sheet closes first; what the action opens (a dialog, the share
  // sheet) comes after it.
  const choose = (action: { run: () => void; disabled?: boolean }) => {
    if (action.disabled) return;
    close();
    setTimeout(action.run, 0);
  };
  const row = (a: RecordMenuEntry) => (
    <button
      key={a.id}
      type="button"
      className={`phone-row phone-row-button${a.danger ? " danger" : ""}`}
      aria-pressed={a.checked}
      aria-disabled={a.disabled || undefined}
      data-action={a.id}
      onClick={() => choose(a)}
    >
      <span className="phone-row-label">
        {a.icon}
        <span>{a.label}</span>
      </span>
      {a.checked && <Check size={16} weight="bold" className="phone-row-check" aria-hidden />}
    </button>
  );
  const groups = (list: RecordMenuEntry[][]) =>
    list.map((group) => (
      <div key={group[0].id} className="phone-rows">
        {group.map(row)}
      </div>
    ));
  const level = (to: boolean, icon: ReactNode, label: string) => (
    <div className="phone-rows">
      <button ref={step} type="button" className="phone-row phone-row-button" onClick={() => setMore(to)}>
        <span className="phone-row-label">
          {icon}
          <span>{label}</span>
        </span>
        {to && <CaretRight size={16} className="phone-row-chevron" aria-hidden />}
      </button>
    </div>
  );
  return (
    <>
      <button type="button" className="icon-button phone-record-more" aria-label={t("Weitere Aktionen", "More actions")} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <DotsThree size={22} weight="bold" />
      </button>
      {open && (
        <Modal
          sheet
          open
          title={more ? t("Mehr", "More") : title}
          onClose={close}
          // Escape as well.
          onEscapeKeyDown={(event) => {
            if (!more) return;
            event.preventDefault();
            setMore(false);
          }}
          className="phone-action-sheet"
        >
          {more ? (
            <>
              {level(false, <CaretLeft />, t("Zurück", "Back"))}
              {groups(menu.more)}
            </>
          ) : (
            <>
              {quick.length > 0 && (
                <div className="phone-action-tiles">
                  {quick.map((a) => (
                    <button key={a.id} type="button" className="phone-action-tile" aria-pressed={a.active} data-action={a.id} onClick={() => choose(a)}>
                      {a.icon}
                      <span>{a.label}</span>
                    </button>
                  ))}
                </div>
              )}
              {groups(menu.first)}
              {menu.more.length > 0 && level(true, <DotsThreeOutline />, `${t("Mehr", "More")} …`)}
              {menu.remove && <div className="phone-rows">{row(menu.remove)}</div>}
            </>
          )}
        </Modal>
      )}
    </>
  );
}

/**
 * Sideways swipes on the full-screen record go to the record before (to the
 * right) or after it (to the left). Not from fields, the text being edited
 * with a selection, sheets, or what scrolls sideways itself (a wide table,
 * code); a gesture that started up or down stays a scroll.
 */
export function useRecordSwipe(root: HTMLElement | null, onPrevious: (() => void) | null, onNext: (() => void) | null) {
  const handlers = useRef({ onPrevious, onNext });
  handlers.current = { onPrevious, onNext };
  useEffect(() => {
    if (!root) return;
    let start: { x: number; y: number; time: number; axis: "x" | "y" | null; id: number } | null = null;
    const scrollsSideways = (el: Element | null) => {
      for (let node = el; node && node !== root; node = node.parentElement) {
        if (node.scrollWidth > node.clientWidth + 2) {
          const overflow = getComputedStyle(node).overflowX;
          if (overflow === "auto" || overflow === "scroll") return true;
        }
      }
      return false;
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType === "mouse" || !e.isPrimary) return;
      const target = e.target as Element | null;
      if (target?.closest("input, textarea, select, [role=slider], .phone-record-noswipe, [data-no-swipe]") || scrollsSideways(target)) return;
      if (target?.closest('[role="dialog"]') !== root.closest('[role="dialog"]')) return;
      start = { x: e.clientX, y: e.clientY, time: e.timeStamp, axis: null, id: e.pointerId };
    };
    const moveTo = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id || start.axis) return;
      start.axis = swipeAxis(e.clientX - start.x, e.clientY - start.y, 14);
    };
    const up = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      const axis = start.axis;
      const velocity = dx / Math.max(1, e.timeStamp - start.time);
      start = null;
      if (axis !== "x") return;
      // Text being selected is not a swipe.
      if (String(window.getSelection?.() || "").length) return;
      const outcome = swipeOutcome(dx, root.clientWidth || 360, velocity);
      const go = outcome === "primary" ? handlers.current.onPrevious : outcome === "reveal" ? handlers.current.onNext : null;
      if (!go) return;
      haptic("light");
      go();
    };
    const cancel = () => (start = null);
    root.addEventListener("pointerdown", down);
    root.addEventListener("pointermove", moveTo);
    root.addEventListener("pointerup", up);
    root.addEventListener("pointercancel", cancel);
    return () => {
      root.removeEventListener("pointerdown", down);
      root.removeEventListener("pointermove", moveTo);
      root.removeEventListener("pointerup", up);
      root.removeEventListener("pointercancel", cancel);
    };
  }, [root]);
}

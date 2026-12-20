"use client";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useEventListener } from "@/modules/ui/ui/browser-effects";
import { reportDatabaseError, reportBackgroundError } from "@/modules/databases/ui/database-action";
import type { Row } from "@/modules/shared/types";
// Databases on phones (#992): the parts of the phone presentation of table
// views that modules/screens/ui/database-view.tsx puts together – the cards with
// their swipes and long press, the folding group headers, the tools as
// chips and bottom sheets, quick add, the bar of a multi-selection and the
// pager of the full-screen record. The rules (which properties, which way a
// swipe goes, what it changes) are pure and live in modules/database-model/database-phone.ts.
// Desktop never renders any of this: the view asks only in the phone layout
// (modules/ui/phone-media.ts).
import { useCallback, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent, type ReactNode } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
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
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, api } from "@/modules/ui/ui/ui";
import { useRecordExportItems, type RecordExportProps } from "@/modules/import-export/ui/record-export";
import { ScrollFade } from "@/modules/databases/ui/scroll-fade";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import type { ContextMenuItem } from "@/modules/ui/ui/context-menu";
import { nativeHaptic } from "@/modules/ui/native-app";
import { appCache, pageKey } from "@/modules/shared/swr-cache";
import { feedViewFoldsOf, type FeedFolds, type FeedViewFolds } from "@/modules/database-model/feed-folds";
import {
  PHONE_TABLE_KEY,
  groupFoldKey,
  groupFoldsView,
  phoneTableViews,
  swipeAxis,
  swipeOutcome,
  withPhoneTable,
  type FilterChip,
} from "@/modules/database-model/database-phone";

// ---- "Tabelle" per view on this device ----

const tableListeners = new Set<() => void>();
type TableCache = { raw: string | null; views: string[] };
let tableCache: TableCache = { raw: null, views: [] };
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
 * the account with the feed's folds (modules/database-model/feed-folds.ts, command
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
    const kept = cache.get<{ feedFolds?: FeedFolds }>(pageKey(databaseId));
    if (kept) {
      const before = kept.value.feedFolds ?? {};
      cache.set(pageKey(databaseId), { ...kept.value, feedFolds: { ...before, [entry]: next } }, { version: kept.version, policy: kept.persist ? "persist" : "memory" });
    }
    foldQueue = foldQueue
      .then(() => api("/api/command", { action: "database.feedFolds", pageId: databaseId, viewId: entry, folds: next }))
      .catch(reportBackgroundError);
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
    <fieldset className="phone-fields-setting m-[0] p-[0] [border:0] min-w-[0]" disabled={disabled}>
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
      <ul className="phone-fields-list display-grid grid-cols-[repeat(auto-fill,_minmax(theme(--spacing-fixed-180),_1fr))] gap-[0_theme(--spacing-fixed-12)] m-[0] p-[0] [list-style:none]">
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

/** How long a finger rests on a card before it is selected. */
export const LONG_PRESS_MS = 480;
/** How wide one of a card's More actions is behind it. */
const REVEAL_ACTION_PX = 88;

/**
 * One record as a card: the title and its chips. A tap opens it (or, while
 * records are selected, selects it); a long press selects it; a swipe to
 * the right runs `primary` (complete, next status), to the left reveals
 * `actions`. The ⋯ menu offers all of them without gestures.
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
  onOpen,
  onSelect,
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
  primary: { label: string; done: boolean; run: () => void } | null;
  actions: CardAction[];
  onOpen: () => void;
  onSelect: (selected: boolean) => void;
}) {
  const t = useT();
  const wrap = useRef<HTMLDivElement>(null),
    card = useRef<HTMLDivElement>(null);
  // How far the card slides open: as wide as its actions.
  const REVEAL_PX = actions.length * REVEAL_ACTION_PX + 12;
  const [revealed, setRevealed] = useState(false);
  const [sliding, setSliding] = useState<"right" | "left" | null>(null);
  // The ⋯ menu opens on a tap (click), not when a finger comes down on it:
  // a swipe may start there.
  const [menu, setMenu] = useState(false);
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
  // A tap elsewhere closes the revealed actions.
  useEventListener(revealed ? globalThis.document : null, "pointerdown", (e) => {
    if (e.target instanceof Node && wrap.current?.contains(e.target)) return;
    setRevealed(false);
    settle(0);
  }, true);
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
      className={`phone-card-wrap relative isolate${selected ? " selected" : ""}${revealed ? " revealed" : ""}${sliding ? ` sliding-${sliding}` : ""}`}
      data-row-id={id}
      data-row-group={groupKey}
      data-docked={docked ? "" : undefined}
    >
      {primary && (
        <div className={`phone-card-under absolute inset-[0] flex items-center rounded-[theme(--spacing-fixed-12)] phone-card-under-right gap-fixed-8 p-[0_theme(--spacing-fixed-18)] text-primary-foreground [font-weight:600]${primary.done ? " done" : ""}`} aria-hidden="true">
          <CheckCircle size={20} weight="fill" />
          <span>{primary.label}</span>
        </div>
      )}
      {actions.length > 0 && (
        <div className="phone-card-under absolute inset-[0] flex items-center rounded-[theme(--spacing-fixed-12)] phone-card-under-left justify-end gap-fixed-4 p-[0_theme(--spacing-fixed-6)] [background:var(--surface)] [box-shadow:inset_0_0_0_theme(--spacing-fixed-1)_color-mix(in_srgb,_var(--border)_70%,_transparent)]">
          {actions.map((a) => (
            <button
              key={a.id}
              type="button"
              className={`phone-card-reveal-action inline-flex flex-col items-center justify-center gap-fixed-4 w-fixed-84 self-stretch min-h-fixed-56 m-[theme(--spacing-fixed-6)_0] p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-2)] [font-weight:500] [line-height:1.15]${a.danger ? " phone-card-reveal-delete" : ""}`}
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
        className="phone-card relative z-1 flex items-start [box-shadow:theme(--phone-card-shadow)] [touch-action:pan-y] [user-select:none]"
        onPointerDown={(e) => {
          lastPointer.current = e.pointerType;
          // A new gesture: what the last swipe or long press swallowed is over
          // (a browser may send no click after them).
          swallowClick.current = false;
          if (e.pointerType === "mouse" || !e.isPrimary) return;
          const start: NonNullable<typeof gesture.current> = { pointer: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp, axis: null, dx: 0, timer: null, pressed: false };
          start.timer = setTimeout(() => {
            const g = gesture.current;
            if (!g || g.axis) return;
            g.pressed = true;
            swallowClick.current = true;
            nativeHaptic("light");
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
              nativeHaptic("success");
              primary.run();
            } else if (outcome === "reveal" || (revealed && g.dx < -REVEAL_PX / 2)) {
              setRevealed(true);
              settle(-REVEAL_PX);
              nativeHaptic("light");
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
        <button
          type="button"
          className="phone-card-main flex-1 min-w-[0] flex items-start justify-start gap-fixed-10 p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-4)_theme(--spacing-fixed-12)_theme(--spacing-fixed-14)] text-left"
          aria-pressed={selecting ? selected : undefined}
          onClick={() => {
            if (swallowClick.current) {
              swallowClick.current = false;
              return;
            }
            if (revealed) {
              setRevealed(false);
              settle(0);
              return;
            }
            if (selecting) onSelect(!selected);
            else onOpen();
          }}
        >
          {selecting && (
            <span className={`phone-card-check flex-none inline-grid size-fixed-22 mt-fixed-1${selected ? " checked" : ""}`} aria-hidden="true">
              {selected && <Check size={13} weight="bold" />}
            </span>
          )}
          <span className="phone-card-body min-w-[0] items-start flex gap-fixed-7">
            <strong className="phone-card-title flex items-center gap-fixed-6 [font-size:var(--text-base)] [font-weight:600] [line-height:1.3] wrap-anywhere">
              {icon}
              {title}
            </strong>
            {chips.length > 0 && <span className="phone-card-chips flex flex-wrap items-center gap-[theme(--spacing-fixed-6)_theme(--spacing-fixed-8)] [font-size:var(--text-sm-plus)] text-secondary-text">{chips}</span>}
          </span>
        </button>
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
            <Dropdown.Content className="dropdown" align="end" sideOffset={4} collisionPadding={safeCollisionPadding()}>
              {primary && (
                <Dropdown.Item className="dropdown-item" onSelect={() => primary.run()}>
                  <CheckCircle size={16} /> {primary.label}
                </Dropdown.Item>
              )}
              <Dropdown.Item className="dropdown-item" onSelect={() => onSelect(!selected)}>
                <Check size={16} /> {selected ? t("Auswahl aufheben", "Deselect") : t("Auswählen", "Select")}
              </Dropdown.Item>
              {actions.map((a) => (
                <Dropdown.Item key={a.id} className={`dropdown-item${a.danger ? " danger" : ""}`} onSelect={() => a.run()}>
                  {a.icon} {a.label}
                </Dropdown.Item>
              ))}
            </Dropdown.Content>
          </Dropdown.Portal>
        </Dropdown.Root>
      </div>
    </div>
  );
}

/** The usual More actions of a card. */
export function cardActions(
  t: (de: string, en: string) => string,
  run: { move?: () => void; duplicate?: () => void; remove?: () => void },
): CardAction[] {
  const list: CardAction[] = [];
  if (run.move) list.push({ id: "move", label: t("Verschieben", "Move"), icon: <ArrowRight size={16} />, run: run.move });
  if (run.duplicate) list.push({ id: "duplicate", label: t("Duplizieren", "Duplicate"), icon: <Copy size={16} />, run: run.duplicate });
  if (run.remove) list.push({ id: "delete", label: t("Löschen", "Delete"), icon: <Trash size={16} />, danger: true, run: run.remove });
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
    <h3 className="phone-group-head m-[0] [font-size:inherit]">
      <button type="button" aria-expanded={!folded} onClick={() => onFold(!folded)}>
        <CaretDown size={14} className="phone-group-caret" aria-hidden />
        <span className="phone-group-label min-w-[0] overflow-hidden text-ellipsis whitespace-nowrap">{chip ?? label}</span>
        <span className="phone-group-count ml-auto min-w-fixed-24 p-[theme(--spacing-fixed-1)_theme(--spacing-fixed-8)] rounded-control [background:var(--surface)] text-muted-foreground [font-size:var(--text-sm)] [font-weight:500] text-center" aria-hidden="true">
          {count}
        </span>
        <span className="sr-only">{count === 1 ? t("1 Eintrag", "1 record") : t(`${count} Einträge`, `${count} records`)}</span>
      </button>
    </h3>
  );
}

// ---- Tools ----

/** The tools bar folds away while the list scrolls down, back on the way up. */
// `mark` sits where the bar starts: only a bar that sticks to the top
// (its mark scrolled away above) folds; at its own place it stays.
function useHideOnScroll(ref: React.RefObject<HTMLElement | null>, mark: React.RefObject<HTMLElement | null>) {
  const [hidden, setHidden] = useState(false);
  useSubscription(() => {
    const el = ref.current;
    if (!el) return () => {};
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
  }, [ref, mark]);
  return hidden;
}

export type PhoneSheet = "search" | "filter" | "sort" | "group" | null;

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
  onViewMenu,
}: {
  views: { id: string; name: string; icon: ReactNode }[];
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
  table: boolean;
  onTable: (table: boolean) => void;
  // "Zurücksetzen" at the foot of the sort and group sheets (the filter
  // sheet has its own, modules/databases/ui/database-toolbar.tsx).
  onReset?: { sort?: () => void; group?: () => void };
  extra?: ReactNode;
}) {
  const t = useT();
  const bar = useRef<HTMLDivElement>(null),
    mark = useRef<HTMLDivElement>(null);
  const hidden = useHideOnScroll(bar, mark);
  const chipRow = useRef<HTMLDivElement>(null);
  const pressChip = useLongPress((id) => onViewMenu?.(id));
  // The current view's chip in sight.
  useLayoutSync(() => {
    const active = chipRow.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (active && active.dataset.viewId === current) active.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [current]);
  const titles = {
    search: t("Suchen", "Search"),
    filter: t("Filter", "Filters"),
    sort: t("Sortierung", "Sorting"),
    group: t("Gruppierung", "Grouping"),
  } satisfies Record<Exclude<PhoneSheet, null>, string>;
  const tool = (id: Exclude<PhoneSheet, null>, icon: ReactNode, label: string, on: boolean) => (
    <button type="button" className={`phone-tool items-center justify-center gap-fixed-2 min-w-fixed-52 min-h-fixed-48 [line-height:1.2]${on ? " active" : ""}`} aria-haspopup="dialog" aria-expanded={sheet === id} onClick={() => onSheet(id)}>
      {icon}
      <span>{label}</span>
    </button>
  );
  return (
    <>
    <div ref={mark} className="phone-tools-mark" aria-hidden="true" />
    <div ref={bar} className={`phone-tools${hidden ? " phone-tools-hidden" : ""}`}>
      <ScrollFade className="phone-view-chips" role="group" aria-label={t("Ansichten", "Views")}>
        <div ref={chipRow} className="phone-view-chip-row flex gap-fixed-2 w-max">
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
                onClick={() => {
                  if (pressChip.swallowed()) return;
                  if (here) onViewMenu?.(v.id);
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
            <button type="button" className="phone-view-chip phone-view-add justify-center min-w-fixed-44" aria-label={t("Ansicht hinzufügen", "Add view")} onClick={onAddView}>
              <Plus size={15} />
            </button>
          )}
        </div>
      </ScrollFade>
      <div className="phone-tool-row items-center gap-(--action-gap) overflow-x-auto scrollbar-none overscroll-x-contain" role="toolbar" aria-label={t("Werkzeuge der Ansicht", "View tools")}>
        {tool("search", <MagnifyingGlass size={17} />, query ? t(`„${query}“`, `“${query}”`) : t("Suchen", "Search"), !!query)}
        {tool("filter", <Funnel size={17} />, t("Filter", "Filter"), active.filter)}
        {tool("sort", <SortAscending size={17} />, t("Sortieren", "Sort"), active.sort)}
        {onConfigure && tool("group", <Rows size={17} />, t("Gruppieren", "Group||action"), active.group)}
        <span className="phone-tool-gap" />
        <button
          type="button"
          className="icon-button phone-tool-icon"
          aria-label={table ? t("Als Karten zeigen", "Show as cards") : t("Als Tabelle zeigen", "Show as a table")}
          title={table ? t("Als Karten zeigen", "Show as cards") : t("Als Tabelle zeigen", "Show as a table")}
          onClick={() => onTable(!table)}
        >
          {table ? <Cards size={18} /> : <Table size={18} />}
        </button>
        {onConfigure && (
          <button type="button" className="icon-button phone-tool-icon" aria-label={t("Ansicht und Eigenschaften", "View and properties")} title={t("Ansicht und Eigenschaften", "View and properties")} onClick={onConfigure}>
            <SlidersHorizontal size={18} />
          </button>
        )}
        {extra}
      </div>
      {filterChips.length > 0 && (
        <ScrollFade className="phone-filter-chips" role="group" aria-label={t("Aktive Filter", "Active filters")}>
          <div className="phone-view-chip-row flex gap-fixed-2 w-max">
            {filterChips.map((chip) => (
              <span key={chip.index} className="phone-filter-chip inline-flex items-center gap-fixed-5 min-h-fixed-32 p-[0_theme(--spacing-fixed-2)_0_theme(--spacing-fixed-10)] rounded-control [background:var(--blue-light)] text-accent-strong [font-size:var(--text-sm-plus)] whitespace-nowrap">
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
        <Modal sheet open title={titles[sheet]} onClose={() => onSheet(null)} className="phone-tool-sheet">
          {sheet === "search" ? (
            <form
              className="phone-search flex flex-col gap-fixed-10"
              onSubmit={(e) => {
                e.preventDefault();
                onSheet(null);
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
              {sheetBody("search")}
              <div className="phone-sheet-footer position-sticky z-4 flex items-center justify-end gap-fixed-8 [border-top:theme(--spacing-fixed-1)_solid_var(--border)] [background:var(--modal-bg,_var(--bg))]">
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
              <div className="phone-sheet-body flex flex-col gap-fixed-12">{sheetBody(sheet)}</div>
              {sheet !== "filter" && (
                <div className="phone-sheet-footer position-sticky z-4 flex items-center justify-end gap-fixed-8 [border-top:theme(--spacing-fixed-1)_solid_var(--border)] [background:var(--modal-bg,_var(--bg))]">
                  {onReset?.[sheet] && active[sheet] && (
                    <button type="button" className="button" onClick={onReset[sheet]}>
                      {t("Zurücksetzen", "Reset")}
                    </button>
                  )}
                  <button type="button" className="button primary" onClick={() => onSheet(null)}>
                    {t("Fertig", "Done")}
                  </button>
                </div>
              )}
            </>
          )}
        </Modal>
      )}
    </div>
    </>
  );
}

// ---- A view's menu ----

/**
 * A long press by a finger (not the mouse) on one of several elements:
 * `bind(id)` gives an element the handlers, `swallowed()` tells its click
 * that the press already happened (the click that ends it does nothing).
 * A finger that moves (the row scrolls) is no press; the browser's own
 * long-press menu (Android) and a right-click open the same.
 */
export function useLongPress(onPress: (id: string, at: { x: number; y: number }) => void) {
  const pressRef = useLiveRef(onPress);
  const state = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const swallow = useRef(false);
  const stop = () => {
    if (state.current) clearTimeout(state.current.timer);
    state.current = null;
  };
  useSubscription(() => stop, []);
  const fire = (id: string, at: { x: number; y: number }) => {
    stop();
    swallow.current = true;
    nativeHaptic("light");
    pressRef.current?.(id, at);
  };
  return {
    bind: (id: string) => ({
      onPointerDown: (e: ReactPointerEvent) => {
        swallow.current = false;
        stop();
        if (e.pointerType === "mouse" || !e.isPrimary) return;
        state.current = { x: e.clientX, y: e.clientY, timer: setTimeout(() => fire(id, { x: e.clientX, y: e.clientY }), LONG_PRESS_MS) };
      },
      onPointerMove: (e: ReactPointerEvent) => {
        const s = state.current;
        if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) stop();
      },
      // The sheet can open under the finger before release. Cancel the
      // synthesized click even when it would target an item in that sheet.
      onTouchEnd: (event: ReactTouchEvent) => {
        if (swallow.current && event.cancelable) {
          event.preventDefault();
          swallow.current = false;
        }
      },
      onPointerUp: stop,
      onPointerCancel: stop,
      onContextMenu: (e: ReactMouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        // The press opened it already.
        if (swallow.current) return;
        fire(id, { x: e.clientX, y: e.clientY });
      },
    }),
    swallowed: () => {
      const was = swallow.current;
      swallow.current = false;
      return was;
    },
  };
}

/**
 * A view's menu on a phone (#1013): the items of the desktop tab's menu
 * (modules/screens/ui/database-view.tsx) as rows of a bottom sheet, its separators
 * as groups. The sheet closes first; what an item opens (the rename sheet,
 * the question before deleting) comes after it.
 */
export function PhoneViewMenu({ title, items, onClose }: { title: string; items: ContextMenuItem[]; onClose: () => void }) {
  const groups: Exclude<ContextMenuItem, "separator">[][] = [[]];
  for (const item of items) {
    if (item === "separator") groups.push([]);
    else groups[groups.length - 1].push(item);
  }
  return (
    <Modal sheet open title={title} onClose={onClose} className="phone-action-sheet phone-view-menu">
      {groups
        .filter((g) => g.length)
        .map((g, index) => (
          <div key={index} className="phone-rows flex flex-col [background:var(--bg)] overflow-hidden" role="menu" aria-label={title}>
            {g.map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                className={`phone-row w-full m-[0] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-14)] text-left phone-row-button${item.danger ? " danger" : ""}`}
                aria-disabled={item.disabled || undefined}
                onClick={() => {
                  if (item.disabled) return;
                  onClose();
                  setTimeout(item.run, 0);
                }}
              >
                <span className="phone-row-label flex-1 inline-flex items-center gap-fixed-12 min-w-[0]">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {item.checked && <Check size={16} weight="bold" className="phone-row-check" aria-hidden />}
              </button>
            ))}
          </div>
        ))}
    </Modal>
  );
}

/** Renaming a view on a phone: its name in a small sheet. */
export function PhoneViewRename({ name, onSave, onClose }: { name: string; onSave: (name: string) => void; onClose: () => void }) {
  const t = useT();
  const [value, setValue] = useState(name);
  return (
    <Modal sheet open title={t("Ansicht umbenennen", "Rename view")} onClose={onClose} className="phone-tool-sheet phone-view-rename">
      <form
        className="phone-search flex flex-col gap-fixed-10"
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
        <div className="phone-sheet-footer position-sticky z-4 flex items-center justify-end gap-fixed-8 [border-top:theme(--spacing-fixed-1)_solid_var(--border)] [background:var(--modal-bg,_var(--bg))]">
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
 * The round "+" above the tab bar and its sheet: the title, large and
 * focused, then the most important properties as rows that open their own
 * sheet; "Speichern" closes, "Speichern & nächster" empties it for the next
 * record. Both stay at the sheet's foot, above the keyboard.
 */
export function PhoneQuickAdd<SaveResult>({
  fields,
  titleName,
  editor,
  preview,
  onSave,
}: {
  fields: { id: string; name: string; icon: ReactNode }[];
  titleName: string;
  // The property's own editor, as in the record; `done` closes its sheet
  // (after one choice, or "Fertig" in the date sheet).
  editor: (fieldId: string, value: Row["cells"][string], onChange: (value: Row["cells"][string]) => void, done: () => void) => ReactNode;
  // A chosen value as the row shows it (null: none yet).
  preview: (fieldId: string, value: Row["cells"][string]) => ReactNode | null;
  onSave: (title: string, values: Row["cells"]) => Promise<SaveResult>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [values, setValues] = useState<Row["cells"]>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const reset = () => {
    setTitle("");
    setValues({});
  };
  const save = async (next: boolean) => {
    if (!title.trim() || busy) return;
    setBusy(true);
    const result = await onSave(title, values).catch((error) => {
      reportDatabaseError(error);
      return null;
    });
    setBusy(false);
    if (!result) return;
    setSaved((n) => n + 1);
    reset();
    if (next) requestAnimationFrame(() => input.current?.focus());
    else setOpen(false);
  };
  const field = fields.find((f) => f.id === editing);
  return (
    <>
      <button
        type="button"
        className="phone-fab position-fixed right-fixed-16 bottom-[calc(max(var(--tab-bar-space,_theme(--spacing-fixed-0)),_var(--safe-bottom,_theme(--spacing-fixed-0)))_+_theme(--spacing-fixed-16))] z-40 display-grid place-items-center size-fixed-56"
        aria-label={t("Schnell hinzufügen", "Quick add")}
        onClick={() => {
          reset();
          setSaved(0);
          setOpen(true);
        }}
      >
        <Plus size={24} weight="bold" />
      </button>
      {open && (
        <Modal sheet open title={t("Neuer Eintrag", "New record")} onClose={() => setOpen(false)} className="phone-quick-add"
          // The title takes the focus, not the sheet: one types it first.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            input.current?.focus({ preventScroll: true });
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save(false).catch(reportDatabaseError);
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
            {fields.length > 0 && (
              <div className="phone-rows flex flex-col [background:var(--bg)] overflow-hidden" role="group" aria-label={t("Eigenschaften", "Properties")}>
                {fields.map((f) => {
                  const shown = values[f.id] === undefined ? null : preview(f.id, values[f.id]);
                  return (
                    <button key={f.id} type="button" className="phone-row w-full m-[0] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-14)] text-left phone-row-button" aria-haspopup="dialog" onClick={() => setEditing(f.id)}>
                      <span className="phone-row-label flex-1 inline-flex items-center gap-fixed-12 min-w-[0]">
                        {f.icon}
                        <span>{f.name}</span>
                      </span>
                      <span className={`phone-row-value min-w-[0] max-w-[60%] inline-flex justify-end gap-fixed-4 [font-size:var(--text-base)] text-right${shown ? "" : " empty"}`}>{shown ?? t("Hinzufügen", "Add")}</span>
                      <CaretRight size={15} className="phone-row-chevron" aria-hidden />
                    </button>
                  );
                })}
              </div>
            )}
            {saved > 0 && (
              <p className="phone-quick-saved inline-flex items-center gap-fixed-6 m-[0] text-ok [font-size:var(--text-md)]" role="status">
                <CheckCircle size={16} weight="fill" aria-hidden />
                {saved === 1 ? t("1 Eintrag gespeichert", "1 record saved") : t(`${saved} Einträge gespeichert`, `${saved} records saved`)}
              </p>
            )}
            <div className="phone-sheet-footer position-sticky z-4 flex items-center justify-end gap-fixed-8 [border-top:theme(--spacing-fixed-1)_solid_var(--border)] [background:var(--modal-bg,_var(--bg))]">
              <button type="button" className="button" disabled={!title.trim() || busy} onClick={() => save(true)}>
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
          <div className="phone-sheet-body flex flex-col gap-fixed-12">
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
export function PhoneSelectBar<ApplyResult>({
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
  editor: (fieldId: string, value: Row["cells"][string], onChange: (value: Row["cells"][string]) => void) => ReactNode;
  busy: boolean;
  tooMany: boolean;
  onApply: (fieldId: string, value: Row["cells"][string]) => Promise<ApplyResult>;
  onMove?: () => void;
  onDelete?: () => void;
  onClear: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState<BulkField | null>(null);
  const [value, setValue] = useState<Row["cells"][string]>(undefined);
  const icons = { status: <CheckCircle size={18} />, person: <User size={18} />, date: <CalendarBlank size={18} /> };
  const labels = { status: t("Status", "Status"), person: t("Person", "Person"), date: t("Datum", "Date") };
  return (
    <>
      <div className="phone-select-bar position-fixed left-fixed-8 right-fixed-8 bottom-[calc(max(var(--tab-bar-space,_theme(--spacing-fixed-0)),_var(--safe-bottom,_theme(--spacing-fixed-0)))_+_theme(--spacing-fixed-8))] z-41 flex flex-wrap items-center gap-[theme(--spacing-fixed-2)_theme(--spacing-fixed-6)] p-fixed-6 [background:var(--raised,_var(--bg))] shadow-raised" role="toolbar" aria-label={t("Ausgewählte Einträge", "Selected records")}>
        <button type="button" className="icon-button" aria-label={t("Auswahl aufheben", "Clear selection")} onClick={onClear}>
          <X size={18} />
        </button>
        <span className="phone-select-count [font-weight:600] [font-size:var(--text-md-plus)]" role="status">
          {t(`${count} ausgewählt`, `${count} selected`)}
        </span>
        <div className="phone-select-actions flex basis-full justify-between">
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
              <span>{t("Löschen", "Delete")}</span>
            </button>
          )}
        </div>
      </div>
      {open && (
        <Modal sheet open title={t(`${open.name} für ${count} Einträge`, `${open.name} for ${count} records`)} onClose={() => setOpen(null)} className="phone-bulk-sheet">
          <div className="phone-sheet-body flex flex-col gap-fixed-12">
            {editor(open.fieldId, value, setValue)}
            <div className="phone-sheet-actions flex justify-end gap-fixed-8 mt-fixed-12">
              <button type="button" className="button" onClick={() => setOpen(null)}>
                {t("Abbrechen", "Cancel")}
              </button>
              <button
                type="button"
                className="button primary"
                disabled={busy}
                onClick={async () => {
                  const done = await onApply(open.fieldId, value ?? null);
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
    <nav className="phone-record-pager col-2 row-1 justify-self-center inline-flex items-center h-fixed-44 p-[0_theme(--spacing-fixed-2)] rounded-control [background:var(--surface)] [box-shadow:inset_0_0_0_theme(--spacing-fixed-1)_color-mix(in_srgb,_var(--border)_80%,_transparent)]" aria-label={t("Einträge der Ansicht", "Records of the view")}>
      <button type="button" className="icon-button" disabled={!onPrevious} aria-label={t("Vorheriger Eintrag", "Previous record")} onClick={() => onPrevious?.()}>
        <CaretLeft size={18} />
      </button>
      <span className="phone-record-position min-w-fixed-56 text-secondary-text [font-size:var(--text-base)] [font-weight:500] [font-variant-numeric:tabular-nums] text-center whitespace-nowrap" aria-live="polite">
        {t(`${index + 1} von ${total}`, `${index + 1} of ${total}`)}
      </span>
      <button type="button" className="icon-button" disabled={!onNext} aria-label={t("Nächster Eintrag", "Next record")} onClick={() => onNext?.()}>
        <CaretRight size={18} />
      </button>
    </nav>
  );
}

export type SheetAction = {
  id: string;
  icon: ReactNode;
  label: string;
  run: () => void;
  // A state that is on (favourite, reading mode): a check at the end.
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
};

/**
 * The ⋯ of the full-screen record: one sheet with the rarer actions –
 * favourite, link and share as large buttons on top, then the record's
 * page, reading mode, icon, cover and layout, the export and AI entries
 * of "Weitere Aktionen" (modules/import-export/ui/record-export.tsx), and deleting.
 */
export function PhoneRecordMenu({
  title,
  quick,
  groups,
  exportProps,
  danger,
}: {
  title: string;
  quick: SheetAction[];
  groups: SheetAction[][];
  exportProps: RecordExportProps;
  danger?: SheetAction | null;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { items } = useRecordExportItems(exportProps);
  // The sheet closes first; what the action opens (a dialog, the share
  // sheet) comes after it.
  const choose = (action: { run: () => void; disabled?: boolean }) => {
    if (action.disabled) return;
    setOpen(false);
    setTimeout(action.run, 0);
  };
  const row = (a: SheetAction) => (
    <button
      key={a.id}
      type="button"
      className={`phone-row w-full m-[0] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-14)] text-left phone-row-button${a.danger ? " danger" : ""}`}
      aria-pressed={a.active === undefined ? undefined : a.active}
      aria-disabled={a.disabled || undefined}
      data-action={a.id}
      onClick={() => choose(a)}
    >
      <span className="phone-row-label flex-1 inline-flex items-center gap-fixed-12 min-w-[0]">
        {a.icon}
        <span>{a.label}</span>
      </span>
      {a.active && <Check size={16} weight="bold" className="phone-row-check" aria-hidden />}
    </button>
  );
  return (
    <>
      <button type="button" className="icon-button phone-record-more" aria-label={t("Weitere Aktionen", "More actions")} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <DotsThree size={22} weight="bold" />
      </button>
      {open && (
        <Modal sheet open title={title} onClose={() => setOpen(false)} className="phone-action-sheet">
          {quick.length > 0 && (
            <div className="phone-action-tiles display-grid grid-cols-[repeat(auto-fit,_minmax(0,_1fr))] grid-flow-col gap-fixed-10 m-[0_0_theme(--spacing-fixed-14)]">
              {quick.map((a) => (
                <button key={a.id} type="button" className="phone-action-tile flex flex-col items-center justify-center gap-fixed-6 min-h-fixed-76 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-6)] text-center" aria-pressed={a.active === undefined ? undefined : a.active} data-action={a.id} disabled={a.disabled} onClick={() => choose(a)}>
                  {a.icon}
                  <span>{a.label}</span>
                </button>
              ))}
            </div>
          )}
          {groups
            .filter((g) => g.length)
            .map((g) => (
              <div key={g[0].id} className="phone-rows flex flex-col [background:var(--bg)] overflow-hidden">
                {g.map(row)}
              </div>
            ))}
          <div className="phone-rows flex flex-col [background:var(--bg)] overflow-hidden">{items.map((item) => row({ id: item.id, icon: item.icon, label: item.label, disabled: item.disabled, run: item.run }))}</div>
          {danger && <div className="phone-rows flex flex-col [background:var(--bg)] overflow-hidden">{row({ ...danger, danger: true })}</div>}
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
  const handlersRef = useLiveRef({ onPrevious, onNext });
  useSubscription(() => {
    if (!root) return () => {};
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
      const target = e.target instanceof Element ? e.target : null;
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
      const go = outcome === "primary" ? handlersRef.current?.onPrevious : outcome === "reveal" ? handlersRef.current?.onNext : null;
      if (!go) return;
      nativeHaptic("light");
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
  }, [root, handlersRef]);
}

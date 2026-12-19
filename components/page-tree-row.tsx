"use client";
// A page's row in the sidebar's tree (#777). Memoized: the workspace
// renders often (every change of its data, its dialogs, the selection), and
// a large tree re-rendered as a whole on each of those – and on every new
// drop target of a page dragged over it. The row gets only what it shows as
// props, its handlers through one stable object (useStableActions), and
// reads the drop target from a small store of its own (treeDropStore): a
// new target re-renders the row it leaves and the row it enters, nothing
// else. The sub-pages below the row stay with the caller.
import { memo, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { CaretRight, DotsSixVertical, Lock, LockKey, Plus } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { OfflineMark } from "./offline-mark";
import { PageIcon, SIDEBAR_EMOJI } from "./ui";
import { CountBadge } from "./ui-kit";
import { nativeApp } from "@/lib/native-app";
import { shownPageIcon } from "@/lib/page-link-icons";
import type { Page } from "@/lib/types";

/**
 * The app's haptics while pages are dragged in the tree (#777; only in the
 * iPhone/Android app, no vibration in browsers): a light tick for each new
 * drop target, "success" once a page has moved.
 */
export function treeHaptic(kind: "light" | "success") {
  try {
    nativeApp()?.haptic?.(kind);
  } catch {}
}

// "records": records from a database dropped onto another database.
export type TreeDropPlacement = "before" | "after" | "inside" | "records";
export type TreeDrop = { id: string; placement: TreeDropPlacement } | null;
export type TreeDropStore = ReturnType<typeof treeDropStore>;

/** The drop target of a page (or record) dragged over the tree. */
export function treeDropStore() {
  let current: TreeDrop = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    /** Returns whether the target changed (page or placement). */
    set(next: TreeDrop | ((current: TreeDrop) => TreeDrop)) {
      const value = typeof next === "function" ? next(current) : next;
      if (value?.id === current?.id && value?.placement === current?.placement) return false;
      current = value;
      for (const listener of listeners) listener();
      return true;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The placement of the drop target when it is the page `id`, else null. */
function useTreeDropAt(store: TreeDropStore, id: string) {
  return useSyncExternalStore(
    store.subscribe,
    () => {
      const drop = store.get();
      return drop?.id === id ? drop.placement : null;
    },
    () => null,
  );
}

type Handler = (...args: never[]) => unknown;
/**
 * One object whose functions stay the same from render to render and always
 * call the latest `actions` – so a memoized row is not re-rendered for new
 * closures. The functions must not be called during a render.
 */
export function useStableActions<T extends Record<string, Handler>>(actions: T): T {
  const latest = useRef(actions);
  latest.current = actions;
  const [stable] = useState(() => {
    const out: Record<string, Handler> = {};
    for (const name of Object.keys(actions))
      out[name] = (...args: never[]) => (latest.current[name] as Handler)(...args);
    return out as T;
  });
  return stable;
}

/**
 * The indent of a row in the sidebar's trees (pages, records, journal days,
 * sub-spaces; #1354): one thin guide line per level, below the caret of the
 * level above (the "Atrium" sidebar), in place of a padding set per row.
 */
export function TreeGuides({ level }: { level: number }) {
  return (
    <>
      {Array.from({ length: Math.max(0, level) }, (_, i) => (
        <span key={i} className="tree-guide" aria-hidden="true" />
      ))}
    </>
  );
}

export type PageTreeRowActions = {
  focus: (id: string) => void;
  key: (e: KeyboardEvent<HTMLDivElement>, page: Page, children: boolean, closed: boolean, parentTree: string | null | undefined, root: boolean) => void;
  menu: (page: Page, x: number, y: number) => void;
  // The long press that opens the page's menu on touch screens.
  press: (page: Page) => {
    onPointerDown: (e: PointerEvent) => void;
    onPointerMove: (e: PointerEvent) => void;
    onPointerUp: () => void;
    onPointerCancel: () => void;
    onMouseDownCapture: (e: MouseEvent) => void;
    onClickCapture: (e: MouseEvent) => void;
  };
  pointerDownCapture: (e: PointerEvent) => void;
  dragStart: (e: DragEvent<HTMLDivElement>, page: Page) => void;
  dragEnd: () => void;
  dragOver: (e: DragEvent<HTMLDivElement>, page: Page) => void;
  dragLeave: (e: DragEvent<HTMLDivElement>, page: Page) => void;
  drop: (e: DragEvent<HTMLDivElement>, page: Page) => void;
  fold: (id: string, fold: boolean) => void;
  // The checkbox of a page while pages are being selected.
  select: (id: string) => void;
  open: (e: MouseEvent<HTMLButtonElement>, page: Page) => void;
  auxOpen: (e: MouseEvent<HTMLButtonElement>, page: Page) => void;
  handleDown: (e: PointerEvent<HTMLButtonElement>, id: string) => void;
  add: (page: Page) => void;
};

export const PageTreeRow = memo(function PageTreeRow({
  page: p,
  level,
  active,
  multiSelected,
  selectMode,
  selecting,
  fileDrop,
  tabStop,
  hasChildren: children,
  closed,
  root,
  today,
  unsorted,
  parentTree,
  canCreate,
  handles,
  draggable,
  drops,
  actions,
}: {
  page: Page;
  level: number;
  active: boolean;
  multiSelected: boolean;
  // Pages are being selected (the checkboxes, or a selection made by keys).
  selectMode: boolean;
  // The checkboxes show.
  selecting: boolean;
  fileDrop: boolean;
  // The tree's one Tab stop.
  tabStop: boolean;
  // Whether the page has sub-pages shown below it, and whether they are folded.
  hasChildren: boolean;
  closed: boolean;
  // The page of a focused branch (#318), always unfolded.
  root: boolean;
  today: boolean;
  // Records still to sort in the person's capture inbox (#940): "N ungeordnet".
  unsorted?: number;
  parentTree?: string;
  canCreate: boolean;
  // A phone in the hand shows the handle and "+" of a row only once it was
  // held (app/mobile-ux.css, the compact drawer).
  handles?: boolean;
  draggable: boolean;
  drops: TreeDropStore;
  actions: PageTreeRowActions;
}) {
  const t = useT();
  const drop = useTreeDropAt(drops, p.id);
  return (
    <div
      className={`page-nav ${active ? "selected" : ""} ${multiSelected ? "multi-selected" : ""} ${drop ? `drop-${drop}` : ""} ${fileDrop ? "file-drop" : ""}`}
      data-page-id={p.id}
      data-tree-id={p.id}
      data-prefetch-page={p.offline ? undefined : p.id}
      data-handles={handles ? "" : undefined}
      role="treeitem"
      aria-level={level + 1}
      aria-selected={active}
      aria-expanded={children ? !closed : undefined}
      aria-owns={children && !closed ? `tree-group-${p.id}` : undefined}
      tabIndex={tabStop ? 0 : -1}
      onFocus={() => actions.focus(p.id)}
      onKeyDown={(e) => actions.key(e, p, children, closed, parentTree, root)}
      onContextMenu={(e) => {
        e.preventDefault();
        actions.menu(p, e.clientX, e.clientY);
      }}
      {...actions.press(p)}
      onPointerDownCapture={actions.pointerDownCapture}
      draggable={draggable}
      onDragStart={(e) => actions.dragStart(e, p)}
      onDragEnd={actions.dragEnd}
      // A record dragged from a database onto another database.
      data-record-drop-page={p.kind === "database" ? p.id : undefined}
      onDragOver={(e) => actions.dragOver(e, p)}
      onDragLeave={(e) => actions.dragLeave(e, p)}
      onDrop={(e) => actions.drop(e, p)}
    >
      <TreeGuides level={level} />
      {children && !root ? (
        <button
          className="tree-toggle"
          tabIndex={-1}
          aria-label={closed ? t("Unterseiten öffnen", "Expand sub-pages") : t("Unterseiten schließen", "Collapse sub-pages")}
          onClick={() => actions.fold(p.id, !closed)}
        >
          <CaretRight size={12} className="nav-caret" />
        </button>
      ) : (
        // Keeps the indent of pages without sub-pages.
        <span className="tree-toggle" aria-hidden="true" />
      )}
      {selecting && (
        <input
          type="checkbox"
          className="page-select"
          aria-label={t(`${p.title} auswählen`, `Select ${p.title}`)}
          checked={multiSelected}
          onChange={() => actions.select(p.id)}
        />
      )}
      <button
        className="page-nav-title"
        tabIndex={-1}
        aria-pressed={selectMode ? multiSelected : undefined}
        data-open-place=""
        onClick={(e) => actions.open(e, p)}
        onAuxClick={(e) => actions.auxOpen(e, p)}
      >
        <PageIcon name={shownPageIcon(p.icon, p.kind)} size={17} emojiSize={SIDEBAR_EMOJI} />
        <span className="page-nav-label">{p.title}</span>
        {today && <span className="nav-badge">{t("Heute", "Today")}</span>}
        {!!unsorted && <CountBadge className="nav-unsorted" count={unsorted} max={999} label={t(`${unsorted} ungeordnet`, `${unsorted} unsorted`)} />}
        {p.locked === 1 && <Lock size={12} />}
        {/* Protected (#950): a closed lock with its name for screen readers. */}
        {!!p.protected_at && (
          <span className="tree-protected" title={t("Geschützt", "Protected")}>
            <LockKey size={12} weight="fill" aria-hidden />
            <span className="sr-only">{t("Geschützt", "Protected")}</span>
          </span>
        )}
        {p.offline && <OfflineMark state={p.offline} />}
      </button>
      {canCreate && (
        <button
          className="nav-drag"
          tabIndex={-1}
          // Dragging a page sideways is not the swipe that closes the
          // sidebar (components/drawer-swipe.ts).
          data-no-edge-swipe=""
          aria-label={t(`${p.title} ziehen`, `Drag ${p.title}`)}
          onPointerDown={(e) => {
            // No native drag of the row: the handle drives the gesture. By
            // touch only once held: a swipe over the handles scrolls the
            // tree and moves nothing (#166).
            e.preventDefault();
            actions.handleDown(e, p.id);
          }}
        >
          <DotsSixVertical size={14} />
        </button>
      )}
      {canCreate && (
        <button
          className="nav-add"
          tabIndex={-1}
          title={t("Unterseite hinzufügen", "Add sub-page")}
          aria-label={t(`Unterseite in ${p.title} hinzufügen`, `Add sub-page in ${p.title}`)}
          onClick={() => actions.add(p)}
        >
          <Plus size={14} />
        </button>
      )}
    </div>
  );
});

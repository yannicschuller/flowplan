"use client";
// A page's row in the sidebar's tree (#777). Memoized: the workspace
// renders often (every change of its data, its dialogs, the selection), and
// a large tree re-rendered as a whole on each of those – and on every new
// drop target of a page dragged over it. The row gets only what it shows as
// props, its handlers through one stable object (useStableActions), and
// reads the drop target from a small store of its own (treeDropStore): a
// new target re-renders the row it leaves and the row it enters, nothing
// else. The sub-pages below the row stay with the caller.
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { memo, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { CaretRight, DotsSixVertical, DotsThree, Lock, LockKey, Plus } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { OfflineMark } from "@/modules/offline/ui/offline-mark";
import { PageIcon, SIDEBAR_LIST_ICON } from "@/modules/ui/ui/ui";
import { nativeApp } from "@/modules/ui/native-app";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import type { Page } from "@/modules/shared/types";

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
      const value = next instanceof Function ? next(current) : next;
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

/**
 * One object whose functions stay the same from render to render and always
 * call the latest `actions` – so a memoized row is not re-rendered for new
 * closures. The functions must not be called during a render.
 */
export function useStableActions(actions: PageTreeRowActions) {
  const latestRef = useLiveRef(actions);
  const [stable] = useState(() => ({
    focus: (...args) => latestRef.current?.focus(...args),
    key: (...args) => latestRef.current?.key(...args),
    menu: (...args) => latestRef.current?.menu(...args),
    press: (...args) => latestRef.current?.press(...args),
    pointerDownCapture: (...args) => latestRef.current?.pointerDownCapture(...args),
    dragStart: (...args) => latestRef.current?.dragStart(...args),
    dragEnd: (...args) => latestRef.current?.dragEnd(...args),
    dragOver: (...args) => latestRef.current?.dragOver(...args),
    dragLeave: (...args) => latestRef.current?.dragLeave(...args),
    drop: (...args) => latestRef.current?.drop(...args),
    fold: (...args) => latestRef.current?.fold(...args),
    select: (...args) => latestRef.current?.select(...args),
    open: (...args) => latestRef.current?.open(...args),
    auxOpen: (...args) => latestRef.current?.auxOpen(...args),
    handleDown: (...args) => latestRef.current?.handleDown(...args),
    add: (...args) => latestRef.current?.add(...args),
  } satisfies PageTreeRowActions));
  return stable;
}

export type PageTreeRowActions = {
  focus: (id: string) => void;
  key: (e: KeyboardEvent<HTMLDivElement>, page: Page, children: boolean, closed: boolean, parentTree: string | null | undefined, root: boolean) => void;
  menu: (page: Page, x: number, y: number, focusBack?: HTMLElement) => void;
  // The long press that opens the page's menu on touch screens.
  press: (page: Page) => {
    onPointerDown: (e: PointerEvent) => void;
    onPointerMove: (e: PointerEvent) => void;
    onPointerUp: () => void;
    onPointerCancel: () => void;
    onMouseDownCapture: (e: MouseEvent) => void;
    onClickCapture: (e: MouseEvent) => void;
  } | undefined;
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
  // `choose`: Alt held, the dialog with the page's kind; else a new page at once.
  add: (page: Page, choose?: boolean) => void;
};

function treeIndent(level: number): React.CSSProperties & { "--sidebar-tree-level": number } {
  return { "--sidebar-tree-level": level };
}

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
  allowEmpty,
  closed,
  root,
  today,
  unsorted,
  parentTree,
  setSize,
  posInSet,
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
  allowEmpty: boolean;
  closed: boolean;
  // The page of a focused branch (#318), always unfolded.
  root: boolean;
  today: boolean;
  // Records still to sort in the person's capture inbox (#940): "N ungeordnet".
  unsorted?: number;
  parentTree?: string;
  // In a virtualized level (sidebar/virtual-tree-level.tsx) not every row
  // exists: the size of the level and the row's place in it, for screen readers.
  setSize?: number;
  posInSet?: number;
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
  // Empty rows have no persistent fold state or child to focus.
  const [emptyOpen, setEmptyOpen] = useState(false);
  const empty = allowEmpty && !children && !root && p.kind === "document" && !p.journal_date && !p.locked && !p.protected_at;
  const expanded = empty ? emptyOpen : children ? !closed : undefined;
  const row = (
    <div
      className={`page-nav ${active ? "selected" : ""} ${multiSelected ? "multi-selected" : ""} ${drop ? `drop-${drop}` : ""} ${fileDrop ? "file-drop" : ""}`}
      data-page-id={p.id}
      data-tree-id={p.id}
      data-prefetch-page={p.offline ? undefined : p.id}
      data-handles={handles ? "" : undefined}
      role="treeitem"
      aria-level={level + 1}
      aria-setsize={setSize}
      aria-posinset={posInSet}
      aria-selected={active}
      aria-expanded={expanded}
      aria-describedby={empty && emptyOpen ? `tree-empty-${p.id}` : undefined}
      aria-owns={children && !closed ? `tree-group-${p.id}` : undefined}
      tabIndex={tabStop ? 0 : -1}
      onFocus={() => actions.focus(p.id)}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) {
          e.preventDefault();
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          actions.menu(p, rect.left + 24, rect.bottom, e.currentTarget);
          return;
        }
        if (empty && (e.key === "ArrowRight" || (emptyOpen && e.key === "ArrowLeft"))) {
          e.stopPropagation();
          e.preventDefault();
          setEmptyOpen(e.key === "ArrowRight");
          return;
        }
        actions.key(e, p, children, closed, parentTree, root);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        actions.menu(p, e.clientX, e.clientY);
      }}
      onPointerDown={(e) => actions.press(p)?.onPointerDown(e)}
      onPointerMove={(e) => actions.press(p)?.onPointerMove(e)}
      onPointerUp={() => actions.press(p)?.onPointerUp()}
      onPointerCancel={() => actions.press(p)?.onPointerCancel()}
      onMouseDownCapture={(e) => actions.press(p)?.onMouseDownCapture(e)}
      onClickCapture={(e) => actions.press(p)?.onClickCapture(e)}
      onPointerDownCapture={actions.pointerDownCapture}
      draggable={draggable}
      onDragStart={(e) => actions.dragStart(e, p)}
      onDragEnd={actions.dragEnd}
      // A record dragged from a database onto another database.
      data-record-drop-page={p.kind === "database" ? p.id : undefined}
      onDragOver={(e) => actions.dragOver(e, p)}
      onDragLeave={(e) => actions.dragLeave(e, p)}
      onDrop={(e) => actions.drop(e, p)}
      style={treeIndent(level)}
    >
      {(children || empty) && !root ? (
        <button
          className="tree-toggle"
          tabIndex={-1}
          aria-expanded={expanded}
          aria-label={!expanded ? t("Unterseiten öffnen", "Expand sub-pages") : t("Unterseiten schließen", "Collapse sub-pages")}
          onClick={() => empty ? setEmptyOpen(!emptyOpen) : actions.fold(p.id, !closed)}
        >
          <CaretRight size={12} className="nav-caret" style={{ transform: expanded ? "rotate(90deg)" : undefined }} />
        </button>
      ) : (
        // Keeps the indent of pages without sub-pages.
        <span className="tree-toggle" aria-hidden="true" />
      )}
      {selecting && (
        <input
          type="checkbox"
          className="page-select m-[0_theme(--spacing-fixed-2)_0_0] shrink-0"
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
        <PageIcon name={shownPageIcon(p.icon, p.kind)} size={SIDEBAR_LIST_ICON} />
        <span className="page-nav-label">{p.title}</span>
        {today && <span className="nav-badge flex-none p-[0_theme(--spacing-fixed-6)] rounded-control [background:var(--blue-light)] text-accent-strong [font-size:var(--text-fixed-2xs)] [font-weight:600] leading-fixed-17">{t("Heute", "Today")}</span>}
        {!!unsorted && (
          <span className="nav-count flex-none pr-fixed-8 text-muted-foreground [font-size:var(--text-fixed-xs-plus)] [font-variant-numeric:tabular-nums] nav-unsorted" title={t(`${unsorted} ungeordnet`, `${unsorted} unsorted`)}>
            <span aria-hidden="true">{unsorted > 999 ? "999+" : unsorted}</span>
            <span className="sr-only">{t(`${unsorted} ungeordnet`, `${unsorted} unsorted`)}</span>
          </span>
        )}
        {p.locked === 1 && <Lock size={12} />}
        {/* Protected (#950): a closed lock with its name for screen readers. */}
        {!!p.protected_at && (
          <span className="tree-protected inline-flex" title={t("Geschützt", "Protected")}>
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
          // sidebar (modules/app-shell/ui/drawer-swipe.ts).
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
          onClick={(e) => actions.add(p, e.altKey)}
        >
          <Plus size={14} />
        </button>
      )}
      <button
        className="nav-more"
        tabIndex={-1}
        aria-label={t(`Aktionen für ${p.title}`, `Actions for ${p.title}`)}
        aria-haspopup="menu"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          actions.menu(p, rect.left, rect.bottom);
        }}
      >
        <DotsThree size={16} weight="bold" />
      </button>
    </div>
  );
  return (
    <>
      {row}
      {empty && emptyOpen && (
        <div id={`tree-empty-${p.id}`} className="tree-empty" role="status" style={treeIndent(level + 1)}>
          {t("Keine Seiten", "No pages")}
        </div>
      )}
    </>
  );
});

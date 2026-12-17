"use client";
// The rows of the page browser's tree grid: a space as a group, its pages a
// level at a time from the navigation API (modules/app-shell/ui/shell-data/use-navigation.ts),
// "Load more" for the next page of a level, sub-pages loaded when a row
// opens. The rows are siblings in one rowgroup (aria-level says the depth);
// a row has the focus, arrows move it (browse-keys.ts).
import { createContext, useContext, useRef, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from "react";
import { CaretRight, LockKey } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import type { Locale } from "@/modules/i18n/i18n";
import { PageIcon } from "@/modules/ui/ui/ui";
import { relativeTime } from "@/modules/ui/ui/format";
import { pageLocationHash } from "@/modules/ui/page-location";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { decryptedTitle, useE2ee } from "@/modules/auth/ui/e2ee-store";
import { SpaceIcon } from "@/modules/workspaces/ui/space-appearance";
import { cn } from "@/modules/ui/cn";
import { isStaleCursor, loadMore, useNavigationLevel, type NavigationItem, type NavigationSort } from "../shell-data/use-navigation";
import { browseKeyTarget } from "./browse-keys";

export type BrowseTree = {
  workspaceId: string;
  sort: NavigationSort;
  clock: number | null;
  locale: Locale;
  memberName: (id: string) => string;
  // Rows opened or closed by the person; without an entry a space is open, a page closed.
  isOpen: (key: string, fallback: boolean) => boolean;
  setOpen: (key: string, open: boolean) => void;
  // The row Tab enters the grid at (roving tabindex); null: the first row.
  activeKey: string | null;
  setActiveKey: (key: string | null) => void;
};
const TreeContext = createContext<BrowseTree | null>(null);
export const BrowseTreeProvider = TreeContext.Provider;
function useTree() {
  const tree = useContext(TreeContext);
  if (!tree) throw new Error("BrowseTreeProvider missing");
  return tree;
}

const ROW =
  "flex min-h-9 cursor-pointer items-center border-b border-border text-md outline-none hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";
export const NAME_CELL = "flex min-w-0 flex-1 items-center gap-1.5 py-1 pr-2";
export const CREATOR_CELL = "w-44 shrink-0 truncate px-2 text-muted-foreground main-phone:hidden";
export const UPDATED_CELL = "w-32 shrink-0 truncate px-2 text-muted-foreground";
const indent = (level: number) => ({ paddingInlineStart: `${0.25 + (level - 1) * 1.25}rem` });

const gridOf = (el: Element | null) => el?.closest<HTMLElement>('[role="treegrid"]') ?? null;
function focusKey(grid: HTMLElement | null, key: string) {
  grid?.querySelector<HTMLElement>(`[data-browse-row][data-key="${CSS.escape(key)}"]`)?.focus();
}

type RowProps = {
  rowKey: string;
  level: number;
  posinset?: number;
  setsize?: number;
  first?: boolean;
  expanded?: boolean;
  onToggle?: () => void;
  onActivate: () => void;
  rowRef?: Ref<HTMLDivElement>;
  children: ReactNode;
};
// A focusable row: Enter activates it, Right and Left open and close it,
// the other keys move the focus.
function Row({ rowKey, level, posinset, setsize, first, expanded, onToggle, onActivate, rowRef, children }: RowProps) {
  const tree = useTree();
  const keyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter") onActivate();
    else if (onToggle && e.key === "ArrowRight" && expanded === false) onToggle();
    else if (onToggle && e.key === "ArrowLeft" && expanded === true) onToggle();
    else {
      const rows = Array.from(gridOf(e.currentTarget)?.querySelectorAll<HTMLElement>("[data-browse-row]") ?? []);
      const target = browseKeyTarget(
        rows.map((r) => ({ level: Number(r.getAttribute("aria-level")), expanded: r.getAttribute("aria-expanded") === "true" })),
        rows.indexOf(e.currentTarget),
        e.key,
      );
      if (target === null) return;
      rows[target].focus();
    }
    e.preventDefault();
  };
  const click = (e: MouseEvent<HTMLDivElement>) => {
    // A link of the row opens by itself (also in a new tab).
    if (e.target instanceof Element && e.target.closest("a")) return;
    onActivate();
  };
  return (
    <div
      ref={rowRef}
      role="row"
      aria-level={level}
      aria-posinset={posinset}
      aria-setsize={setsize}
      aria-expanded={expanded}
      tabIndex={tree.activeKey === rowKey || (tree.activeKey === null && first) ? 0 : -1}
      data-browse-row
      data-key={rowKey}
      className={ROW}
      onKeyDown={keyDown}
      onClick={click}
      onFocus={(e) => {
        if (e.target === e.currentTarget) tree.setActiveKey(rowKey);
      }}
    >
      {children}
    </div>
  );
}

// The caret of a row that has rows below it; a space of the same width otherwise.
function Caret({ expanded, onToggle }: { expanded?: boolean; onToggle?: () => void }) {
  if (expanded === undefined || !onToggle) return <span aria-hidden className="size-5 shrink-0" />;
  return (
    <span
      aria-hidden
      data-browse-caret
      className="flex size-5 shrink-0 items-center justify-center rounded-control text-muted-foreground hover:bg-secondary"
      onClick={(e) => {
        e.stopPropagation();
        e.currentTarget.closest<HTMLElement>("[data-browse-row]")?.focus();
        onToggle();
      }}
    >
      <CaretRight className={cn("size-3.5 transition-transform motion-off:transition-none", expanded && "rotate-90")} />
    </span>
  );
}

// A line that is no entry (loading, empty, an error): not focusable.
function NoteRow({ level, alert, children }: { level: number; alert?: boolean; children: ReactNode }) {
  return (
    <div role="row" aria-level={level} className="flex min-h-9 items-center border-b border-border text-md text-muted-foreground">
      <div role="gridcell" className={NAME_CELL} style={indent(level)}>
        <span aria-hidden className="size-5 shrink-0" />
        <span role={alert ? "alert" : undefined}>{children}</span>
      </div>
    </div>
  );
}

// A page or a record branch of a database, and its rows below it while open.
export function ItemRow({ item, level, posinset, setsize, first }: { item: NavigationItem; level: number; posinset?: number; setsize?: number; first?: boolean }) {
  const t = useT();
  const tree = useTree();
  useE2ee();
  // A record branch opens its record; it has no author or time of its own here.
  const shown =
    "rowId" in item
      ? { href: pageLocationHash({ pageId: item.databaseId, rowId: item.rowId }), title: item.title, kind: "document", locked: false, creator: "", updated: "" }
      : (() => {
          const plain = decryptedTitle(item.id, item.titleCipher);
          return {
            href: pageLocationHash({ pageId: item.id }),
            title: plain ?? item.title,
            kind: item.kind,
            locked: !!item.titleCipher && plain === undefined,
            creator: tree.memberName(item.createdBy),
            updated: relativeTime(item.updatedAt, tree.clock, tree.locale),
          };
        })();
  const { href } = shown;
  const title = shown.title || t("Ohne Titel", "Untitled");
  const expandable = item.childCount > 0;
  const expanded = expandable ? tree.isOpen(item.key, false) : undefined;
  const toggle = () => tree.setOpen(item.key, !expanded);
  return (
    <>
      <Row
        rowKey={item.key}
        level={level}
        posinset={posinset}
        setsize={setsize}
        first={first}
        expanded={expanded}
        onToggle={expandable ? toggle : undefined}
        onActivate={() => (location.hash = href)}
      >
        <div role="gridcell" className={NAME_CELL} style={indent(level)}>
          <Caret expanded={expanded} onToggle={expandable ? toggle : undefined} />
          <PageIcon name={shownPageIcon(item.icon, shown.kind)} size={18} />
          <a href={href} tabIndex={-1} className="min-w-0 truncate text-foreground no-underline hover:underline">
            {title}
          </a>
          {shown.locked && <LockKey aria-label={t("Verschlüsselt", "Encrypted")} className="size-3.5 shrink-0 text-muted-foreground" />}
          {expandable && <span className="shrink-0 text-sm text-muted-foreground">{item.childCount}</span>}
        </div>
        <div role="gridcell" className={CREATOR_CELL}>
          {shown.creator}
        </div>
        <div role="gridcell" className={UPDATED_CELL}>
          {shown.updated}
        </div>
      </Row>
      {expanded && <Level parent={item.key} level={level + 1} />}
    </>
  );
}

// "Load more": the next page of a level; the focus goes to its first entry
// when it is still on "Load more" once the page is there (or "Load more"
// went with the last page) – not when the person moved on meanwhile.
export function LoadMoreRow({ parentKey, level, left, busy, load }: { parentKey: string; level: number; left?: number; busy: boolean; load: () => Promise<string | null> }) {
  const t = useT();
  const tree = useTree();
  const ref = useRef<HTMLDivElement>(null);
  const run = async () => {
    if (busy) return;
    const row = ref.current;
    const grid = gridOf(row);
    const focused = !!row?.contains(document.activeElement);
    const firstKey = await load();
    if (!firstKey || !focused) return;
    requestAnimationFrame(() => {
      const at = document.activeElement;
      if (row?.isConnected ? !row.contains(at) : at && at !== document.body) return;
      tree.setActiveKey(firstKey);
      focusKey(grid, firstKey);
    });
  };
  const text = busy ? t("Wird geladen …", "Loading …") : left === undefined ? t("Mehr laden", "Load more") : t(`Mehr laden (${left} weitere)`, `Load more (${left} more)`);
  return (
    <Row rowKey={`more:${parentKey}`} level={level} onActivate={run} rowRef={ref}>
      <div role="gridcell" className={NAME_CELL} style={indent(level)}>
        <span aria-hidden className="size-5 shrink-0" />
        <button
          type="button"
          tabIndex={-1}
          disabled={busy}
          className="border-0 bg-transparent p-0 text-md text-primary hover:underline"
          onClick={(e) => {
            e.stopPropagation();
            return run();
          }}
        >
          {text}
        </button>
      </div>
    </Row>
  );
}

// One level of the tree, a page of entries at a time.
export function Level({ parent, level }: { parent: string; level: number }) {
  const t = useT();
  const tree = useTree();
  const query = useNavigationLevel(tree.workspaceId, parent, tree.sort);
  if (query.isPending) return <NoteRow level={level}>{t("Wird geladen …", "Loading …")}</NoteRow>;
  if (!query.data)
    return (
      <NoteRow level={level} alert>
        {t("Diese Ebene konnte nicht geladen werden.", "This level could not be loaded.")}
      </NoteRow>
    );
  const items = query.data.pages.flatMap((p) => p.items);
  const total = query.data.pages[0]?.total ?? items.length;
  if (!items.length) return <NoteRow level={level}>{t("Keine Seiten", "No pages")}</NoteRow>;
  return (
    <>
      {items.map((item, i) => (
        <ItemRow key={item.key} item={item} level={level} posinset={i + 1} setsize={total} />
      ))}
      {query.isError && !query.isFetching && !isStaleCursor(query.error) && (
        <NoteRow level={level} alert>
          {t("Diese Ebene konnte nicht geladen werden.", "This level could not be loaded.")}
        </NoteRow>
      )}
      {query.hasNextPage && <LoadMoreRow parentKey={parent} level={level} left={Math.max(0, total - items.length)} busy={query.isFetching} load={() => loadMore(query)} />}
    </>
  );
}

// A space as a group: open by default, its top pages below it.
export function SpaceRow({ space, label, first }: { space: { id: string; icon: string; icon_color?: string }; label: string; first?: boolean }) {
  const tree = useTree();
  const key = `space:${space.id}`;
  const expanded = tree.isOpen(key, true);
  const toggle = () => tree.setOpen(key, !expanded);
  return (
    <>
      <Row rowKey={key} level={1} first={first} expanded={expanded} onToggle={toggle} onActivate={toggle}>
        <div role="gridcell" className={cn(NAME_CELL, "font-semibold")} style={indent(1)}>
          <Caret expanded={expanded} onToggle={toggle} />
          <SpaceIcon icon={space.icon} color={space.icon_color} />
          <span className="min-w-0 truncate">{label}</span>
        </div>
        <div role="gridcell" className={CREATOR_CELL} />
        <div role="gridcell" className={UPDATED_CELL} />
      </Row>
      {expanded && <Level parent={key} level={2} />}
    </>
  );
}

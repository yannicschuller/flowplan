"use client";
// "Sammlungen" in the sidebar (#86): the person's own collections (in their
// order: drag them, or "Nach oben"/"Nach unten" in the menu) and, below
// "Geteilt", those others shared with the workspace. Folding is remembered
// in the account (#97, modules/ui/sidebar-folds.ts: g:collections).
import { useState, type ReactNode } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { ArrowDown, ArrowUp, CaretRight, Copy, DotsThree, FunnelSimple, PencilSimple, Plus, ShareNetwork, Trash } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Collapse } from "@/modules/ui/ui/motion";
import type { CollectionInfo } from "@/modules/search/collections";

// Where this device kept the fold before #97 (taken over once).
export const LEGACY_COLLECTIONS_FOLD_KEY = "flowplan:collections-folded";

export function CollectionsNav({
  collections,
  current,
  onOpen,
  onNew,
  onEdit,
  onDuplicate,
  onDelete,
  onReorder,
  folded,
  onFold,
  limit,
  headingTools,
}: {
  // Show N (the sidebar's layout): collections listed until "N more"; the
  // order and the moves still work on all of them.
  limit?: number;
  // Further buttons at the heading's end (the sidebar's section menu).
  headingTools?: ReactNode;
  folded: boolean;
  onFold: (folded: boolean) => void;
  collections: CollectionInfo[];
  current: string | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onEdit: (c: CollectionInfo) => void;
  onDuplicate: (c: CollectionInfo) => void;
  onDelete: (c: CollectionInfo) => void;
  onReorder: (order: string[], moved: CollectionInfo) => void;
}) {
  const t = useT();
  const [drag, setDrag] = useState<string | null>(null);
  // "N more" lists all until the limit changes: every new Show N applies at once.
  const [unlimited, setUnlimited] = useState(false);
  const [limitSeen, setLimitSeen] = useState(limit);
  if (limitSeen !== limit) {
    setLimitSeen(limit);
    setUnlimited(false);
  }
  const fold = onFold;
  const own = collections.filter((c) => c.mine),
    others = collections.filter((c) => !c.mine);
  const order = collections.map((c) => c.id);
  const cut = limit !== undefined && !unlimited ? limit : collections.length;
  const ownShown = own.slice(0, cut),
    othersShown = others.slice(0, Math.max(0, cut - own.length));
  const move = (c: CollectionInfo, by: number) => {
    const list = c.mine ? own : others;
    const at = list.indexOf(c),
      to = at + by;
    if (to < 0 || to >= list.length) return;
    const ids = list.map((x) => x.id);
    ids.splice(at, 1);
    ids.splice(to, 0, c.id);
    onReorder(c.mine ? [...ids, ...others.map((x) => x.id)] : [...own.map((x) => x.id), ...ids], c);
  };
  const item = (c: CollectionInfo, list: CollectionInfo[]) => {
    const at = list.indexOf(c);
    return (
      <div
        key={c.id}
        className={`collection-nav flex items-center m-[theme(--spacing-fixed-1)_var(--sidebar-list-inset)]${drag === c.id ? " dragging" : ""}`}
        data-current={current === c.id || undefined}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData("application/x-flowplan-collection", c.id);
          e.dataTransfer.effectAllowed = "move";
          setDrag(c.id);
        }}
        onDragEnd={() => setDrag(null)}
        onDragOver={(e) => {
          if (!drag || drag === c.id || !list.some((x) => x.id === drag)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
        }}
        onDrop={(e) => {
          const source = e.dataTransfer.getData("application/x-flowplan-collection");
          setDrag(null);
          if (!source || source === c.id) return;
          e.preventDefault();
          const moved = collections.find((x) => x.id === source);
          if (!moved || moved.mine !== c.mine) return;
          const ids = order.filter((x) => x !== source);
          ids.splice(ids.indexOf(c.id), 0, source);
          onReorder(ids, moved);
        }}
      >
        <button
          type="button"
          className="favorite-nav flex justify-start"
          aria-current={current === c.id ? "page" : undefined}
          title={c.query}
          onClick={() => onOpen(c.id)}
        >
          <span className="collection-nav-icon inline-flex w-(--sidebar-list-icon-size) h-(--sidebar-list-icon-size) text-(--sidebar-list-icon) [font-size:var(--sidebar-list-icon-size)] [line-height:1] items-center justify-center flex-none" aria-hidden>
            {c.icon || <FunnelSimple size="100%" />}
          </span>
          <span>{c.name}</span>
          {c.mine && c.shared && <ShareNetwork size={12} className="collection-nav-shared" aria-label={t("Geteilt", "Shared")} />}
        </button>
        <Dropdown.Root>
          <Dropdown.Trigger className="icon-button collection-nav-menu" aria-label={t(`Sammlung ${c.name} verwalten`, `Manage collection ${c.name}`)}>
            <DotsThree size={16} />
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <MenuContent className="dropdown" align="end">
              {c.canEdit && (
                <Dropdown.Item className="dropdown-item" onSelect={() => onEdit(c)}>
                  <PencilSimple /> {t("Bearbeiten", "Edit")}
                </Dropdown.Item>
              )}
              <Dropdown.Item className="dropdown-item" onSelect={() => onDuplicate(c)}>
                <Copy /> {c.mine ? t("Duplizieren", "Duplicate") : t("Als meine Sammlung duplizieren", "Duplicate as my collection")}
              </Dropdown.Item>
              {at > 0 && (
                <Dropdown.Item className="dropdown-item" onSelect={() => move(c, -1)}>
                  <ArrowUp /> {t("Nach oben", "Move up")}
                </Dropdown.Item>
              )}
              {at < list.length - 1 && (
                <Dropdown.Item className="dropdown-item" onSelect={() => move(c, 1)}>
                  <ArrowDown /> {t("Nach unten", "Move down")}
                </Dropdown.Item>
              )}
              {c.canEdit && (
                <Dropdown.Item className="dropdown-item danger" onSelect={() => onDelete(c)}>
                  <Trash /> {t("Löschen", "Delete")}
                </Dropdown.Item>
              )}
            </MenuContent>
          </Dropdown.Portal>
        </Dropdown.Root>
      </div>
    );
  };
  return (
    <section className={`nav-section collections-section${folded ? " space-collapsed" : ""}`} aria-label={t("Sammlungen", "Collections")}>
      <div className="nav-section-title">
        <button type="button" className="space-toggle" aria-expanded={!folded} aria-controls="collections-list" onClick={() => fold(!folded)}>
          <CaretRight size={10} className="space-caret" aria-hidden="true" />
          <span className="space-name">{t("Sammlungen", "Collections")}</span>
        </button>
        <span className="nav-section-tools">
          <button type="button" className="icon-button" aria-label={t("Neue Sammlung", "New collection")} title={t("Neue Sammlung", "New collection")} onClick={onNew}>
            <Plus size={14} />
          </button>
          {headingTools}
        </span>
      </div>
      <Collapse open={!folded} className="space-tree">
        {!folded ? (
          <div id="collections-list">
            {ownShown.map((c) => item(c, own))}
            {othersShown.length > 0 && (
              <>
                <div className="collection-nav-heading text-muted-foreground [font-size:var(--text-sm)] [font-weight:600] overflow-hidden whitespace-nowrap text-ellipsis">{t("Geteilt", "Shared")}</div>
                {othersShown.map((c) => item(c, others))}
              </>
            )}
            {collections.length > cut && (
              <button type="button" className="favorite-nav flex justify-start sidebar-more-rows" onClick={() => setUnlimited(true)}>
                <span>{t(`${collections.length - cut} weitere`, `${collections.length - cut} more`)}</span>
              </button>
            )}
          </div>
        ) : null}
      </Collapse>
    </section>
  );
}

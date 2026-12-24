"use client";
// The page browser (#browse): every page the person reads, a level at a time
// from the navigation API instead of the bootstrap's whole list, so a
// workspace with tens of thousands of pages stays usable. Tabs: all pages
// (by space, one space with #browse/all/<space>), recently visited pages,
// favourites; columns: name, created by, last changed. The sidebar's
// sections link here with "View all" (modules/app-shell/ui/sidebar/sidebar-section-preview.tsx).
// The library (#library, modules/documents/ui/library-view.tsx) is another screen.
import { useMemo, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { Books } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { isOneOf } from "@/modules/shared/is-one-of";
import { BROWSE_TABS, browseHash, parseBrowseHash, type BrowsePlace, type BrowseTab } from "@/modules/ui/browse-location";
import type { MemberProfile, Space } from "@/modules/shared/types";
import { cn } from "@/modules/ui/cn";
import { isStaleCursor, loadMore, useNavigationSection, type NavigationSort } from "../shell-data/use-navigation";
import { BrowseTreeProvider, CREATOR_CELL, ItemRow, LoadMoreRow, NAME_CELL, SpaceRow, UPDATED_CELL, type BrowseTree } from "./browse-tree";

const SORTS = ["tree", "title", "updated"] as const;

const subscribeHash = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};
function useBrowsePlace(): BrowsePlace {
  const hash = useSyncExternalStore(subscribeHash, () => location.hash, () => "");
  return parseBrowseHash(hash) ?? { tab: "all", spaceId: null };
}

// The spaces the person sees, a sub-space after its parent, named with its path.
function spaceGroups(spaces: readonly Space[]) {
  const shown = spaces.filter((s) => !s.deleted_at);
  const ids = new Set(shown.map((s) => s.id));
  const groups: { space: Space; label: string }[] = [];
  const add = (parent: string | null, path: string) => {
    for (const space of shown)
      if ((space.parent_id && ids.has(space.parent_id) ? space.parent_id : null) === parent) {
        const label = path ? `${path} / ${space.name}` : space.name;
        groups.push({ space, label });
        add(space.id, label);
      }
  };
  add(null, "");
  return groups;
}

type Props = {
  workspaceId: string;
  spaces: readonly Space[];
  members: readonly Pick<MemberProfile, "id" | "name">[];
  clock: number | null;
};

export default function BrowseScreen({ workspaceId, spaces, members, clock }: Props) {
  const t = useT();
  const locale = useLocale();
  const place = useBrowsePlace();
  const [sort, setSort] = useState<NavigationSort>("tree");
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const names = useMemo(() => new Map(members.map((m) => [m.id, m.name])), [members]);
  const groups = useMemo(() => spaceGroups(spaces), [spaces]);
  const shownGroups = place.spaceId ? groups.filter((g) => g.space.id === place.spaceId) : groups;
  const tree: BrowseTree = {
    workspaceId,
    sort,
    clock,
    locale,
    memberName: (id) => names.get(id) || "–",
    isOpen: (key, fallback) => opened.get(key) ?? fallback,
    setOpen: (key, open) => setOpened((m) => new Map(m).set(key, open)),
    activeKey,
    setActiveKey,
  };
  const tabLabel = {
    all: t("Alle", "All"),
    recents: t("Zuletzt besucht", "Recent"),
    favorites: t("Favoriten", "Favourites"),
  } satisfies Record<BrowseTab, string>;
  const go = (next: Partial<BrowsePlace>) => {
    setActiveKey(null);
    location.hash = browseHash({ ...place, ...next });
  };
  const tabKeys = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = BROWSE_TABS.length - 1;
    const to = e.key === "ArrowRight" ? (index === last ? 0 : index + 1) : e.key === "ArrowLeft" ? (index === 0 ? last : index - 1) : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (to === null) return;
    e.preventDefault();
    go({ tab: BROWSE_TABS[to], spaceId: null });
    document.getElementById(`browse-tab-${BROWSE_TABS[to]}`)?.focus();
  };
  return (
    <div className="browse-screen mx-auto flex w-full max-w-240 flex-col gap-4 px-4 pt-6 pb-15">
      <h1 className="m-0 flex items-center gap-2.5 font-display text-[2rem] font-display-face">
        <Books aria-hidden /> {t("Alle Seiten", "All pages")}
      </h1>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-border">
        <div role="tablist" aria-label={t("Seiten", "Pages")} className="flex gap-1">
          {BROWSE_TABS.map((tab, index) => (
            <button
              key={tab}
              id={`browse-tab-${tab}`}
              type="button"
              role="tab"
              aria-selected={place.tab === tab}
              aria-controls="browse-panel"
              tabIndex={place.tab === tab ? 0 : -1}
              className={cn(
                "-mb-px rounded-none border-0 border-b-2 border-transparent bg-transparent px-2.5 py-2 text-md text-muted-foreground outline-none hover:text-foreground focus-visible:rounded-control focus-visible:outline-2 focus-visible:outline-ring",
                place.tab === tab && "border-foreground font-semibold text-foreground",
              )}
              onClick={() => go({ tab, spaceId: null })}
              onKeyDown={(e) => tabKeys(e, index)}
            >
              {tabLabel[tab]}
            </button>
          ))}
        </div>
        {place.tab === "all" && (
          <div className="flex flex-wrap items-center gap-2 pb-1.5">
            <Select
              aria-label={t("Bereich", "Space")}
              value={place.spaceId ?? ""}
              onChange={(e) => go({ tab: "all", spaceId: e.target.value || null })}
            >
              <option value="">{t("Alle Bereiche", "All spaces")}</option>
              {groups.map((g) => (
                <option key={g.space.id} value={g.space.id}>
                  {g.label}
                </option>
              ))}
            </Select>
            <Select
              aria-label={t("Sortieren", "Sort")}
              value={sort}
              onChange={(e) => {
                const { value } = e.target;
                if (!isOneOf(SORTS, value)) return;
                setActiveKey(null);
                setSort(value);
              }}
            >
              <option value="tree">{t("Wie in der Seitenleiste", "As in the sidebar")}</option>
              <option value="title">{t("Titel", "Title")}</option>
              <option value="updated">{t("Zuletzt geändert", "Last changed")}</option>
            </Select>
          </div>
        )}
      </div>
      <div id="browse-panel" role="tabpanel" aria-labelledby={`browse-tab-${place.tab}`}>
        <BrowseTreeProvider value={tree}>
          <div role="treegrid" aria-label={tabLabel[place.tab]} aria-readonly="true" className="flex flex-col">
            <div role="rowgroup">
              <div role="row" className="flex items-center border-b border-border text-sm font-medium text-muted-foreground">
                <div role="columnheader" className={cn(NAME_CELL, "ps-7")}>
                  {t("Seitenname", "Page name")}
                </div>
                <div role="columnheader" className={cn(CREATOR_CELL, "py-1")}>
                  {t("Erstellt von", "Created by")}
                </div>
                <div role="columnheader" className={cn(UPDATED_CELL, "py-1")}>
                  {t("Geändert", "Updated")}
                </div>
              </div>
            </div>
            <div role="rowgroup">
              {place.tab === "all" ? (
                shownGroups.length ? (
                  shownGroups.map((g, i) => <SpaceRow key={g.space.id} space={g.space} label={g.label} first={i === 0} />)
                ) : (
                  <Note>{place.spaceId ? t("Dieser Bereich ist nicht verfügbar.", "This space is not available.") : t("Noch keine Bereiche", "No spaces yet")}</Note>
                )
              ) : (
                <SectionRows key={place.tab} workspaceId={workspaceId} name={place.tab} />
              )}
            </div>
          </div>
        </BrowseTreeProvider>
      </div>
    </div>
  );
}

function Note({ children, alert }: { children: string; alert?: boolean }) {
  return (
    <div role="row" className="flex min-h-9 items-center border-b border-border text-md text-muted-foreground">
      <div role="gridcell" className={cn(NAME_CELL, "ps-7")}>
        <span role={alert ? "alert" : undefined}>{children}</span>
      </div>
    </div>
  );
}

// Recently visited pages or favourites, one level, a page at a time; each opens below itself.
function SectionRows({ workspaceId, name }: { workspaceId: string; name: "recents" | "favorites" }) {
  const t = useT();
  const query = useNavigationSection(workspaceId, name);
  if (query.isPending) return <Note>{t("Wird geladen …", "Loading …")}</Note>;
  if (!query.data) return <Note alert>{t("Die Liste konnte nicht geladen werden.", "The list could not be loaded.")}</Note>;
  const items = query.data.pages.flatMap((p) => p.items);
  if (!items.length) return <Note>{name === "recents" ? t("Noch keine besuchten Seiten", "No visited pages yet") : t("Noch keine Favoriten", "No favourites yet")}</Note>;
  return (
    <>
      {items.map((item, i) => (
        <ItemRow key={item.key} item={item} level={1} posinset={i + 1} setsize={query.hasNextPage ? -1 : items.length} first={i === 0} />
      ))}
      {query.isError && !query.isFetching && !isStaleCursor(query.error) && <Note alert>{t("Die Liste konnte nicht geladen werden.", "The list could not be loaded.")}</Note>}
      {query.hasNextPage && <LoadMoreRow parentKey={`section:${name}`} level={1} busy={query.isFetching} load={() => loadMore(query)} />}
    </>
  );
}

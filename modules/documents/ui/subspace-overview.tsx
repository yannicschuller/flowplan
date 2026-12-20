"use client";
// The overview page of a sub-space (#818): what opening its folder in the
// sidebar shows. "Wiki-Startseite" (the default): description, pinned
// pages, every other page of its own, its sub-spaces with a few pages
// each and – beside them – recently changed; "Karten" all pages and
// sub-spaces as cards with a filter (a page's cover on top, and what the
// sub-space chose to show: tags, a date, up to two properties – #858);
// "Liste" a sortable table. "Eigene Seite" opens the chosen page instead
// (modules/app-shell/ui/workspace-app.tsx openSubspace()). Loaded with the screen.
// Only what the person sees is given (the bootstrap's spaces and pages);
// property values come from GET /api/space-cards, for readable pages only.
import { z } from "zod";
import { documentFailed } from "./document-action";
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { useState, useMemo } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { ArrowRight, Check, FolderSimplePlus, GearSix, ListBullets, Lock, PushPin, PushPinSlash, Plus, SlidersHorizontal, SquaresFour, BookOpenText, SortAscending, SortDescending } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { PageIcon, api } from "@/modules/ui/ui/ui";
import { relativeTime } from "@/modules/ui/ui/format";
import { CoverFrame } from "@/modules/document-model/ui/cover-frame";
import { SubspaceIcon } from "@/modules/workspaces/ui/space-appearance";
import { TagSymbol } from "@/modules/document-model/ui/tag-symbol";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { imageFileId } from "@/modules/ui/page-appearance";
import { formatDateValue } from "@/modules/shared/date-values";
import { contextOf, isComputedProperty, isEmptyValue, propertyText, type PagePropertyDef, type PageTag, type WorkspaceTaxonomy } from "@/modules/document-model/page-properties";
import {
  cardDate,
  cardFieldsOf,
  childSpaces,
  hasOwnSpaceIcon,
  MAX_CARD_PROPERTIES,
  overviewOf,
  pinnedIds,
  sortOverviewPages,
  spaceAncestors,
  spaceDescendants,
  SUBSPACE_DEPTH,
  wikiLists,
  type CardFields,
  type ListSort,
  type Overview,
} from "@/modules/workspaces/subspace-tree";
import type { Page, Space } from "@/modules/shared/types";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";

type Props = {
  space: Space;
  spaces: Space[];
  // The readable pages, trash left out, with their shown titles.
  pages: Page[];
  // Tags of the visible pages and the property definitions (bootstrap).
  taxonomy?: WorkspaceTaxonomy;
  members?: { id: string; name: string }[];
  clock: number | null;
  canEdit: boolean;
  canManage: boolean;
  onOpenPage: (id: string) => void;
  onOpenSpace: (id: string) => void;
  onNewPage: () => void;
  onNewSubspace: () => void;
  onSettings: () => void;
  act: (command: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;
};

export default function SubspaceOverview({ space, spaces, pages, taxonomy, members, clock, canEdit, canManage, onOpenPage, onOpenSpace, onNewPage, onNewSubspace, onSettings, act }: Props) {
  const t = useT();
  const locale = useLocale();
  // Someone who may not change it still switches for themselves.
  const [own, setOwn] = useState<Overview | null>(null);
  const stored = overviewOf(space.overview);
  const view: Overview = own ?? (stored === "page" ? "wiki" : stored);
  const parent = spaceAncestors(spaces, space)[0];
  const top = pages.filter((p) => p.space_id === space.id && !p.parent_id && !p.parent_row_id && !p.journal_date);
  const children = childSpaces(spaces, space.id);
  const pinned = pinnedIds(space.pinned).flatMap((id) => pages.filter((p) => p.id === id));
  const countOf = (sid: string) => {
    const ids = new Set([sid, ...spaceDescendants(spaces, sid).map((s) => s.id)]);
    return pages.filter((p) => ids.has(p.space_id)).length;
  };
  const subPages = (pid: string) => pages.filter((p) => p.parent_id === pid).length;
  const ago = (value: string | null | undefined) => (value ? relativeTime(value, clock, locale) : "");
  const when = (p: Page) => ago(p.updated_at);
  const depth = spaceAncestors(spaces, space).length;
  const choose = (next: Overview) => {
    setOwn(next);
    if (canEdit && next !== stored) act({ action: "space.overview", spaceId: space.id, overview: next }).catch(documentFailed);
  };
  const pin = (id: string, on: boolean) => {
    const ids = pinnedIds(space.pinned).filter((x) => x !== id);
    act({ action: "space.overview", spaceId: space.id, pinned: on ? [...ids, id] : ids }).catch(documentFailed);
  };
  const pinnedSet = new Set(pinned.map((p) => p.id));
  const icon = (p: Page, size = 17) => <PageIcon name={shownPageIcon(p.icon, p.kind)} size={size} />;
  const title = (p: Page) => p.title || t("Ohne Titel", "Untitled");
  const kindName = (kind: string) =>
    ({ document: t("Dokument", "Document"), database: t("Datenbank", "Database"), whiteboard: t("Whiteboard", "Whiteboard"), journal: t("Journal", "Journal"), dashboard: t("Dashboard", "Dashboard"), notebook: t("Notizbuch", "Notebook"), workflow: t("Workflow", "Workflow"), file: t("Datei", "File") })[kind] ?? t("Seite", "Page");
  const pagesLabel = (n: number) => (n === 1 ? t("1 Seite", "1 page") : t(`${n} Seiten`, `${n} pages`));

  return (
    <div className="subspace-overview">
      <header className="subspace-head flex items-center gap-fixed-16 flex-wrap">
        <span className="subspace-head-icon display-grid place-items-center w-fixed-52 h-fixed-52 [background:var(--surface)] flex-none" data-own={hasOwnSpaceIcon(space) ? "" : undefined} aria-hidden>
          <SubspaceIcon space={space} size={28} />
        </span>
        <div className="subspace-head-text flex-1 min-w-[0]">
          <p className="subspace-eyebrow m-[0] text-muted-foreground [font-size:var(--text-xs)] [letter-spacing:0.08em] uppercase">{parent ? t(`Unterbereich in ${parent.name}`, `Sub-space in ${parent.name}`) : space.parent_id ? t("Unterbereich", "Sub-space") : t("Bereich", "Space")}</p>
          <h1>
            {space.name}
            {space.visibility === "private" && <Lock size={18} className="subspace-lock" aria-label={t("Eigene Rechte", "Own access")} />}
          </h1>
        </div>
        <div className="subspace-actions flex items-center gap-fixed-8 flex-wrap">
          <div className="subspace-views flex gap-fixed-4" role="group" aria-label={t("Ansicht", "View")}>
            {(
              [
                ["wiki", BookOpenText, t("Wiki-Startseite", "Wiki home")],
                ["cards", SquaresFour, t("Karten", "Cards")],
                ["list", ListBullets, t("Liste", "List")],
              ] as const
            ).map(([key, Icon, label]) => (
              <button key={key} type="button" className="button" aria-pressed={view === key} onClick={() => choose(key)}>
                <Icon aria-hidden /> {label}
              </button>
            ))}
          </div>
          {(canManage || canEdit) && (
            <button type="button" className="icon-button" title={t("Unterbereich bearbeiten …", "Edit sub-space …")} aria-label={t("Unterbereich bearbeiten …", "Edit sub-space …")} onClick={onSettings}>
              <GearSix size={18} />
            </button>
          )}
          {canEdit && (
            <button type="button" className="button primary" onClick={onNewPage}>
              <Plus aria-hidden /> {t("Neue Seite", "New page")}
            </button>
          )}
        </div>
      </header>
      {space.description && <p className="subspace-description max-w-fixed-720 m-[theme(--spacing-fixed-14)_0_0] text-secondary-text whitespace-pre-line">{space.description}</p>}

      {view === "wiki" && (
        <Wiki
          {...{ pinned, children, top, pages, canEdit, onOpenPage, onOpenSpace, icon, title, when, countOf, pagesLabel, pin }}
          pinnedSet={pinnedSet}
          space={space}
          spaces={spaces}
        />
      )}
      {view === "cards" && <Cards {...{ top, children, icon, title, when, ago, countOf, pagesLabel, subPages, kindName, onOpenPage, onOpenSpace, space, taxonomy, members, canEdit, act }} />}
      {view === "list" && <List {...{ top, children, icon, title, when, countOf, pagesLabel, subPages, kindName, onOpenPage, onOpenSpace, canEdit, pin }} pinnedSet={pinnedSet} />}

      {!top.length && !children.length && <p className="muted subspace-empty">{t("Noch keine Seiten", "No pages yet")}</p>}
      {canEdit && depth < SUBSPACE_DEPTH && (
        <button type="button" className="add-space subspace-add" onClick={onNewSubspace}>
          <FolderSimplePlus size={15} aria-hidden />
          {t("Unterbereich hinzufügen", "Add sub-space")}
        </button>
      )}
    </div>
  );
}

type Shared = {
  icon: (p: Page, size?: number) => React.ReactNode;
  title: (p: Page) => string;
  when: (p: Page) => string;
  countOf: (sid: string) => number;
  pagesLabel: (n: number) => string;
  onOpenPage: (id: string) => void;
  onOpenSpace: (id: string) => void;
};

function Wiki({ pinned, children, top, pages, space, spaces, canEdit, pinnedSet, pin, onOpenPage, onOpenSpace, icon, title, when, countOf, pagesLabel }: Shared & { pinned: Page[]; children: Space[]; top: Page[]; pages: Page[]; space: Space; spaces: Space[]; canEdit: boolean; pinnedSet: Set<string>; pin: (id: string, on: boolean) => void }) {
  const t = useT();
  // Every page of its own is listed (pinned ones above); recently changed
  // – in this sub-space and below – is a view beside them (#858).
  const inside = new Set([space.id, ...spaceDescendants(spaces, space.id).map((s) => s.id)]);
  const { pages: listed, recent } = wikiLists(
    top,
    pages.filter((p) => inside.has(p.space_id)),
    pinned.map((p) => p.id),
  );
  return (
    <>
      {pinned.length > 0 && (
        <section className="subspace-section" aria-labelledby={`pinned-${space.id}`}>
          <h2 id={`pinned-${space.id}`}>
            <PushPin size={16} aria-hidden /> {t("Angeheftet", "Pinned")}
          </h2>
          <ul className="subspace-pinned display-grid grid-cols-[repeat(auto-fill,_minmax(theme(--spacing-fixed-220),_1fr))] gap-fixed-10 m-[0] p-[0] [list-style:none]">
            {pinned.map((p) => (
              <li key={p.id}>
                <button type="button" className="subspace-pinned-card flex items-center justify-start gap-fixed-8 flex-1 min-w-[0] p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-14)] text-left" data-open-page={p.id} onClick={() => onOpenPage(p.id)}>
                  {icon(p)}
                  <span>{title(p)}</span>
                </button>
                {canEdit && (
                  <button type="button" className="icon-button" title={t("Nicht mehr anheften", "Unpin")} aria-label={t(`${title(p)} nicht mehr anheften`, `Unpin ${title(p)}`)} onClick={() => pin(p.id, false)}>
                    <PushPinSlash size={14} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="subspace-wiki display-grid gap-fixed-24 mt-fixed-26">
        <div className="subspace-wiki-main flex flex-col gap-fixed-14 min-w-[0]">
          {listed.length > 0 && (
            <section className="subspace-section subspace-pages" aria-labelledby={`pages-${space.id}`}>
              <h2 id={`pages-${space.id}`}>{pinned.length ? t("Weitere Seiten", "More pages") : t("Seiten", "Pages")}</h2>
              <ul className="subspace-page-list display-grid grid-cols-[repeat(auto-fill,_minmax(theme(--spacing-fixed-200),_1fr))] gap-[0_theme(--spacing-fixed-16)] m-[0] p-[0] [list-style:none]">
                {listed.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="subspace-link inline-flex items-center gap-fixed-8 min-w-[0] p-[theme(--spacing-fixed-5)_0] text-left" data-open-page={p.id} onClick={() => onOpenPage(p.id)}>
                      {icon(p, 16)} <span>{title(p)}</span>
                    </button>
                    {canEdit && !pinnedSet.has(p.id) && (
                      <button type="button" className="icon-button subspace-pin align-middle" title={t("Anheften", "Pin")} aria-label={t(`${title(p)} anheften`, `Pin ${title(p)}`)} onClick={() => pin(p.id, true)}>
                        <PushPin size={12} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {children.length > 0 && (
            <section className="subspace-section" aria-labelledby={`subspaces-${space.id}`}>
              <h2 id={`subspaces-${space.id}`}>{t("Unterbereiche", "Sub-spaces")}</h2>
              <div className="subspace-children flex flex-col gap-fixed-14">
                {children.map((child) => {
                  const list = pages.filter((p) => p.space_id === child.id && !p.parent_id && !p.parent_row_id).slice(0, 4);
                  return (
                    <section key={child.id} className="subspace-card p-[theme(--spacing-fixed-14)_theme(--spacing-fixed-16)] [background:var(--surface)]" aria-label={child.name}>
                      <a
                        className="subspace-card-head flex items-center gap-fixed-8 [font-weight:600] [text-decoration:none]"
                        href={`#space/${child.id}`}
                        onClick={(e) => {
                          e.preventDefault();
                          onOpenSpace(child.id);
                        }}
                      >
                        <SubspaceIcon space={child} />
                        <span className="subspace-card-name min-w-[0] wrap-anywhere">{child.name}</span>
                        {child.visibility === "private" && <Lock size={13} aria-label={t("Eigene Rechte", "Own access")} />}
                        <span className="subspace-card-count inline-flex items-center gap-fixed-4 ml-auto text-muted-foreground [font-size:var(--text-sm)] [font-weight:400] whitespace-nowrap">
                          {pagesLabel(countOf(child.id))} <ArrowRight size={13} aria-hidden />
                        </span>
                      </a>
                      <ul>
                        {list.map((p) => (
                          <li key={p.id}>
                            <button type="button" className="subspace-link inline-flex items-center gap-fixed-8 min-w-[0] p-[theme(--spacing-fixed-5)_0] text-left" data-open-page={p.id} onClick={() => onOpenPage(p.id)}>
                              {icon(p, 16)} {title(p)}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </div>
            </section>
          )}
        </div>
        <aside className="subspace-wiki-side">
          {recent.length > 0 && (
            <section className="subspace-section">
              <h2>{t("Zuletzt geändert", "Recently changed")}</h2>
              <ul className="subspace-recent">
                {recent.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="subspace-link inline-flex items-center gap-fixed-8 min-w-[0] p-[theme(--spacing-fixed-5)_0] text-left" data-open-page={p.id} onClick={() => onOpenPage(p.id)}>
                      {icon(p, 16)} <span>{title(p)}</span>
                    </button>
                    <span className="muted">{when(p)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}

type Filter = "all" | "documents" | "folders" | "databases";
type Values = Record<string, Record<string, JsonValue | undefined>>;
function Cards({
  top,
  children,
  icon,
  title,
  when,
  ago,
  countOf,
  pagesLabel,
  subPages,
  kindName,
  onOpenPage,
  onOpenSpace,
  space,
  taxonomy,
  members,
  canEdit,
  act,
}: Shared & {
  top: Page[];
  children: Space[];
  subPages: (id: string) => number;
  kindName: (kind: string) => string;
  ago: (value: string | null | undefined) => string;
  space: Space;
  taxonomy?: WorkspaceTaxonomy;
  members?: { id: string; name: string }[];
  canEdit: boolean;
  act: (command: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;
}) {
  const t = useT();
  const [filter, setFilter] = useState<Filter>("all");
  // What the cards show (#858): the sub-space's choice, at once while it saves.
  const [chosen, setChosen] = useState<CardFields | null>(null);
  const fields = chosen ?? cardFieldsOf(space.card_fields);
  const defs = useMemo(() => contextOf(taxonomy?.properties ?? [], space.id).filter((d) => !isComputedProperty(d.type)), [taxonomy, space.id]);
  const shownDefs = fields.properties.flatMap((id) => defs.filter((d) => d.id === id));
  const tagsById = useMemo(() => new Map((taxonomy?.tags ?? []).map((tag) => [tag.id, tag])), [taxonomy]);
  // Asked again when the choice or a page changes.
  const pagesKey = top.map((p) => `${p.id}:${p.updated_at}`).join(",");
  const wanted = shownDefs.map((d) => d.id).join(",");
  const { data } = usePanelQuery(
    ["space-cards", space.id, wanted, pagesKey],
    (signal) => api<{ values: Values }>(`/api/space-cards?${new URLSearchParams({ space: space.id, properties: wanted })}`, undefined, {}, signal),
    !!wanted,
  );
  const values = data?.values ?? {};
  const save = (next: CardFields) => {
    setChosen(next);
    act({ action: "space.overview", spaceId: space.id, cards: next }).then((result) => {
      if (!result) setChosen((value) => value === next ? null : value);
    }).catch((error) => {
      setChosen((value) => value === next ? null : value);
      documentFailed(error);
    });
  };
  const people = (id: string) => members?.find((m) => m.id === id)?.name;
  const shownPages = top.filter((p) => filter === "all" || (filter === "documents" && p.kind === "document") || (filter === "databases" && p.kind === "database"));
  const shownFolders = filter === "all" || filter === "folders" ? children : [];
  const valueOf = <T,>(def: PagePropertyDef, value: T) =>
    def.type === "date" ? formatDateValue(value) : def.type === "checkbox" ? def.name : propertyText(def, value, people);
  return (
    <>
      <div className="subspace-cards-bar flex items-center justify-between gap-fixed-10 flex-wrap mt-fixed-22">
        <div className="subspace-filter" role="group" aria-label={t("Filter", "Filter||noun")}>
          {(
            [
              ["all", t("Alle", "All")],
              ["documents", t("Dokumente", "Documents")],
              ["folders", t("Ordner", "Folders")],
              ["databases", t("Datenbanken", "Databases")],
            ] as const
          ).map(([key, label]) => (
            <button key={key} type="button" className="chip" aria-pressed={filter === key} onClick={() => setFilter(key)}>
              {label}
            </button>
          ))}
        </div>
        {canEdit && <CardFieldsMenu fields={fields} defs={defs} onChange={save} />}
      </div>
      <ul className="subspace-cards display-grid grid-cols-[repeat(auto-fill,_minmax(theme(--spacing-fixed-230),_1fr))] gap-fixed-14 m-[theme(--spacing-fixed-16)_0_0] p-[0] [list-style:none]">
        {shownPages.map((p) => {
          const tags = fields.tags ? (taxonomy?.links[p.id] ?? []).flatMap((id) => (tagsById.has(id) ? [tagsById.get(id)!] : [])) : [];
          const date = cardDate(p, fields);
          const props = shownDefs.flatMap((def) => {
            const value = values[p.id]?.[def.id];
            return isEmptyValue(value) ? [] : [{ def, text: valueOf(def, value) }];
          });
          const description = props.find((x) => x.def.type === "text");
          const others = props.filter((x) => x !== description);
          const cover = p.cover && (p.cover.startsWith("#") || imageFileId(p.cover)) ? p.cover : "";
          return (
            <li key={p.id}>
              <button type="button" className="subspace-tile flex flex-col items-stretch justify-start gap-fixed-4 w-full h-full p-[0_0_theme(--spacing-fixed-14)] overflow-hidden text-left" data-cover={cover ? "" : undefined} data-open-page={p.id} onClick={() => onOpenPage(p.id)}>
                {cover ? (
                  <CoverFrame className="subspace-tile-cover" cover={cover} image={!cover.startsWith("#")} position={`50% ${p.cover_position ?? 50}%`} lazy>
                    <span className="subspace-tile-badge absolute left-fixed-12 bottom-fixed-8 display-grid place-items-center w-fixed-32 h-fixed-32 rounded-control [background:var(--surface)] [box-shadow:theme(--subspace-badge-shadow)] text-secondary-text">{icon(p, 20)}</span>
                  </CoverFrame>
                ) : (
                  <span className="subspace-tile-top flex items-center h-fixed-84 mb-fixed-8 p-[0_theme(--spacing-fixed-18)] [background:var(--hover)]" data-kind={p.kind}>
                    {icon(p, 28)}
                  </span>
                )}
                <span className="subspace-tile-name [font-weight:600] wrap-anywhere">{title(p)}</span>
                {description && (
                  <span className="subspace-tile-description [display:-webkit-box] [line-clamp:2] text-secondary-text [font-size:var(--text-sm)]" title={description.def.name}>
                    {description.text}
                  </span>
                )}
                {tags.length > 0 && <TileTags tags={tags} />}
                {others.map(({ def, text }) => (
                  <span key={def.id} className="subspace-tile-prop flex items-center gap-fixed-4 overflow-hidden text-secondary-text [font-size:var(--text-xs)] text-ellipsis whitespace-nowrap">
                    {def.type === "checkbox" ? (
                      <>
                        <Check size={12} aria-hidden /> {text}
                      </>
                    ) : (
                      <>
                        <span className="subspace-tile-prop-name text-muted-foreground">{def.name}</span> {text}
                      </>
                    )}
                  </span>
                ))}
                <span className="subspace-tile-detail text-secondary-text [font-size:var(--text-sm)]">
                  {kindName(p.kind)}
                  {subPages(p.id) > 0 && ` · ${subPages(p.id) === 1 ? t("1 Unterseite", "1 sub-page") : t(`${subPages(p.id)} Unterseiten`, `${subPages(p.id)} sub-pages`)}`}
                </span>
                {date && <span className="subspace-tile-when muted">{fields.date === "created" ? t(`Erstellt ${ago(date)}`, `Created ${ago(date)}`) : when(p)}</span>}
              </button>
            </li>
          );
        })}
        {shownFolders.map((s) => (
          <li key={s.id}>
            <button type="button" className="subspace-tile flex flex-col items-stretch justify-start gap-fixed-4 w-full h-full p-[0_0_theme(--spacing-fixed-14)] overflow-hidden text-left" onClick={() => onOpenSpace(s.id)}>
              <span className="subspace-tile-top flex items-center h-fixed-84 mb-fixed-8 p-[0_theme(--spacing-fixed-18)] [background:var(--hover)]" data-kind="folder">
                <SubspaceIcon space={s} size={28} />
              </span>
              <span className="subspace-tile-name [font-weight:600] wrap-anywhere">
                {s.name} {s.visibility === "private" && <Lock size={13} aria-label={t("Eigene Rechte", "Own access")} />}
              </span>
              <span className="subspace-tile-detail text-secondary-text [font-size:var(--text-sm)]">{pagesLabel(countOf(s.id))}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

// A few tags as chips, "+2" for the rest.
function TileTags({ tags }: { tags: PageTag[] }) {
  const t = useT();
  const shown = tags.slice(0, 3);
  const more = tags.length - shown.length;
  return (
    <span className="subspace-tile-tags flex flex-wrap items-center gap-fixed-4 m-[theme(--spacing-fixed-2)_0]">
      {shown.map((tag) => (
        <span key={tag.id} className={`page-tag page-tag-small page-tag-${tag.color}`}>
          <span className="page-tag-name">
            <TagSymbol icon={tag.icon} size={11} />
            {tag.name}
          </span>
        </span>
      ))}
      {more > 0 && (
        <span className="subspace-tile-more text-muted-foreground [font-size:var(--text-xs)]">
          <span aria-hidden>+{more}</span>
          <span className="sr-only">{more === 1 ? t("1 weiterer Tag", "1 more tag") : t(`${more} weitere Tags`, `${more} more tags`)}</span>
        </span>
      )}
    </span>
  );
}

// "Auf den Karten" (#858): what the cards of this sub-space show – for
// who may write in it; everyone sees the result.
function CardFieldsMenu({ fields, defs, onChange }: { fields: CardFields; defs: PagePropertyDef[]; onChange: (next: CardFields) => void }) {
  const t = useT();
  const full = fields.properties.length >= MAX_CARD_PROPERTIES;
  const label = t("Auf den Karten", "On the cards");
  return (
    <Dropdown.Root modal={false}>
      <Dropdown.Trigger asChild>
        <button type="button" className="button subspace-cards-fields">
          <SlidersHorizontal aria-hidden /> {label}
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent className="dropdown subspace-cards-menu" align="end" sideOffset={6} collisionPadding={safeCollisionPadding()} aria-label={label}>
          <Dropdown.CheckboxItem className="dropdown-item" checked={fields.tags} onSelect={(e) => {
              e.preventDefault();
              onChange({ ...fields, tags: !fields.tags });
            }}
          >
            <span className="subspace-cards-check inline-flex w-fixed-14 flex-none">{fields.tags && <Check size={14} aria-hidden />}</span>
            {t("Tags", "Tags")}
          </Dropdown.CheckboxItem>
          <Dropdown.Separator className="dropdown-separator" />
          <Dropdown.Label className="subspace-cards-menu-label">{t("Datum", "Date")}</Dropdown.Label>
          <Dropdown.RadioGroup value={fields.date} onValueChange={(date) => onChange({ ...fields, date: z.enum(["", "created", "updated"]).parse(date) })}>
            {(
              [
                ["updated", t("Zuletzt geändert", "Recently changed")],
                ["created", t("Erstellt", "Created")],
                ["", t("Kein Datum", "No date")],
              ] as const
            ).map(([value, text]) => (
              <Dropdown.RadioItem key={value || "none"} value={value} className="dropdown-item" onSelect={(e) => e.preventDefault()}>
                <span className="subspace-cards-check inline-flex w-fixed-14 flex-none">{fields.date === value && <Check size={14} aria-hidden />}</span>
                {text}
              </Dropdown.RadioItem>
            ))}
          </Dropdown.RadioGroup>
          <Dropdown.Separator className="dropdown-separator" />
          <Dropdown.Label className="subspace-cards-menu-label">{t("Eigenschaften (bis zu 2)", "Properties (up to 2)")}</Dropdown.Label>
          {defs.length === 0 && <p className="subspace-cards-menu-empty m-[theme(--spacing-fixed-2)_theme(--spacing-fixed-10)_theme(--spacing-fixed-6)] text-secondary-text [font-size:var(--text-sm)]">{t("Die Seiten haben noch keine Eigenschaften.", "The pages have no properties yet.")}</p>}
          {defs.map((def) => {
            const on = fields.properties.includes(def.id);
            return (
              <Dropdown.CheckboxItem
                key={def.id}
                className="dropdown-item"
                checked={on}
                disabled={!on && full}
                onSelect={(e) => {
                  e.preventDefault();
                  onChange({ ...fields, properties: on ? fields.properties.filter((x) => x !== def.id) : [...fields.properties, def.id] });
                }}
              >
                <span className="subspace-cards-check inline-flex w-fixed-14 flex-none">{on && <Check size={14} aria-hidden />}</span>
                {def.name}
              </Dropdown.CheckboxItem>
            );
          })}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

function List({ top, children, icon, title, when, countOf, pagesLabel, subPages, kindName, onOpenPage, onOpenSpace, canEdit, pinnedSet, pin }: Shared & { top: Page[]; children: Space[]; subPages: (id: string) => number; kindName: (kind: string) => string; canEdit: boolean; pinnedSet: Set<string>; pin: (id: string, on: boolean) => void }) {
  const t = useT();
  const [sort, setSort] = useState<{ by: ListSort; down: boolean }>({ by: "updated", down: true });
  const rows = sortOverviewPages(top, sort.by, sort.down);
  const head = (by: ListSort, label: string) => {
    const active = sort.by === by;
    return (
      <th scope="col" aria-sort={active ? (sort.down ? "descending" : "ascending") : "none"}>
        <button type="button" className="subspace-sort inline-flex items-center gap-fixed-4 p-[0] [letter-spacing:inherit] [text-transform:inherit]" onClick={() => setSort({ by, down: active ? !sort.down : by !== "title" })}>
          {label}
          {active && (sort.down ? <SortDescending size={13} aria-hidden /> : <SortAscending size={13} aria-hidden />)}
        </button>
      </th>
    );
  };
  return (
    <div className="subspace-table-wrap mt-fixed-22 overflow-x-auto">
      <table className="subspace-table w-full border-collapse">
        <thead>
          <tr>
            {head("title", t("Titel", "Title"))}
            <th scope="col">{t("Art", "Type")}</th>
            {head("updated", t("Geändert", "Changed"))}
            {head("created", t("Erstellt", "Created"))}
            <th scope="col">{t("Inhalt", "Contents")}</th>
            {canEdit && (
              <th scope="col">
                <span className="sr-only">{t("Anheften", "Pin")}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {children.map((s) => (
            <tr key={s.id}>
              <td>
                <button type="button" className="subspace-link inline-flex items-center gap-fixed-8 min-w-[0] p-[theme(--spacing-fixed-5)_0] text-left" onClick={() => onOpenSpace(s.id)}>
                  <SubspaceIcon space={s} size={16} /> {s.name}
                </button>
              </td>
              <td>{t("Unterbereich", "Sub-space")}</td>
              <td>—</td>
              <td>—</td>
              <td>{pagesLabel(countOf(s.id))}</td>
              {canEdit && <td />}
            </tr>
          ))}
          {rows.map((p) => (
            <tr key={p.id}>
              <td>
                <button type="button" className="subspace-link inline-flex items-center gap-fixed-8 min-w-[0] p-[theme(--spacing-fixed-5)_0] text-left" data-open-page={p.id} onClick={() => onOpenPage(p.id)}>
                  {icon(p, 16)} {title(p)}
                </button>
              </td>
              <td>{kindName(p.kind)}</td>
              <td>{when(p)}</td>
              <td>{p.created_at ? when({ ...p, updated_at: p.created_at }) : "—"}</td>
              <td>{subPages(p.id) ? (subPages(p.id) === 1 ? t("1 Unterseite", "1 sub-page") : t(`${subPages(p.id)} Unterseiten`, `${subPages(p.id)} sub-pages`)) : ""}</td>
              {canEdit && (
                <td>
                  <button
                    type="button"
                    className="icon-button"
                    aria-pressed={pinnedSet.has(p.id)}
                    title={pinnedSet.has(p.id) ? t("Nicht mehr anheften", "Unpin") : t("Anheften", "Pin")}
                    aria-label={pinnedSet.has(p.id) ? t(`${title(p)} nicht mehr anheften`, `Unpin ${title(p)}`) : t(`${title(p)} anheften`, `Pin ${title(p)}`)}
                    onClick={() => pin(p.id, !pinnedSet.has(p.id))}
                  >
                    {pinnedSet.has(p.id) ? <PushPinSlash size={14} /> : <PushPin size={14} />}
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

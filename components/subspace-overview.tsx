"use client";
// The overview page of a sub-space (#818): what opening its folder in the
// sidebar shows. "Wiki-Startseite" (the default): description, pinned
// pages, its sub-spaces with a few pages each, recently changed and the
// further pages; "Karten" all pages and sub-spaces as cards with a filter;
// "Liste" a sortable table. "Eigene Seite" opens the chosen page instead
// (components/workspace-app.tsx openSubspace()). Loaded with the screen.
// Only what the person sees is given (the bootstrap's spaces and pages).
import { useMemo, useState } from "react";
import { ArrowRight, FolderSimple, FolderSimplePlus, GearSix, ListBullets, Lock, PushPin, PushPinSlash, Plus, SquaresFour, BookOpenText, SortAscending, SortDescending } from "@phosphor-icons/react";
import { useLocale, useT } from "./i18n";
import { PageIcon } from "./ui";
import { relativeTime } from "./home/format";
import { shownPageIcon } from "@/lib/page-link-icons";
import { childSpaces, overviewOf, pinnedIds, sortOverviewPages, spaceAncestors, spaceDescendants, SUBSPACE_DEPTH, type ListSort, type Overview } from "@/lib/subspace-tree";
import type { Page, Space } from "@/lib/types";

type Props = {
  space: Space;
  spaces: Space[];
  // The readable pages, trash left out, with their shown titles.
  pages: Page[];
  clock: number | null;
  canEdit: boolean;
  canManage: boolean;
  onOpenPage: (id: string) => void;
  onOpenSpace: (id: string) => void;
  onNewPage: () => void;
  onNewSubspace: () => void;
  onSettings: () => void;
  act: (command: Record<string, unknown>) => Promise<unknown>;
};

export default function SubspaceOverview({ space, spaces, pages, clock, canEdit, canManage, onOpenPage, onOpenSpace, onNewPage, onNewSubspace, onSettings, act }: Props) {
  const t = useT();
  const locale = useLocale();
  // Someone who may not change it still switches for themselves.
  const [own, setOwn] = useState<Overview | null>(null);
  const stored = overviewOf(space.overview);
  const view: Overview = own ?? (stored === "page" ? "wiki" : stored);
  const parent = spaceAncestors(spaces, space)[0];
  const top = useMemo(() => pages.filter((p) => p.space_id === space.id && !p.parent_id && !p.parent_row_id && !p.journal_date), [pages, space.id]);
  const children = childSpaces(spaces, space.id);
  const pinned = pinnedIds(space.pinned).flatMap((id) => pages.filter((p) => p.id === id));
  const countOf = (sid: string) => {
    const ids = new Set([sid, ...spaceDescendants(spaces, sid).map((s) => s.id)]);
    return pages.filter((p) => ids.has(p.space_id)).length;
  };
  const subPages = (pid: string) => pages.filter((p) => p.parent_id === pid).length;
  const when = (p: Page) => (p.updated_at ? relativeTime(p.updated_at, clock, locale) : "");
  const depth = spaceAncestors(spaces, space).length;
  const choose = (next: Overview) => {
    setOwn(next);
    if (canEdit && next !== stored) void act({ action: "space.overview", spaceId: space.id, overview: next }).catch(() => {});
  };
  const pin = (id: string, on: boolean) => {
    const ids = pinnedIds(space.pinned).filter((x) => x !== id);
    void act({ action: "space.overview", spaceId: space.id, pinned: on ? [...ids, id] : ids }).catch(() => {});
  };
  const pinnedSet = new Set(pinned.map((p) => p.id));
  const icon = (p: Page, size = 17) => <PageIcon name={shownPageIcon(p.icon, p.kind)} size={size} />;
  const title = (p: Page) => p.title || t("Ohne Titel", "Untitled");
  const kindName = (kind: string) =>
    ({ document: t("Dokument", "Document"), database: t("Datenbank", "Database"), whiteboard: t("Whiteboard", "Whiteboard"), journal: t("Journal", "Journal"), dashboard: t("Dashboard", "Dashboard"), notebook: t("Notizbuch", "Notebook"), workflow: t("Workflow", "Workflow"), file: t("Datei", "File") })[kind] ?? t("Seite", "Page");
  const pagesLabel = (n: number) => (n === 1 ? t("1 Seite", "1 page") : t(`${n} Seiten`, `${n} pages`));

  return (
    <div className="subspace-overview">
      <header className="subspace-head">
        <span className="subspace-head-icon" aria-hidden>
          <FolderSimple size={28} />
        </span>
        <div className="subspace-head-text">
          <p className="subspace-eyebrow">{parent ? t(`Unterbereich in ${parent.name}`, `Sub-space in ${parent.name}`) : space.parent_id ? t("Unterbereich", "Sub-space") : t("Bereich", "Space")}</p>
          <h1>
            {space.name}
            {space.visibility === "private" && <Lock size={18} className="subspace-lock" aria-label={t("Eigene Rechte", "Own access")} />}
          </h1>
        </div>
        <div className="subspace-actions">
          <div className="subspace-views" role="group" aria-label={t("Ansicht", "View")}>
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
      {space.description && <p className="subspace-description">{space.description}</p>}

      {view === "wiki" && (
        <Wiki
          {...{ pinned, children, top, pages, canEdit, onOpenPage, onOpenSpace, icon, title, when, countOf, pagesLabel, pin }}
          pinnedSet={pinnedSet}
          space={space}
          spaces={spaces}
        />
      )}
      {view === "cards" && <Cards {...{ top, children, icon, title, when, countOf, pagesLabel, subPages, kindName, onOpenPage, onOpenSpace }} pages={pages} />}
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
  // Recently changed: in this sub-space and below.
  const inside = new Set([space.id, ...spaceDescendants(spaces, space.id).map((s) => s.id)]);
  const recent = sortOverviewPages(pages.filter((p) => inside.has(p.space_id) && !p.journal_date), "updated", true).slice(0, 5);
  const shown = new Set([...pinned, ...recent].map((p) => p.id));
  const further = top.filter((p) => !shown.has(p.id));
  return (
    <>
      {pinned.length > 0 && (
        <section className="subspace-section" aria-labelledby={`pinned-${space.id}`}>
          <h2 id={`pinned-${space.id}`}>
            <PushPin size={16} aria-hidden /> {t("Angeheftet", "Pinned")}
          </h2>
          <ul className="subspace-pinned">
            {pinned.map((p) => (
              <li key={p.id}>
                <button type="button" className="subspace-pinned-card" data-open-page={p.id} onClick={() => onOpenPage(p.id)}>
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
      <div className="subspace-wiki">
        <div className="subspace-wiki-main">
          {children.map((child) => {
            const list = pages.filter((p) => p.space_id === child.id && !p.parent_id && !p.parent_row_id).slice(0, 4);
            return (
              <section key={child.id} className="subspace-card">
                <a
                  className="subspace-card-head"
                  href={`#space/${child.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    onOpenSpace(child.id);
                  }}
                >
                  <FolderSimple size={17} aria-hidden />
                  <span className="subspace-card-name">{child.name}</span>
                  {child.visibility === "private" && <Lock size={13} aria-label={t("Eigene Rechte", "Own access")} />}
                  <span className="subspace-card-count">
                    {pagesLabel(countOf(child.id))} <ArrowRight size={13} aria-hidden />
                  </span>
                </a>
                <ul>
                  {list.map((p) => (
                    <li key={p.id}>
                      <button type="button" className="subspace-link" data-open-page={p.id} onClick={() => onOpenPage(p.id)}>
                        {icon(p, 16)} {title(p)}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          {!children.length &&
            top.slice(0, 8).map((p) => (
              <button key={p.id} type="button" className="subspace-link" data-open-page={p.id} onClick={() => onOpenPage(p.id)}>
                {icon(p, 16)} {title(p)}
              </button>
            ))}
        </div>
        <aside className="subspace-wiki-side">
          {recent.length > 0 && (
            <section className="subspace-section">
              <h2>{t("Zuletzt geändert", "Recently changed")}</h2>
              <ul className="subspace-recent">
                {recent.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="subspace-link" data-open-page={p.id} onClick={() => onOpenPage(p.id)}>
                      {icon(p, 16)} <span>{title(p)}</span>
                    </button>
                    <span className="muted">{when(p)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {further.length > 0 && (
            <section className="subspace-section">
              <h2>{t("Weitere Seiten", "More pages")}</h2>
              <p className="subspace-further">
                {further.map((p, i) => (
                  <span key={p.id}>
                    {i > 0 && " · "}
                    <button type="button" className="subspace-inline-link" data-open-page={p.id} onClick={() => onOpenPage(p.id)}>
                      {title(p)}
                    </button>
                    {canEdit && !pinnedSet.has(p.id) && (
                      <button type="button" className="icon-button subspace-pin" title={t("Anheften", "Pin")} aria-label={t(`${title(p)} anheften`, `Pin ${title(p)}`)} onClick={() => pin(p.id, true)}>
                        <PushPin size={12} />
                      </button>
                    )}
                  </span>
                ))}
              </p>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}

type Filter = "all" | "documents" | "folders" | "databases";
function Cards({ top, children, icon, title, when, countOf, pagesLabel, subPages, kindName, onOpenPage, onOpenSpace }: Shared & { top: Page[]; children: Space[]; pages: Page[]; subPages: (id: string) => number; kindName: (kind: string) => string }) {
  const t = useT();
  const [filter, setFilter] = useState<Filter>("all");
  const shownPages = top.filter((p) => filter === "all" || (filter === "documents" && p.kind === "document") || (filter === "databases" && p.kind === "database"));
  const shownFolders = filter === "all" || filter === "folders" ? children : [];
  return (
    <>
      <div className="subspace-filter" role="group" aria-label={t("Filter", "Filter")}>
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
      <ul className="subspace-cards">
        {shownPages.map((p) => (
          <li key={p.id}>
            <button type="button" className="subspace-tile" data-open-page={p.id} onClick={() => onOpenPage(p.id)}>
              <span className="subspace-tile-top" data-kind={p.kind}>
                {icon(p, 28)}
              </span>
              <span className="subspace-tile-name">{title(p)}</span>
              <span className="subspace-tile-detail">
                {kindName(p.kind)}
                {subPages(p.id) > 0 && ` · ${subPages(p.id) === 1 ? t("1 Unterseite", "1 sub-page") : t(`${subPages(p.id)} Unterseiten`, `${subPages(p.id)} sub-pages`)}`}
              </span>
              <span className="subspace-tile-when muted">{when(p)}</span>
            </button>
          </li>
        ))}
        {shownFolders.map((s) => (
          <li key={s.id}>
            <button type="button" className="subspace-tile" onClick={() => onOpenSpace(s.id)}>
              <span className="subspace-tile-top" data-kind="folder">
                <FolderSimple size={28} aria-hidden />
              </span>
              <span className="subspace-tile-name">
                {s.name} {s.visibility === "private" && <Lock size={13} aria-label={t("Eigene Rechte", "Own access")} />}
              </span>
              <span className="subspace-tile-detail">{pagesLabel(countOf(s.id))}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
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
        <button type="button" className="subspace-sort" onClick={() => setSort({ by, down: active ? !sort.down : by !== "title" })}>
          {label}
          {active && (sort.down ? <SortDescending size={13} aria-hidden /> : <SortAscending size={13} aria-hidden />)}
        </button>
      </th>
    );
  };
  return (
    <div className="subspace-table-wrap">
      <table className="subspace-table">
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
                <button type="button" className="subspace-link" onClick={() => onOpenSpace(s.id)}>
                  <FolderSimple size={16} aria-hidden /> {s.name}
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
                <button type="button" className="subspace-link" data-open-page={p.id} onClick={() => onOpenPage(p.id)}>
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

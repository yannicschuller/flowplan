"use client";
// The workspace's library (#329 follow-up, #library): every space shown as
// a library is a shelf – the person's own private ones and the shared ones
// side by side – each with its books as tiles, "Weiterlesen" for the books
// read last, and a search over all shelves with its hits grouped by level
// (GET /api/library/search). Shelves and books come from the pages the
// person may see (the bootstrap's, modules/document-model/library.ts); no permissions of its
// own: "Wer sieht dieses Regal?" leads to the space's access, a book's to
// its page sharing. Loaded when the library opens.
import { elementOf } from "@/modules/ui/dom-target";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useCallback, useId, useRef, useState, type KeyboardEvent, useMemo } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { BookOpen, Books, CaretRight, MagnifyingGlass } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { PageIcon } from "@/modules/ui/ui/ui";
import { SpaceIcon } from "@/modules/workspaces/ui/space-appearance";
import { relativeTime } from "@/modules/ui/ui/format";
import { BookCard, SearchFailed, Snippet, WhoCanSee } from "./library-view";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { pageLocationHash } from "@/modules/ui/page-location";
import { bookNavigation, libraryHash, libraryShelves, readingNow, type LibraryShelf } from "@/modules/document-model/library";
import type { Page, Space } from "@/modules/shared/types";

type T = ReturnType<typeof useT>;
type Hit = { id: string; rowId?: string; title: string; icon: string; kind: string; spaceId: string; level?: number; path: { id: string; title: string }[]; snippet?: string };
type Found = { query: string; shelves: Hit[]; books: Hit[]; chapters: Hit[]; pages: Hit[]; total: Record<"shelves" | "books" | "chapters" | "pages", number> };
type Reading = { spaceId: string; book: { id: string; title: string; icon: string; kind: string }; page: { id: string; title: string; icon: string; kind: string }; position: number; total: number; seenAt: number };

// Books shown per shelf on the start; the shelf itself lists them all.
const SHELF_BOOKS = 12;
const untitled = (t: T, title: string) => title || t("Ohne Titel", "Untitled");
const booksLabel = (t: T, n: number) => (n === 1 ? t("1 Buch", "1 book") : t(`${n} Bücher`, `${n} books`));
const pagesLabel = (t: T, n: number) => (n === 1 ? t("1 Seite", "1 page") : t(`${n} Seiten`, `${n} pages`));
const shelvesLabel = (t: T, n: number) => (n === 1 ? t("1 Regal", "1 shelf") : t(`${n} Regale`, `${n} shelves`));

export default function LibraryHome({
  spaces,
  pages,
  userId,
  workspaceId,
  visits,
  clock,
  manageable,
  workspaceOwner,
  onManageShelf,
}: {
  // The spaces the person sees, in the sidebar's order.
  spaces: Space[];
  // The workspace's live pages the person may see (titles decrypted).
  pages: Page[];
  userId: string;
  workspaceId: string;
  visits: { pageId: string; seenAt: number }[];
  clock: number | null;
  // Spaces whose access the person may change (space and workspace owners).
  manageable: ReadonlySet<string>;
  workspaceOwner: boolean;
  onManageShelf: (space: Space) => void;
}) {
  const t = useT();
  const { personal, shared } = libraryShelves(spaces, pages, userId);
  const shelfIds = useMemo(() => [...personal, ...shared].map((s) => s.space.id), [personal, shared]);
  const [query, setQuery] = useState("");
  const books = [...personal, ...shared].reduce((n, s) => n + s.books.length, 0);
  const total = [...personal, ...shared].reduce((n, s) => n + s.pages, 0);
  const shelves = personal.length + shared.length;
  return (
    <div className="utility-content library-view library-home">
      <div className="utility-title library-title">
        <span className="library-title-icon inline-flex text-[length:theme(--spacing-fixed-30)]" aria-hidden>
          <Books size={32} />
        </span>
        <h1>{t("Bibliothek", "Library")}</h1>
        <p>
          {shelvesLabel(t, shelves)}
          {" · "}
          {booksLabel(t, books)}
          {" · "}
          {pagesLabel(t, total)}
        </p>
      </div>
      <LibrarySearchBox workspaceId={workspaceId} query={query} onQuery={setQuery} />
      {query.trim() ? null : shelves ? (
        <>
          <ContinueReading key={JSON.stringify([userId, workspaceId])} pages={pages} shelfIds={shelfIds} visits={visits} workspaceId={workspaceId} clock={clock} />
          <div className={`library-groups display-grid gap-fixed-28${personal.length && shared.length ? " two" : ""}`}>
            {personal.length > 0 && (
              <ShelfGroup
                title={t("Meine Regale", "My shelves")}
                hint={t("Deine privaten Bereiche, die als Bibliothek angezeigt werden.", "Your private spaces shown as a library.")}
                shelves={personal}
                clock={clock}
                manageable={manageable}
                workspaceOwner={workspaceOwner}
                onManageShelf={onManageShelf}
              />
            )}
            {shared.length > 0 && (
              <ShelfGroup
                title={t("Geteilte Regale", "Shared shelves")}
                hint={t("Bereiche des Teams und mit dir geteilte.", "Team spaces and ones shared with you.")}
                shelves={shared}
                clock={clock}
                manageable={manageable}
                workspaceOwner={workspaceOwner}
                onManageShelf={onManageShelf}
              />
            )}
          </div>
        </>
      ) : (
        <div className="empty-state text-center items-center">
          <Books size={38} />
          <h3>{t("Noch keine Regale", "No shelves yet")}</h3>
          <p>
            {t(
              "Stelle einen Bereich unter „Bereich bearbeiten …“ auf „Als Bibliothek anzeigen“: Er wird hier ein Regal, seine Seiten oben im Bereich sind die Bücher.",
              "Switch a space to “Show as library” in “Edit space …”: it becomes a shelf here, the pages at the top of the space are its books.",
            )}
          </p>
        </div>
      )}
    </div>
  );
}

function ShelfGroup({
  title,
  hint,
  shelves,
  clock,
  manageable,
  workspaceOwner,
  onManageShelf,
}: {
  title: string;
  hint: string;
  shelves: LibraryShelf<Space, Page>[];
  clock: number | null;
  manageable: ReadonlySet<string>;
  workspaceOwner: boolean;
  onManageShelf: (space: Space) => void;
}) {
  const id = useId();
  return (
    <section className="library-group min-w-[0]" aria-labelledby={id}>
      <h2 id={id} className="library-group-title m-[0_0_theme(--spacing-fixed-4)] text-muted-foreground [font-size:var(--text-sm)] [font-weight:600] [letter-spacing:0.04em] uppercase">
        {title}
      </h2>
      <p className="library-group-hint m-[0_0_theme(--spacing-fixed-14)] text-muted-foreground [font-size:var(--text-md)]">{hint}</p>
      {shelves.map((shelf) => (
        <Shelf key={shelf.space.id} shelf={shelf} clock={clock} manage={manageable.has(shelf.space.id)} workspaceOwner={workspaceOwner} onManage={() => onManageShelf(shelf.space)} />
      ))}
    </section>
  );
}

function Shelf({ shelf, clock, manage, workspaceOwner, onManage }: { shelf: LibraryShelf<Space, Page>; clock: number | null; manage: boolean; workspaceOwner: boolean; onManage: () => void }) {
  const t = useT();
  const id = useId();
  const { space, books } = shelf;
  const shown = books.slice(0, SHELF_BOOKS);
  return (
    <section className="library-shelf min-w-[0] m-[0_0_theme(--spacing-fixed-22)] [background:var(--surface)]" aria-labelledby={id}>
      <div className="library-shelf-head flex flex-wrap items-center gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-12)] mb-fixed-12">
        <a className="library-shelf-name inline-flex items-center gap-fixed-8 min-w-[0] [text-decoration:none]" href={`#${libraryHash(space.id)}`}>
          <SpaceIcon icon={space.icon} color={space.icon_color} />
          <h3 id={id}>{space.name}</h3>
        </a>
        <span className="library-count flex-none text-muted-foreground [font-size:var(--text-sm-plus)] whitespace-nowrap">
          {booksLabel(t, books.length)} · {pagesLabel(t, shelf.pages)}
        </span>
        {manage && <WhoCanSee space={space} workspaceOwner={workspaceOwner} onManage={onManage} />}
      </div>
      {shown.length ? (
        <ul className="library-shelf-books display-grid overflow-x-auto overscroll-x-contain [scroll-snap-type:x_proximity] scroll-p-[0_theme(--spacing-fixed-14)] [list-style:none]" aria-label={t(`Bücher in ${space.name}`, `Books in ${space.name}`)}>
          {shown.map((b) => (
            <li key={b.page.id}>
              <BookCard book={b} spaceId={space.id} clock={clock} />
            </li>
          ))}
          {books.length > shown.length && (
            <li>
              <a className="library-book relative flex flex-col h-full overflow-hidden [text-decoration:none] library-more items-center justify-center gap-fixed-8 min-h-fixed-150 [font-weight:600]" href={`#${libraryHash(space.id)}`}>
                <Books size={22} aria-hidden />
                <span>{t(`Alle ${books.length} Bücher`, `All ${books.length} books`)}</span>
              </a>
            </li>
          )}
        </ul>
      ) : (
        <p className="library-group-hint m-[0_0_theme(--spacing-fixed-14)] text-muted-foreground [font-size:var(--text-md)]">{t("Noch keine Bücher in diesem Regal.", "No books on this shelf yet.")}</p>
      )}
    </section>
  );
}

// "Weiterlesen": per book the page visited last – at once from the
// bootstrap's recent visits, then from the server's longer list.
function ContinueReading({ pages, shelfIds, visits, workspaceId, clock }: { pages: Page[]; shelfIds: string[]; visits: { pageId: string; seenAt: number }[]; workspaceId: string; clock: number | null }) {
  const t = useT();
  const locale = useLocale();
  const id = useId();
  const local: Reading[] = readingNow(pages, shelfIds, visits).map((r) => ({ spaceId: r.spaceId, book: r.book, page: r.page, position: r.position, total: r.total, seenAt: r.seenAt }));
  const [remote, setRemote] = useState<Reading[] | null>(null);
  const loadReading = useCallback(async (signal: AbortSignal) => {
    const r = await fetch(`/api/library?${new URLSearchParams({ workspace: workspaceId })}`, { signal });
    const data: { continueReading?: (Omit<Reading, "seenAt"> & { visitedAt: string })[] } | null = r.ok ? await r.json() : null;
    return Array.isArray(data?.continueReading) ? data.continueReading.map((entry) => ({ ...entry, seenAt: Date.parse(entry.visitedAt) })) : null;
  }, [workspaceId]);
  useAbortableTask(loadReading, {
    onSuccess: (reading) => {
      if (reading) setRemote(reading);
    },
    onError: () => setRemote(null),
  });
  // Titles from the pages here (renamed since, decrypted); gone ones drop.
  const byId = useMemo(() => new Map(pages.map((p) => [p.id, p])), [pages]);
  const list = (remote ?? local).filter((r) => byId.has(r.page.id) && byId.has(r.book.id));
  if (!list.length) return null;
  return (
    <section className="library-reading m-[0_0_theme(--spacing-fixed-28)]" aria-labelledby={id}>
      <h2 id={id} className="library-group-title m-[0_0_theme(--spacing-fixed-4)] text-muted-foreground [font-size:var(--text-sm)] [font-weight:600] [letter-spacing:0.04em] uppercase">
        {t("Weiterlesen", "Continue reading")}
      </h2>
      <ul>
        {list.map((r) => {
          const book = byId.get(r.book.id)!,
            page = byId.get(r.page.id)!,
            place = bookNavigation(pages, r.spaceId, page.id);
          return (
            <li key={r.book.id}>
              <a href={pageLocationHash({ pageId: page.id })} data-prefetch-page={page.id}>
                <span className="library-reading-icon inline-flex flex-none items-center justify-center w-fixed-38 h-fixed-38 rounded-[theme(--spacing-fixed-9)] [background:var(--hover)] text-[length:theme(--spacing-fixed-20)]" aria-hidden>
                  <PageIcon name={shownPageIcon(book.icon, book.kind)} size={20} />
                </span>
                <span className="library-reading-text flex min-w-[0]">
                  <span className="library-reading-book overflow-hidden [font-weight:600] whitespace-nowrap text-ellipsis">{untitled(t, book.title)}</span>
                  <span className="library-reading-page overflow-hidden text-secondary-text [font-size:var(--text-md-plus)] whitespace-nowrap text-ellipsis">
                    {page.id === book.id ? t("Anfang", "Beginning") : untitled(t, page.title)}
                  </span>
                  <span className="library-reading-meta text-muted-foreground [font-size:var(--text-sm)]">
                    {/* The place as the book navigation counts it: the pages read in the editor. */}
                    {place?.position ? t(`Seite ${place.position} von ${place.total}`, `Page ${place.position} of ${place.total}`) : t("Beschreibung", "Description")}
                    {Number.isFinite(r.seenAt) && ` · ${relativeTime(new Date(r.seenAt).toISOString(), clock, locale)}`}
                  </span>
                </span>
                <BookOpen size={16} aria-hidden className="library-reading-go" />
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---- Search over all shelves ----

const GROUPS = ["shelves", "books", "chapters", "pages"] as const;
type Group = (typeof GROUPS)[number];
const groupTitle = (t: T, group: Group) =>
  group === "shelves" ? t("Regale", "Shelves") : group === "books" ? t("Bücher", "Books") : group === "chapters" ? t("Kapitel", "Chapters") : t("Seiten und Inhalte", "Pages and content");
// Where a hit leads: a shelf to its books, a book to its contents, a
// chapter to its overview (a document; path: shelf, book), a page to
// reading it (a record opens in its database).
const hitHref = (group: Group, hit: Hit) =>
  group === "shelves"
    ? `#${libraryHash(hit.id)}`
    : group === "books"
      ? `#${libraryHash(hit.spaceId, hit.id)}`
      : group === "chapters" && hit.kind === "document" && hit.path.length
        ? `#${libraryHash(hit.spaceId, hit.path[hit.path.length - 1].id, hit.id)}`
        : pageLocationHash({ pageId: hit.id, rowId: hit.rowId });
const NAV = "[data-library-nav]";

function LibrarySearchBox({ workspaceId, query, onQuery }: { workspaceId: string; query: string; onQuery: (query: string) => void }) {
  const t = useT();
  const results = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const resultsId = useId();
  // Arrow keys walk through the group headings and hits, Escape goes back
  // to the field (and a second Escape clears it).
  const move = (from: Element | null, step: 1 | -1 | "first" | "last") => {
    const items = [...(results.current?.querySelectorAll<HTMLElement>(NAV) ?? [])];
    if (!items.length) return;
    const at = from ? items.findIndex((item) => item === from) : -1;
    const next = step === "first" ? 0 : step === "last" ? items.length - 1 : at + step;
    if (next < 0) input.current?.focus();
    else items[Math.min(next, items.length - 1)]?.focus();
  };
  const onResultsKey = (e: KeyboardEvent) => {
    const target = elementOf(e.target)?.closest(NAV);
    if (!target) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      move(target, e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : e.key === "Home" ? "first" : "last");
    } else if (e.key === "Escape") {
      e.preventDefault();
      input.current?.focus();
    }
  };
  return (
    <>
      <div className="library-toolbar flex flex-wrap items-center gap-fixed-10 m-[0_0_theme(--spacing-fixed-22)]">
        <label className="library-search flex m-[0] [font-weight:400] items-center gap-fixed-8 min-w-[0] h-fixed-36 p-[0_theme(--spacing-fixed-10)]">
          <MagnifyingGlass size={15} aria-hidden />
          <span className="sr-only">{t("In allen Regalen suchen", "Search all shelves")}</span>
          <input
            ref={input}
            type="search"
            value={query}
            maxLength={200}
            aria-controls={query.trim() ? resultsId : undefined}
            aria-describedby={query.trim() ? undefined : `${resultsId}-hint`}
            placeholder={t("In allen Regalen suchen …", "Search all shelves …")}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                onQuery("");
              } else if (e.key === "ArrowDown" && query.trim()) {
                e.preventDefault();
                move(null, "first");
              }
            }}
          />
        </label>
        <span id={`${resultsId}-hint`} className="sr-only">
          {t("Mit den Pfeiltasten durch die Treffer.", "Use the arrow keys to move through the results.")}
        </span>
      </div>
      {query.trim() && (
        <div id={resultsId} ref={results} onKeyDown={onResultsKey}>
          <GroupedResults workspaceId={workspaceId} query={query.trim()} />
        </div>
      )}
    </>
  );
}

function GroupedResults({ workspaceId, query }: { workspaceId: string; query: string }) {
  const t = useT();
  const [found, setFound] = useState<Found | null>(null);
  const [closed, setClosed] = useState<ReadonlySet<Group>>(new Set());
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useSubscription(() => {
    const controller = new AbortController();
    setFound(null);
    setFailed(false);
    const timer = setTimeout(() => {
      fetch(`/api/library/search?${new URLSearchParams({ workspace: workspaceId, q: query, tz: Intl.DateTimeFormat().resolvedOptions().timeZone })}`, { signal: controller.signal })
        .then((r) => {
          if (!r.ok) throw new Error(String(r.status));
          return r.json();
        })
        .then((data: Found | null) => !controller.signal.aborted && setFound(data && Array.isArray(data.books) ? data : { query, shelves: [], books: [], chapters: [], pages: [], total: { shelves: 0, books: 0, chapters: 0, pages: 0 } }))
        .catch(() => {
          // An abort is a newer query (or leaving); anything else failed (#735).
          if (!controller.signal.aborted) setFailed(true);
        });
    }, attempt ? 0 : 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [workspaceId, query, attempt]);
  if (failed)
    return (
      <section className="library-results library-grouped" aria-label={t("Suchergebnisse", "Search results")}>
        <SearchFailed onRetry={() => setAttempt((n) => n + 1)} />
      </section>
    );
  const all = found ? GROUPS.reduce((n, g) => n + found.total[g], 0) : 0;
  return (
    <section className="library-results library-grouped" aria-label={t("Suchergebnisse", "Search results")} aria-busy={found === null}>
      <p className="sr-only" role="status">
        {found === null ? "" : all === 1 ? t("1 Treffer", "1 match") : t(`${all} Treffer`, `${all} matches`)}
      </p>
      {found === null ? (
        <p className="muted">{t("Wird gesucht …", "Searching …")}</p>
      ) : !all ? (
        <p className="muted">{t("Nichts gefunden.", "Nothing found.")}</p>
      ) : (
        GROUPS.filter((g) => found[g].length).map((group) => {
          const open = !closed.has(group);
          const listId = `library-group-${group}`;
          return (
            <div key={group} className="library-result-group">
              <h2 className="library-result-heading m-[0_0_theme(--spacing-fixed-4)] [font-size:var(--text-md)]">
                <button
                  type="button"
                  data-library-nav=""
                  aria-expanded={open}
                  aria-controls={listId}
                  onClick={() =>
                    setClosed((prev) => {
                      const next = new Set(prev);
                      if (open) next.add(group);
                      else next.delete(group);
                      return next;
                    })
                  }
                >
                  <CaretRight size={12} className={open ? "open" : undefined} aria-hidden />
                  <span>{groupTitle(t, group)}</span>
                  <span className="library-count flex-none text-muted-foreground [font-size:var(--text-sm-plus)] whitespace-nowrap">{found.total[group] > found[group].length ? `${found[group].length}+` : found[group].length}</span>
                </button>
              </h2>
              {open && (
                <ul id={listId}>
                  {found[group].map((hit) => (
                    <li key={`${hit.id}:${hit.rowId || ""}:${hit.kind}:${hit.snippet ? 1 : 0}`}>
                      <a href={hitHref(group, hit)} data-library-nav="" data-prefetch-page={group === "shelves" ? undefined : hit.id}>
                        {group === "shelves" ? (
                          <Books size={16} aria-hidden />
                        ) : (
                          <PageIcon name={shownPageIcon(hit.icon, hit.kind === "row" || hit.kind === "comment" || hit.kind === "file" ? "document" : hit.kind)} size={16} />
                        )}
                        <span className="library-result-title [font-weight:600] wrap-anywhere">{untitled(t, hit.title)}</span>
                        {hit.path.length > 0 && <span className="library-result-page text-muted-foreground [font-size:var(--text-sm-plus)]">{hit.path.map((p) => untitled(t, p.title)).join(" › ")}</span>}
                      </a>
                      {hit.snippet && (
                        <p className="library-result-snippet m-[theme(--spacing-fixed-4)_0_0_theme(--spacing-fixed-24)] text-secondary-text [font-size:var(--text-md)] wrap-anywhere">
                          <Snippet text={hit.snippet} />
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })
      )}
    </section>
  );
}

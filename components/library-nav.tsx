"use client";
// The library block of a page (#1980): a shelf or a book as navigation, with
// the library's own cards and table of contents (components/library-parts.tsx).
// What it lists comes from GET /api/page-list for whoever reads the page
// (lib/page-blocks-server.ts libraryNav); the page being read and the way to
// it are marked. Loaded only on pages with such a block.
import { useEffect, useMemo, useState } from "react";
import { useT } from "./i18n";
import { api } from "./ui";
import { Select } from "./select";
import { BookCard, Contents, chapterHref, untitled, type ShownChapter } from "./library-parts";
import { libraryHash, opensAsOverview } from "@/lib/library";
import { pageLocationHash } from "@/lib/page-location";
import { libraryNavAttribute, libraryNavConfig } from "@/lib/page-blocks";
import type { LibraryNav, LibraryNavBook, PageListResult } from "@/lib/page-blocks-server";

const bookHref = (spaceId: string, book: LibraryNavBook) => (opensAsOverview(book.page, 0) ? `#${libraryHash(spaceId, book.page.id)}` : pageLocationHash({ pageId: book.page.id }));

export default function LibraryNavView({ nav, config, clock, editable, onTitle }: { nav: LibraryNav; config: string; clock: number; editable: boolean; onTitle: (title: string) => void }) {
  const t = useT();
  const { found, path } = nav;
  const chosen = libraryNavConfig(config);
  const title = found ? untitled(t, found.title) : "";
  useEffect(() => onTitle(title), [title, onTitle]);
  if (!found)
    return (
      <p className="page-list-empty">
        {chosen.shelf || chosen.book || !editable ? t("Nicht verfügbar", "Not available") : t("Wähle in den Einstellungen ein Buch oder Regal.", "Choose a book or shelf in the settings.")}
      </p>
    );
  const { spaceId, of, books } = found;
  const shelf = of === "shelf";
  const empty = shelf ? !books.length : !books[0].chapters.length;
  if (empty) return <p className="page-list-empty">{shelf ? t("Noch keine Bücher", "No books yet") : t("Noch keine Kapitel", "No chapters yet")}</p>;
  if (chosen.view === "covers")
    return (
      <ul className="library-books library-nav-block" aria-label={title}>
        {shelf
          ? books.map((book) => (
              <li key={book.page.id}>
                <BookCard book={book} spaceId={spaceId} clock={clock} href={bookHref(spaceId, book)} current={path} />
              </li>
            ))
          : books[0].chapters.map((chapter) => (
              <li key={chapter.page.id}>
                <BookCard
                  book={{ page: chapter.page, pages: chapter.below, chapters: [], updatedAt: null }}
                  spaceId={spaceId}
                  clock={clock}
                  href={chapterHref(spaceId, books[0].page.id, chapter.page)}
                  current={path}
                />
              </li>
            ))}
      </ul>
    );
  // A shelf: its books with their chapters; a book: its chapters with their
  // pages. Reading a page of it, only its own chapter is open at first.
  const entries: ShownChapter[] = shelf ? books.map((book) => ({ page: book.page, below: book.pages, pages: book.chapters })) : books[0].chapters;
  const inside = entries.some((entry) => path.includes(entry.page.id));
  const closed = entries.filter((entry) => (inside ? !path.includes(entry.page.id) : shelf)).map((entry) => entry.page.id);
  return (
    <div className="library-nav-block" data-of={of}>
      <Contents
        key={`${of}:${shelf ? spaceId : books[0].page.id}:${path.at(-1) ?? ""}`}
        chapters={entries}
        hrefOf={(entry) => (shelf ? bookHref(spaceId, books.find((b) => b.page.id === entry.page.id)!) : chapterHref(spaceId, books[0].page.id, entry.page))}
        pageHref={shelf ? (entry, book) => chapterHref(spaceId, book.page.id, entry.page) : undefined}
        current={path}
        closed={closed}
        label={title}
      />
    </div>
  );
}

type Shelves = { id: string; name: string; books: { id: string; title: string }[] }[];

// Which book or shelf, and how it shows. The choices are the shelves and
// books the author may read (GET /api/library).
export function LibraryNavSettings({ pageId, config, onChange }: { pageId: string; config: string; onChange: (config: string) => void }) {
  const t = useT();
  const c = libraryNavConfig(config);
  const [shelves, setShelves] = useState<Shelves | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let gone = false;
    (async () => {
      const list = await api<PageListResult>(`/api/page-list?${new URLSearchParams({ page: pageId, kind: "library", config: "{}" })}`);
      const { personal, shared } = await api<{ personal: Shelves; shared: Shelves }>(`/api/library?${new URLSearchParams({ workspace: list.library?.workspaceId ?? "" })}`);
      if (!gone) setShelves([...personal, ...shared]);
    })().catch((e: Error) => !gone && setError(e.message));
    return () => {
      gone = true;
    };
  }, [pageId]);
  const value = c.book ? `book:${c.book}` : c.shelf ? `shelf:${c.shelf}` : "";
  const known = useMemo(() => new Set((shelves ?? []).flatMap((s) => [`shelf:${s.id}`, ...s.books.map((b) => `book:${b.id}`)])), [shelves]);
  if (error) return <p className="page-list-empty">{error}</p>;
  if (!shelves) return <div className="page-list-loading" aria-busy="true" />;
  const choose = (next: string) => {
    const [kind, id] = next.split(":");
    onChange(libraryNavAttribute({ view: c.view, ...(id ? { [kind]: id } : {}) }));
  };
  return (
    <div className="page-list-settings">
      <label>
        {t("Zeigt", "Shows")}
        <Select value={value} onChange={(e) => choose(e.target.value)}>
          <option value="">{t("Das Buch dieser Seite", "This page's book")}</option>
          {value && !known.has(value) && <option value={value}>{t("Nicht verfügbar", "Not available")}</option>}
          {shelves.map((shelf) => (
            <optgroup key={shelf.id} label={shelf.name}>
              <option value={`shelf:${shelf.id}`}>{t("Ganzes Regal", "Whole shelf")}</option>
              {shelf.books.map((book) => (
                <option key={book.id} value={`book:${book.id}`}>
                  {untitled(t, book.title)}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </label>
      <label>
        {t("Darstellung", "Display")}
        <Select value={c.view} onChange={(e) => onChange(libraryNavAttribute({ ...c, view: e.target.value }))}>
          <option value="list">{t("Inhaltsverzeichnis", "Table of contents")}</option>
          <option value="covers">{t("Karten mit Titelbild", "Cards with covers")}</option>
        </Select>
      </label>
    </div>
  );
}

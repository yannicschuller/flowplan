"use client";
// What the library shows a book and its contents with: the card with the
// cover and the table of contents that folds. Used by the library itself
// (components/library-view.tsx, library-home.tsx) and by the library block
// in a page (components/library-nav.tsx, #1980), which marks where the
// reader is (`current`).
import { useId, useState } from "react";
import { BookOpen, CaretRight, Plus } from "@phosphor-icons/react";
import { useLocale, useT } from "./i18n";
import { PageIcon } from "./ui";
import { EmptyState } from "./ui-kit";
import { CoverFrame } from "./cover-frame";
import { relativeTime } from "./home/format";
import { shownPageIcon } from "@/lib/page-link-icons";
import { imageFileId } from "@/lib/page-appearance";
import { pageLocationHash } from "@/lib/page-location";
import { libraryHash, opensAsOverview, type LibraryPage } from "@/lib/library";

type T = ReturnType<typeof useT>;
export type ShownPage = Pick<LibraryPage, "id" | "title" | "icon" | "kind" | "cover">;
export type ShownEntry = { page: ShownPage; below: number };
export type ShownChapter = ShownEntry & { pages: ShownEntry[] };
export type ShownBook = { page: ShownPage; pages: number; chapters: { length: number }; updatedAt: string | null };
// The page being read and the way down to it, as ids: [book, chapter, …, page].
export type CurrentPath = readonly string[];

export const untitled = (t: T, title: string) => title || t("Ohne Titel", "Untitled");
export const pagesLabel = (t: T, n: number) => (n === 1 ? t("1 Seite", "1 page") : t(`${n} Seiten`, `${n} pages`));
// Where a chapter of the contents leads: its overview, or the page itself
// when it is not a document (a database as a chapter).
export const chapterHref = (spaceId: string, bookId: string, page: ShownPage) =>
  opensAsOverview(page, 1) ? `#${libraryHash(spaceId, bookId, page.id)}` : pageLocationHash({ pageId: page.id });
// The page itself, or something on the way to it.
const currentOf = (id: string, path: CurrentPath | undefined) => (path?.at(-1) === id ? "page" : path?.includes(id) ? "true" : undefined);

// `href`: a chapter shown as a card leads to its own overview.
export function BookCard({ book, spaceId, clock, href, current }: { book: ShownBook; spaceId: string; clock: number | null; href?: string; current?: CurrentPath }) {
  const t = useT();
  const locale = useLocale();
  const cover = book.page.cover || "";
  return (
    <a className="library-book" href={href ?? `#${libraryHash(spaceId, book.page.id)}`} data-prefetch-page={book.page.id} aria-current={currentOf(book.page.id, current)}>
      {cover ? (
        <CoverFrame className="library-book-cover" cover={cover} image={!!imageFileId(cover)} />
      ) : (
        <span className="library-book-cover plain" aria-hidden />
      )}
      <span className="library-book-icon" aria-hidden>
        <PageIcon name={shownPageIcon(book.page.icon, book.page.kind)} size={26} />
      </span>
      <span className="library-book-title">{untitled(t, book.page.title)}</span>
      <span className="library-book-meta">
        <span>{pagesLabel(t, book.pages)}</span>
        {book.chapters.length > 0 && (
          <span>{book.chapters.length === 1 ? t("1 Kapitel", "1 chapter") : t(`${book.chapters.length} Kapitel`, `${book.chapters.length} chapters`)}</span>
        )}
        {book.updatedAt && <span>{t(`Bearbeitet ${relativeTime(book.updatedAt, clock, locale)}`, `Edited ${relativeTime(book.updatedAt, clock, locale)}`)}</span>}
      </span>
    </a>
  );
}

// The table of contents: chapters with their pages, each chapter folds.
// `closed`: those folded at first; `label`: what it is the contents of,
// where the place has its own title; `pageHref`: where an entry of the second level leads.
export function Contents({
  chapters,
  hrefOf,
  pageHref,
  onAdd,
  current,
  closed: closedAtFirst,
  label,
}: {
  chapters: ShownChapter[];
  hrefOf: (chapter: ShownChapter) => string;
  pageHref?: (entry: ShownEntry, chapter: ShownChapter) => string;
  onAdd?: (chapter: ShownChapter) => void;
  current?: CurrentPath;
  closed?: readonly string[];
  label?: string;
}) {
  const t = useT();
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set(closedAtFirst));
  const baseId = useId();
  if (!chapters.length)
    return (
      <EmptyState
        size="sm"
        icon={<BookOpen />}
        title={t("Noch keine Kapitel", "No chapters yet")}
        text={t("Kapitel ordnen die Seiten des Buchs – erstelle das erste.", "Chapters hold the book's pages – create the first one.")}
      />
    );
  return (
    <nav aria-label={label || t("Inhaltsverzeichnis", "Table of contents")}>
      {!label && <h2 className="library-contents-heading">{t("Inhalt", "Contents")}</h2>}
      <ol className="library-contents">
        {chapters.map((chapter, i) => {
          const open = !closed.has(chapter.page.id);
          const listId = `${baseId}-${i}`;
          return (
            <li key={chapter.page.id} className="library-chapter">
              <div className="library-chapter-row">
                {chapter.pages.length > 0 ? (
                  <button
                    type="button"
                    className="icon-button library-fold"
                    aria-expanded={open}
                    aria-controls={listId}
                    aria-label={open ? t(`${untitled(t, chapter.page.title)} zuklappen`, `Collapse ${untitled(t, chapter.page.title)}`) : t(`${untitled(t, chapter.page.title)} aufklappen`, `Expand ${untitled(t, chapter.page.title)}`)}
                    onClick={() =>
                      setClosed((prev) => {
                        const next = new Set(prev);
                        if (open) next.add(chapter.page.id);
                        else next.delete(chapter.page.id);
                        return next;
                      })
                    }
                  >
                    <CaretRight size={12} className={open ? "open" : undefined} aria-hidden />
                  </button>
                ) : (
                  <span className="library-fold" aria-hidden />
                )}
                <span className="library-chapter-number" aria-hidden>
                  {i + 1}
                </span>
                <a className="library-chapter-link" href={hrefOf(chapter)} data-prefetch-page={chapter.page.id} aria-current={currentOf(chapter.page.id, current)}>
                  <PageIcon name={shownPageIcon(chapter.page.icon, chapter.page.kind)} size={16} />
                  <span>{untitled(t, chapter.page.title)}</span>
                </a>
                <span className="library-count">{pagesLabel(t, chapter.below)}</span>
                {onAdd && (
                  <button
                    type="button"
                    className="icon-button library-add"
                    title={t(`Seite in ${untitled(t, chapter.page.title)} hinzufügen`, `Add page in ${untitled(t, chapter.page.title)}`)}
                    aria-label={t(`Seite in ${untitled(t, chapter.page.title)} hinzufügen`, `Add page in ${untitled(t, chapter.page.title)}`)}
                    onClick={() => onAdd(chapter)}
                  >
                    <Plus size={14} />
                  </button>
                )}
              </div>
              {chapter.pages.length > 0 && open && (
                <ul id={listId} className="library-pages">
                  {chapter.pages.map((entry) => (
                    <ContentsPage key={entry.page.id} entry={entry} href={pageHref?.(entry, chapter)} current={current} />
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function ContentsPage({ entry, href, current }: { entry: ShownEntry; href?: string; current?: CurrentPath }) {
  const t = useT();
  return (
    <li>
      <a href={href ?? pageLocationHash({ pageId: entry.page.id })} data-prefetch-page={entry.page.id} aria-current={currentOf(entry.page.id, current)}>
        <PageIcon name={shownPageIcon(entry.page.icon, entry.page.kind)} size={15} />
        <span>{untitled(t, entry.page.title)}</span>
      </a>
      {entry.below > 0 && <span className="library-count">+{entry.below}</span>}
    </li>
  );
}

"use client";
// A space as a library (#329, #library/<space>[/<book>[/<chapter>]]): the
// books – the space's top-level pages – as cards; a book's overview with
// its own text, its chapters (sub-pages) and their pages; a chapter's
// overview with its text and its pages. Books and chapters are directories
// ("books are like shelves"), the editor comes with the pages
// (modules/document-model/library.ts opensAsOverview). Everything comes from the pages the
// person may see (the bootstrap's); the search is the workspace's, limited
// to the space. Loaded when a library opens.
import { useSubscription } from "@/modules/ui/ui/effects";
import { useQuerySession } from "@/modules/ui/ui/query-boundary";
import { documentFailed } from "./document-action";
import { useCallback, useId, useState, useMemo } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { ArrowClockwise, ArrowLeft, BookOpen, Books, CaretRight, GearSix, MagnifyingGlass, PencilSimple, Plus, UsersThree, WarningCircle } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { PageIcon } from "@/modules/ui/ui/ui";
import { CoverFrame } from "@/modules/document-model/ui/cover-frame";
import { SpaceIcon } from "@/modules/workspaces/ui/space-appearance";
import { ReadOnlyDocument } from "./read-only-document";
import { LibraryCreateDialog, type LibraryCreate } from "./library-create-dialog";
import { relativeTime } from "@/modules/ui/ui/format";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { imageFileId } from "@/modules/ui/page-appearance";
import { pageLocationHash } from "@/modules/ui/page-location";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import {
  LIBRARY_HOME,
  continueReading,
  firstPage,
  libraryBooks,
  libraryHash,
  opensAsOverview,
  type LibraryBook,
  type LibraryChapter,
  type LibraryEntry,
} from "@/modules/document-model/library";
import type { Page, Space } from "@/modules/shared/types";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import { z } from "zod";

type Hit = { id: string; rowId?: string; title: string; pageTitle?: string; icon: string; kind: string; snippet: string };
type T = ReturnType<typeof useT>;

const goToHash = (hash: string) => {
  location.hash = hash;
};
const pageHref = (id: string) => pageLocationHash({ pageId: id });
// A book's or chapter's own text in the editor.
const editHref = (id: string) => pageLocationHash({ pageId: id, edit: true });
const untitled = (t: T, title: string) => title || t("Ohne Titel", "Untitled");
const pagesLabel = (t: T, n: number) => (n === 1 ? t("1 Seite", "1 page") : t(`${n} Seiten`, `${n} pages`));
// Where a chapter of the contents leads: its overview, or the page itself
// when it is not a document (a database as a chapter).
const chapterHref = (spaceId: string, bookId: string, chapter: LibraryChapter<Page>) =>
  opensAsOverview(chapter.page, 1) ? `#${libraryHash(spaceId, bookId, chapter.page.id)}` : pageHref(chapter.page.id);

export default function LibraryView({
  space,
  pages,
  bookId,
  chapterId = null,
  workspaceId,
  visits,
  clock,
  canEdit,
  onCreate,
  userId,
  manage = false,
  workspaceOwner = false,
  onManageShelf,
  onShareBook,
  onRename,
}: {
  space: Space;
  // The workspace's live pages the person may see (titles decrypted).
  pages: Page[];
  bookId: string | null;
  chapterId?: string | null;
  workspaceId: string;
  visits: { pageId: string; seenAt: number }[];
  clock: number | null;
  canEdit: boolean;
  // A book (parent null), a chapter (parent: the book) or a page (parent:
  // its chapter), a document with this name; its id, null when it failed.
  onCreate: (parentId: string | null, title: string) => Promise<string | null>;
  userId?: string;
  // May change who sees the shelf (space and workspace owners).
  manage?: boolean;
  workspaceOwner?: boolean;
  onManageShelf?: () => void;
  // "Wer sieht dieses Buch?": the book page's sharing.
  onShareBook?: (pageId: string) => void;
  // Renames a book or chapter (#421): its page's title.
  onRename?: (pageId: string, title: string) => Promise<CommandAnswer>;
}) {
  const t = useT();
  const books = useMemo(() => libraryBooks(pages, space.id), [pages, space.id]);
  const book = bookId ? books.find((b) => b.page.id === bookId) : undefined;
  const chapter = book && chapterId ? book.chapters.find((c) => c.page.id === chapterId) : undefined;
  const [search, setSearch] = useState({ bookId, chapterId, query: "" });
  const { query } = search;
  const setQuery = (query: string) => setSearch({ bookId, chapterId, query });
  const [create, setCreate] = useState<LibraryCreate | null>(null);
  // A new book or chapter shows the search no more.
  if (search.bookId !== bookId || search.chapterId !== chapterId) setSearch({ bookId, chapterId, query: "" });
  // Created: a book or chapter shows its overview, a page opens to write.
  const created = async (parentId: string | null, title: string) => {
    const kind = create?.kind;
    const id = await onCreate(parentId, title);
    if (!id) return null;
    setCreate(null);
    goToHash(
      kind === "book" ? libraryHash(space.id, id) : kind === "chapter" && book ? libraryHash(space.id, book.page.id, id) : pageLocationHash({ pageId: id }).slice(1),
    );
    return id;
  };
  const newPageIn = (c: LibraryChapter<Page>): LibraryCreate => ({ kind: "page", parentId: c.page.id, place: untitled(t, c.page.title) });
  // Chapters a page can go into from the book's overview: those that are directories.
  const chapterChoices = book ? book.chapters.filter((c) => opensAsOverview(c.page, 1)).map((c) => ({ id: c.page.id, title: c.page.title })) : [];
  const missing = (bookId && !book) || (chapterId && !chapter);
  return (
    <div className="utility-content library-view">
      {missing ? (
        <div className="empty-state text-center items-center">
          <Books size={38} />
          <h3>{chapterId && book ? t("Kapitel nicht gefunden", "Chapter not found") : t("Buch nicht gefunden", "Book not found")}</h3>
          <p>{t("Es wurde verschoben, gelöscht oder ist nicht mehr mit dir geteilt.", "It was moved, deleted or is no longer shared with you.")}</p>
          <a className="button" href={`#${book ? libraryHash(space.id, book.page.id) : libraryHash(space.id)}`}>
            {book ? t("Zum Buch", "To the book") : t("Zur Bibliothek", "To the library")}
          </a>
        </div>
      ) : (
        <>
          {book && chapter ? (
            <ChapterHeader book={book} chapter={chapter} space={space} pages={pages} onRename={canEdit ? onRename : undefined} />
          ) : book ? (
            <BookHeader
              book={book}
              space={space}
              pages={pages}
              visits={visits}
              clock={clock}
              onShare={onShareBook && (manage || (!!userId && book.page.created_by === userId)) ? () => onShareBook(book.page.id) : undefined}
              onRename={canEdit ? onRename : undefined}
            />
          ) : (
            <div className="utility-title library-title">
              <a className="text-button library-back" href={`#${LIBRARY_HOME}`}>
                <ArrowLeft size={14} aria-hidden /> {t("Alle Regale", "All shelves")}
              </a>
              <span className="library-title-icon inline-flex text-[length:theme(--spacing-fixed-30)]" aria-hidden>
                <SpaceIcon icon={space.icon} color={space.icon_color} />
              </span>
              <h1>{space.name}</h1>
              <p>
                {books.length === 1 ? t("1 Buch", "1 book") : t(`${books.length} Bücher`, `${books.length} books`)}
                {" · "}
                {pagesLabel(t, books.reduce((n, b) => n + b.pages, 0))}
              </p>
              {manage && onManageShelf && <WhoCanSee space={space} workspaceOwner={workspaceOwner} onManage={onManageShelf} />}
            </div>
          )}
          {book && (chapter ? opensAsOverview(chapter.page, 1) : opensAsOverview(book.page, 0)) && (
            <OwnText key={chapter?.page.id ?? book.page.id} page={chapter ? chapter.page : book.page} chapter={!!chapter} canEdit={canEdit} />
          )}
          <div className="library-toolbar flex flex-wrap items-center gap-fixed-10 m-[0_0_theme(--spacing-fixed-22)]">
            <LibrarySearch spaceName={space.name} query={query} onQuery={setQuery} />
            {canEdit && !book && (
              <button type="button" className="button primary compact" onClick={() => setCreate({ kind: "book" })}>
                <Plus size={15} aria-hidden /> {t("Neues Buch", "New book")}
              </button>
            )}
            {canEdit && book && !chapter && (
              <button
                type="button"
                className={`button compact${chapterChoices.length ? "" : " primary"}`}
                onClick={() => setCreate({ kind: "chapter", parentId: book.page.id, bookTitle: untitled(t, book.page.title) })}
              >
                <Plus size={15} aria-hidden /> {t("Neues Kapitel", "New chapter")}
              </button>
            )}
            {canEdit && book && !chapter && chapterChoices.length > 0 && (
              <button type="button" className="button primary compact" onClick={() => setCreate({ kind: "page", parentId: "", chapters: chapterChoices })}>
                <Plus size={15} aria-hidden /> {t("Neue Seite", "New page")}
              </button>
            )}
            {canEdit && chapter && opensAsOverview(chapter.page, 1) && (
              <button type="button" className="button primary compact" onClick={() => setCreate(newPageIn(chapter))}>
                <Plus size={15} aria-hidden /> {t("Neue Seite", "New page")}
              </button>
            )}
          </div>
          {query.trim() ? (
            <SearchResults workspaceId={workspaceId} spaceId={space.id} query={query} />
          ) : book && chapter ? (
            <ChapterPages chapter={chapter} />
          ) : book ? (
            <Contents book={book} spaceId={space.id} canEdit={canEdit} onAdd={(c) => setCreate(newPageIn(c))} />
          ) : books.length ? (
            <ul className="library-books display-grid m-[0] p-[0] [list-style:none]" aria-label={t("Bücher", "Books")}>
              {books.map((b) => (
                <li key={b.page.id}>
                  <BookCard book={b} spaceId={space.id} clock={clock} />
                </li>
              ))}
            </ul>
          ) : (
            <div className="empty-state text-center items-center">
              <Books size={38} />
              <h3>{t("Noch keine Bücher", "No books yet")}</h3>
              <p>
                {t(
                  "Jede Seite oben im Bereich ist ein Buch, ihre Unterseiten sind die Kapitel.",
                  "Every page at the top of the space is a book, its sub-pages are the chapters.",
                )}
              </p>
            </div>
          )}
        </>
      )}
      <LibraryCreateDialog create={create} shelf={space.name} onClose={() => setCreate(null)} onCreate={created} />
    </div>
  );
}

export function BookCard({ book, spaceId, clock }: { book: LibraryBook<Page>; spaceId: string; clock: number | null }) {
  const t = useT();
  const locale = useLocale();
  const cover = book.page.cover || "";
  return (
    <a className="library-book relative flex flex-col h-full overflow-hidden [text-decoration:none]" href={`#${libraryHash(spaceId, book.page.id)}`} data-prefetch-page={book.page.id}>
      {cover ? (
        <CoverFrame className="library-book-cover" cover={cover} image={!!imageFileId(cover)} />
      ) : (
        <span className="library-book-cover plain" aria-hidden />
      )}
      <span className="library-book-icon inline-flex items-center justify-center w-fixed-44 h-fixed-44 relative [background:var(--surface)] text-[length:theme(--spacing-fixed-24)]" aria-hidden>
        <PageIcon name={shownPageIcon(book.page.icon, book.page.kind)} size={26} />
      </span>
      <span className="library-book-title [font-weight:600] [line-height:1.35] wrap-anywhere">{untitled(t, book.page.title)}</span>
      <span className="library-book-meta flex flex-wrap gap-[theme(--spacing-fixed-2)_theme(--spacing-fixed-10)] pt-fixed-6 text-muted-foreground [font-size:var(--text-sm-plus)]">
        <span>{pagesLabel(t, book.pages)}</span>
        {book.chapters.length > 0 && (
          <span>{book.chapters.length === 1 ? t("1 Kapitel", "1 chapter") : t(`${book.chapters.length} Kapitel`, `${book.chapters.length} chapters`)}</span>
        )}
        {book.updatedAt && <span>{t(`Bearbeitet ${relativeTime(book.updatedAt, clock, locale)}`, `Edited ${relativeTime(book.updatedAt, clock, locale)}`)}</span>}
      </span>
    </a>
  );
}

function BookHeader({
  book,
  space,
  pages,
  visits,
  clock,
  onShare,
  onRename,
}: {
  book: LibraryBook<Page>;
  space: Space;
  pages: Page[];
  visits: { pageId: string; seenAt: number }[];
  clock: number | null;
  onShare?: () => void;
  onRename?: (pageId: string, title: string) => Promise<CommandAnswer>;
}) {
  const t = useT();
  const locale = useLocale();
  const resume = useMemo(() => continueReading(pages, space.id, book.page.id, visits), [pages, space.id, book.page.id, visits]);
  const start = useMemo(() => firstPage(pages, space.id, book.page.id), [pages, space.id, book.page.id]);
  const cover = book.page.cover || "";
  return (
    <div className="utility-title library-title library-book-header">
      <a className="text-button library-back" href={`#${libraryHash(space.id)}`}>
        <ArrowLeft size={14} aria-hidden /> {t(`Bibliothek ${space.name}`, `Library ${space.name}`)}
      </a>
      {cover && <CoverFrame className="library-overview-cover" cover={cover} image={!!imageFileId(cover)} />}
      <span className="library-title-icon inline-flex text-[length:theme(--spacing-fixed-30)]" aria-hidden>
        <PageIcon name={shownPageIcon(book.page.icon, book.page.kind)} size={34} />
      </span>
      <LibraryTitle key={book.page.id} page={book.page} onRename={onRename} label={t("Titel des Buchs", "Title of the book")} />
      <p>
        {pagesLabel(t, book.pages)}
        {book.chapters.length > 0 && ` · ${book.chapters.length === 1 ? t("1 Kapitel", "1 chapter") : t(`${book.chapters.length} Kapitel`, `${book.chapters.length} chapters`)}`}
        {book.updatedAt && ` · ${t(`Bearbeitet ${relativeTime(book.updatedAt, clock, locale)}`, `Edited ${relativeTime(book.updatedAt, clock, locale)}`)}`}
      </p>
      <div className="library-read flex flex-wrap gap-fixed-8 mt-fixed-14">
        {resume && start && resume.id !== start.id ? (
          <>
            <a className="button primary compact" href={pageHref(resume.id)}>
              <BookOpen size={15} aria-hidden /> {t(`Weiterlesen: ${untitled(t, resume.title)}`, `Continue reading: ${untitled(t, resume.title)}`)}
            </a>
            <a className="button compact" href={pageHref(start.id)}>
              {t("Von vorn beginnen", "Start from the beginning")}
            </a>
          </>
        ) : (
          start && (
            <a className="button primary compact" href={pageHref(start.id)}>
              <BookOpen size={15} aria-hidden /> {t("Lesen beginnen", "Start reading")}
            </a>
          )
        )}
        {onShare && (
          <button type="button" className="button compact" onClick={onShare}>
            <UsersThree size={15} aria-hidden /> {t("Wer sieht dieses Buch?", "Who can see this book?")}
          </button>
        )}
      </div>
    </div>
  );
}

function ChapterHeader({
  book,
  chapter,
  space,
  pages,
  onRename,
}: {
  book: LibraryBook<Page>;
  chapter: LibraryChapter<Page>;
  space: Space;
  pages: Page[];
  onRename?: (pageId: string, title: string) => Promise<CommandAnswer>;
}) {
  const t = useT();
  const start = useMemo(() => firstPage(pages, space.id, chapter.page.id), [pages, space.id, chapter.page.id]);
  const number = book.chapters.indexOf(chapter) + 1;
  return (
    <div className="utility-title library-title library-book-header">
      <a className="text-button library-back" href={`#${libraryHash(space.id, book.page.id)}`}>
        <ArrowLeft size={14} aria-hidden /> {untitled(t, book.page.title)}
      </a>
      <span className="library-title-icon inline-flex text-[length:theme(--spacing-fixed-30)]" aria-hidden>
        <PageIcon name={shownPageIcon(chapter.page.icon, chapter.page.kind)} size={34} />
      </span>
      <LibraryTitle key={chapter.page.id} page={chapter.page} onRename={onRename} label={t("Titel des Kapitels", "Title of the chapter")} />
      <p>
        {t(`Kapitel ${number}`, `Chapter ${number}`)}
        {" · "}
        {pagesLabel(t, chapter.below)}
      </p>
      {start && (
        <div className="library-read flex flex-wrap gap-fixed-8 mt-fixed-14">
          <a className="button primary compact" href={pageHref(start.id)}>
            <BookOpen size={15} aria-hidden /> {t("Lesen beginnen", "Start reading")}
          </a>
        </div>
      )}
    </div>
  );
}

// The title of a book or chapter, renamed in place (#421): the pencil (for
// those who may edit) turns it into a field; Enter or leaving it saves, Esc
// keeps the old title. An empty title is not saved.
function LibraryTitle({ page, onRename, label }: { page: Page; onRename?: (pageId: string, title: string) => Promise<CommandAnswer>; label: string }) {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const title = untitled(t, page.title);
  const save = async () => {
    const next = (draft ?? "").trim();
    if (saving) return;
    if (!onRename || !next || next === page.title) return setDraft(null);
    setSaving(true);
    try {
      const result = await onRename(page.id, next);
      if (result !== null && result !== false) setDraft(null);
    } catch (error) {
      documentFailed(error);
    }
    setSaving(false);
  };
  if (draft !== null)
    return (
      <h1 className="library-title-edit">
        <input
          className="library-title-input w-full [letter-spacing:inherit] p-[0_theme(--spacing-fixed-6)] -ml-fixed-7"
          aria-label={label}
          value={draft}
          maxLength={500}
          autoFocus
          onChange={(e) => setDraft(e.target.value)}
          readOnly={saving}
          onBlur={save}
          onKeyDown={(e) => {
            if (saving || e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              (e.target as HTMLInputElement).blur();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setDraft(null);
            }
          }}
        />
      </h1>
    );
  return (
    <div className="library-title-text flex items-center gap-fixed-6">
      <h1>{title}</h1>
      {onRename && (
        <button
          type="button"
          className="icon-button library-rename"
          disabled={saving}
          title={t("Umbenennen", "Rename")}
          aria-label={t(`${title} umbenennen`, `Rename ${title}`)}
          onClick={() => setDraft(page.title)}
        >
          <PencilSimple size={18} aria-hidden />
        </button>
      )}
    </div>
  );
}

// What makes a text worth showing: words, or a picture, table, diagram …
function hasContent(html: string) {
  if (!html.trim()) return false;
  const body = new DOMParser().parseFromString(html, "text/html").body;
  return !!body.textContent?.trim() || !!body.querySelector("img, table, figure, iframe, video, audio, [data-mermaid], [data-drawio], [data-flow-diagram], [data-math]");
}
// Texts fetched in this visit, by page: back on an overview the last one
// shows at once while the current one loads.
const texts = new Map<string, { html: string; encrypted: boolean }>();

// A book's or chapter's own text (written before, or a BookStack book's
// description) read-only above the contents, with "Beschreibung
// bearbeiten" opening it in the editor (#page=…&edit=1). Without text,
// "Beschreibung hinzufügen" for those who may write.
function OwnText({ page, chapter, canEdit }: { page: Page; chapter: boolean; canEdit: boolean }) {
  const t = useT();
  const key = JSON.stringify([useQuerySession()?.accountId, page.workspace_id, page.id]);
  const [text, setText] = useState(() => texts.get(key) ?? null);
  // The kept one at once, the current one (edited meanwhile?) after it.
  const [textFor, setTextFor] = useState(key);
  if (textFor !== key) {
    setTextFor(key);
    setText(texts.get(key) ?? null);
  }
  const loadText = useCallback(async (signal: AbortSignal) => {
    const r = await fetch(`/api/pages/${page.id}`, { signal });
    const data: { html?: string; encrypted?: unknown } | null = r.ok ? await r.json() : null;
    return { key, value: data ? { html: z.string().safeParse(data.html).data ?? "", encrypted: !!data.encrypted } : null };
  }, [key, page.id]);
  useAbortableTask(loadText, {
    onSuccess: ({ key: loadedKey, value }) => {
      if (!value) {
        texts.delete(loadedKey);
        setText(null);
        return;
      }
      texts.set(loadedKey, value);
      setText(value);
    },
    onError: () => setText(texts.get(key) ?? null),
  });
  if (!text) return null;
  const label = chapter ? t("Über dieses Kapitel", "About this chapter") : t("Über dieses Buch", "About this book");
  // Encrypted text is read in the editor (the keys are there).
  if (text.encrypted)
    return (
      <p className="library-intro-empty m-[calc(-1*theme(--spacing-fixed-8))_0_theme(--spacing-fixed-18)]">
        <a className="text-button" href={editHref(page.id)}>
          <PencilSimple size={14} aria-hidden /> {t("Beschreibung öffnen", "Open the description")}
        </a>
      </p>
    );
  if (!hasContent(text.html))
    return canEdit ? (
      <p className="library-intro-empty m-[calc(-1*theme(--spacing-fixed-8))_0_theme(--spacing-fixed-18)]">
        <a className="text-button" href={editHref(page.id)}>
          <PencilSimple size={14} aria-hidden /> {t("Beschreibung hinzufügen", "Add a description")}
        </a>
      </p>
    ) : null;
  return (
    <section className="library-intro m-[calc(-1*theme(--spacing-fixed-4))_0_theme(--spacing-fixed-22)] p-[theme(--spacing-fixed-14)_theme(--spacing-fixed-18)_theme(--spacing-fixed-12)] [background:var(--bg)]" aria-label={label}>
      <ReadOnlyDocument html={text.html} pageId={page.id} title={page.title} className="library-intro-text" />
      {canEdit && (
        <a className="text-button library-intro-edit" href={editHref(page.id)}>
          <PencilSimple size={14} aria-hidden /> {t("Beschreibung bearbeiten", "Edit description")}
        </a>
      )}
    </section>
  );
}

// The table of contents: chapters with their pages, each chapter folds.
function Contents({ book, spaceId, canEdit, onAdd }: { book: LibraryBook<Page>; spaceId: string; canEdit: boolean; onAdd: (chapter: LibraryChapter<Page>) => void }) {
  const t = useT();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const baseId = useId();
  if (!book.chapters.length)
    return (
      <div className="empty-state text-center items-center library-empty">
        <BookOpen size={34} />
        <h3>{t("Noch keine Kapitel", "No chapters yet")}</h3>
        <p>{t("Kapitel ordnen die Seiten des Buchs – lege das erste an.", "Chapters hold the book's pages – create the first one.")}</p>
      </div>
    );
  return (
    <nav aria-label={t("Inhaltsverzeichnis", "Table of contents")}>
      <h2 className="library-contents-heading m-[0_0_theme(--spacing-fixed-10)] text-muted-foreground [font-size:var(--text-sm)] [font-weight:600] [letter-spacing:0.04em] uppercase">{t("Inhalt", "Contents")}</h2>
      <ol className="library-contents m-[0] p-[0] [list-style:none] [background:var(--surface)]">
        {book.chapters.map((chapter, i) => {
          const open = !closed.has(chapter.page.id);
          const listId = `${baseId}-${i}`;
          return (
            <li key={chapter.page.id} className="library-chapter">
              <div className="library-chapter-row flex items-center gap-fixed-6 min-h-fixed-46 p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-10)_theme(--spacing-fixed-4)_theme(--spacing-fixed-6)]">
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
                <span className="library-chapter-number flex-none min-w-fixed-18 text-muted-foreground [font-size:var(--text-md)] [font-variant-numeric:tabular-nums] text-right" aria-hidden>
                  {i + 1}
                </span>
                <a className="library-chapter-link flex-1 p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-4)] [font-weight:600]" href={chapterHref(spaceId, book.page.id, chapter)} data-prefetch-page={chapter.page.id}>
                  <PageIcon name={shownPageIcon(chapter.page.icon, chapter.page.kind)} size={16} />
                  <span>{untitled(t, chapter.page.title)}</span>
                </a>
                <span className="library-count flex-none text-muted-foreground [font-size:var(--text-sm-plus)] whitespace-nowrap">{pagesLabel(t, chapter.below)}</span>
                {canEdit && (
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
                    <ContentsPage key={entry.page.id} entry={entry} />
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

// A chapter's pages, as in the book's contents.
function ChapterPages({ chapter }: { chapter: LibraryChapter<Page> }) {
  const t = useT();
  if (!chapter.pages.length)
    return (
      <div className="empty-state text-center items-center library-empty">
        <BookOpen size={34} />
        <h3>{t("Noch keine Seiten", "No pages yet")}</h3>
        <p>{t("Die Seiten des Kapitels erscheinen hier.", "The chapter's pages appear here.")}</p>
      </div>
    );
  return (
    <nav aria-label={t("Seiten des Kapitels", "Pages of the chapter")}>
      <h2 className="library-contents-heading m-[0_0_theme(--spacing-fixed-10)] text-muted-foreground [font-size:var(--text-sm)] [font-weight:600] [letter-spacing:0.04em] uppercase">{t("Seiten", "Pages")}</h2>
      <ul className="library-pages library-chapter-pages">
        {chapter.pages.map((entry) => (
          <ContentsPage key={entry.page.id} entry={entry} />
        ))}
      </ul>
    </nav>
  );
}

function ContentsPage({ entry }: { entry: LibraryEntry<Page> }) {
  const t = useT();
  return (
    <li>
      <a href={pageHref(entry.page.id)} data-prefetch-page={entry.page.id}>
        <PageIcon name={shownPageIcon(entry.page.icon, entry.page.kind)} size={15} />
        <span>{untitled(t, entry.page.title)}</span>
      </a>
      {entry.below > 0 && <span className="library-count flex-none text-muted-foreground [font-size:var(--text-sm-plus)] whitespace-nowrap">+{entry.below}</span>}
    </li>
  );
}

// The workspace's search (GET /api/search), only in this space.
function LibrarySearch({
  spaceName,
  query,
  onQuery,
}: {
  spaceName: string;
  query: string;
  onQuery: (query: string) => void;
}) {
  const t = useT();
  return (
    <label className="library-search flex m-[0] [font-weight:400] items-center gap-fixed-8 min-w-[0] h-fixed-36 p-[0_theme(--spacing-fixed-10)]">
      <MagnifyingGlass size={15} aria-hidden />
      <span className="sr-only">{t(`In ${spaceName} suchen`, `Search in ${spaceName}`)}</span>
      <input
        type="search"
        value={query}
        maxLength={200}
        placeholder={t("In der Bibliothek suchen …", "Search the library …")}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && query) {
            e.preventDefault();
            onQuery("");
          }
        }}
      />
    </label>
  );
}

// A search that failed (#735): a server error, an expired session or no
// connection – not the same as "nothing found", and it can be tried again.
export function SearchFailed({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return (
    <div className="library-search-failed flex flex-wrap items-center gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-10)] text-danger" role="alert">
      <WarningCircle size={18} aria-hidden="true" />
      <p>
        {offline
          ? t("Die Suche hat nicht geklappt – du bist offline.", "Search failed – you're offline.")
          : t("Die Suche hat nicht geklappt.", "Search failed.")}
      </p>
      <button type="button" className="button" onClick={onRetry}>
        <ArrowClockwise size={14} aria-hidden="true" /> {t("Erneut versuchen", "Try again")}
      </button>
    </div>
  );
}

function SearchResults({ workspaceId, spaceId, query }: { workspaceId: string; spaceId: string; query: string }) {
  const t = useT();
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useSubscription(() => {
    const controller = new AbortController();
    setHits(null);
    setFailed(false);
    const timer = setTimeout(() => {
      fetch(`/api/search?${new URLSearchParams({ workspace: workspaceId, q: query.trim(), space: spaceId, days: "0" })}`, { signal: controller.signal })
        .then((r) => {
          if (!r.ok) throw new Error(String(r.status));
          return r.json();
        })
        .then((list: Hit[]) => !controller.signal.aborted && setHits(Array.isArray(list) ? list : []))
        .catch(() => {
          // An abort is a newer query (or leaving), not a failure.
          if (!controller.signal.aborted) setFailed(true);
        });
    }, attempt ? 0 : 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [workspaceId, spaceId, query, attempt]);
  if (failed)
    return (
      <section className="library-results" aria-label={t("Suchergebnisse", "Search results")}>
        <SearchFailed onRetry={() => setAttempt((n) => n + 1)} />
      </section>
    );
  return (
    <section className="library-results" aria-label={t("Suchergebnisse", "Search results")} aria-busy={hits === null}>
      <p className="sr-only" role="status">
        {hits === null ? "" : hits.length === 1 ? t("1 Treffer", "1 match") : t(`${hits.length} Treffer`, `${hits.length} matches`)}
      </p>
      {hits === null ? (
        <p className="muted">{t("Wird gesucht …", "Searching …")}</p>
      ) : !hits.length ? (
        <p className="muted">{t("Nichts gefunden.", "Nothing found.")}</p>
      ) : (
        <ul>
          {hits.map((hit) => (
            <li key={`${hit.id}:${hit.rowId || ""}:${hit.kind}`}>
              <a href={pageLocationHash({ pageId: hit.id, rowId: hit.rowId })}>
                <PageIcon name={shownPageIcon(hit.icon, hit.kind === "row" || hit.kind === "comment" || hit.kind === "file" ? "document" : hit.kind)} size={16} />
                <span className="library-result-title [font-weight:600] wrap-anywhere">{untitled(t, hit.title)}</span>
                {hit.pageTitle && hit.pageTitle !== hit.title && <span className="library-result-page text-muted-foreground [font-size:var(--text-sm-plus)]">{hit.pageTitle}</span>}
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
    </section>
  );
}

// The server marks hits with \u0002…\u0003; rendered as text only.
export function Snippet({ text }: { text: string }) {
  return (
    <>
      {text.split("\u0002").map((part, i) => {
        if (!i) return <span key={i}>{part}</span>;
        const [hit, rest = ""] = part.split("\u0003");
        return (
          <span key={i}>
            <mark>{hit}</mark>
            {rest}
          </span>
        );
      })}
    </>
  );
}

// "Wer sieht dieses Regal?": who sees the space now, and the places that
// change it – the space's visibility, the access of groups (with their SSO,
// SCIM or LDAP mappings) for workspace owners. Books are shared one by one.
export function WhoCanSee({ space, workspaceOwner, onManage }: { space: Space; workspaceOwner: boolean; onManage: () => void }) {
  const t = useT();
  return (
    <Dropdown.Root>
      <Dropdown.Trigger className="text-button library-who">
        <UsersThree size={15} aria-hidden /> {t("Wer sieht dieses Regal?", "Who can see this shelf?")}
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content className="dropdown library-who-menu" align="end" sideOffset={4} collisionPadding={12}>
          <p className="library-who-note m-[theme(--spacing-fixed-4)_theme(--spacing-fixed-8)_theme(--spacing-fixed-8)] text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
            {space.visibility === "team"
              ? t("Alle Mitglieder des Arbeitsbereichs sehen dieses Regal.", "Every member of the workspace sees this shelf.")
              : t("Nur Personen und Gruppen mit Zugriff auf den Bereich sehen dieses Regal.", "Only people and groups with access to the space see this shelf.")}{" "}
            {t("Einzelne Bücher teilst du über „Teilen“ der Seite.", "Single books are shared with “Share” on their page.")}
          </p>
          <Dropdown.Item className="dropdown-item" onSelect={onManage}>
            <PencilSimple /> {t("Sichtbarkeit des Bereichs …", "Visibility of the space …")}
          </Dropdown.Item>
          {workspaceOwner && (
            <Dropdown.Item className="dropdown-item" onSelect={() => (location.hash = settingsHash({ area: "settings", section: "groups", anchor: "access" }))}>
              <GearSix /> {t("Zugriff für Gruppen …", "Access for groups …")}
            </Dropdown.Item>
          )}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

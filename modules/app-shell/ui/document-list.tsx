"use client";
// The document list (#1010, modules/app-shell/document-list.ts): the pages of the place
// chosen on request – "Alle Seiten anzeigen" in a space's ⋯ menu,
// "Unterseiten in der Dokumentliste" in a page's (#1374) – with a
// filter, sorting and a line of each page's text. Beside the tree and the
// page on wide windows (modules/app-shell/ui/workspace-app.tsx puts it into the app
// shell's grid, app/document-list.css); on phones a screen of its own
// between the drawer and the page. Opening a page keeps the list as it is.
import { useHydrated } from "@tanstack/react-router";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useCallback, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { ArrowLeft, Key, Lock, MagnifyingGlass, X } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { PageIcon, SIDEBAR_EMOJI } from "@/modules/ui/ui/ui";
import { relativeTime } from "@/modules/ui/ui/format";
import { SidebarResize } from "@/modules/ui/ui/sidebar-resize";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { DOCLIST_DEFAULT, DOCLIST_MAX, DOCLIST_MIN } from "@/modules/app-shell/layout-cookie";
import {
  DOCLIST_DEFAULT_PREFS,
  docListPrefsOf,
  filterEntries,
  placeEntries,
  sortEntries,
  type DocListPrefs,
  type DocPlace,
} from "@/modules/app-shell/document-list";
import type { Page } from "@/modules/shared/types";

// The settings of the list on this device: sort and "with sub-pages".
const PREFS_KEY = "flowplan.doclist";
function readPrefs(browser: Window): DocListPrefs {
  try {
    return docListPrefsOf(browser.localStorage.getItem(PREFS_KEY));
  } catch {
    return { ...DOCLIST_DEFAULT_PREFS };
  }
}
function writePrefs(prefs: DocListPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}

// The previews asked for once per page and change (GET /api/page-excerpts),
// for the whole window: a page's text again only once it was saved.
const EXCERPT_BATCH = 100;
const EXCERPT_MAX = 400;
const excerpts = new Map<string, { at: string; text: string }>();
const excerptOf = (page: Pick<Page, "id" | "updated_at">) => {
  const known = excerpts.get(page.id);
  return known && known.at === (page.updated_at || "") ? known.text : undefined;
};
async function loadExcerpts(pages: Pick<Page, "id" | "updated_at">[]) {
  const wanted = pages.filter((p) => excerptOf(p) === undefined).slice(0, EXCERPT_MAX);
  for (let i = 0; i < wanted.length; i += EXCERPT_BATCH) {
    const batch = wanted.slice(i, i + EXCERPT_BATCH);
    const r = await fetch(`/api/page-excerpts?ids=${batch.map((p) => p.id).join(",")}`, { cache: "no-store" });
    if (!r.ok) return;
    const data: { excerpts?: Record<string, string> } = await r.json();
    for (const p of batch) excerpts.set(p.id, { at: p.updated_at || "", text: data.excerpts?.[p.id] || "" });
  }
}

export type DocumentListProps = {
  place: DocPlace;
  // The place's name and icon as the tree shows them.
  placeTitle: string;
  placeIcon: ReactNode;
  // The pages the person sees (shown titles), and the tree's levels.
  index: Map<string, Page[]>;
  // Spaces whose pages have no text on the server (end-to-end encrypted).
  encryptedSpaces: ReadonlySet<string>;
  currentId: string | null;
  clock: number | null;
  // A phone: the list is a screen, with a way back to the tree.
  screen?: boolean;
  width: number | null;
  onWidth: (width: number | null) => void;
  onOpen: (e: MouseEvent | KeyboardEvent, id: string) => void;
  onAuxOpen: (e: MouseEvent, id: string) => void;
  // A page as the place: opening it.
  onOpenPlace?: (e: MouseEvent) => void;
  onBack?: () => void;
  onClose: () => void;
};

export function DocumentList({
  place,
  placeTitle,
  placeIcon,
  index,
  encryptedSpaces,
  currentId,
  clock,
  screen = false,
  width,
  onWidth,
  onOpen,
  onAuxOpen,
  onOpenPlace,
  onBack,
  onClose,
}: DocumentListProps) {
  const t = useT();
  const locale = useLocale();
  const hydrated = useHydrated();
  const [devicePrefs, setPrefsState] = useState<DocListPrefs | null>(null);
  if (hydrated && !devicePrefs) setPrefsState(readPrefs(window));
  const prefs = devicePrefs ?? DOCLIST_DEFAULT_PREFS;
  const setPrefs = (next: Partial<DocListPrefs>) =>
    setPrefsState((current) => {
      const value = { ...(current ?? DOCLIST_DEFAULT_PREFS), ...next };
      writePrefs(value);
      return value;
    });
  const [query, setQuery] = useState("");
  // A new place starts unfiltered.
  const placeId = `${place.kind}:${place.id}`;
  const [shownFor, setShownFor] = useState(placeId);
  if (shownFor !== placeId) {
    setShownFor(placeId);
    setQuery("");
  }
  const entries = placeEntries(index, place, prefs.deep);
  // Re-rendered once previews arrive.
  const [loaded, setLoaded] = useState(0);
  const loadMissingExcerpts = useCallback(async () => {
    const documents = entries.map((e) => e.page).filter((p) => p.kind === "document" && !p.offline && !encryptedSpaces.has(p.space_id));
    if (!documents.some((p) => excerptOf(p) === undefined)) return false;
    await loadExcerpts(documents);
    return true;
  }, [entries, encryptedSpaces]);
  const showExcerpts = () => setLoaded((n) => n + 1);
  useAbortableTask(loadMissingExcerpts, {
    onSuccess: (asked) => {
      if (asked) showExcerpts();
    },
    onError: showExcerpts,
  });
  const shown = sortEntries(filterEntries(entries, query, (id) => (loaded < 0 ? undefined : excerpts.get(id)?.text)), prefs, locale);
  const list = useRef<HTMLDivElement>(null);
  const filter = useRef<HTMLInputElement>(null);
  // The open page stays in view (also after sorting or filtering).
  useLayoutSync(() => {
    if (!currentId || !shown.some((entry) => entry.page.id === currentId)) return;
    const row = list.current?.querySelector<HTMLElement>(`[data-doclist-id="${CSS.escape(currentId)}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [currentId, shown]);
  // Up and down move through the rows, Home and End to the ends, Enter
  // opens; up from the first row goes back to the filter.
  const rowKey = (e: KeyboardEvent<HTMLDivElement>, id: string, i: number) => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("[data-doclist-id]") || [])];
    const go = (n: number) => {
      e.preventDefault();
      if (n < 0) filter.current?.focus();
      else rows[Math.min(rows.length - 1, n)]?.focus();
    };
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(rows.length - 1);
    else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onOpen(e, id);
    }
  };
  // Tab into the list lands on the open page's row, else the first.
  const stop = shown.some((e) => e.page.id === currentId) ? currentId : shown[0]?.page.id;
  const sortValue = `${prefs.by}-${prefs.dir}`;
  const count = shown.length === entries.length ? t(`${entries.length} Seiten`, `${entries.length} pages`) : t(`${shown.length} von ${entries.length}`, `${shown.length} of ${entries.length}`);
  return (
    <aside className={`doclist${screen ? " doclist-screen" : ""}`} aria-label={t("Dokumentliste", "Document list")} data-doclist-place={placeId}>
      <header className="doclist-head flex items-center gap-fixed-6 [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)]">
        {onBack && (
          <button type="button" className="icon-button doclist-back" aria-label={t("Zurück zum Seitenbaum", "Back to the page tree")} onClick={onBack}>
            <ArrowLeft size={18} />
          </button>
        )}
        {onOpenPlace ? (
          <button type="button" className="doclist-place doclist-place-link" title={t(`${placeTitle} öffnen`, `Open ${placeTitle}`)} onClick={onOpenPlace}>
            {placeIcon}
            <span className="doclist-place-name overflow-hidden whitespace-nowrap text-ellipsis">{placeTitle}</span>
          </button>
        ) : (
          <span className="doclist-place">
            {placeIcon}
            <span className="doclist-place-name overflow-hidden whitespace-nowrap text-ellipsis">{placeTitle}</span>
          </span>
        )}
        <button type="button" className="icon-button doclist-close" aria-label={t("Dokumentliste ausblenden", "Hide the document list")} title={t("Dokumentliste ausblenden", "Hide the document list")} onClick={onClose}>
          <X size={16} />
        </button>
      </header>
      <div className="doclist-tools flex flex-col gap-fixed-8 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)_theme(--spacing-fixed-6)]">
        <div className="doclist-filter flex items-center gap-fixed-7 h-fixed-32 p-[0_theme(--spacing-fixed-9)] [background:var(--surface)] text-muted-foreground">
          <MagnifyingGlass size={15} aria-hidden="true" />
          <input
            ref={filter}
            type="search"
            value={query}
            placeholder={t("Filtern …", "Filter …")}
            aria-label={t("Seiten filtern", "Filter pages")}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                list.current?.querySelector<HTMLElement>("[data-doclist-id]")?.focus();
              } else if (e.key === "Escape" && query) {
                e.preventDefault();
                e.stopPropagation();
                setQuery("");
              }
            }}
          />
        </div>
        <div className="doclist-options flex items-center justify-between flex-wrap gap-[theme(--spacing-fixed-6)_theme(--spacing-fixed-10)] [font-size:var(--text-xs)] text-secondary-text">
          <select
            className="doclist-sort flex-[0_1_auto] w-auto max-w-full h-fixed-26 p-[0_theme(--spacing-fixed-4)]"
            aria-label={t("Sortieren", "Sort")}
            value={sortValue}
            onChange={(e) => {
              const [by, dir] = e.target.value.split("-");
              if ((by !== "updated" && by !== "title") || (dir !== "asc" && dir !== "desc")) return;
              setPrefs({ by, dir });
            }}
          >
            <option value="updated-desc">{t("Zuletzt geändert", "Last updated")}</option>
            <option value="updated-asc">{t("Am längsten unverändert", "Least recently updated")}</option>
            <option value="title-asc">{t("Titel A–Z", "Title A–Z")}</option>
            <option value="title-desc">{t("Titel Z–A", "Title Z–A")}</option>
          </select>
          <label className="doclist-deep inline-flex flex-row items-center m-[0] [font-weight:400] gap-fixed-5 whitespace-nowrap">
            <input type="checkbox" checked={prefs.deep} onChange={(e) => setPrefs({ deep: e.target.checked })} />
            {t("Mit Unterseiten", "Include sub-pages")}
          </label>
        </div>
      </div>
      <div className="doclist-count p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-14)_theme(--spacing-fixed-6)] [font-size:var(--text-2xs)] text-muted-foreground" aria-live="polite">
        {count}
      </div>
      <div className="doclist-items flex-1 min-h-[0] overflow-auto overscroll-contain p-[0_theme(--spacing-fixed-6)_theme(--spacing-fixed-12)]" role="listbox" aria-label={t(`Seiten in ${placeTitle}`, `Pages in ${placeTitle}`)} ref={list}>
        {shown.map((entry, i) => {
          const p = entry.page;
          const preview = excerpts.get(p.id)?.text;
          const path = [placeTitle, ...entry.path].join(" / ");
          const current = p.id === currentId;
          return (
            <div
              key={p.id}
              className={`doclist-item flex items-start gap-fixed-9 cursor-pointer [user-select:none]${current ? " selected" : ""}`}
              role="option"
              aria-selected={current}
              tabIndex={p.id === stop ? 0 : -1}
              data-doclist-id={p.id}
              data-prefetch-page={p.offline ? undefined : p.id}
              onClick={(e) => onOpen(e, p.id)}
              onAuxClick={(e) => onAuxOpen(e, p.id)}
              onKeyDown={(e) => rowKey(e, p.id, i)}
            >
              <PageIcon name={shownPageIcon(p.icon, p.kind)} size={17} emojiSize={SIDEBAR_EMOJI} />
              <span className="doclist-text flex gap-fixed-2 min-w-[0]">
                {prefs.deep && entry.path.length > 0 && <span className="doclist-path">{entry.path.join(" / ")}</span>}
                <span className="doclist-title-row flex items-baseline gap-fixed-5 min-w-[0]">
                  <span className="doclist-title flex-1 min-w-[0] overflow-hidden whitespace-nowrap text-ellipsis [font-weight:550] [font-size:var(--text-sm)]">{p.title || t("Ohne Titel", "Untitled")}</span>
                  {p.locked === 1 && <Lock size={12} className="doclist-mark" role="img" aria-label={t("Schreibgeschützt", "Read-only")} />}
                  {!!p.protected_at && (
                    <span className="doclist-mark" title={t("Mit Passwort geschützt", "Protected with password")}>
                      <Key size={12} weight="fill" aria-hidden />
                      <span className="sr-only">{t("Mit Passwort geschützt", "Protected with password")}</span>
                    </span>
                  )}
                  {p.updated_at && <time className="doclist-date shrink-0 [font-size:var(--text-2xs)] [font-variant-numeric:tabular-nums]" dateTime={p.updated_at}>{relativeTime(p.updated_at, clock, locale)}</time>}
                </span>
                <span className="doclist-preview">{preview || (prefs.deep ? "" : path)}</span>
              </span>
            </div>
          );
        })}
        {!shown.length && (
          <p className="doclist-empty m-[theme(--spacing-fixed-18)_theme(--spacing-fixed-10)] [font-size:var(--text-sm)] text-muted-foreground text-center">
            {entries.length ? t("Keine Seite passt zum Filter.", "No page matches the filter.") : t("Hier gibt es noch keine Seiten.", "There are no pages here yet.")}
          </p>
        )}
      </div>
      {!screen && (
        <SidebarResize
          width={width}
          onWidth={onWidth}
          min={DOCLIST_MIN}
          max={DOCLIST_MAX}
          fallback={DOCLIST_DEFAULT}
          label={t("Breite der Dokumentliste", "Document list width")}
          hint={t("Ziehen zum Ändern, Doppelklick setzt zurück", "Drag to resize, double-click to reset")}
        />
      )}
    </aside>
  );
}

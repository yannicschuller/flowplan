"use client";
// The quick search and command palette (⌘K / Ctrl+K): hits, recently viewed
// pages and records, and the commands ("> …"). Its state lives here, not in
// the workspace (modules/app-shell/ui/workspace-app.tsx): opening it and typing in it
// re-render only this dialog, never the sidebar tree or the open page
// (#610). The workspace opens it through a handle (`open`, `close`, `hide`)
// and hands in what the palette shows and does: the commands of the moment
// as a function of the query, and what choosing a hit or command means.
import { z } from "zod";
import { useSubscription, useLayoutSync } from "@/modules/ui/ui/effects";
import { displayDateTime, displayWeekdayDate } from "@/modules/shared/display-date";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useEffectEvent, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import {
  BookmarkSimple,
  CalendarX,
  ChatCircleText,
  FunnelSimple,
  MagnifyingGlass,
  Plus,
  SidebarSimple,
  Sparkle,
  SquareSplitHorizontal,
  X,
} from "@phosphor-icons/react";
import type { FeatureModule } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import type { WorkspacePlace } from "@/modules/workspaces/workspace-navigation";
import type { Page, Space } from "@/modules/shared/types";
import type { RecentVisit, SearchKind, SearchResult, SearchSort } from "@/modules/search/search-index";
import type { WorkspaceTaxonomy } from "@/modules/document-model/page-properties";
import { contextOf, parseSearchTokens, tagToken } from "@/modules/document-model/page-properties";
import { groupByDay, hitPath } from "@/modules/search/search-palette";
import { indexById, type PathRecordParent } from "@/modules/document-model/page-path";
import { openModeOf, type OpenMode } from "@/modules/settings-kit/open-place";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { usePanelQuery, waitForInput } from "@/modules/ui/ui/query-boundary";
import { Modal, PageIcon, api, deviceOffline, friendlyError } from "@/modules/ui/ui/ui";
import { ago } from "@/modules/ui/ui/format";
import { Select } from "@/modules/ui/ui/select";
import { SearchTagFilter, useTagSuggest } from "@/modules/documents/ui/tag-suggestions";
import { isPdfName } from "@/modules/shared/file-url";
import { openPdfPanel } from "@/modules/ui/ui/pdf-loader";
import { prefetchPage, prefetchRecord, INTENT_DELAY } from "./prefetch";
import { ListSkeleton } from "@/modules/ui/ui/skeleton";
import { isMacPlatform } from "@/modules/ui/keymap";
import { useMedia } from "@/modules/ui/ui/use-media";
import { PalettePreview } from "./palette-preview";
import "./command-palette.css";

export type CommandAction = {
  label: string;
  keywords: string;
  icon: import("@phosphor-icons/react").Icon;
  run: () => void;
  // The feature it belongs to: left out while that is switched off (#378).
  module?: FeatureModule;
  // The place of the sidebar it leads to: left out while the workspace
  // hides it (#564).
  place?: WorkspacePlace;
};
// "Lernen: <Stapel>": a deck with cards left today.
export type PaletteDeck = { pageId: string; title: string; left: number };
// Where a chosen page goes: the split view, a new tab of a frame (#444),
// or – neither – the usual way.
export type PaletteTarget = { split: boolean; tab: number | null };
export type PaletteOpenOptions = { split?: boolean; tab?: number | null; query?: string; restoreFocus?: () => void };
export type PaletteHandle = {
  // Opens (or keeps open) the palette; given options replace the current ones.
  open: (options?: PaletteOpenOptions) => void;
  // Closes and forgets the query and where a hit would go.
  close: () => void;
  // Closes and keeps the query (the shortcut while open, "Präsentieren").
  hide: () => void;
  isOpen: () => boolean;
};
// One row of the command palette: a search hit, a recently viewed page or a
// command. The id names the option for aria-activedescendant.
type PaletteItem =
  | { kind: "result"; id: string; result: SearchResult }
  | { kind: "recent"; id: string; result: RecentVisit }
  | { kind: "command"; id: string; action: CommandAction }
  // A chat message (#951, GET /api/chat/search): its own group below the hits.
  | { kind: "chat"; id: string; hit: ChatHit };
export type ChatHit = {
  messageId: string;
  channelId: string;
  threadId: string | null;
  kind: "channel" | "direct";
  spaceId: string | null;
  channelName: string | null;
  general: boolean;
  author: string | null;
  createdAt: number;
  snippet: string;
};

export type CommandPaletteProps = {
  handle: Ref<PaletteHandle>;
  workspaceId: string;
  // The pages the person may read, under the titles the workspace knows
  // (decrypted), without deleted ones and template drafts.
  pages: readonly Page[];
  spaces: readonly Space[];
  recordParents: readonly PathRecordParent[];
  taxonomy?: WorkspaceTaxonomy;
  recentVisits?: readonly { pageId: string; seenAt: number }[];
  // "Ohne Journaltage" is offered while the workspace has a journal.
  hasJournal: boolean;
  phone: boolean;
  tabsEnabled: boolean;
  canAsk: boolean;
  clock: number | null;
  // The commands for this query, already without switched-off features and
  // hidden places. Called only while the palette is open.
  commands: (query: string, decks: readonly PaletteDeck[]) => CommandAction[];
  // A command was chosen (the palette is closed already); `tab`: the frame
  // of a new tab it was asked for (#444).
  onCommand: (action: CommandAction, tab: number | null) => void;
  // A hit or recent visit was chosen (the palette is closed already).
  onOpen: (item: { kind: "recent"; result: RecentVisit } | { kind: "result"; result: SearchResult }, mode: OpenMode, target: PaletteTarget) => void;
  onAsk: (question: string) => void;
  // "Als Sammlung speichern": the query with kind and space as tokens, and the name.
  onSaveCollection: (query: string, name: string) => void;
  // Each time it opens ("Erste Schritte" ticks the search).
  onOpened?: () => void;
  // The chat is on (#951): its messages are searched too; a hit opens its
  // message (#chat/<conversation>/<message>).
  chatSearch?: boolean;
  onOpenChat?: (hash: string, mode: OpenMode) => void;
};

const normalizeCommand = (value: string) =>
  value
    .toLocaleLowerCase("de")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim();

export function CommandPalette(props: CommandPaletteProps) {
  const { handle, onOpened } = props;
  const [open, setOpen] = useState(false),
    [split, setSplit] = useState(false),
    [tab, setTab] = useState<number | null>(null),
    [query, setQuery] = useState(""),
    // Best match, last edited or created first (#243).
    [sort, setSort] = useState<SearchSort>("relevance"),
    [kind, setKind] = useState<SearchKind>("all"),
    [space, setSpace] = useState(""),
    // "Ohne Journaltage": hits on journal days left out (remembered here).
    [noDays, setNoDays] = useState(false);
  // The element that opened the quick search gets the focus back when it
  // closes (the search button, a tree item or the editor).
  const restoreFocus = useRef<(() => void) | undefined>(undefined),
    openRef = useRef(false);
  useImperativeHandle(
    handle,
    () => ({
      open: (options = {}) => {
        if (!openRef.current) {
          const from = document.activeElement;
          restoreFocus.current = options.restoreFocus ?? (() => {
            if (from instanceof HTMLElement && from.isConnected) from.focus();
          });
        }
        const opening = !openRef.current;
        openRef.current = true;
        if (options.split !== undefined) setSplit(options.split);
        if (options.tab !== undefined) setTab(options.tab);
        if (options.query !== undefined) setQuery(options.query);
        setOpen(true);
        if (opening) onOpened?.();
      },
      close: () => {
        openRef.current = false;
        setOpen(false);
        setSplit(false);
        setTab(null);
        setQuery("");
      },
      hide: () => {
        openRef.current = false;
        setOpen(false);
      },
      isOpen: () => openRef.current,
    }),
    [onOpened],
  );
  useLayoutSync(() => {
    try {
      setNoDays(window.localStorage.getItem("flowplan:search-no-days") === "1");
    } catch {}
  }, []);
  const close = () => {
    openRef.current = false;
    setOpen(false);
    setSplit(false);
    setTab(null);
    setQuery("");
  };
  const t = useT();
  return (
    <Modal
      open={open}
      onClose={close}
      title={t("Schnellsuche", "Quick search")}
      className="command-palette"
      onCloseAutoFocus={(e) => {
        // Back to where the search was opened from, not to <body>.
        e.preventDefault();
        // "KI fragen" from the palette has taken focus into its panel.
        if (document.querySelector(".ask-panel")?.contains(document.activeElement)) return;
        restoreFocus.current?.();
      }}
    >
      {open && (
        <PaletteBody
          {...props}
          query={query}
          setQuery={setQuery}
          split={split}
          tab={tab}
          kind={kind}
          setKind={setKind}
          space={space}
          setSpace={setSpace}
          sort={sort}
          setSort={setSort}
          noDays={noDays}
          toggleNoDays={() =>
            setNoDays((on) => {
              try {
                localStorage.setItem("flowplan:search-no-days", on ? "0" : "1");
              } catch {}
              return !on;
            })
          }
          close={close}
          hide={() => {
            openRef.current = false;
            setOpen(false);
          }}
        />
      )}
    </Modal>
  );
}

function PaletteBody({
  pages,
  spaces,
  recordParents,
  taxonomy,
  recentVisits,
  hasJournal,
  phone,
  tabsEnabled,
  canAsk,
  clock,
  workspaceId,
  commands,
  onCommand,
  onOpen,
  onAsk,
  onSaveCollection,
  chatSearch,
  onOpenChat,
  query,
  setQuery,
  split,
  tab,
  kind,
  setKind,
  space,
  setSpace,
  sort,
  setSort,
  noDays,
  toggleNoDays,
  close,
  hide,
}: CommandPaletteProps & {
  query: string;
  setQuery: (value: string | ((q: string) => string)) => void;
  split: boolean;
  tab: number | null;
  kind: SearchKind;
  setKind: (kind: SearchKind) => void;
  space: string;
  setSpace: (space: string) => void;
  sort: SearchSort;
  setSort: (sort: SearchSort) => void;
  noDays: boolean;
  toggleNoDays: () => void;
  close: () => void;
  hide: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const commandsOnly = query.startsWith(">");
  const typed = !!query.trim();
  const searchingText = typed && !commandsOnly;
  const [zone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const commentsHidden = useHiddenModules().includes("comments");
  const { data: decks = [] } = usePanelQuery(
    ["palette-decks", workspaceId, zone],
    async (signal) => {
      const due = await api<{ decks: { pageId: string; title: string; new: number; learning: number; review: number }[] }>(
        `/api/study/due?${new URLSearchParams({ workspace: workspaceId, zone })}`,
        undefined, {}, signal,
      );
      return due.decks.map((d) => ({ pageId: d.pageId, title: d.title, left: d.new + d.learning + d.review })).filter((d) => d.left > 0).slice(0, 30);
    },
    !deviceOffline(),
  );
  const { data: recentHits } = usePanelQuery<RecentVisit[] | null>(
    ["palette-recent", workspaceId, kind, space],
    async (signal) => {
      const params = new URLSearchParams({ workspace: workspaceId, kind, limit: "20" });
      if (space) params.set("space", space);
      const response = await fetch(`/api/search/recent?${params}`, { signal });
      return response.ok ? response.json() : null;
    },
    !typed,
  );
  const { data: chatHits = [] } = usePanelQuery<ChatHit[]>(
    ["palette-chat", workspaceId, query, kind, chatSearch],
    async (signal) => {
      await waitForInput(signal, 250);
      const params = new URLSearchParams({ workspace: workspaceId, q: query });
      const response = await fetch(`/api/chat/search?${params}`, { signal, cache: "no-store" });
      if (!response.ok) return [];
      const data: { results: ChatHit[] } = await response.json();
      return (data.results ?? []).slice(0, 8);
    },
    !!chatSearch && searchingText && kind === "all",
  );
  const { data: searchResults, isFetching: searching, error: searchError, refetch: retrySearch } = usePanelQuery<SearchResult[]>(
    ["palette-search", workspaceId, query, kind, space, noDays, sort, commentsHidden, zone],
    async (signal) => {
      await waitForInput(signal, 200);
      const params = new URLSearchParams({ workspace: workspaceId, q: query, kind, tz: zone });
      if (space) params.set("space", space);
      if (noDays) params.set("days", "0");
      if (sort !== "relevance") params.set("sort", sort);
      const results = await api<SearchResult[]>(`/api/search?${params}`, undefined, {}, signal);
      return commentsHidden ? results.filter((r) => r.kind !== "comment") : results;
    },
    searchingText,
  );
  // The highlighted row (aria-activedescendant).
  const [active, setActive] = useState(0);
  const roomForPreview = useMedia("(min-width: 900px) and (min-height: 480px)");
  const [preview, setPreview] = useState(true);
  const [filters, setFilters] = useState(true);
  // The tags the search offers (#328): the chosen space's and the
  // workspace's, or all with the space's name as a hint (#136).
  const tags = taxonomy?.tags ?? [];
  const tagChoices = space ? contextOf(tags, space) : tags;
  const spaceById = indexById(spaces);
  const tagHint = (tag: { spaceId?: string | null }) => (!space && tag.spaceId ? spaceById.get(tag.spaceId)?.name : undefined);
  // Typing `#` in the search input suggests tags; not in command mode.
  const hashTags = useTagSuggest({ value: query, onChange: setQuery, tags: tagChoices, disabled: query.startsWith(">"), hint: tagHint });
  // `#tag` and `name:value` in the search (modules/document-model/page-properties.ts), shown
  // as chips under the input.
  const searchTokens = parseSearchTokens(commandsOnly ? "" : query, { tags, properties: taxonomy?.properties ?? [] });
  // Commands ("> …" or matching words).
  const commandQuery = normalizeCommand(query.replace(/^>\s*/, ""));
  const shownActions =
    commandsOnly || commandQuery.length >= 2
      ? commands(query, decks)
          .filter((a) => !commandQuery || normalizeCommand(`${a.label} ${a.keywords}`).includes(commandQuery))
          .slice(0, commandsOnly ? 20 : 4)
      : [];
  // Nothing typed: the recently visited pages and records (#243), until
  // they arrive the start page's list. Pages under the titles the
  // workspace knows (decrypted, readable); records as the server names them.
  const pageById = indexById(pages);
  const recentPages: RecentVisit[] =
    commandsOnly || query.trim()
      ? []
      : (recentHits ??
          (kind !== "all" || space ? [] : recentVisits || []).flatMap((visit): RecentVisit[] => {
            const page = pageById.get(visit.pageId);
            return page ? [{ id: page.id, title: page.title, icon: page.icon, space_id: page.space_id, kind: page.kind === "database" || page.kind === "whiteboard" ? page.kind : "document", snippet: "", updatedAt: page.updated_at, visitedAt: visit.seenAt }] : [];
          }))
          .flatMap((hit) => {
            if (hit.rowId) return [hit];
            const page = pageById.get(hit.id);
            return page ? [{ ...hit, title: page.title, icon: page.icon }] : [];
          })
          .slice(0, 20);
  const recentGroups = groupByDay(recentPages);
  const paletteResults = searchingText ? (searchResults ?? []) : [];
  const shownChat = searchingText ? chatHits : [];
  const resultPath = (hit: { id: string; rowId?: string; space_id: string }) => hitPath(hit, pages, spaces, recordParents, phone ? 3 : 4);
  const edited = (value?: string) => {
    if (!value) return "";
    const ms = Date.parse(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
    return Number.isFinite(ms) ? t(`Bearbeitet ${ago(ms, clock ?? Date.now(), locale)}`, `Edited ${ago(ms, clock ?? Date.now(), locale)}`) : "";
  };
  const items: PaletteItem[] = [
    ...recentGroups.flatMap((group) => group.items).map((result): PaletteItem => ({ kind: "recent", id: `recent-${result.id}-${result.rowId || ""}`, result })),
    ...paletteResults.map((result, i): PaletteItem => ({ kind: "result", id: `result-${result.kind}-${result.id}-${result.rowId || ""}-${i}`, result })),
    ...shownChat.map((hit): PaletteItem => ({ kind: "chat", id: `chat-${hit.messageId}`, hit })),
    ...shownActions.map((action, i): PaletteItem => ({ kind: "command", id: `command-${i}`, action })),
  ];
  const activeIndex = Math.min(active, Math.max(0, items.length - 1)),
    activeItem = items[activeIndex];
  const previewItem = activeItem?.kind === "recent" || activeItem?.kind === "result" ? activeItem : null;
  const showPreview = roomForPreview && preview && previewItem;
  // The highlight starts at the top whenever the rows change.
  const [activeFor, setActiveFor] = useState({ query, searchResults, kind, space, noDays });
  if (activeFor.query !== query || activeFor.searchResults !== searchResults || activeFor.kind !== kind || activeFor.space !== space || activeFor.noDays !== noDays) {
    setActiveFor({ query, searchResults, kind, space, noDays });
    setActive(0);
  }
  // The highlighted row stays in view. Only the list scrolls, and only once
  // the highlight has moved: scrollIntoView() on every render laid out the
  // whole page behind the dialog while it opened and with every key typed
  // (#610) – the first row of a fresh list is in view anyway.
  const list = useRef<HTMLDivElement>(null),
    scrolled = useRef(false);
  const activeId = activeItem?.id;
  useLayoutSync(() => {
    const box = list.current;
    if (!box || !activeId || (activeIndex === 0 && !scrolled.current)) return;
    const row = document.getElementById(`palette-${activeId}`);
    if (!row) return;
    scrolled.current = true;
    // As the list's scroll-padding (app/globals.css, .palette-list).
    const pad = 8,
      view = box.getBoundingClientRect(),
      at = row.getBoundingClientRect();
    if (at.top < view.top + pad) box.scrollTop -= view.top + pad - at.top;
    else if (at.bottom > view.bottom - pad) box.scrollTop += at.bottom - (view.bottom - pad);
  }, [activeId, activeIndex]);
  const runItem = (item: PaletteItem, mode: OpenMode = "here") => {
    const target = { split, tab };
    close();
    if (item.kind === "command") onCommand(item.action, target.tab);
    else if (item.kind === "chat") onOpenChat?.(`chat/${item.hit.channelId}/${item.hit.messageId}`, mode);
    else onOpen(item, mode, target);
  };
  // Hovering or highlighting a hit loads its page ahead (modules/app-shell/ui/prefetch.ts).
  const prefetchOf = (item: PaletteItem) =>
    item.kind === "command" || item.kind === "chat"
      ? {}
      : { "data-prefetch-page": item.result.id, ...(!!item.result.rowId && { "data-prefetch-row": item.result.rowId }) };
  const prefetchActive = useEffectEvent((itemId: string | undefined) => {
    if (!itemId || !activeItem || activeItem.kind === "command" || activeItem.kind === "chat") return () => {};
    const timer = setTimeout(() => {
      const target = { id: activeItem.result.id, row: activeItem.result.rowId };
      if (target.row) prefetchRecord(target.id, target.row);
      else prefetchPage(target.id);
    }, INTENT_DELAY);
    return () => clearTimeout(timer);
  });
  useSubscription(() => prefetchActive(activeItem?.id), [activeItem?.id]);
  // A PDF among the files found: also into the side panel (#392).
  const pdfHit = (p: SearchResult) => (p.kind === "file" && p.fileId && isPdfName(p.title) ? `/api/files/${p.fileId}` : null);
  const option = (item: PaletteItem, index: number, content: ReactNode) => (
    <div
      key={item.id}
      {...prefetchOf(item)}
      id={`palette-${item.id}`}
      role="option"
      aria-selected={index === activeIndex}
      className={`palette-option items-center text-left cursor-pointer${index === activeIndex ? " active" : ""}`}
      onClick={(e) => runItem(item, openModeOf(e))}
      onMouseMove={() => index !== active && setActive(index)}
    >
      {content}
    </div>
  );
  return (
    <>
      <div className="command-search flex items-center">
        <MagnifyingGlass size={20} aria-hidden="true" />
        <input
          autoFocus
          role="combobox"
          aria-label={t("Suchen oder Befehl", "Search or command")}
          aria-expanded="true"
          // While tags are suggested after `#` (#328), they are the list.
          aria-controls={hashTags.open ? hashTags.listId : "palette-list"}
          aria-autocomplete="list"
          aria-activedescendant={hashTags.open ? hashTags.activeId : activeItem ? `palette-${activeItem.id}` : undefined}
          placeholder={
            split
              ? t("Seite für die geteilte Ansicht suchen …", "Find a page for the split view …")
              : tab !== null
                ? t("Seite für den neuen Tab suchen …", "Find a page for the new tab …")
                : phone
                  ? t("Suchen", "Search")
                  : t("Suchen … oder > für Befehle", "Search … or > for commands")
          }
          value={query}
          {...hashTags.fieldProps}
          onChange={(e) => {
            setQuery(e.target.value);
            hashTags.changed(e.target);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (hashTags.keyDown(e)) return;
            // The arrows move over the rows while the focus stays here;
            // Tab reaches the filters as before.
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const count = items.length;
              if (count) setActive((activeIndex + (e.key === "ArrowDown" ? 1 : count - 1)) % count);
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (activeItem) runItem(activeItem, openModeOf(e));
            }
          }}
        />
        {roomForPreview && !commandsOnly && (
          <button
            type="button"
            className="icon-button"
            aria-pressed={preview}
            title={t("Vorschau", "Preview")}
            aria-label={t("Vorschau", "Preview")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setPreview(!preview)}
          >
            <SidebarSimple size={20} className="palette-preview-icon" />
          </button>
        )}
        {!commandsOnly && (
          <button
            type="button"
            className="icon-button"
            aria-expanded={filters}
            aria-controls="palette-filters"
            title={t("Filter", "Filters")}
            aria-label={t("Filter", "Filters")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setFilters(!filters)}
          >
            <FunnelSimple size={19} weight={!filters && (kind !== "all" || space || noDays) ? "fill" : "regular"} />
          </button>
        )}
        {hashTags.list}
      </div>
      {searchTokens.tokens.length > 0 && (
        <div className="search-tokens" role="group" aria-label={t("Aktive Filter", "Active filters")}>
          {searchTokens.tokens.map((token) => (
            <span key={token} className="chip active search-token">
              {token}
              <button
                type="button"
                className="search-token-remove size-fixed-18 p-[0]"
                aria-label={t(`Filter ${token} entfernen`, `Remove filter ${token}`)}
                onClick={() => setQuery((q) => q.replace(token, " ").replace(/\s+/g, " ").trimStart())}
              >
                <X size={11} weight="bold" />
              </button>
            </span>
          ))}
        </div>
      )}
      {tab !== null && !split && (
        <p className="palette-split-hint flex items-center gap-fixed-6 m-[0_0_theme(--spacing-fixed-8)] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-10)] rounded-[theme(--spacing-fixed-8)] [background:var(--blue-light)] text-accent-strong [font-size:var(--text-sm)]" role="note">
          <Plus size={15} aria-hidden="true" />
          {t("Die gewählte Seite öffnet sich in einem neuen Tab.", "The chosen page opens in a new tab.")}
        </p>
      )}
      {split && (
        <p className="palette-split-hint flex items-center gap-fixed-6 m-[0_0_theme(--spacing-fixed-8)] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-10)] rounded-[theme(--spacing-fixed-8)] [background:var(--blue-light)] text-accent-strong [font-size:var(--text-sm)]" role="note">
          <SquareSplitHorizontal size={15} aria-hidden="true" />
          {t("Die gewählte Seite öffnet sich in der geteilten Ansicht rechts.", "The chosen page opens in the split view on the right.")}
        </p>
      )}
      <div id="palette-filters" className="search-filters" hidden={!filters || commandsOnly}>
        <div
          role="radiogroup"
          aria-label={t("Suchergebnisse filtern", "Filter search results")}
          onKeyDown={(event) => {
            const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1
              : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
            if (!step) return;
            event.preventDefault();
            const choices = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
            const next = choices[(choices.findIndex((choice) => choice === event.target) + step + choices.length) % choices.length];
            next.focus();
            next.click();
          }}
        >
          {(
            [
              ["all", t("Alles", "Everything")],
              ["document", t("Dokumente", "Documents")],
              ["database", t("Datenbanken", "Databases")],
              ["whiteboard", t("Whiteboards", "Whiteboards")],
              ["row", t("Einträge", "Records")],
              ["comment", t("Kommentare", "Comments")],
              ["file", t("Dateien", "Files")],
            ] as const
          ).filter(([value]) => !commentsHidden || value !== "comment").map(([value, label]) => (
            <button
              key={value}
              role="radio"
              aria-checked={kind === value}
              tabIndex={kind === value ? 0 : -1}
              className={`chip${kind === value ? " active" : ""}`}
              onClick={() => setKind(value)}
            >
              {label}
            </button>
          ))}
        </div>
        {hasJournal && (
          <button type="button" className={`chip${noDays ? " active" : ""}`} aria-pressed={noDays} onClick={toggleNoDays}>
            <CalendarX size={13} /> {t("Ohne Journaltage", "Without journal days")}
          </button>
        )}
        <Select aria-label={t("Bereich", "Space")} value={space} onChange={(e) => setSpace(e.target.value)}>
          <option value="">{t("Alle Bereiche", "All spaces")}</option>
          {spaces.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        {/* Tags (#70): adds #tag to the search; recognised tokens show
            below. Found by typing (#328); with a space chosen its tags and
            the workspace's, for all spaces every tag, a space's with its
            name as a hint (#136). */}
        {tagChoices.length > 0 && (
          <SearchTagFilter tags={tagChoices} hint={tagHint} onPick={(tag) => setQuery((q) => `${q.trim()} ${tagToken(tag.name)} `.trimStart())} />
        )}
        {canAsk && query.trim() && !query.startsWith(">") && (
          <button
            className="button compact"
            onClick={() => {
              onAsk(query.trim());
              hide();
              setQuery("");
            }}
          >
            <Sparkle size={15} /> {t("KI fragen", "Ask AI")}
          </button>
        )}
        {query.trim() && !query.startsWith(">") && (
          <button
            className="button compact"
            onClick={() => {
              // The kind and space chosen above become part of the query.
              const chosen = spaceById.get(space);
              const kinds = new Map<SearchKind, string>([["document", "document"], ["database", "database"], ["whiteboard", "whiteboard"], ["row", "record"]]);
              const typeWord = kinds.get(kind);
              const extra = [typeWord ? `type:${typeWord}` : "", chosen ? `in:"${chosen.name.replace(/"/g, "")}"` : ""].filter(Boolean).join(" ");
              onSaveCollection(extra ? `${/\bOR\b|\|/.test(query) ? `(${query.trim()})` : query.trim()} ${extra}` : query.trim(), query.trim().slice(0, 120));
              close();
            }}
          >
            <BookmarkSimple size={15} /> {t("Als Sammlung speichern", "Save as collection")}
          </button>
        )}
      </div>
      {searchError && (
        <div role="alert" className="flex items-center gap-fixed-8 p-fixed-12 text-danger">
          <span>{friendlyError(searchError)}</span>
          <button type="button" className="button compact" onClick={async () => {
            hashTags.fieldProps.ref.current?.focus();
            await retrySearch();
          }}>
            {t("Erneut versuchen", "Try again")}
          </button>
        </div>
      )}
      <div className="palette-body flex-1 flex gap-(--palette-inset) p-[0_var(--palette-inset)]">
        {/* One list for hits, recent pages and commands: the input keeps the
            focus and names the highlighted row (aria-activedescendant). */}
        <div ref={list} className="palette-list" id="palette-list" role="listbox" aria-label={t("Ergebnisse und Befehle", "Results and commands")}>
          {recentGroups.map((group, g) => {
            const offset = recentGroups.slice(0, g).reduce((n, x) => n + x.items.length, 0);
            return (
              <div key={group.day} className="search-results palette-group palette-recent" role="group" aria-labelledby={g === 0 ? "palette-recent-title" : `palette-recent-${group.day}`}>
                <small className="palette-group-title" id={g === 0 ? "palette-recent-title" : `palette-recent-${group.day}`}>
                  {g === 0 && <>{t("Zuletzt angesehen", "Recently viewed")} · </>}
                  {group.label === "today"
                    ? t("Heute", "Today")
                    : group.label === "yesterday"
                      ? t("Gestern", "Yesterday")
                      : displayWeekdayDate(new Date(group.day), LOCALE_TAG, "long", "UTC")}
                </small>
                {group.items.map((p, i) => {
                  const path = resultPath(p);
                  return option(
                    items[offset + i],
                    offset + i,
                    <>
                      <PageIcon name={shownPageIcon(p.icon, p.kind === "row" ? "row" : p.kind)} />
                      <span>
                        <span className="palette-title">{p.title || t("Ohne Titel", "Untitled")}</span>
                        {(path.length > 0 || p.updatedAt) && (
                          <small className="palette-path" data-no-path={!path.length || undefined}>
                            {path.join(" / ")}
                            {p.updatedAt && (
                              <span className="palette-date-inline">
                                {path.length ? " · " : ""}
                                {edited(p.updatedAt)}
                              </span>
                            )}
                          </small>
                        )}
                      </span>
                      <small className="palette-date">{edited(p.updatedAt)}</small>
                    </>,
                  );
                })}
              </div>
            );
          })}
          {paletteResults.length > 0 && (
            <div className="palette-results-head flex items-center justify-between gap-fixed-8 pr-fixed-10">
              <small className="palette-group-title" role="status">
                {paletteResults.length >= 50
                  ? t("Mehr als 50 Treffer", "More than 50 hits")
                  : paletteResults.length === 1
                    ? t("1 Treffer", "1 hit")
                    : t(`${paletteResults.length} Treffer`, `${paletteResults.length} hits`)}
              </small>
              <Select aria-label={t("Sortierung", "Sort order")} className="palette-sort" value={sort} onChange={(e) => setSort(z.enum(["relevance", "edited", "created"]).parse(e.target.value))}>
                <option value="relevance">{t("Beste Treffer", "Best match")}</option>
                <option value="edited">{t("Zuletzt bearbeitet", "Last edited")}</option>
                <option value="created">{t("Zuletzt erstellt", "Recently created")}</option>
              </Select>
            </div>
          )}
          {paletteResults.length > 0 && (
            <div className="search-results palette-group" role="group" aria-label={t("Treffer", "Hits")}>
              {paletteResults.map((p, i) => {
                const path = resultPath(p);
                const pdf = pdfHit(p);
                return option(
                  items[recentPages.length + i],
                  recentPages.length + i,
                  <>
                    <PageIcon name={shownPageIcon(p.icon, p.kind === "comment" || p.kind === "file" ? "document" : p.kind)} />
                    <span {...(pdf ? { "data-pdf-src": pdf, "data-pdf": p.title } : {})}>
                      <span className="palette-title">
                        {p.kind === "comment" ? commentHitTitle(p.title, t) : p.title}
                        {p.alias && <span className="alias-hit text-secondary-text [font-weight:400]"> · {p.alias}</span>}
                      </span>
                      {p.pageTitle && (p.kind === "comment" || p.kind === "file") && (
                        <small className="search-context">
                          {p.kind === "comment" ? t(`Kommentar in ${p.pageTitle}`, `Comment in ${p.pageTitle}`) : t(`Datei in ${p.pageTitle}`, `File in ${p.pageTitle}`)}
                        </small>
                      )}
                      {(path.length > 0 || p.updatedAt) && (
                        <small className="palette-path" data-no-path={!path.length || undefined}>
                          {path.join(" / ")}
                          {p.updatedAt && (
                            <span className="palette-date-inline">
                              {path.length ? " · " : ""}
                              {edited(p.updatedAt)}
                            </span>
                          )}
                        </small>
                      )}
                      {p.snippet && (
                        <small className="search-snippet">
                          <SearchSnippet text={p.snippet} />
                        </small>
                      )}
                    </span>
                    <small className="palette-date">{edited(p.updatedAt)}</small>
                    {pdf && (
                      <button
                        type="button"
                        className="icon-button palette-side-panel"
                        aria-label={t(`„${p.title}“ im Seitenfenster öffnen`, `Open “${p.title}” in the side panel`)}
                        title={t("Im Seitenfenster öffnen", "Open in side panel")}
                        onClick={(e) => {
                          e.stopPropagation();
                          close();
                          openPdfPanel(pdf, p.title);
                        }}
                      >
                        <SidebarSimple size={16} />
                      </button>
                    )}
                  </>,
                );
              })}
            </div>
          )}
          {shownChat.length > 0 && (
            <div className="search-results palette-group chat-hits" role="group" aria-labelledby="palette-chat-title">
              <small className="palette-group-title" id="palette-chat-title">
                {t("Chat", "Chat")}
              </small>
              {shownChat.map((hit, i) =>
                option(
                  items[recentPages.length + paletteResults.length + i],
                  recentPages.length + paletteResults.length + i,
                  <>
                    <ChatCircleText size={18} aria-hidden="true" />
                    <span>
                      {hit.kind === "direct" ? t("Direktnachricht", "Direct message") : `#${hit.general ? t("Allgemein", "General") : hit.channelName}`}
                      <small className="palette-path">
                        {[hit.author, displayDateTime(new Date(hit.createdAt))].filter(Boolean).join(" · ")}
                      </small>
                      {hit.snippet && <small className="search-snippet">{hit.snippet}</small>}
                    </span>
                  </>,
                ),
              )}
            </div>
          )}
          {shownActions.length > 0 && (
            <div className="command-actions gap-fixed-2 palette-group" role="group" aria-labelledby="palette-actions-title">
              <small className="palette-group-title" id="palette-actions-title">
                {t("Aktionen", "Actions")}
              </small>
              {shownActions.map((action, i) =>
                option(
                  items[recentPages.length + paletteResults.length + shownChat.length + i],
                  recentPages.length + paletteResults.length + shownChat.length + i,
                  <>
                    <action.icon size={17} />
                    <span>{action.label}</span>
                  </>,
                ),
              )}
            </div>
          )}
          {searching && !paletteResults.length && !commandsOnly && <ListSkeleton rows={4} label={t("Suche läuft …", "Searching …")} />}
          {!items.length && !searching && !searchError && (
            <div className="empty-state text-center items-center small">
              {query.trim()
                ? t("Nichts gefunden.", "Nothing found.")
                : t("Suche nach Seiten, Einträgen, Kommentaren und Dateien – oder tippe > für Befehle.", "Search for pages, records, comments and files – or type > for commands.")}
            </div>
          )}
        </div>
        {showPreview && (
          <div key={showPreview.id} className="palette-preview-slot flex-[0_0_38%] min-h-[0] min-w-[0] m-[theme(--spacing-fixed-30)_0_var(--palette-inset)] [background:var(--bg)] overflow-auto overscroll-contain">
            <PalettePreview
              result={showPreview.result.kind === "comment" ? { ...showPreview.result, title: commentHitTitle(showPreview.result.title, t) } : showPreview.result}
              onOpen={() => runItem(showPreview)}
            />
          </div>
        )}
      </div>
      {!phone && (
        <div className="palette-shortcuts flex-none items-center gap-fixed-20 [border-top:theme(--spacing-fixed-1)_solid_var(--border)] p-[theme(--spacing-fixed-10)_calc(var(--palette-inset)+theme(--spacing-fixed-6))] [font-size:var(--text-sm)] text-muted-foreground">
          <span><kbd>↑ ↓</kbd> {t("Auswählen", "Select")}</span>
          <span><kbd>↵</kbd> {t("Öffnen", "Open")}</span>
          {tabsEnabled && !split && tab === null && previewItem && (
            <span><kbd>{isMacPlatform() ? "⌘" : "Ctrl"} ↵</kbd> {t("In neuem Tab öffnen", "Open in new tab")}</span>
          )}
          <span><kbd>&gt;</kbd> {t("Aktionen", "Actions")}</span>
        </div>
      )}
    </>
  );
}

// Comment hits are indexed with a German title (modules/search/search-index.ts).
function commentHitTitle(title: string, t: (de: string, en: string) => string) {
  const comment = title.match(/^Kommentar von (.+)$/);
  if (comment) return t(`Kommentar von ${comment[1]}`, `Comment by ${comment[1]}`);
  const inline = title.match(/^Textkommentar von (.+)$/);
  if (inline) return t(`Textkommentar von ${inline[1]}`, `Text comment by ${inline[1]}`);
  return title;
}
function SearchSnippet({ text }: { text: string }) {
  // Server marks hits with \u0002…\u0003; everything is rendered as text.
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

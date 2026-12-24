"use client";
// A collection's results (#86, #collection/<id>): the pages and records
// that match its query now, as a list or a table (title, type, space, tags,
// updated, creator – sortable). Worked out again on opening and whenever
// the workspace changes (the shell's refresh hands over a new bootstrap).
// 500 at a time; "Load more" appends the next page (#270).
import { displayDate } from "@/modules/shared/display-date";
import { useCallback, useMemo, useRef, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { CaretDown, CaretUp, Copy, FunnelSimple, ListBullets, PencilSimple, Rows, ShareNetwork, Table, Trash } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, PageIcon } from "@/modules/ui/ui/ui";
import { EmptyState } from "@/modules/ui/ui/ui-kit";
import { TagChip } from "@/modules/documents/ui/tag-picker";
import { pageLocationHash } from "@/modules/ui/page-location";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { typeName } from "@/modules/database-model/ui/collection-type-name";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import type { PageTag } from "@/modules/document-model/page-properties";
import type { CollectionInfo, CollectionItem } from "@/modules/search/collections";
import type { Bootstrap } from "@/modules/shared/types";

type Results = { collection: CollectionInfo; items: CollectionItem[]; total: number; truncated: boolean; nextOffset?: number | null; encryptedLeftOut: boolean };
type SortKey = "title" | "type" | "space" | "tags" | "updated" | "creator";

const zone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};
const VIEW_KEY = "flowplan:collection-view";
// One page of results; a refresh fetches everything loaded so far at once
// (up to the server's maximum per request).
const PAGE = 500,
  REFRESH_MAX = 5000;
const itemKey = (i: CollectionItem) => (i.rowId ? `${i.pageId}:${i.rowId}` : i.pageId);
const resultsUrl = (collectionId: string, offset: number, limit: number) =>
  `/api/collections/${collectionId}?${new URLSearchParams({ tz: zone(), offset: String(offset), limit: String(limit) })}`;
// Later pages after the first, without repeating one already there (the
// workspace may change between two pages).
function appendPage(prev: Results, next: Results): Results {
  const seen = new Set(prev.items.map(itemKey));
  return { ...next, items: [...prev.items, ...next.items.filter((i) => !seen.has(itemKey(i)))] };
}
function readView(): "list" | "table" {
  try {
    return localStorage.getItem(VIEW_KEY) === "table" ? "table" : "list";
  } catch {
    return "list";
  }
}
const when = (value: string | null) => {
  if (!value) return null;
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value.replace(" ", "T") : `${value.replace(" ", "T")}Z`);
  return Number.isFinite(date.getTime()) ? date : null;
};
export { typeName };

export function CollectionView({
  boot,
  collectionId,
  onOpen,
  onEdit,
  onDuplicate,
  onDelete,
}: {
  boot: Bootstrap;
  collectionId: string;
  onOpen: (pageId: string) => void;
  onEdit: (c: CollectionInfo) => void;
  onDuplicate: (c: CollectionInfo) => void;
  onDelete: (c: CollectionInfo) => void;
}) {
  const t = useT();
  const collection = boot.collections?.find((c) => c.id === collectionId);
  const [results, setResults] = useState<Results | null>(null),
    [failed, setFailed] = useState(false),
    [view, setView] = useState<"list" | "table">("list"),
    [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "updated", desc: true }),
    [loadingMore, setLoadingMore] = useState(false),
    [moreFailed, setMoreFailed] = useState(false);
  // How many results are shown (a refresh keeps them all), and which
  // request is current (a page answered after a refresh is dropped).
  const loaded = useRef(PAGE),
    active = useRef<AbortSignal | null>(null),
    opened = useRef<string | null>(null);
  // Again whenever the bootstrap changes (a change in the workspace, the
  // regular refresh) or the query does.
  const request = useMemo(() => ({ collectionId, boot, query: collection?.query }), [collectionId, boot, collection?.query]);
  const refresh = useCallback(async (signal: AbortSignal) => {
    active.current = signal;
    const want = Math.max(PAGE, Math.ceil(loaded.current / PAGE) * PAGE);
    const page = (offset: number, limit: number) =>
      api<Results>(resultsUrl(request.collectionId, offset, Math.min(limit, REFRESH_MAX)), undefined, {}, signal);
    let result = await page(0, want);
    while (!signal.aborted && result.nextOffset && result.items.length < want)
      result = appendPage(result, await page(result.nextOffset, want - result.items.length));
    return { request, result };
  }, [request]);
  useAbortableTask(refresh, {
    onStart() {
      if (opened.current === null) setView(readView());
      // A collection opened anew starts without the old one's results.
      if (opened.current !== collectionId) {
        opened.current = collectionId;
        loaded.current = PAGE;
        setResults(null);
      }
    },
    onSuccess(response) {
      if (response.request !== request) return;
      setResults(response.result);
      setFailed(false);
      setLoadingMore(false);
    },
    onError() {
      setFailed(true);
      setLoadingMore(false);
    },
  });
  const loadMore = () => {
    const signal = active.current;
    if (!results?.nextOffset || loadingMore || !signal || signal.aborted) return;
    setLoadingMore(true);
    setMoreFailed(false);
    api<Results>(resultsUrl(collectionId, results.nextOffset, PAGE), undefined, {}, signal)
      .then((next) => {
        if (signal.aborted) return;
        setResults((prev) => {
          const merged = prev ? appendPage(prev, next) : next;
          loaded.current = merged.items.length;
          return merged;
        });
      })
      .catch(() => !signal.aborted && setMoreFailed(true))
      .finally(() => !signal.aborted && setLoadingMore(false));
  };
  const tags = useMemo(() => new Map((boot.taxonomy?.tags ?? []).map((x) => [x.id, x])), [boot.taxonomy]);
  const spaceName = (id: string) => boot.spaces.find((s) => s.id === id)?.name ?? "";
  const items = useMemo(() => {
    const list = [...(results?.items ?? [])];
    const key = (i: CollectionItem): string => {
      switch (sort.key) {
        case "title":
          return i.title.toLocaleLowerCase();
        case "type":
          return typeName(i.type, t);
        case "space":
          return (boot.spaces.find((s) => s.id === i.spaceId)?.name ?? "").toLocaleLowerCase();
        case "tags":
          return i.tags.map((id) => tags.get(id)?.name ?? "").join(" ").toLocaleLowerCase();
        case "creator":
          return i.creatorName.toLocaleLowerCase();
        default:
          return i.updatedAt ?? "";
      }
    };
    list.sort((a, b) => key(a).localeCompare(key(b), LOCALE_TAG) * (sort.desc ? -1 : 1));
    return list;
  }, [results, sort, tags, boot.spaces, t]);
  const switchView = (next: "list" | "table") => {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {}
  };
  const href = (i: CollectionItem) => pageLocationHash({ pageId: i.pageId, ...(!!i.rowId && { rowId: i.rowId }) });
  const date = (value: string | null) => {
    const at = when(value);
    return at ? displayDate(at) : "";
  };
  const chips = (i: CollectionItem) =>
    i.tags
      .map((id) => tags.get(id))
      .filter((x): x is PageTag => !!x)
      .slice(0, 4)
      .map((x) => <TagChip key={x.id} tag={x} />);
  if (!collection)
    return (
      <div className="utility-content collection-view">
        <EmptyState
          icon={<FunnelSimple />}
          title={t("Sammlung nicht gefunden", "Collection not found")}
          text={t("Sie wurde gelöscht oder nicht mehr mit dir geteilt.", "It was deleted or is no longer shared with you.")}
        />
      </div>
    );
  const header = (key: SortKey, label: string) => (
    <th scope="col" aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : "none"}>
      <button type="button" onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key === "updated" }))}>
        {label}
        {sort.key === key && (sort.desc ? <CaretDown size={11} aria-hidden /> : <CaretUp size={11} aria-hidden />)}
      </button>
    </th>
  );
  const total = results?.total ?? 0;
  return (
    <div className="utility-content collection-view">
      <div className="utility-title collection-title">
        <span className="collection-title-icon inline-flex text-[length:theme(--spacing-fixed-28)] [line-height:1]" aria-hidden>
          {collection.icon || <FunnelSimple size={30} />}
        </span>
        <h1>{collection.name}</h1>
        <p>
          {!results
            ? failed
              ? t("Die Ergebnisse konnten nicht geladen werden. Lade die Seite neu.", "The results could not be loaded. Reload the page.")
              : t("Wird geladen …", "Loading …")
            : total === 1
              ? t("1 Treffer", "1 match")
              : t(`${total} Treffer`, `${total} matches`)}
          {collection.shared &&
            (collection.mine
              ? ` · ${t("Mit dem Arbeitsbereich geteilt", "Shared with the workspace")}`
              : ` · ${t(`Geteilt von ${collection.ownerName}`, `Shared by ${collection.ownerName}`)}`)}
        </p>
        <code className="collection-query" title={t("Abfrage", "Query")}>
          {collection.query}
        </code>
      </div>
      <div className="collection-toolbar flex flex-wrap items-center justify-between gap-fixed-8 m-[theme(--spacing-fixed-8)_0_theme(--spacing-fixed-12)]">
        <div className="segmented" role="group" aria-label={t("Darstellung", "Layout")}>
          <button type="button" aria-pressed={view === "list"} className={view === "list" ? "selected" : ""} onClick={() => switchView("list")}>
            <ListBullets size={15} aria-hidden /> {t("Liste", "List")}
          </button>
          <button type="button" aria-pressed={view === "table"} className={view === "table" ? "selected" : ""} onClick={() => switchView("table")}>
            <Table size={15} aria-hidden /> {t("Tabelle", "Table")}
          </button>
        </div>
        <span className="collection-toolbar-actions flex flex-wrap gap-fixed-6">
          {collection.canEdit && (
            <button type="button" className="button compact" onClick={() => onEdit(collection)}>
              <PencilSimple size={15} aria-hidden /> {t("Filter bearbeiten", "Edit filters")}
            </button>
          )}
          {!collection.mine && (
            <button type="button" className="button compact" onClick={() => onDuplicate(collection)}>
              <Copy size={15} aria-hidden /> {t("Als meine Sammlung duplizieren", "Duplicate as my collection")}
            </button>
          )}
          {collection.canEdit && (
            <button type="button" className="button compact" onClick={() => onDelete(collection)}>
              <Trash size={15} aria-hidden /> {t("Löschen", "Delete")}
            </button>
          )}
        </span>
      </div>
      {results?.encryptedLeftOut && (
        <p className="collection-note p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] rounded-[theme(--spacing-fixed-8)] [background:var(--surface)] text-secondary-text [font-size:var(--text-md)]" role="note">
          {t(
            "Ende-zu-Ende-verschlüsselte Bereiche werden nicht durchsucht – der Server kann ihren Inhalt nicht lesen.",
            "End-to-end encrypted spaces are not searched – the server cannot read their content.",
          )}
        </p>
      )}
      {results && !items.length && (
        <EmptyState
          icon={<FunnelSimple />}
          title={t("Nichts gefunden", "Nothing found")}
          text={t("Neue und geänderte Seiten, die passen, erscheinen hier von selbst.", "New and changed pages that match appear here by themselves.")}
        />
      )}
      {items.length > 0 && view === "list" && (
        <ul className="tag-view-pages collection-list" aria-label={t("Treffer", "Matches")}>
          {items.map((i) => (
            <li key={i.rowId ?? i.pageId}>
              <a
                className="utility-row flex items-center tag-view-page"
                href={href(i)}
                onClick={(e) => {
                  if (i.rowId || e.metaKey || e.ctrlKey) return;
                  e.preventDefault();
                  onOpen(i.pageId);
                }}
              >
                {i.type === "record" ? i.icon ? <PageIcon name={i.icon} /> : <Rows size={18} aria-hidden /> : <PageIcon name={shownPageIcon(i.icon, i.type)} />}
                <strong>
                  {i.title || t("Ohne Titel", "Untitled")}
                  <small>
                    {typeName(i.type, t)}
                    {i.database ? ` · ${i.database}` : ""}
                    {spaceName(i.spaceId) ? ` · ${spaceName(i.spaceId)}` : ""}
                    {i.updatedAt ? ` · ${date(i.updatedAt)}` : ""}
                  </small>
                </strong>
                <span className="tag-view-page-tags">{chips(i)}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {items.length > 0 && view === "table" && (
        <div className="collection-table-wrap max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label={t("Treffer als Tabelle", "Matches as a table")}>
          <table className="collection-table w-full min-w-fixed-640 border-collapse [font-size:var(--text-md)]">
            <thead>
              <tr>
                {header("title", t("Titel", "Title"))}
                {header("type", t("Art", "Type"))}
                {header("space", t("Bereich", "Space"))}
                {header("tags", t("Tags", "Tags"))}
                {header("updated", t("Geändert", "Updated"))}
                {header("creator", t("Erstellt von", "Created by"))}
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.rowId ?? i.pageId}>
                  <td>
                    <a
                      href={href(i)}
                      onClick={(e) => {
                        if (i.rowId || e.metaKey || e.ctrlKey) return;
                        e.preventDefault();
                        onOpen(i.pageId);
                      }}
                    >
                      {i.title || t("Ohne Titel", "Untitled")}
                    </a>
                    {i.database && <small> · {i.database}</small>}
                  </td>
                  <td>{typeName(i.type, t)}</td>
                  <td>{spaceName(i.spaceId)}</td>
                  <td>
                    <span className="collection-table-tags inline-flex flex-wrap gap-fixed-4">{chips(i)}</span>
                  </td>
                  <td>
                    <time dateTime={when(i.updatedAt)?.toISOString()}>{date(i.updatedAt)}</time>
                  </td>
                  <td>{i.creatorName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {results?.truncated && (
        <div className="collection-load-more flex flex-wrap items-center justify-between gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] mt-fixed-12">
          <p className="muted collection-more flex items-center gap-fixed-6" aria-live="polite">
            {t(`${results.items.length} von ${results.total} Treffern`, `${results.items.length} of ${results.total} matches`)}
            {moreFailed && ` · ${t("Weitere Treffer konnten nicht geladen werden. Versuche es noch einmal.", "More matches could not be loaded. Try again.")}`}
          </p>
          <button type="button" className="button compact" onClick={loadMore} disabled={loadingMore} aria-busy={loadingMore}>
            {loadingMore ? t("Wird geladen …", "Loading …") : t("Mehr laden", "Load more")}
          </button>
        </div>
      )}
      {collection.shared && !collection.mine && (
        <p className="muted collection-more flex items-center gap-fixed-6">
          <ShareNetwork size={13} aria-hidden /> {t("Du siehst nur die Treffer, die du lesen darfst.", "You only see the matches you may read.")}
        </p>
      )}
    </div>
  );
}

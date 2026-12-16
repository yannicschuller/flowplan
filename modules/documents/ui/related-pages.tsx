"use client";
// "Verwandte Seiten" beside a page or record (GET /api/related) and the
// hint "Ähnliche Einträge gibt es schon" while naming a new page or record
// (GET /api/related?title=…). Both only show what the person may read
// (modules/documents/related-pages.ts).
//
// Below a record's properties the list folds like them (a chevron, "Verwandte
// Seiten · 3"): folded unless the person opened it, one choice per database
// kept in the account (modules/document-model/page-view-prefs.ts, command
// database.collapseRelated).
//
// Below a page it folds the same way (#1201), but open unless the person
// folded it: one choice for all pages, kept in the account
// (modules/shared/discovery-folds.ts, command profile.discoveryFold).
import { documentFailed } from "./document-action";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { useId, useState } from "react";
import { usePanelQuery, useQuerySession, waitForInput } from "@/modules/ui/ui/query-boundary";
import { CaretRight, Sparkle, Warning } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, PageIcon } from "@/modules/ui/ui/ui";
import { appCache, pageKey } from "@/modules/shared/swr-cache";
import { pageLocationHash } from "@/modules/ui/page-location";
import type { RelatedItem, RelatedReason, SimilarItem } from "@/modules/documents/related-pages";
import { recordPart } from "@/modules/databases/record-context-client";
import type { JsonValue } from "@/modules/shared/json-value";
import { saveDiscoveryFold, useDiscoveryFolds } from "@/modules/document-model/discovery-folds-client";
import type { z } from "zod";

const command = (body: z.core.$loose["in"]) => api("/api/command", body);

const go = (pageId: string, rowId?: string) => {
  location.hash = pageLocationHash({ pageId, rowId });
};

// Choices made in this tab, per database, ahead of database data that may
// still be cached from before.
const foldChoices = new Map<string, boolean>();

export function RelatedPages({
  pageId,
  rowId,
  onOpen = go,
  fold,
  pageFold,
}: {
  pageId: string;
  rowId?: string;
  onOpen?: (pageId: string, rowId?: string) => void;
  // Below a record: foldable, with the person's stored choice for the
  // database (null or undefined: none – folded).
  fold?: { choice: boolean | null | undefined };
  // Below a page: foldable, with the person's one choice for all pages
  // (open unless folded).
  pageFold?: boolean;
}) {
  const t = useT();
  const bodyId = useId();
  const key = JSON.stringify([useQuerySession()?.accountId, pageId]);
  const [toggled, setToggled] = useState<{ key: string; collapsed: boolean } | null>(null);
  const pageFolded = useDiscoveryFolds().related;
  const collapsed = fold ? ((toggled?.key === key ? toggled.collapsed : foldChoices.get(key)) ?? fold.choice ?? true) : !!pageFold && pageFolded;
  const { data } = usePanelQuery(["related", pageId, rowId], async (signal) => {
    type Related = { items: RelatedItem[]; semantic: boolean };
    const params = new URLSearchParams({ page: pageId, ...(!!rowId && { row: rowId }) });
    const own = async (): Promise<Related | null> => {
      signal.throwIfAborted();
      const response = await fetch(`/api/related?${params}`, { cache: "no-store", signal });
      return response.ok ? response.json() : null;
    };
    // The shared record request can still serve other panels after this one closes.
    const related = rowId ? await recordPart(pageId, rowId, "related", own) : await own();
    return Array.isArray(related?.items) ? related : null;
  });
  if (!data?.items.length) return null;
  const reason = (r: RelatedReason) =>
    ({
      meaning: t("ähnlicher Inhalt", "similar content"),
      link: t("verlinkt", "linked"),
      backlink: t("verlinkt hierher", "links here"),
      "shared-links": t("gleiche Verweise", "shared links"),
      tags: t("gleiche Tags", "same tags"),
      title: t("ähnlicher Titel", "similar title"),
    })[r];
  const toggle = () => {
    const next = !collapsed;
    if (!fold) {
      saveDiscoveryFold(command, "related", next).catch(documentFailed);
      return;
    }
    foldChoices.set(key, next);
    setToggled({ key, collapsed: next });
    // The kept copy of the database opens records the same way next time.
    const cache = appCache();
    const kept = cache.get<Record<string, JsonValue | undefined>>(pageKey(pageId));
    if (kept)
      cache.set(pageKey(pageId), { ...kept.value, recordRelatedCollapsed: next }, { version: kept.version, policy: kept.persist ? "persist" : "memory" });
    // Stored in the account; a failure (offline) keeps it for this tab.
    api("/api/command", { action: "database.collapseRelated", pageId, collapsed: next }).catch(documentFailed);
  };
  const heading = t("Verwandte Seiten", "Related pages");
  if (fold || pageFold)
    return (
      <section className={`related-pages foldable${collapsed ? " collapsed" : ""}`} aria-label={heading}>
        <h3>
          <button
            type="button"
            className="related-pages-toggle flex items-center gap-fixed-6 max-w-full -ml-fixed-6 whitespace-nowrap"
            aria-expanded={!collapsed}
            aria-controls={bodyId}
            title={collapsed ? t("Verwandte Seiten ausklappen", "Expand related pages") : t("Verwandte Seiten einklappen", "Collapse related pages")}
            onClick={toggle}
          >
            <CaretRight size={13} weight="bold" className="page-properties-caret" aria-hidden />
            <span className="related-pages-label [font-weight:500]">{heading}</span>{" "}
            <span className="related-pages-count">· {data.items.length}</span>
          </button>
          {!collapsed && data.semantic && (
            <small className="muted" title={t("Gefunden über die Suche nach Bedeutung", "Found through meaning search")}>
              <Sparkle size={12} aria-hidden /> {t("nach Bedeutung", "by meaning")}
            </small>
          )}
        </h3>
        <ul id={bodyId} hidden={collapsed}>
          {data.items.map((item) => (
            <li key={`${item.pageId}/${item.rowId || ""}`}>
              <button type="button" className="related-page flex items-center justify-start w-full min-w-[0] p-[theme(--spacing-fixed-5)_theme(--spacing-fixed-6)] text-left" onClick={() => onOpen(item.pageId, item.rowId)}>
                <PageIcon name={shownPageIcon(item.icon, item.kind)} />
                <span className="related-title">{item.title || t("Ohne Titel", "Untitled")}</span>
                {item.pageTitle && <small>{item.pageTitle}</small>}
                <small className="muted">{item.reasons.slice(0, 2).map(reason).join(" · ")}</small>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  return (
    <section className="related-pages" aria-label={t("Verwandte Seiten", "Related pages")}>
      <h3>
        {t("Verwandte Seiten", "Related pages")}
        {data.semantic && (
          <small className="muted" title={t("Gefunden über die Suche nach Bedeutung", "Found through meaning search")}>
            {" "}
            <Sparkle size={12} aria-hidden /> {t("nach Bedeutung", "by meaning")}
          </small>
        )}
      </h3>
      <ul>
        {data.items.map((item) => (
          <li key={`${item.pageId}/${item.rowId || ""}`}>
            <button type="button" className="related-page flex items-center justify-start w-full min-w-[0] p-[theme(--spacing-fixed-5)_theme(--spacing-fixed-6)] text-left" onClick={() => onOpen(item.pageId, item.rowId)}>
              <PageIcon name={shownPageIcon(item.icon, item.kind)} />
              <span className="related-title">{item.title || t("Ohne Titel", "Untitled")}</span>
              {item.pageTitle && <small>{item.pageTitle}</small>}
              <small className="muted">{item.reasons.slice(0, 2).map(reason).join(" · ")}</small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// While a title is typed: existing pages (or records of `databaseId`) with
// a similar title, debounced.
export function DuplicateHint({
  workspaceId,
  title,
  databaseId,
  excludePageId,
  excludeRowId,
  onOpen = go,
}: {
  workspaceId: string;
  title: string;
  databaseId?: string;
  excludePageId?: string;
  excludeRowId?: string;
  onOpen?: (pageId: string, rowId?: string) => void;
}) {
  const t = useT();
  const text = title.trim().slice(0, 300);
  const { data: items = [] } = usePanelQuery<SimilarItem[]>(
    ["duplicate", workspaceId, text, databaseId, excludePageId, excludeRowId],
    async (signal) => {
      await waitForInput(signal, 400);
      const params = new URLSearchParams({
        workspace: workspaceId,
        title: text,
        ...(!!databaseId && { database: databaseId }),
        ...(!!excludePageId && { exclude: excludePageId }),
        ...(!!excludeRowId && { excludeRow: excludeRowId }),
      });
      const response = await fetch(`/api/related?${params}`, { cache: "no-store", signal });
      const result = response.ok ? await response.json() : null;
      return Array.isArray(result?.items) ? result.items : [];
    },
    text.length >= 4,
  );
  if (!items.length) return null;
  return (
    <div className="duplicate-hint flex flex-wrap items-center gap-fixed-4 p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-10)] rounded-[theme(--spacing-fixed-8)] [background:var(--surface)] text-secondary-text [font-size:var(--text-md)]" role="status">
      <Warning size={14} aria-hidden /> {t("Ähnliche Einträge gibt es schon:", "Similar entries already exist:")}{" "}
      {items.map((item, i) => (
        <span key={`${item.pageId}/${item.rowId || ""}`}>
          {i > 0 && ", "}
          <button type="button" className="text-button" onClick={() => onOpen(item.pageId, item.rowId)}>
            {item.title}
          </button>
          {item.pageTitle && !databaseId && <small className="muted"> ({item.pageTitle})</small>}
        </span>
      ))}
    </div>
  );
}

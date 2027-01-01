"use client";
// The knowledge-base blocks' lists and settings (#807), loaded only on pages
// with such a block (components/page-blocks-node.tsx; read-only views mount
// them with mountPageBlocks):
// - the table of contents: the page's headings, live while it is edited;
// - the sub-pages and "recently updated": from GET /api/page-list for
//   whoever reads the page (each reader sees only what they may open),
//   fetched again when the settings change and when the workspace's live
//   signal says pages or the tree changed (debounced).
// - the library block (#1980, components/library-nav.tsx): the same way.
// - "Verlinkt von" and "Nicht verlinkte Erwähnungen" (#2011): the lists
//   below the page or record, with the same choices of the reader.
// Published pages and share links show no sub-pages, recent pages, links
// from elsewhere or mentions; their
// library blocks come as lists of the pages they serve.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { createRoot } from "react-dom/client";
import type { Editor } from "@tiptap/core";
import { GearSix } from "@phosphor-icons/react";
import { LocaleProvider, useLocale, useT } from "./i18n";
import { useLinkTargetsVersion } from "./page-link-icons-store";
import { api, PageIcon } from "./ui";
import { Select } from "./select";
import { loadView } from "./load-view";
import { relativeTime } from "./home/format";
import { shownPageIcon } from "@/lib/page-link-icons";
import { PAGE_LOCALE } from "@/lib/locale-tag";
import { shownText } from "@/lib/shown-text";
import { prefersReducedMotion } from "@/lib/motion";
import { RECENT_LIMITS, libraryNavAttribute, recentAttribute, recentConfig, subPagesAttribute, subPagesConfig, tocLevel } from "@/lib/page-blocks";
import type { DiscoveryBlock } from "@/lib/page-blocks";
import { discoveryBlockOf } from "@/lib/page-blocks-node";
import { useDiscoveryListsSaved } from "@/lib/discovery-lists-client";
import { pageLocationHash } from "@/lib/page-location";
import { DiscoveryGroups } from "./discovery-groups";
import { MentionList } from "./unlinked-mentions";
import type { DiscoveryBlockEntry, PageListItem, PageListResult } from "@/lib/page-blocks-server";

export type PageBlockKind = "toc" | "sub-pages" | "recent" | "library" | DiscoveryBlock;
type ListKind = Exclude<PageBlockKind, "toc">;
const loading = () => <div className="page-list-loading" aria-busy="true" />;
const LibraryNavView = dynamic(() => loadView(() => import("./library-nav")), { ssr: false, loading });
const LibraryNavSettings = dynamic(() => loadView(() => import("./library-nav").then((m) => m.LibraryNavSettings)), { ssr: false, loading });
type Heading = { level: number; text: string; go: () => void };

// Refreshes after a live signal come at most this often.
const LIVE_DELAY_MS = 800,
  LIVE_GAP_MS = 4000;

// The headings of the page: from the editor while it is edited, from the
// rendered document otherwise (not those inside the block itself).
function useHeadings(max: number, editor?: Editor | null, root?: HTMLElement | null, self?: HTMLElement | null): Heading[] {
  const read = useCallback((): Heading[] => {
    if (editor && !editor.isDestroyed) {
      const found: Heading[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name !== "heading") return true;
        const level = Number(node.attrs.level) || 1;
        const text = shownText(node).trim();
        if (level <= max && text)
          found.push({
            level,
            text,
            go: () => (editor.view.nodeDOM(pos) as HTMLElement | null)?.scrollIntoView?.({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" }),
          });
        return false;
      });
      return found;
    }
    if (!root) return [];
    return Array.from(root.querySelectorAll<HTMLElement>("h1,h2,h3,h4"))
      .filter((h) => !self?.contains(h) && Number(h.tagName[1]) <= max && h.textContent?.trim())
      .map((h) => ({ level: Number(h.tagName[1]), text: h.textContent!.trim(), go: () => h.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" }) }));
  }, [editor, root, self, max]);
  const [headings, setHeadings] = useState<Heading[]>(read);
  // Who may read what is behind a link in a heading.
  const links = useLinkTargetsVersion();
  useEffect(() => {
    setHeadings(read());
    if (!editor) return;
    let timer: number | null = null;
    const update = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        setHeadings(read());
      }, 200);
    };
    editor.on("update", update);
    return () => {
      editor.off("update", update);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [editor, read, links]);
  return headings;
}

// The list of a sub-page or "recently updated" block, for this reader.
function usePageList(pageId: string, kind: ListKind, config: string, rowId?: string) {
  const [result, setResult] = useState<PageListResult | null>(null);
  const [error, setError] = useState("");
  const request = useRef(0);
  const load = useCallback(async () => {
    if (!pageId) return;
    const mine = ++request.current;
    try {
      const result = await api<PageListResult>(`/api/page-list?${new URLSearchParams({ page: pageId, kind, config, ...(rowId ? { row: rowId } : {}) })}`);
      if (mine !== request.current) return;
      setResult(result);
      setError("");
    } catch (e) {
      if (mine === request.current) setError((e as Error).message);
    }
  }, [pageId, kind, config, rowId]);
  // What the reader leaves out of these lists changed (#2011).
  const saved = useDiscoveryListsSaved();
  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load, saved]);
  // The workspace's live signal: pages or the tree changed somewhere.
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    let timer: number | null = null,
      last = 0;
    const changed = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        if (document.visibilityState === "hidden") return;
        last = Date.now();
        void loadRef.current();
      }, Math.max(LIVE_DELAY_MS, last + LIVE_GAP_MS - Date.now()));
    };
    window.addEventListener("flowplan:workspace-changed", changed);
    return () => {
      window.removeEventListener("flowplan:workspace-changed", changed);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);
  return { result, error, reload: load };
}

function PageLink({ item, detail }: { item: PageListItem; detail?: string }) {
  const t = useT();
  return (
    <li data-depth={item.depth}>
      <a href={`/#page=${item.id}`}>
        <PageIcon name={shownPageIcon(item.icon, item.kind)} size={16} />
        <span>{item.title || t("Ohne Titel", "Untitled")}</span>
      </a>
      {detail && <span className="page-list-detail">{detail}</span>}
    </li>
  );
}

export default function PageBlockView({
  kind,
  pageId,
  rowId,
  config,
  editable,
  editor,
  root,
  startOpen = false,
  onChange,
}: {
  kind: PageBlockKind;
  pageId: string;
  // The record whose text holds the block (of the database `pageId`).
  rowId?: string;
  config: string;
  editable: boolean;
  editor?: Editor | null;
  // Read-only views: the document, for its headings.
  root?: HTMLElement | null;
  startOpen?: boolean;
  onChange?: (config: string) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState(startOpen && editable);
  const self = useRef<HTMLDivElement>(null);
  const [named, setNamed] = useState("");
  const discovery = kind === "backlinks" || kind === "mentions" ? kind : null;
  const title = discovery ? (discovery === "mentions" ? t("Nicht verlinkte Erwähnungen", "Unlinked mentions") : rowId ? t("Verknüpft von", "Linked from") : t("Verlinkt von", "Linked from")) : kind === "library" ? named || t("Buch oder Regal", "Book or shelf") : kind === "toc" ? t("Inhaltsverzeichnis", "Table of contents") : kind === "sub-pages" ? t("Unterseiten", "Sub-pages") : t("Zuletzt geändert", "Recently updated");
  return (
    <div className="page-list-view" ref={self}>
      <div className="page-list-head">
        <span className="page-list-title">{title}</span>
        {/* How the two lists of #2011 show is the reader's choice (Settings → Appearance & language). */}
        {editable && onChange && !discovery && (
          <button type="button" className="icon-button" aria-expanded={open} aria-label={t("Einstellungen", "Settings")} title={t("Einstellungen", "Settings")} onClick={() => setOpen(!open)}>
            <GearSix size={15} />
          </button>
        )}
      </div>
      {open && editable && onChange && !discovery && (kind === "library" ? <LibraryNavSettings pageId={pageId} config={config} onChange={onChange} /> : <Settings kind={kind as "toc" | "sub-pages" | "recent"} config={config} onChange={onChange} />)}
      {kind === "toc" ? (
        <TocList max={tocLevel(config)} editor={editor} root={root} self={self.current} />
      ) : discovery ? (
        <DiscoveryList list={discovery} pageId={pageId} rowId={rowId} editable={editable} />
      ) : (
        <PageList kind={kind as Exclude<ListKind, DiscoveryBlock>} pageId={pageId} config={config} locale={locale} editable={editable} onTitle={setNamed} />
      )}
    </div>
  );
}

function TocList({ max, editor, root, self }: { max: number; editor?: Editor | null; root?: HTMLElement | null; self: HTMLElement | null }) {
  const t = useT();
  const headings = useHeadings(max, editor, root, self);
  if (!headings.length) return <p className="page-list-empty">{t("Noch keine Überschriften", "No headings yet")}</p>;
  const top = Math.min(...headings.map((h) => h.level));
  return (
    <ul className="page-list" aria-label={t("Inhaltsverzeichnis", "Table of contents")}>
      {headings.map((h, i) => (
        <li key={i} data-depth={h.level - top}>
          <a
            href="#"
            onClick={(event) => {
              event.preventDefault();
              h.go();
            }}
          >
            {h.text}
          </a>
        </li>
      ))}
    </ul>
  );
}

// "Verlinkt von" or "Nicht verlinkte Erwähnungen" of the page or record.
function DiscoveryList({ list, pageId, rowId, editable }: { list: DiscoveryBlock; pageId: string; rowId?: string; editable: boolean }) {
  const t = useT();
  const { result, error, reload } = usePageList(pageId, list, "", rowId);
  const [failed, setFailed] = useState("");
  if (error) return <p className="page-list-empty">{error}</p>;
  if (!result) return loading();
  const entries = result.entries ?? [];
  if (!entries.length) return <p className="page-list-empty">{list === "mentions" ? t("Keine Erwähnungen ohne Link", "No mentions without a link") : t("Noch nichts verlinkt hierher", "Nothing links here yet")}</p>;
  if (list === "mentions")
    return (
      <div className="unlinked-mentions">
        {failed && <p className="page-list-empty" role="alert">{failed}</p>}
        <MentionList
          mentions={entries.map((e) => ({ ...e, snippet: e.snippet || "" }))}
          target={{ pageId, rowId }}
          editable={editable}
          onOpen={(id, row) => {
            location.hash = pageLocationHash({ pageId: id, rowId: row });
          }}
          onLinked={reload}
          onError={setFailed}
        />
      </div>
    );
  return (
    <DiscoveryGroups list="backlinks" items={entries}>
      {(items, grouped) => (
        <ul className="page-list">
          {items.map((entry) => (
            <EntryLink key={`${entry.id}-${entry.rowId || ""}-${entry.field || ""}`} entry={entry} detail={[grouped === "database" ? "" : entry.pageTitle, entry.field].filter(Boolean).join(" · ")} />
          ))}
        </ul>
      )}
    </DiscoveryGroups>
  );
}
function EntryLink({ entry, detail }: { entry: DiscoveryBlockEntry; detail: string }) {
  const t = useT();
  return (
    <li>
      <a href={`/${pageLocationHash({ pageId: entry.id, rowId: entry.rowId })}`}>
        <PageIcon name={shownPageIcon(entry.icon, entry.kind)} size={16} />
        <span>{entry.title || t("Ohne Titel", "Untitled")}</span>
      </a>
      {detail && <span className="page-list-detail">{detail}</span>}
    </li>
  );
}

function PageList({ kind, pageId, config, locale, editable, onTitle }: { kind: Exclude<ListKind, DiscoveryBlock>; pageId: string; config: string; locale: ReturnType<typeof useLocale>; editable: boolean; onTitle: (title: string) => void }) {
  const t = useT();
  const normalized = useMemo(() => (kind === "sub-pages" ? subPagesAttribute(config) : kind === "library" ? libraryNavAttribute(config) : recentAttribute(config)), [kind, config]);
  const { result, error } = usePageList(pageId, kind, normalized);
  const [clock] = useState(() => Date.now());
  if (error) return <p className="page-list-empty">{error}</p>;
  if (!result) return loading();
  if (kind === "library") return result.library ? <LibraryNavView nav={result.library} config={normalized} clock={clock} editable={editable} onTitle={onTitle} /> : null;
  const { items } = result;
  if (!items.length) return <p className="page-list-empty">{kind === "sub-pages" ? t("Keine Unterseiten", "No sub-pages") : t("Keine Seiten", "No pages")}</p>;
  return (
    <ul className="page-list">
      {items.map((item) => (
        <PageLink key={item.id} item={item} detail={kind === "recent" ? [item.editor, relativeTime(item.updatedAt, clock, locale)].filter(Boolean).join(" · ") : undefined} />
      ))}
    </ul>
  );
}

function Settings({ kind, config, onChange }: { kind: "toc" | "sub-pages" | "recent"; config: string; onChange: (config: string) => void }) {
  const t = useT();
  if (kind === "toc")
    return (
      <div className="page-list-settings">
        <label>
          {t("Ebenen", "Levels")}
          <Select value={String(tocLevel(config))} onChange={(e) => onChange(e.target.value)}>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {t(`Bis Überschrift ${n}`, `Down to heading ${n}`)}
              </option>
            ))}
          </Select>
        </label>
      </div>
    );
  if (kind === "sub-pages") {
    const c = subPagesConfig(config);
    const set = (next: Partial<typeof c>) => onChange(subPagesAttribute({ ...c, ...next }));
    return (
      <div className="page-list-settings">
        <label>
          {t("Tiefe", "Depth")}
          <Select value={String(c.depth)} onChange={(e) => set({ depth: Number(e.target.value) as 1 | 2 | 3 })}>
            {[1, 2, 3].map((n) => (
              <option key={n} value={n}>
                {n === 1 ? t("Nur direkte Unterseiten", "Direct sub-pages only") : t(`${n} Ebenen`, `${n} levels`)}
              </option>
            ))}
          </Select>
        </label>
        <label>
          {t("Sortierung", "Sort||noun")}
          <Select value={c.sort} onChange={(e) => set({ sort: e.target.value as typeof c.sort })}>
            <option value="tree">{t("Wie im Seitenbaum", "As in the page tree")}</option>
            <option value="title">{t("Nach Titel", "By title")}</option>
            <option value="updated">{t("Zuletzt geändert zuerst", "Last changed first")}</option>
          </Select>
        </label>
        <label>
          {t("Nur mit Tag", "Only with tag")}
          <input type="text" defaultValue={c.tag} maxLength={100} placeholder={t("Alle", "All")} onBlur={(e) => set({ tag: e.target.value })} onKeyDown={(e) => e.key === "Enter" && set({ tag: e.currentTarget.value })} />
        </label>
      </div>
    );
  }
  const c = recentConfig(config);
  const set = (next: Partial<typeof c>) => onChange(recentAttribute({ ...c, ...next }));
  return (
    <div className="page-list-settings">
      <label>
        {t("Wo", "Where")}
        <Select value={c.scope} onChange={(e) => set({ scope: e.target.value as typeof c.scope })}>
          <option value="space">{t("Dieser Bereich", "This space")}</option>
          <option value="workspace">{t("Ganzer Arbeitsbereich", "Whole workspace")}</option>
        </Select>
      </label>
      <label>
        {t("Anzahl", "Number||count")}
        <Select value={String(c.limit)} onChange={(e) => set({ limit: Number(e.target.value) })}>
          {RECENT_LIMITS.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </Select>
      </label>
      <label className="page-list-check">
        <input type="checkbox" checked={c.journal} onChange={(e) => set({ journal: e.target.checked })} />
        {t("Journaltage zeigen", "Show journal days")}
      </label>
    </div>
  );
}

// Read-only views (components/read-only-document.tsx): every block of the
// document drawn into its element. `lists`: false on published pages and
// share links – they show no sub-pages or recent pages.
export function mountPageBlocks(root: HTMLElement, pageId: string, lists: boolean, rowId?: string) {
  const handles: { unmount(): void }[] = [];
  for (const element of root.querySelectorAll<HTMLElement>("[data-toc-block],[data-sub-pages],[data-recent-pages],[data-library-nav]")) {
    const kind: PageBlockKind = element.hasAttribute("data-toc-block") ? "toc" : element.hasAttribute("data-sub-pages") ? "sub-pages" : element.hasAttribute("data-library-nav") ? "library" : (discoveryBlockOf(element.getAttribute("data-recent-pages")) ?? "recent");
    if (kind !== "toc" && !lists) continue;
    const config = element.getAttribute(kind === "toc" ? "data-toc-block" : kind === "sub-pages" ? "data-sub-pages" : kind === "library" ? "data-library-nav" : "data-recent-pages") || "";
    const view = createRoot(element);
    view.render(
      <LocaleProvider locale={PAGE_LOCALE}>
        <PageBlockView kind={kind} pageId={pageId} rowId={rowId} config={config} editable={false} root={root} />
      </LocaleProvider>,
    );
    handles.push(view);
  }
  return { destroy: () => handles.forEach((handle) => handle.unmount()) };
}

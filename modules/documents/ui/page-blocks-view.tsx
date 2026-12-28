"use client";
// The knowledge-base blocks' lists and settings (#807), loaded only on pages
// with such a block (modules/documents/ui/page-blocks-node.tsx; read-only views mount
// them with mountPageBlocks):
// - the table of contents: the page's headings, live while it is edited;
// - the sub-pages and "recently updated": from GET /api/page-list for
//   whoever reads the page (each reader sees only what they may open),
//   fetched again when the settings change and when the workspace's live
//   signal says pages or the tree changed (debounced).
// Published pages and share links show no sub-pages or recent pages.
import { z } from "zod";
import { documentError, documentFailed } from "./document-action";
import { useEffectEvent, useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { createRoot } from "react-dom/client";
import type { Editor } from "@tiptap/core";
import { GearSix } from "@phosphor-icons/react";
import { LocaleProvider, useLocale, useT } from "@/modules/i18n/ui/i18n";
import { api, PageIcon } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { relativeTime } from "@/modules/ui/ui/format";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { PAGE_LOCALE } from "@/modules/i18n/locale-tag";
import { RECENT_LIMITS, recentAttribute, recentConfig, subPagesAttribute, subPagesConfig, tocLevel } from "@/modules/document-model/page-blocks";
import type { PageListItem, PageListResult } from "@/modules/document-model/page-blocks-server";

export type PageBlockKind = "toc" | "sub-pages" | "recent";
type Heading = { level: number; text: string; go: () => void };

// Refreshes after a live signal come at most this often.
const LIVE_DELAY_MS = 800,
  LIVE_GAP_MS = 4000;

// The headings of the page: from the editor while it is edited, from the
// rendered document otherwise (not those inside the block itself).
function readHeadings(max: number, editor?: Editor | null, root?: HTMLElement | null, self?: HTMLElement | null): Heading[] {
  if (editor && !editor.isDestroyed) {
    const found: Heading[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name !== "heading") return true;
      const level = Number(node.attrs.level) || 1;
      const text = node.textContent.trim();
      if (level <= max && text)
        found.push({
          level,
          text,
          go: () => {
            const element = editor.view.nodeDOM(pos);
            if (element instanceof Element) element.scrollIntoView?.({ block: "start", behavior: "smooth" });
          },
        });
      return false;
    });
    return found;
  }
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("h1,h2,h3,h4"))
    .filter((h) => !self?.contains(h) && Number(h.tagName[1]) <= max && h.textContent?.trim())
    .map((h) => ({ level: Number(h.tagName[1]), text: h.textContent!.trim(), go: () => h.scrollIntoView({ block: "start", behavior: "smooth" }) }));
}

function useHeadings(max: number, editor?: Editor | null, root?: HTMLElement | null, self?: HTMLElement | null): Heading[] {
  const [headings, setHeadings] = useState(() => readHeadings(max, editor, root, self));
  useSubscription(() => {
    setHeadings(readHeadings(max, editor, root, self));
    if (!editor) return () => {};
    let timer: number | null = null;
    const update = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        setHeadings(readHeadings(max, editor, root, self));
      }, 200);
    };
    editor.on("update", update);
    return () => {
      editor.off("update", update);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [editor, max, root, self]);
  return headings;
}

// The list of a sub-page or "recently updated" block, for this reader.
function usePageList(pageId: string, kind: "sub-pages" | "recent", config: string) {
  const [items, setItems] = useState<PageListItem[] | null>(null);
  const [error, setError] = useState("");
  const request = useRef(0);
  const url = pageId ? `/api/page-list?${new URLSearchParams({ page: pageId, kind, config })}` : null;
  const load = useEffectEvent(async (endpoint = url) => {
    if (!endpoint) return;
    const mine = ++request.current;
    try {
      const result = await api<PageListResult>(endpoint);
      if (mine !== request.current) return;
      setItems(result.items);
      setError("");
    } catch (e) {
      if (mine === request.current) setError(documentError(e));
    }
  });
  useSubscription(() => {
    const timer = setTimeout(() => load(url).catch(documentFailed), 250);
    return () => {
      request.current++;
      clearTimeout(timer);
    };
  }, [url]);
  // The workspace's live signal: pages or the tree changed somewhere.
  useSubscription(() => {
    let timer: number | null = null,
      last = 0;
    const changed = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        if (document.visibilityState === "hidden") return;
        last = Date.now();
        load().catch(documentFailed);
      }, Math.max(LIVE_DELAY_MS, last + LIVE_GAP_MS - Date.now()));
    };
    window.addEventListener("flowplan:workspace-changed", changed);
    return () => {
      window.removeEventListener("flowplan:workspace-changed", changed);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);
  return { items, error };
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
  config,
  editable,
  editor,
  root,
  startOpen = false,
  onChange,
}: {
  kind: PageBlockKind;
  pageId: string;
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
  const [self, setSelf] = useState<HTMLDivElement | null>(null);
  const title = kind === "toc" ? t("Inhaltsverzeichnis", "Table of contents") : kind === "sub-pages" ? t("Unterseiten", "Sub-pages") : t("Zuletzt geändert", "Recently updated");
  return (
    <div className="page-list-view" ref={setSelf}>
      <div className="page-list-head">
        <span className="page-list-title">{title}</span>
        {editable && onChange && (
          <button type="button" className="icon-button" aria-expanded={open} aria-label={t("Einstellungen", "Settings")} title={t("Einstellungen", "Settings")} onClick={() => setOpen(!open)}>
            <GearSix size={15} />
          </button>
        )}
      </div>
      {open && editable && onChange && <Settings kind={kind} config={config} onChange={onChange} />}
      {kind === "toc" ? (
        <TocList max={tocLevel(config)} editor={editor} root={root} self={self} />
      ) : (
        <PageList key={pageId} kind={kind} pageId={pageId} config={config} locale={locale} />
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
          <button type="button" className="page-list-jump" onClick={h.go}>
            {h.text}
          </button>
        </li>
      ))}
    </ul>
  );
}

function PageList({ kind, pageId, config, locale }: { kind: "sub-pages" | "recent"; pageId: string; config: string; locale: ReturnType<typeof useLocale> }) {
  const t = useT();
  const normalized = kind === "sub-pages" ? subPagesAttribute(config) : recentAttribute(config);
  const { items, error } = usePageList(pageId, kind, normalized);
  const [clock] = useState(() => Date.now());
  if (error) return <p className="page-list-empty">{error}</p>;
  if (!items) return <div className="page-list-loading" aria-busy="true" />;
  if (!items.length) return <p className="page-list-empty">{kind === "sub-pages" ? t("Keine Unterseiten", "No sub-pages") : t("Keine Seiten", "No pages")}</p>;
  return (
    <ul className="page-list">
      {items.map((item) => (
        <PageLink key={item.id} item={item} detail={kind === "recent" ? [item.editor, relativeTime(item.updatedAt, clock, locale)].filter(Boolean).join(" · ") : undefined} />
      ))}
    </ul>
  );
}

function Settings({ kind, config, onChange }: { kind: PageBlockKind; config: string; onChange: (config: string) => void }) {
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
          <Select value={String(c.depth)} onChange={(e) => set({ depth: z.literal([1, 2, 3]).parse(Number(e.target.value)) })}>
            {[1, 2, 3].map((n) => (
              <option key={n} value={n}>
                {n === 1 ? t("Nur direkte Unterseiten", "Direct sub-pages only") : t(`${n} Ebenen`, `${n} levels`)}
              </option>
            ))}
          </Select>
        </label>
        <label>
          {t("Sortierung", "Sort||noun")}
          <Select value={c.sort} onChange={(e) => set({ sort: z.enum(["title", "tree", "updated"]).parse(e.target.value) })}>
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
        <Select value={c.scope} onChange={(e) => set({ scope: z.enum(["space", "workspace"]).parse(e.target.value) })}>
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

// Read-only views (modules/documents/ui/read-only-document.tsx): every block of the
// document drawn into its element. `lists`: false on published pages and
// share links – they show no sub-pages or recent pages.
export function mountPageBlocks(root: HTMLElement, pageId: string, lists: boolean) {
  const handles: { unmount(): void }[] = [];
  for (const element of root.querySelectorAll<HTMLElement>("[data-toc-block],[data-sub-pages],[data-recent-pages]")) {
    const kind: PageBlockKind = element.hasAttribute("data-toc-block") ? "toc" : element.hasAttribute("data-sub-pages") ? "sub-pages" : "recent";
    if (kind !== "toc" && !lists) continue;
    const config = element.getAttribute(kind === "toc" ? "data-toc-block" : kind === "sub-pages" ? "data-sub-pages" : "data-recent-pages") || "";
    const view = createRoot(element);
    view.render(
      <LocaleProvider locale={PAGE_LOCALE}>
        <PageBlockView kind={kind} pageId={pageId} config={config} editable={false} root={root} />
      </LocaleProvider>,
    );
    handles.push(view);
  }
  return { destroy: () => handles.forEach((handle) => handle.unmount()) };
}

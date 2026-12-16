"use client";
// The live embed of a page or section (#809): its content and its page
// picker, loaded only on pages with such a block (modules/documents/ui/page-embed-
// node.tsx; read-only views mount it with mountPageEmbed). The content comes
// from GET /api/page-embed for whoever looks – each reader sees only what
// they may read – and is drawn by the host's read-only renderer, passed in
// as renderDocument (the read-only views hand their own; the editor node a
// lazily loaded one), so this view never imports it. It is read-only:
// "Öffnen" and the header open the source to edit it. It is fetched again
// when the workspace's live signal says the source changed, or when it was
// saved in this window (debounced).
//
// Loops: an embed inside an embed is shown up to EMBED_MAX_DEPTH levels,
// deeper ones as a link; a page embedding itself (directly or through
// others) shows a note. On published pages and share links the content
// comes through the link (only pages the link shares, modules/publishing/publication.ts).
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { documentError, documentFailed } from "./document-action";
import { useCallback, useEffectEvent, useRef, useState, type ComponentType } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { createRoot } from "react-dom/client";
import { ArrowSquareOut, ArrowsClockwise, GearSix, LockSimple } from "@phosphor-icons/react";
import { LocaleProvider, useT } from "@/modules/i18n/ui/i18n";
import { api, PageIcon } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { PAGE_LOCALE } from "@/modules/i18n/locale-tag";
import { PAGE_SAVED_EVENT } from "@/modules/document-model/page-saved";
import {
  EMBED_MAX_BLOCKS,
  EMBED_MAX_DEPTH,
  embedPageId,
  readEmbedElement,
  type EmbedHeading,
  type PageEmbedAttrs,
  type PageEmbedResult,
} from "@/modules/document-model/page-embed";
import type { EmbedPage } from "@/modules/documents/ui/embed-page";
import { z } from "zod";

type T = ReturnType<typeof useT>;
// The document an embed is drawn with: the read-only renderer the host
// passes in (modules/documents/ui/read-only-document.tsx).
// The section an embed by heading found, for the page and heading it asked for.
export type EmbedSection = { pageId: string; heading: string; blockId: string };

export type EmbedDocumentProps = {
  html: string;
  pageId?: string;
  shareToken?: string;
  title?: string;
  embedDepth?: number;
  embedChain?: string[];
  className?: string;
};
// Refreshes after a live signal come at most this often.
const LIVE_DELAY_MS = 600,
  LIVE_GAP_MS = 2500;

// The section of a shared page's HTML (share links and publications fetch
// the whole document through the link): as modules/document-model/page-embed-server.ts cuts it.
const norm = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const levelOf = (el: Element) => Number(/^H([1-6])$/.exec(el.tagName)?.[1] || 0);
export function sharedSection(html: string, blockId: string, heading: string): { html: string; section: EmbedHeading | null; truncated: boolean } | null {
  const holder = document.createElement("template");
  holder.innerHTML = html;
  const nodes = Array.from(holder.content.children);
  let start = 0,
    end = nodes.length,
    section: EmbedHeading | null = null;
  if (blockId || heading) {
    let at = blockId ? nodes.findIndex((el) => levelOf(el) && el.getAttribute("data-block-id") === blockId) : -1;
    if (at < 0 && heading) at = nodes.findIndex((el) => levelOf(el) && norm(el.textContent || "") === norm(heading));
    if (at < 0) return null;
    const own = levelOf(nodes[at]);
    start = at;
    end = at + 1;
    while (end < nodes.length && !(levelOf(nodes[end]) && levelOf(nodes[end]) <= own)) end++;
    section = { id: nodes[at].getAttribute("data-block-id") || "", text: (nodes[at].textContent || "").trim(), level: own };
  }
  const picked = nodes.slice(start, end);
  return { html: picked.slice(0, EMBED_MAX_BLOCKS).map((el) => el.outerHTML).join(""), section, truncated: picked.length > EMBED_MAX_BLOCKS };
}

async function fetchEmbed(source: string, blockId: string, heading: string, shareToken?: string, outline = false): Promise<PageEmbedResult> {
  if (!shareToken) {
    const query = new URLSearchParams({ source });
    if (blockId) query.set("block", blockId);
    if (heading) query.set("heading", heading);
    if (outline) query.set("outline", "1");
    return await api<PageEmbedResult>(`/api/page-embed?${query}`);
  }
  // Through the link: only pages it shares (the server left out the rest).
  const response = await fetch(`/api/share/${encodeURIComponent(shareToken)}?pageId=${encodeURIComponent(source)}`, { cache: "no-store", credentials: "same-origin" });
  if (!response.ok) return { state: "missing" };
  const data: { title?: string; html?: string } = await response.json();
  const page = { id: source, title: String(data.title || ""), icon: "", kind: "document" };
  const part = sharedSection(String(data.html || ""), blockId, heading);
  if (!part) return { state: "section-missing", page };
  return { state: part.html.trim() ? "ok" : "empty", page, section: part.section, html: part.html, truncated: part.truncated };
}

const noteText = (state: PageEmbedResult["state"] | "self" | "deep" | "none", t: T) =>
  ({
    denied: t("Kein Zugriff", "No access"),
    missing: t("Diese Seite gibt es nicht mehr.", "This page no longer exists."),
    archived: t("Diese Seite ist archiviert.", "This page is archived."),
    locked: t("Gesperrt – öffne die Seite, um sie zu lesen.", "Locked – open the page to read it."),
    encrypted: t("Verschlüsselt – öffne die Seite, um sie zu lesen.", "Encrypted – open the page to read it."),
    unsupported: t("Nur Dokumente lassen sich einbetten – öffne die Seite.", "Only documents can be embedded – open the page."),
    "section-missing": t("Diesen Abschnitt gibt es auf der Seite nicht mehr.", "This section no longer exists on the page."),
    empty: t("Noch leer.", "Still empty."),
    self: t("Eine Seite kann sich nicht selbst einbetten.", "A page cannot embed itself."),
    deep: t("Weitere Einbettung – öffne die Seite, um sie zu sehen.", "Further embed – open the page to see it."),
    none: t("Keine Seite gewählt.", "No page chosen."),
    ok: "",
  })[state];

export default function PageEmbedView({
  hostId,
  source,
  blockId,
  heading,
  editable,
  startOpen = false,
  pages,
  onChange,
  onSection,
  depth = 1,
  chain,
  shareToken,
  renderDocument: DocumentRenderer,
}: {
  // Draws the embed's document (see EmbedDocumentProps).
  renderDocument: ComponentType<EmbedDocumentProps>;
  // The page the embed is in.
  hostId: string;
  source: string;
  blockId: string;
  heading: string;
  editable: boolean;
  startOpen?: boolean;
  pages?: () => readonly EmbedPage[];
  onChange?: (attrs: Partial<PageEmbedAttrs>) => void;
  // Each result of an embed without a block id: the section found by its
  // heading's text ("" for none), to keep (a renamed heading stays embedded),
  // with the page and heading it was asked for.
  onSection?: (found: EmbedSection) => void;
  // How deep this embed is (1: in the page itself).
  depth?: number;
  // The pages it is shown inside (the host first).
  chain?: string[];
  shareToken?: string;
}) {
  const t = useT();
  const pageId = embedPageId(source);
  const recursive = chain ? chain.includes(pageId) : hostId === pageId;
  const innerChain = [...(chain ?? (hostId ? [hostId] : [])), pageId];
  const blocked: "self" | "deep" | "none" | null = !pageId ? "none" : recursive ? "self" : depth > EMBED_MAX_DEPTH ? "deep" : null;
  const [open, setOpen] = useState(startOpen && editable && !!pages);
  const [result, setResult] = useState<PageEmbedResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const request = useRef(0);
  // The result with what it was asked for, or undefined once a newer request
  // runs or this one failed.
  const load = useCallback(async (id: string, block: string, section: string, token?: string) => {
    const mine = ++request.current;
    setLoading(true);
    const work = async () => {
      try {
        const next = await fetchEmbed(id, block, section, token);
        if (mine !== request.current) return undefined;
        setResult(next);
        setError("");
        return { pageId: id, blockId: block, heading: section, result: next };
      } catch (e) {
        if (mine === request.current) setError(documentError(e));
        return undefined;
      }
    };
    return await work().finally(() => {
      if (mine === request.current) setLoading(false);
    });
  }, []);
  const keepSection = (loaded: { pageId: string; blockId: string; heading: string; result: PageEmbedResult } | undefined) => {
    if (loaded && !loaded.blockId) onSection?.({ pageId: loaded.pageId, heading: loaded.heading, blockId: (loaded.result.state === "ok" && loaded.result.section?.id) || "" });
  };
  const reload = () => {
    if (!blocked) load(pageId, blockId, heading, shareToken).then(keepSection).catch(documentFailed);
  };
  const reloadFromSignal = useEffectEvent(reload);
  const loadShown = useCallback(async () => (blocked ? undefined : await load(pageId, blockId, heading, shareToken)), [load, blocked, pageId, blockId, heading, shareToken]);
  useAbortableTask(loadShown, {
    onStart: () => {
      request.current++;
      setResult(null);
      setError("");
      setLoading(false);
    },
    onSuccess: keepSection,
    onError: documentFailed,
  });
  // The source changed: the workspace's live signal, or saved in this window.
  useSubscription(() => {
    if (blocked || shareToken) return () => {};
    let timer: number | null = null,
      last = 0;
    const changed = (event: Event) => {
      const detail = (event instanceof CustomEvent ? event.detail : undefined);
      const one = z.string().safeParse(detail).data;
      const ids = Array.isArray(detail) ? detail : one !== undefined ? [one] : [];
      if (ids.length && !ids.includes(pageId)) return;
      if (timer !== null) return;
      const wait = Math.max(LIVE_DELAY_MS, last + LIVE_GAP_MS - Date.now());
      timer = window.setTimeout(() => {
        timer = null;
        if (document.visibilityState === "hidden") return;
        last = Date.now();
        reloadFromSignal();
      }, wait);
    };
    window.addEventListener("flowplan:workspace-changed", changed);
    window.addEventListener(PAGE_SAVED_EVENT, changed);
    return () => {
      window.removeEventListener("flowplan:workspace-changed", changed);
      window.removeEventListener(PAGE_SAVED_EVENT, changed);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [blocked, shareToken, pageId]);

  const known = pages?.().find((p) => p.id === pageId);
  const page = result?.page;
  const title = page?.title || known?.title || "";
  const sectionText = result?.section?.text || heading;
  const href = shareToken ? `/share/${encodeURIComponent(shareToken)}/${pageId}` : `/#page=${pageId}${result?.section?.id || blockId ? `&block=${result?.section?.id || blockId}` : ""}`;
  const state = blocked ?? result?.state;
  const shown = !blocked && result?.state === "ok";
  return (
    <div className="page-embed-inner min-w-[0]" data-state={state || "loading"} data-depth={depth}>
      <div className="page-embed-head flex items-center gap-fixed-6 min-h-fixed-28 [font-family:var(--font-ui)] [font-size:var(--text-md)] [line-height:1.4]">
        {pageId && state !== "denied" && state !== "missing" ? (
          <a className="page-embed-source inline-flex items-center gap-fixed-6 min-w-[0] flex-[1_1_auto] [text-decoration:none]" href={href} title={t("Quelle öffnen", "Open the source")}>
            <PageIcon name={shownPageIcon(page?.icon ?? known?.icon, page?.kind ?? known?.kind)} size={16} />
            <span className="page-embed-title [font-weight:600] text-foreground overflow-hidden text-ellipsis whitespace-nowrap">{title || t("Ohne Titel", "Untitled")}</span>
            {sectionText && <span className="page-embed-section overflow-hidden text-ellipsis whitespace-nowrap">› {sectionText}</span>}
          </a>
        ) : (
          <span className="page-embed-source inline-flex items-center gap-fixed-6 min-w-[0] flex-[1_1_auto] [text-decoration:none]">
            <span className="page-embed-title [font-weight:600] text-foreground overflow-hidden text-ellipsis whitespace-nowrap">{t("Eingebettete Seite", "Embedded page")}</span>
          </span>
        )}
        {shown && (
          <button type="button" className="icon-button page-embed-refresh" aria-label={t("Neu laden", "Reload")} title={t("Neu laden", "Reload")} disabled={loading} onClick={reload}>
            <ArrowsClockwise size={15} />
          </button>
        )}
        {pageId && state !== "denied" && state !== "missing" && (
          <a className="button compact page-embed-open" href={href}>
            <ArrowSquareOut size={14} aria-hidden />
            {t("Öffnen", "Open")}
          </a>
        )}
        {editable && pages && (
          <button
            type="button"
            className={`icon-button page-embed-gear${open ? " active" : ""}`}
            aria-label={t("Eingebettete Seite wählen", "Choose the embedded page")}
            title={t("Eingebettete Seite wählen", "Choose the embedded page")}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            <GearSix size={15} />
          </button>
        )}
      </div>
      {open && editable && pages && (
        <EmbedPicker
          hostId={hostId}
          pages={pages}
          pageId={pageId}
          blockId={result?.section?.id || blockId}
          t={t}
          onPick={(attrs) => {
            onChange?.(attrs);
            setOpen(false);
          }}
          onDone={() => setOpen(false)}
        />
      )}
      {error && (
        <p className="page-embed-note flex items-center gap-fixed-6 text-muted-foreground [font-family:var(--font-ui)] [font-size:var(--text-md)]" role="alert">
          {error}
        </p>
      )}
      {shown ? (
        <div className="page-embed-body mt-fixed-4 min-w-[0]" aria-busy={loading || undefined}>
          <DocumentRenderer html={result!.html || ""} pageId={shareToken ? undefined : pageId} shareToken={shareToken} title={title} embedDepth={depth} embedChain={innerChain} className="page-embed-document" />
          {result!.truncated && <p className="page-embed-note flex items-center gap-fixed-6 text-muted-foreground [font-family:var(--font-ui)] [font-size:var(--text-md)]">{t("Gekürzt – den Rest liest du auf der Seite.", "Shortened – read the rest on the page.")}</p>}
        </div>
      ) : state && !(open && state === "none") ? (
        <p className="page-embed-note flex items-center gap-fixed-6 text-muted-foreground [font-family:var(--font-ui)] [font-size:var(--text-md)]">
          {(state === "denied" || state === "locked" || state === "encrypted") && <LockSimple size={14} aria-hidden />}
          {noteText(state, t)}
        </p>
      ) : !error ? (
        <p className="page-embed-note flex items-center gap-fixed-6 text-muted-foreground [font-family:var(--font-ui)] [font-size:var(--text-md)]">{t("Wird geladen …", "Loading …")}</p>
      ) : null}
      {editable && <p className="page-embed-hint m-[theme(--spacing-fixed-6)_0_0] text-muted-foreground [font-family:var(--font-ui)] [font-size:var(--text-sm)]">{t("Nur lesbar – bearbeite den Inhalt auf seiner Seite.", "Read-only – edit the content on its page.")}</p>}
    </div>
  );
}

// ---- The page picker ----

function EmbedPicker({
  hostId,
  pages,
  pageId,
  blockId,
  t,
  onPick,
  onDone,
}: {
  hostId: string;
  pages: () => readonly EmbedPage[];
  pageId: string;
  blockId: string;
  t: T;
  onPick: (attrs: PageEmbedAttrs) => void;
  onDone: () => void;
}) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState(pageId);
  const [outline, setOutline] = useState<EmbedHeading[] | null>(null);
  const [section, setSection] = useState(blockId);
  const input = useRef<HTMLInputElement>(null);
  useLayoutSync(() => {
    if (!pageId) input.current?.focus({ preventScroll: true });
  }, [pageId]);
  const [outlineFor, setOutlineFor] = useState(chosen);
  if (outlineFor !== chosen) {
    setOutlineFor(chosen);
    setOutline(null);
  }
  const loadOutline = useCallback(async () => (chosen ? (await fetchEmbed(chosen, "", "", undefined, true)).outline || [] : null), [chosen]);
  useAbortableTask(loadOutline, {
    onSuccess: (found) => {
      if (found) setOutline(found);
    },
    onError: () => setOutline([]),
  });
  const term = query.trim().toLocaleLowerCase();
  const hits = pages()
    .filter((p) => p.kind === "document" && !p.deleted_at && !p.archived_at && p.id !== hostId && (!term || p.title.toLocaleLowerCase().includes(term)))
    .slice(0, 8);
  const pick = (id: string) => {
    setChosen(id);
    setSection("");
  };
  const done = () => {
    if (!chosen) return onDone();
    const heading = outline?.find((h) => h.id === section);
    onPick({ pageId: chosen, blockId: heading?.id || "", heading: heading?.text || "" });
  };
  const chosenPage = pages().find((p) => p.id === chosen);
  return (
    <div className="page-embed-picker gap-fixed-8 m-[theme(--spacing-fixed-8)_0] p-fixed-10 rounded-[theme(--spacing-fixed-8)] [background:var(--surface)] [font-family:var(--font-ui)] [font-size:var(--text-base)]">
      <label className="page-embed-field display-grid gap-fixed-4 min-w-[0]">
        <span className="page-embed-label text-secondary-text [font-size:var(--text-md)] [font-weight:600]">{t("Seite", "Page")}</span>
        <input
          ref={input}
          className="input"
          type="search"
          value={query}
          placeholder={chosenPage?.title || t("Seite suchen …", "Search for a page …")}
          aria-label={t("Seite suchen", "Search for a page")}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && hits[0]) {
              e.preventDefault();
              pick(hits[0].id);
              setQuery("");
            }
            if (e.key === "Escape") onDone();
          }}
        />
      </label>
      {(term || !chosen) && (
        <ul className="page-embed-hits [list-style:none] max-h-fixed-260 overflow-y-auto" aria-label={t("Seiten", "Pages")}>
          {hits.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className={`page-embed-hit items-center justify-start gap-fixed-8 min-h-fixed-34 text-left${p.id === chosen ? " active" : ""}`}
                aria-pressed={p.id === chosen}
                onClick={() => {
                  pick(p.id);
                  setQuery("");
                }}
              >
                <PageIcon name={shownPageIcon(p.icon, p.kind)} size={15} />
                <span>{p.title || t("Ohne Titel", "Untitled")}</span>
              </button>
            </li>
          ))}
          {!hits.length && <li className="page-embed-note flex items-center gap-fixed-6 text-muted-foreground [font-family:var(--font-ui)] [font-size:var(--text-md)]">{t("Keine passende Seite.", "No matching page.")}</li>}
        </ul>
      )}
      {chosen && (
        <label className="page-embed-field display-grid gap-fixed-4 min-w-[0]">
          <span className="page-embed-label text-secondary-text [font-size:var(--text-md)] [font-weight:600]">{t("Abschnitt", "Section")}</span>
          <Select value={section} onChange={(e) => setSection(e.target.value)} disabled={!outline}>
            <option value="">{t("Ganze Seite", "Whole page")}</option>
            {(outline || [])
              .filter((h) => h.id)
              .map((h) => (
                <option key={h.id} value={h.id}>
                  {" ".repeat(Math.max(0, h.level - 1))}
                  {h.text || t("Ohne Titel", "Untitled")}
                </option>
              ))}
          </Select>
        </label>
      )}
      <div className="page-embed-actions flex flex-wrap gap-fixed-8">
        <button type="button" className="button compact primary" disabled={!chosen} onClick={done}>
          {t("Einbetten", "Embed")}
        </button>
        <button type="button" className="button compact" onClick={onDone}>
          {t("Abbrechen", "Cancel")}
        </button>
      </div>
    </div>
  );
}

// Read-only views (modules/documents/ui/read-only-document.tsx): an embed in stored
// HTML, at `depth` (1: in the page itself) inside the pages `chain`.
export function mountPageEmbed(element: HTMLElement, options: { hostId: string; depth: number; chain: string[]; shareToken?: string; renderDocument: ComponentType<EmbedDocumentProps> }) {
  const root = createRoot(element);
  const attrs = readEmbedElement(element);
  element.classList.add("page-embed");
  root.render(
    <LocaleProvider locale={PAGE_LOCALE}>
      <PageEmbedView hostId={options.hostId} source={attrs.pageId} blockId={attrs.blockId} heading={attrs.heading} editable={false} depth={options.depth} chain={options.chain} shareToken={options.shareToken} renderDocument={options.renderDocument} />
    </LocaleProvider>,
  );
  return { destroy: () => root.unmount() };
}

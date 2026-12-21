"use client";
// The side bar of a publication with more than one page (modules/publishing/public-site.ts),
// like a website of Notion or AFFiNE: the publication's title, a search
// over its pages and the tree of the published pages – the current page
// marked, the pages above it open. Wide windows show it at the left edge;
// narrower ones open it as a drawer from the button in the top bar (a modal
// dialog: Escape and the backdrop close it, focus stays inside and returns
// to the button).
import { useCallback, useId, useMemo, useRef, useState } from "react";
import { useHydrated } from "@tanstack/react-router";
import { z } from "zod";
import { CaretRight, List, MagnifyingGlass, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { PageIcon } from "@/modules/ui/ui/ui";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useDocumentListener } from "@/modules/ui/ui/browser-effects";
import { useMedia } from "@/modules/ui/ui/use-media";

export type PublicSiteNode = { id: string; title: string; icon: string; href: string; parentId: string | null };
const hitSchema = z.object({
  id: z.string(),
  title: z.string(),
  snippet: z.object({ before: z.string(), match: z.string(), after: z.string() }).nullable(),
});
type Hit = z.infer<typeof hitSchema>;
const searchAnswer = z.object({ results: z.array(hitSchema).optional() });

// Below this width the bar is a drawer (app/public-site.css).
const DRAWER_MAX = 1023.98;
const DRAWER_QUERY = `(max-width: ${DRAWER_MAX}px)`;

export function PublicSiteNav({
  title,
  homeHref,
  nodes,
  currentId,
  open: initiallyOpen,
  searchUrl,
}: {
  title: string;
  homeHref: string;
  nodes: PublicSiteNode[];
  currentId: string;
  // The current page and the pages above it: open at first.
  open: string[];
  // GET …/search?q= of the publication.
  searchUrl: string;
}) {
  const t = useT();
  const id = useId();
  // The buttons and the search work only once hydrated: until then they are
  // disabled, as the other widgets of a published page (src/server/share-view.tsx).
  const hydrated = useHydrated();
  const [expanded, setExpanded] = useState(() => new Set(initiallyOpen));
  const [drawer, setDrawer] = useState(false);
  const narrow = useMedia(DRAWER_QUERY);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [failed, setFailed] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const children = useMemo(() => {
    const map = new Map<string | null, PublicSiteNode[]>();
    for (const n of nodes) map.set(n.parentId, [...(map.get(n.parentId) || []), n]);
    return map;
  }, [nodes]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  // Wider again: the drawer closes.
  useSubscription(() => {
    const media = matchMedia(DRAWER_QUERY);
    const update = () => {
      if (!media.matches) setDrawer(false);
    };
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const modal = narrow && drawer;
  const close = useCallback(() => {
    setDrawer(false);
    button.current?.focus();
  }, []);
  // The drawer: focus into it, Escape closes, Tab stays inside, the page
  // behind does not scroll.
  useSubscription(() => {
    if (!modal) return () => {};
    search.current?.focus();
    const root = document.documentElement;
    root.classList.add("public-site-nav-locked");
    return () => root.classList.remove("public-site-nav-locked");
  }, [modal]);
  useDocumentListener("keydown", (e) => {
    if (!modal) return;
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== "Tab" || !panel.current) return;
    const focusable = [...panel.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input")].filter((el) => el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0],
      last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  // The search, a moment after typing stops.
  const changeQuery = (next: string) => {
    setQuery(next);
    if (next.trim().length < 2) {
      setHits(null);
      setFailed(false);
    }
  };
  useSubscription(() => {
    const q = query.trim();
    if (q.length < 2) return () => {};
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`${searchUrl}?q=${encodeURIComponent(q)}`, { signal: controller.signal, credentials: "same-origin" });
        if (!response.ok) throw new Error(String(response.status));
        const body = searchAnswer.parse(await response.json());
        setHits(body.results ?? []);
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) {
          setHits([]);
          setFailed(true);
        }
      }
    }, 220);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, searchUrl]);

  const toggle = (nodeId: string) =>
    setExpanded((open) => {
      const next = new Set(open);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  const branch = (parentId: string | null, depth: number): React.ReactNode => {
    const list = children.get(parentId);
    if (!list?.length) return null;
    return (
      <ul className="public-site-tree" role={depth ? "group" : undefined}>
        {list.map((n) => {
          const kids = !!children.get(n.id)?.length;
          const open = expanded.has(n.id);
          const current = n.id === currentId;
          return (
            <li key={n.id}>
              <div className="public-site-row" data-current={current || undefined}>
                {kids ? (
                  <button
                    type="button"
                    className="public-site-caret"
                    aria-expanded={open}
                    aria-controls={`${id}-${n.id}`}
                    disabled={!hydrated}
                    aria-label={open ? t(`${n.title || "Ohne Titel"} zuklappen`, `Collapse ${n.title || "Untitled"}`) : t(`${n.title || "Ohne Titel"} aufklappen`, `Expand ${n.title || "Untitled"}`)}
                    onClick={() => toggle(n.id)}
                  >
                    <CaretRight aria-hidden="true" />
                  </button>
                ) : (
                  <span className="public-site-caret" aria-hidden="true" />
                )}
                <a href={n.href} aria-current={current ? "page" : undefined} onClick={() => modal && setDrawer(false)}>
                  <PageIcon name={n.icon || "file"} size={16} />
                  <span>{n.title || t("Ohne Titel", "Untitled")}</span>
                </a>
              </div>
              {kids && open && <div id={`${id}-${n.id}`}>{branch(n.id, depth + 1)}</div>}
            </li>
          );
        })}
      </ul>
    );
  };
  const searching = query.trim().length >= 2;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="icon-button public-site-nav-button"
        aria-label={t("Seiten anzeigen", "Show pages")}
        aria-expanded={drawer}
        aria-controls={`${id}-panel`}
        disabled={!hydrated}
        onClick={() => setDrawer(true)}
      >
        <List aria-hidden="true" />
      </button>
      {modal && <div className="public-site-backdrop" aria-hidden="true" onClick={close} />}
      <aside
        ref={panel}
        id={`${id}-panel`}
        className="public-site-nav"
        data-open={drawer || undefined}
        role={modal ? "dialog" : undefined}
        aria-modal={modal || undefined}
        aria-label={modal ? t("Seiten", "Pages") : undefined}
      >
        <div className="public-site-head">
          <a href={homeHref} className="public-site-title">
            {title || t("Ohne Titel", "Untitled")}
          </a>
          {modal && (
            <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} onClick={close}>
              <X aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="public-site-search" role="search">
          <MagnifyingGlass aria-hidden="true" />
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(e) => changeQuery(e.target.value)}
            aria-label={t("Seiten durchsuchen", "Search pages")}
            disabled={!hydrated}
            placeholder={t("Suchen …", "Search …")}
            maxLength={100}
          />
        </div>
        {searching ? (
          <div className="public-site-results" aria-live="polite">
            {hits === null ? null : hits.length === 0 ? (
              <p className="public-site-empty">{failed ? t("Die Suche ist gerade nicht möglich.", "Search isn't available right now.") : t("Keine Treffer", "No results")}</p>
            ) : (
              <ul aria-label={t("Suchergebnisse", "Search results")}>
                {hits.map((hit) => {
                  const node = byId.get(hit.id);
                  if (!node) return null;
                  // Straight to the match where the browser can (a text fragment).
                  const fragment = hit.snippet ? `#:~:text=${encodeURIComponent(hit.snippet.match).replace(/-/g, "%2D")}` : "";
                  return (
                    <li key={hit.id}>
                      <a href={`${node.href}${fragment}`} aria-current={hit.id === currentId ? "page" : undefined} onClick={() => modal && setDrawer(false)}>
                        <span className="public-site-hit-title">
                          <PageIcon name={node.icon || "file"} size={16} />
                          <span>{hit.title || t("Ohne Titel", "Untitled")}</span>
                        </span>
                        {hit.snippet && (
                          <span className="public-site-snippet">
                            {hit.snippet.before}
                            <mark>{hit.snippet.match}</mark>
                            {hit.snippet.after}
                          </span>
                        )}
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : (
          <nav aria-label={t("Seiten der Veröffentlichung", "Pages of the publication")}>{branch(null, 0)}</nav>
        )}
      </aside>
    </>
  );
}

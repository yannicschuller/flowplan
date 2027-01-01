"use client";
import { readNumber } from "@/lib/table-database";
import { LocaleProvider, useLocale, useT } from "./i18n";
import { mountConsentEmbeds } from "./consent-embed";
import { mountNextcloudEmbeds } from "./nextcloud-embed-lazy";
import { lazy, Suspense, useEffect, useMemo, useRef } from "react";
import { createRoot } from "react-dom/client";
import { loadView } from "./load-view";
import { revealSpoiler } from "./reveal-spoiler";
import { mountDiagram } from "@/lib/mermaid-render";
import { mountDrawioPreview } from "@/lib/drawio-preview";
import { renderMathInto } from "@/lib/math-render-lazy";
import { enhanceCodeBlock } from "./code-block-static";
import { citedWorks, parseItemAttribute, referenceText } from "@/lib/citations";
import { tr } from "@/lib/locale-tag";
import { emptyBibliography, renderReferences } from "./references-list";
import { finishDocumentHtml, wrapTables } from "@/lib/document-html";
import { wideTables } from "@/lib/wide-tables";
import { applyHeadingLevels } from "@/lib/heading-levels-shown";
import { mountPluginBlock } from "./plugin-block";
import { mountWorkflowButton } from "./workflow-button";
import { decorateLinkIcons, decorateTabIcons, setLinkTargetPages } from "./page-link-icons-store";
import { markVocabulary } from "./vocabulary-store";
import { markPeople } from "./person-mentions";
import { decorateIssueStates, issueStateLabel } from "./issue-links-store";
import { formatDateChips } from "@/lib/date-chip-show";
import { decorateExpandImages } from "@/lib/expand-items";
import { lazyImages } from "@/lib/lazy-html";
import { holdPictures } from "./read-only-pictures";
// Only documents with an embedded whiteboard load what draws one.
const WhiteboardEmbedView = lazy(() => loadView(() => import("./whiteboard/embed-view").then((m) => ({ default: m.WhiteboardEmbedView }))));
// Callers provide server-sanitized HTML. Generated math is never stored as document content.
export function ReadOnlyDocument({
  html,
  className = "",
  shareToken,
  pageId,
  title = "",
  captionNumbers = false,
  linkPages,
  embedDepth = 0,
  embedChain,
  rowId,
  textPage,
  eager = false,
}: {
  // Inside a live embed (#809, components/page-embed-view.tsx): how deep,
  // and the pages it is shown inside – for the embeds in this HTML.
  embedDepth?: number;
  embedChain?: string[];
  // Published pages: the pages of the publication, for the icons of links
  // between them (#96). In the app the sidebar's pages are known already.
  linkPages?: { id: string; icon: string; kind: string }[];
  html: string;
  // The page numbers the captions of images, tables and code blocks.
  captionNumbers?: boolean;
  className?: string;
  // Published pages: block extensions are asked for through the link.
  shareToken?: string;
  // In the app: the page, for the workspace's block extensions.
  pageId?: string;
  // A record's document (#812): its drawing blocks are the record's.
  rowId?: string;
  title?: string;
  // The page the text belongs to where `pageId` is not given (the feed):
  // which vocabularies apply (#1879).
  textPage?: string;
  // Slides: the whole document is looked at now, or printed.
  eager?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const ref = useRef<HTMLDivElement>(null);
  // In the HTML itself, as the browser starts loading while it reads it.
  const shown = useMemo(() => (eager ? html : lazyImages(html)), [html, eager]);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const letGoPictures = eager ? () => {} : holdPictures(root);
    // Right-to-left blocks and footnotes (numbers, list at the end).
    finishDocumentHtml(root, { captionNumbers });
    wrapTables(root);
    const tables = wideTables(root);
    applyHeadingLevels(root);
    // Page links: the target's own icon in front (#96).
    if (linkPages) setLinkTargetPages(linkPages, "share");
    const undecorate = decorateLinkIcons(root);
    const undecorateTabs = decorateTabIcons(root);
    // Issue links (#654): their state once the app knows it (never on share links).
    const undecorateIssues = shareToken ? () => {} : decorateIssueStates(root, (state) => issueStateLabel(state, t));
    // Mentioned people open their card, in the app only.
    if (!shareToken) markPeople(root);
    // Vocabulary terms (#1799): in the app only, never on share links.
    const unmarkVocabulary = shareToken ? () => {} : markVocabulary(root, textPage ?? pageId, rowId);
    const diagrams = Array.from(
      root.querySelectorAll<HTMLElement>("[data-mermaid]"),
    ).map((element) => mountDiagram(element, element.dataset.mermaid || ""));
    // draw.io diagrams: their stored picture (draw.io is not loaded).
    for (const element of root.querySelectorAll<HTMLElement>("[data-drawio]"))
      mountDrawioPreview(element, element.dataset.drawioSvg || "", !!element.dataset.drawio);
    // Date chips (#983): in the reader's own format.
    formatDateChips(root);
    // Properties of records (#1885): their current values for this reader,
    // drawn by code that only a text with one loads.
    let unmountRecordValues = () => {};
    if (root.querySelector("span[data-record-value]"))
      void import("./record-values-shown")
        .then((m) => {
          if (!unmounted) unmountRecordValues = m.mountRecordValues(root);
        })
        .catch(() => {});
    for (const element of root.querySelectorAll<HTMLElement>("[data-math]")) {
      renderMathInto(element, element.dataset.math || "", element.tagName === "SPAN");
    }
    // Citations: the full reference as tooltip; bibliographies list them.
    const cited = Array.from(root.querySelectorAll<HTMLElement>("[data-citation]")).map((element) => {
      const item = parseItemAttribute(element.dataset.citationItem);
      if (item) element.title = referenceText(item, tr);
      return { key: element.dataset.citation || "", item: element.dataset.citationItem || "" };
    });
    for (const element of root.querySelectorAll<HTMLElement>("[data-bibliography]")) {
      let list = element.querySelector<HTMLElement>("ul.bibliography-list");
      if (!list) {
        list = document.createElement("ul");
        list.className = "bibliography-list";
        element.append(list);
      }
      renderReferences(list, citedWorks(cited), emptyBibliography());
    }
    // Function graphs: drawn here, movable but not saved.
    const plots = Array.from(root.querySelectorAll<HTMLElement>("[data-function-plot]"));
    if (plots.length)
      void import("@/lib/function-plot").then(({ mountPlot, parsePlot }) => {
        for (const element of plots) mountPlot(element, parsePlot(element.dataset.functionPlot), { editable: false });
      });
    // Flow diagrams (#427): drawn from their text.
    const flows = Array.from(root.querySelectorAll<HTMLElement>("[data-flow-diagram]"));
    if (flows.length)
      void import("@/lib/flow-diagram").then(({ flowSourceSvg }) => {
        for (const element of flows) element.innerHTML = flowSourceSvg(element.dataset.flowDiagram || "", { unit: element.dataset.flowUnit || "" });
      });
    // Dashboard numbers: fetched for whoever reads the page ("–" without access).
    const metrics = Array.from(root.querySelectorAll<HTMLElement>("[data-metric]"));
    const metricHandles: { destroy(): void }[] = [];
    let unmounted = false;
    if (metrics.length)
      void import("./metric-view").then(({ mountMetric, parseMetric }) => {
        if (unmounted) return;
        for (const element of metrics) metricHandles.push(mountMetric(element, parseMetric(element.dataset.metric), { editable: false }));
      });
    // Query blocks (#808): the results for whoever reads the page in the app;
    // published pages and share links show nothing there.
    const queries = shareToken || !pageId ? [] : Array.from(root.querySelectorAll<HTMLElement>("[data-query-block]"));
    const queryHandles: { destroy(): void }[] = [];
    if (queries.length)
      void import("./query-block-view").then(({ mountQueryBlock }) => {
        if (unmounted) return;
        for (const element of queries) queryHandles.push(mountQueryBlock(element, pageId!));
      });
    // Knowledge-base blocks (#807): the table of contents everywhere; the
    // sub-pages and recently updated pages for whoever reads the page in the
    // app – published pages and share links show nothing there.
    const pageBlockHandles: { destroy(): void }[] = [];
    if (root.querySelector("[data-toc-block],[data-sub-pages],[data-recent-pages],[data-library-nav]"))
      void import("./page-blocks-view").then(({ mountPageBlocks }) => {
        if (!unmounted) pageBlockHandles.push(mountPageBlocks(root, pageId || "", !shareToken && !!pageId, rowId));
      });
    // Live embeds of pages and sections (#809): the content for whoever reads
    // the page (on share links only pages the link shares); not those
    // inside an embed already drawn here (they are its own).
    const embeds = Array.from(root.querySelectorAll<HTMLElement>("div[data-page-embed]")).filter((element) => {
      const outer = element.parentElement?.closest("[data-page-embed]");
      // One the link does not share names no page: nothing is shown.
      return (!outer || !root.contains(outer)) && /#page=/.test(element.getAttribute("data-page-embed") || "");
    });
    const embedHandles: { destroy(): void }[] = [];
    if (embeds.length && (pageId || shareToken))
      void import("./page-embed-view").then(({ mountPageEmbed }) => {
        if (unmounted) return;
        const chain = embedChain ?? (pageId ? [pageId] : []);
        for (const element of embeds) embedHandles.push(mountPageEmbed(element, { hostId: pageId || "", depth: embedDepth + 1, chain, shareToken }));
      });
    // Click-to-load embeds (#1095): their card; on share links and published
    // pages never loaded on their own.
    const unmountConsent = mountConsentEmbeds(root, locale, !!shareToken);
    // Nextcloud embeds (#1274): loaded through the page or the link.
    const unmountNextcloud = mountNextcloudEmbeds(root, locale, { pageId, rowId, shareToken }, !!shareToken);
    // Images: an Expand button each (#1046, the viewer of images and diagrams).
    const undecorateImages = decorateExpandImages(root);
    // Code blocks: highlighting, line numbers, preview and collapsing
    // (components/code-block-static.ts).
    const codeHandles = Array.from(root.querySelectorAll<HTMLElement>("pre > code")).map((code) => enhanceCodeBlock(code, () => unmounted));
    // Embedded database tables: search and sort by column in the browser.
    for (const embed of root.querySelectorAll<HTMLElement>(".public-embed")) {
      const table = embed.querySelector("table");
      const body = table?.querySelector("tbody");
      if (!table || !body || embed.dataset.interactive) continue;
      embed.dataset.interactive = "true";
      const rows = Array.from(body.querySelectorAll("tr"));
      const search = document.createElement("input");
      search.type = "search";
      search.placeholder = t("In dieser Ansicht suchen …", "Search in this view …");
      search.setAttribute("aria-label", "Eingebettete Ansicht durchsuchen");
      search.className = "public-embed-search";
      search.addEventListener("input", () => {
        const term = search.value.trim().toLocaleLowerCase("de");
        for (const row of rows)
          row.hidden =
            !!term && !row.textContent?.toLocaleLowerCase("de").includes(term);
      });
      // A compact linked database (#852): no search field above the table.
      if (embed.dataset.linkedCompact !== "true") table.before(search);
      table.querySelectorAll("th").forEach((th, column) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "public-embed-sort";
        button.textContent = th.textContent;
        th.setAttribute("aria-sort", "none");
        th.replaceChildren(button);
        button.addEventListener("click", () => {
          const ascending = th.getAttribute("aria-sort") !== "ascending";
          table
            .querySelectorAll("th")
            .forEach((other) => other.setAttribute("aria-sort", "none"));
          th.setAttribute("aria-sort", ascending ? "ascending" : "descending");
          const text = (row: Element) =>
            row.children[column]?.textContent?.trim() || "";
          rows.sort((a, b) => {
            const x = text(a),
              y = text(b);
            const nx = readNumber(x) ?? NaN,
              ny = readNumber(y) ?? NaN;
            const order =
              x && y && !isNaN(nx) && !isNaN(ny)
                ? nx - ny
                : x.localeCompare(y, "de", { numeric: true });
            return ascending ? order : -order;
          });
          body.append(...rows);
        });
      });
    }
    // Embedded whiteboards show their live preview.
    const boards = Array.from(
      root.querySelectorAll<HTMLElement>("[data-whiteboard]"),
    ).flatMap((el) => {
      const id = el.getAttribute("data-whiteboard") || "";
      if (!/^[0-9a-f-]{36}$/i.test(id)) return [];
      const board = createRoot(el);
      const height = Number(el.getAttribute("data-whiteboard-height")) || 360;
      board.render(
        <LocaleProvider locale={locale}>
          <Suspense fallback={<div className="sk whiteboard-embed-loading" style={{ height }} />}>
            <WhiteboardEmbedView pageId={id} height={height} />
          </Suspense>
        </LocaleProvider>,
      );
      return [board];
    });
    // Drawing blocks not drawn on the server yet (the app's read-only
    // views): their picture, from the page's ink or through the link.
    const drawings = Array.from(root.querySelectorAll<HTMLElement>("div[data-ink-block]:not(.ink-block-static)"));
    if (drawings.length && (pageId || shareToken))
      void (async () => {
        for (const element of drawings) {
          const block = element.dataset.inkBlock || "";
          if (!/^[\w-]{1,40}$/.test(block)) continue;
          const height = Number(element.dataset.inkHeight) || 300;
          element.classList.add("ink-block-static");
          element.style.aspectRatio = `720 / ${height}`;
          element.textContent = "";
          try {
            if (shareToken) {
              const page = pageId || new URLSearchParams(location.search).get("page") || "";
              const r = await fetch(`/api/share/${shareToken}/ink?page=${encodeURIComponent(page)}&block=${block}&height=${height}&paper=${encodeURIComponent(element.dataset.inkPaper || "")}`);
              const data = r.ok ? ((await r.json()) as { svg?: string | null }) : null;
              // Drawn on the server from checked ink (lib/ink/svg.ts).
              if (data?.svg && !unmounted) element.innerHTML = data.svg.replace("<svg ", '<svg class="ink-block-picture" ');
              continue;
            }
            const r = await fetch(`/api/pages/${pageId}/ink?surface=${block}${rowId ? `&row=${encodeURIComponent(rowId)}` : ""}`);
            if (!r.ok || unmounted) {
              // Offline or not readable: where the drawing would be.
              if (!unmounted) element.textContent = t("Handschrift", "Handwriting");
              continue;
            }
            const state = (await r.json()) as { doc: unknown };
            const [{ inkSvg }, { parseInk }, paper, { drawBlockPaper }] = await Promise.all([
              import("@/lib/ink/svg"),
              import("@/lib/ink/model"),
              import("@/lib/notebook-paper"),
              import("@/lib/draw-block-node"),
            ]);
            const size = { width: 720, height };
            const items = parseInk(state.doc).pages[block] || [];
            if (!unmounted)
              element.innerHTML = inkSvg(items, size, { paper: paper.paperSvg(paper.blockPaperLayout(drawBlockPaper(element.dataset.inkPaper), size)) }).replace(
                "<svg ",
                '<svg class="ink-block-picture" ',
              );
          } catch {}
        }
      })();
    // Blocks of block extensions, read-only (components/plugin-block.ts).
    const pluginHandles = Array.from(root.querySelectorAll<HTMLElement>("[data-plugin]")).map((element) =>
      mountPluginBlock(element, {
        pluginId: element.dataset.plugin || "",
        blockType: element.dataset.pluginType || "",
        label: element.dataset.pluginLabel || "",
        data: element.dataset.pluginData || "null",
        bindings: element.dataset.pluginBindings || "",
        editable: false,
        shareToken,
        pageId,
        rowId,
        blockId: () => element.dataset.blockId || "",
        title: () => title,
        block: () => element.dataset.blockId,
      }),
    );
    // Workflow buttons (#168): pressable in reading mode too, never on share links.
    const workflowHandles = Array.from(root.querySelectorAll<HTMLElement>("[data-workflow-button]")).map((element) =>
      mountWorkflowButton(element, { workflow: element.dataset.workflowButton || "", label: element.dataset.label || "", hostPageId: pageId, editable: false, shareToken }),
    );
    return () => {
      letGoPictures();
      tables.stop();
      undecorate();
      undecorateTabs();
      unmountRecordValues();
      undecorateImages();
      unmountConsent();
      unmountNextcloud();
      unmarkVocabulary();
      undecorateIssues();
      pluginHandles.forEach((handle) => handle.destroy());
      workflowHandles.forEach((handle) => handle.destroy());
      codeHandles.forEach((stop) => stop());
      diagrams.forEach((cancel) => cancel());
      unmounted = true;
      metricHandles.forEach((handle) => handle.destroy());
      setTimeout(() => queryHandles.forEach((handle) => handle.destroy()));
      setTimeout(() => embedHandles.forEach((handle) => handle.destroy()));
      // Unmount after React finishes this commit.
      setTimeout(() => pageBlockHandles.forEach((handle) => handle.destroy()));
      // Unmount after React finishes this commit.
      setTimeout(() => boards.forEach((board) => board.unmount()));
    };
  }, [html, shareToken, pageId, textPage, rowId, title, captionNumbers, linkPages, embedDepth, embedChain, locale, eager]);
  return (
    <div
      ref={ref}
      className={`document-editor ${className}`}
      // In the app the page-wide handler already reacted (and prevented).
      onClick={(event) => {
        if (!event.defaultPrevented) revealSpoiler(event);
      }}
      dangerouslySetInnerHTML={{ __html: shown }}
    />
  );
}

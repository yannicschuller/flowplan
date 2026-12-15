"use client";

import { useSubscription } from "@/modules/ui/ui/effects";
import { ArrowUpRight, Check, Link } from "@phosphor-icons/react";
import { createElement, useState, type ReactNode } from "react";
import { usePanelQuery, waitForInput } from "@/modules/ui/ui/query-boundary";
import { useT } from "@/modules/i18n/ui/i18n";
import type { SearchResult } from "@/modules/search/search-index";
import { pageLocationHash } from "@/modules/ui/page-location";
import { INTENT_DELAY, prefetchAllowed } from "./prefetch";
import "./palette-preview.css";

// Preview HTML comes sanitized from the page-card endpoint. Unlike an opened
// page, a hovered result must never activate embeds, plugins, links or media.
// Parse in an inert template and copy only static typography, no attributes.
const staticTags = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "ul",
  "ol",
  "li",
  "blockquote",
  "strong",
  "b",
  "em",
  "i",
  "s",
  "u",
  "pre",
  "code",
  "mark",
  "sub",
  "sup",
  "div",
  "span",
]);
function staticContent(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll("script,style,iframe,object,embed").forEach((element) => element.remove());
  function render(node: Node, key: number): ReactNode {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (!(node instanceof Element)) return null;
    const tag = node.localName;
    if (tag === "br" || tag === "hr") return createElement(tag, { key });
    if (tag === "input" && node.getAttribute("type") === "checkbox")
      return <input key={key} type="checkbox" disabled checked={node.hasAttribute("checked")} />;
    if (tag === "img") return node.getAttribute("alt");
    if (tag === "table")
      return (
        <div key={key}>
          {Array.from(node.querySelectorAll("tr"), (row, i) => (
            <p key={i}>{Array.from(row.children, (cell) => cell.textContent).join(" · ")}</p>
          ))}
        </div>
      );
    if (tag === "label") return <span key={key}>{Array.from(node.childNodes, render)}</span>;
    if (!staticTags.has(tag)) return node.textContent;
    return createElement(tag, { key }, Array.from(node.childNodes, render));
  }
  return Array.from(template.content.childNodes, render);
}

type Preview = { kind: string; space: string; html?: string; locked?: boolean; encrypted?: boolean; rows: number };

// Keyed by the selected option in the palette. Row, file and comment matches
// show their own snippet, never the unrelated body of their parent page.
export function PalettePreview({ result, onOpen }: { result: SearchResult; onOpen: () => void }) {
  const t = useT();
  const { id, rowId, kind } = result;
  const [copy, setCopy] = useState<"copied" | "failed" | null>(null);
  const { data: info, isError, isLoading } = usePanelQuery<Preview>(
    ["palette-preview", id, rowId, kind],
    async (signal) => {
      await waitForInput(signal, INTENT_DELAY * 2);
      const response = await fetch(`/api/pages/${encodeURIComponent(id)}/preview?full=1`, {
        signal, cache: "no-store", credentials: "same-origin",
      });
      if (!response.ok) throw new Error("Preview unavailable");
      return response.json();
    },
    !rowId && (kind === "document" || kind === "database") && prefetchAllowed(),
  );
  const body = info?.html && !info.locked && !info.encrypted ? staticContent(info.html) : null;

  useSubscription(() => {
    if (!copy) return () => {};
    const timer = window.setTimeout(() => setCopy(null), 2200);
    return () => clearTimeout(timer);
  }, [copy]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(location.origin + location.pathname + pageLocationHash({ pageId: id, rowId }));
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }
  const copyLabel = copy === "copied" ? t("Kopiert", "Copied") : t("Link kopieren", "Copy link");
  const openLabel = t("Öffnen", "Open");
  const fallback = result.snippet.split("\u0002").join("").split("\u0003").join("");
  return (
    <section className="palette-preview" aria-label={t("Vorschau", "Preview")}>
      <div className="palette-preview-bar flex justify-end items-start min-h-18 p-fixed-8 [background:var(--surface)]">
        <div className="palette-preview-actions flex gap-(--action-gap) p-fixed-2">
          <button type="button" className="icon-button" title={copyLabel} aria-label={copyLabel} onClick={copyLink}>
            {copy === "copied" ? <Check size={16} /> : <Link size={16} />}
          </button>
          <button type="button" className="icon-button" title={openLabel} aria-label={openLabel} onClick={onOpen}>
            <ArrowUpRight size={16} />
          </button>
        </div>
      </div>
      <div className="palette-preview-body p-fixed-24">
        {copy === "failed" && <p role="alert">{t("Link konnte nicht kopiert werden.", "The link could not be copied.")}</p>}
        <h3>{result.title || t("Ohne Titel", "Untitled")}</h3>
        {isError ? (
          <p>{t("Die Vorschau konnte nicht geladen werden.", "The preview could not be loaded.")}</p>
        ) : info?.locked ? (
          <p>{t("Gesperrt – öffne die Seite, um sie zu lesen.", "Locked – open the page to read it.")}</p>
        ) : info?.encrypted ? (
          <p>{t("Verschlüsselt – öffne die Seite, um sie zu lesen.", "Encrypted – open the page to read it.")}</p>
        ) : info?.kind === "document" ? (
          <div className="palette-preview-document">{body || t("Diese Seite ist noch leer.", "This page is still empty.")}</div>
        ) : isLoading ? (
          <span className="sk sk-line" />
        ) : (
          <>
            {(result.pageTitle || info?.space) && <p>{result.pageTitle || info?.space}</p>}
            {info?.kind === "database" && (
              <p>{info.rows === 1 ? t("1 Eintrag", "1 record") : t(`${info.rows} Einträge`, `${info.rows} records`)}</p>
            )}
            {fallback && <p>{fallback}</p>}
          </>
        )}
      </div>
    </section>
  );
}

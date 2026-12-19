"use client";
// The link popover of the editor (Notion's): one field under the selection,
// "Paste link or search pages". Enter links an address, a page from the list
// links that page (/#page=…). Recent pages show while the field is empty,
// matching ones once something is typed. The link's text is a second field
// where it can change; an existing link also offers "Remove link". On a phone it is a sheet from the bottom.
import { nodeOf } from "@/modules/ui/dom-target";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useEscapeLayer } from "@/modules/ui/ui/escape-layers";
import { layerHost } from "@/modules/ui/ui/layer-host";
import { safeInsets } from "@/modules/ui/ui/safe-area";
import { Modal, PageIcon } from "@/modules/ui/ui/ui";
import { usePhone } from "@/modules/ui/ui/use-phone";
import { useT } from "@/modules/i18n/ui/i18n";
import { LinkBreak, LinkSimple } from "@phosphor-icons/react";
import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { linkPopoverPages, linkPopoverUrl, type LinkPopoverPage } from "@/modules/documents/link-popover-pages";

export function LinkPopover({
  anchor,
  host,
  pages,
  initialUrl,
  initialText,
  textEditable,
  editing,
  onApply,
  onRemove,
  onClose,
}: {
  // Where the selection ends, in window coordinates.
  anchor: { left: number; top: number; bottom: number };
  // The element the popover belongs to (the editor), for the layer host.
  host: Element | null;
  pages: LinkPopoverPage[];
  initialUrl: string;
  initialText: string;
  textEditable: boolean;
  // The selection already holds a link.
  editing: boolean;
  onApply: (link: { href: string; text: string }) => boolean;
  onRemove: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const phone = usePhone();
  const panel = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(initialUrl);
  const [text, setText] = useState(initialText);
  const [active, setActive] = useState(0);
  const [error, setError] = useState("");
  const url = linkPopoverUrl(query);
  // With an address typed, its row comes first; then the pages.
  const hits = linkPopoverPages(pages, url ? "" : query);
  const rows = [...(url ? [{ kind: "url" as const }] : []), ...hits.map((page) => ({ kind: "page" as const, page }))];
  const activeRow = rows.length ? Math.min(active, rows.length - 1) : -1;
  // Without text to link (an empty selection), a page links with its title.
  const apply = (href: string, label = "") => {
    if (onApply({ href, text: text || label })) onClose();
  };
  const choose = (index: number) => {
    const row = rows[index];
    if (!row) {
      if (query.trim()) setError(t("Bitte eine gültige URL eingeben oder eine Seite wählen.", "Please enter a valid URL or pick a page."));
      return;
    }
    if (row.kind === "url" && url) apply(url);
    else if (row.kind === "page") apply(`/#page=${row.page.id}`, row.page.title);
  };

  // Placed under the selection's end, above it without room; kept inside
  // the window.
  const [spot, setSpot] = useState<{ left: number; top: number } | null>(null);
  useLayoutSync(() => {
    if (phone) return;
    const el = panel.current;
    if (!el) return;
    const place = () => {
      const safe = safeInsets();
      const width = el.offsetWidth,
        height = el.offsetHeight;
      const maxX = window.innerWidth - safe.right - 8 - width;
      const left = Math.max(safe.left + 8, Math.min(anchor.left, maxX));
      const below = anchor.bottom + 6;
      const top = below + height > window.innerHeight - safe.bottom - 8 && anchor.top - 6 - height > safe.top + 8 ? anchor.top - 6 - height : below;
      setSpot({ left, top });
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [phone, anchor.left, anchor.top, anchor.bottom]);
  // A press elsewhere closes it; Escape closes it (and hands the caret back).
  useSubscription(() => {
    if (phone) return () => {};
    const outside = (event: PointerEvent) => {
      if (!panel.current?.contains(nodeOf(event.target))) onClose();
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [phone, onClose]);
  useEscapeLayer(!phone, (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClose();
  });

  const body = (
    <>
      <input
        autoFocus
        className="link-popover-input"
        role="combobox"
        aria-label={t("Link einfügen oder Seiten suchen", "Paste link or search pages")}
        aria-expanded={rows.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={activeRow >= 0 ? `${id}-row-${activeRow}` : undefined}
        aria-autocomplete="list"
        placeholder={t("Link einfügen oder Seiten suchen", "Paste link or search pages")}
        value={query}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
          setError("");
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!rows.length) return;
            const step = event.key === "ArrowDown" ? 1 : -1;
            setActive((activeRow + step + rows.length) % rows.length);
          } else if (event.key === "Enter") {
            event.preventDefault();
            choose(activeRow);
          }
        }}
      />
      {textEditable && (
        <label className="link-popover-text">
          <span>{t("Linktext", "Link title")}</span>
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              choose(activeRow);
            }}
          />
        </label>
      )}
      {error && (
        <p className="link-popover-error" role="alert">
          {error}
        </p>
      )}
      <div id={`${id}-list`} role="listbox" aria-label={t("Seiten", "Pages")} className="link-popover-list">
        {!url && hits.length > 0 && (
          <div className="link-popover-heading" aria-hidden="true">
            {query.trim() ? t("Seiten", "Pages") : t("Zuletzt bearbeitet", "Recents")}
          </div>
        )}
        {rows.map((row, index) => (
          <div
            key={row.kind === "url" ? "url" : row.page.id}
            id={`${id}-row-${index}`}
            role="option"
            aria-selected={index === activeRow}
            className={`link-popover-row${index === activeRow ? " active" : ""}`}
            onPointerDown={(event) => event.preventDefault()}
            onPointerMove={() => setActive(index)}
            onClick={() => choose(index)}
          >
            {row.kind === "url" ? (
              <>
                <LinkSimple size={16} aria-hidden="true" />
                <span className="link-popover-label">{url}</span>
              </>
            ) : (
              <>
                <PageIcon name={row.page.icon} size={16} />
                <span className="link-popover-label">{row.page.title || t("Ohne Titel", "Untitled")}</span>
              </>
            )}
          </div>
        ))}
        {!rows.length && query.trim() && <div className="link-popover-empty">{t("Keine passende Seite", "No matching page")}</div>}
      </div>
      {editing && (
        <button
          type="button"
          className="link-popover-remove"
          onClick={() => {
            onRemove();
            onClose();
          }}
        >
          <LinkBreak size={16} aria-hidden="true" />
          {t("Link entfernen", "Remove link")}
        </button>
      )}
    </>
  );
  if (phone)
    return (
      <Modal sheet open onClose={onClose} title={editing ? t("Link bearbeiten", "Edit link") : t("Link einfügen", "Insert link")}>
        <div className="link-popover sheet">{body}</div>
      </Modal>
    );
  return createPortal(
    <div
      ref={panel}
      data-layer=""
      role="dialog"
      aria-label={editing ? t("Link bearbeiten", "Edit link") : t("Link einfügen", "Insert link")}
      className="link-popover"
      style={{ position: "fixed", left: spot?.left ?? -9999, top: spot?.top ?? 0 }}
    >
      {body}
    </div>,
    layerHost(host),
  );
}

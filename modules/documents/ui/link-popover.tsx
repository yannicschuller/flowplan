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
import { caretPopoverSpot, type CaretSpot } from "@/modules/ui/ui/caret-popover-spot";
import { Modal, PageIcon } from "@/modules/ui/ui/ui";
import { usePhone } from "@/modules/ui/ui/use-phone";
import { useT } from "@/modules/i18n/ui/i18n";
import { LinkBreak, LinkSimple } from "@phosphor-icons/react";
import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { linkPopoverPages, linkPopoverRows, linkPopoverUrl, type LinkPopoverPage } from "@/modules/documents/link-popover-pages";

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
  // The pages whose title matches what is typed, also when it reads as an
  // address ("spec.md"); the address's row after a page of exactly that
  // title, before the others.
  const hits = linkPopoverPages(pages, query);
  const rows = linkPopoverRows(hits, query, url);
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

  // Placed under the selection's end, above it without room, else on the
  // side with more room and no taller than it; kept inside the window.
  const [spot, setSpot] = useState<CaretSpot | null>(null);
  useLayoutSync(() => {
    if (phone) return;
    const el = panel.current;
    if (!el) return;
    const at = { left: anchor.left, top: anchor.top, bottom: anchor.bottom };
    const place = () => setSpot(caretPopoverSpot(at, { width: el.offsetWidth, height: el.offsetHeight }, 6));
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
          // Enter that ends an IME composition (Japanese) only confirms it.
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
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
              if (event.key !== "Enter" || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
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
        {hits.length > 0 && (!url || rows[0]?.kind === "page") && (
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
      style={{ position: "fixed", left: spot?.left ?? -9999, top: spot?.top ?? 0, maxHeight: spot?.maxHeight }}
    >
      {body}
    </div>,
    layerHost(host),
  );
}

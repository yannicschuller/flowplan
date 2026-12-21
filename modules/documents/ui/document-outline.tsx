"use client";
// The table of contents beside a document: built from its headings while
// writing, follows the reading position and jumps to a heading on click.
// Open or closed is remembered in this browser for all documents. Shared and
// published pages have it too (PublicOutline), from the rendered headings.
// When the text column is too narrow for text and list side by side (a
// narrow window, "KI fragen" docked beside the page, comments open, phones,
// open text comments in the margin)
// the list gives way: its button opens it as a popover that closes again
// on a heading, Escape or a click elsewhere (useOutline).
import { nodeOf } from "@/modules/ui/dom-target";
import { useMediaQuery } from "@/modules/ui/ui/use-media-query";
import { useEffectEvent, useState } from "react";
import { useSubscription, useLayoutSync } from "@/modules/ui/ui/effects";
import type { Editor } from "@tiptap/react";
import { ArrowsInLineVertical, ArrowsOutLineVertical, Link as LinkIcon, TreeView, X } from "@phosphor-icons/react";
import { setAllFolded } from "@/modules/editor-kit/heading-folds-plugin";
import { useT } from "@/modules/i18n/ui/i18n";
import { reveal } from "@/modules/ui/motion";
import { followScroll, stopFollowing } from "@/modules/ui/scroll-follow";

export type OutlineHeading = { text: string; pos: number; level: number };
const KEY = "flowplan.outline";

const OUTLINE_EVENT = "flowplan:outline-open";

// Opens or closes the list beside the text in every place that shows the
// choice: the editor's own button and the page menu's "Inhaltsverzeichnis".
export function setOutlineOpen(open: boolean) {
  try {
    localStorage.setItem(KEY, open ? "1" : "0");
  } catch {}
  window.dispatchEvent(new CustomEvent(OUTLINE_EVENT, { detail: open }));
}

export function useOutlineOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  useLayoutSync(() => {
    try {
      setOpen(window.localStorage.getItem(KEY) === "1");
    } catch {}
  }, []);
  useSubscription(() => {
    const changed = (event: Event) => setOpen(event instanceof CustomEvent && event.detail === true);
    window.addEventListener(OUTLINE_EVENT, changed);
    return () => window.removeEventListener(OUTLINE_EVENT, changed);
  }, []);
  return [open, setOutlineOpen];
}

// Text and list fit side by side from this width of the page's text column
// (.page-content in the main area: up to 864 px, less beside comments or a
// docked panel); the list takes 236 px of it. Without such a column (a
// record dialog, a shared page) the window decides, from 901 px.
export const OUTLINE_SIDE_MIN = 768;
export const OUTLINE_WINDOW_MIN = 901;
export const outlineFits = (column: number) => column >= OUTLINE_SIDE_MIN;

// Whether the list must give way (a popover instead of a list beside the
// text), for the page of the element `anchor` is in. False until measured.
// `windowMin`: the window width from which the list fits beside a page
// without a text column of the app (a published page with its side bar
// needs more, modules/publishing/ui/public-site-nav.tsx).
export function useOutlineNarrow(anchor: HTMLElement | null, windowMin = OUTLINE_WINDOW_MIN) {
  const [columnNarrow, setColumnNarrow] = useState<boolean | null>(false);
  const windowNarrow = useMediaQuery(anchor && columnNarrow === null ? `(max-width: ${windowMin - 1}px)` : null, "immediate");
  useLayoutSync(() => {
    if (!anchor) return;
    const column = window.ResizeObserver && anchor.closest(".main") ? anchor.closest<HTMLElement>(".page-content") : null;
    const measure = () => setColumnNarrow(column ? !outlineFits(column.getBoundingClientRect().width) : null);
    measure();
    if (!column) return;
    const observer = new window.ResizeObserver(measure);
    observer.observe(column);
    return () => observer.disconnect();
  }, [anchor]);
  return columnNarrow ?? windowNarrow;
}

// Open beside the text (remembered) or, where it gives way, as a popover
// (not remembered: it closes after a jump). The anchor is any element in
// the page – the editor's wrapper –, the button the toggle the popover
// hangs on. `giveWay`: the list gives way whatever the width – open text
// comments in the margin (#387, modules/comments/ui/inline-comments.tsx) take the
// room beside the text.
export function useOutline(giveWay = false, windowMin?: number) {
  const [open, setOpen] = useOutlineOpen();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const narrow = useOutlineNarrow(anchor, windowMin) || giveWay;
  const [popover, setPopover] = useState(false);
  const [narrowSeen, setNarrowSeen] = useState(narrow);
  if (narrowSeen !== narrow) {
    setNarrowSeen(narrow);
    if (!narrow) setPopover(false);
  }
  return {
    anchorRef: setAnchor,
    buttonRef: setButton,
    button,
    narrow,
    // The list beside the text (the page makes room for it).
    docked: open && !narrow,
    shown: narrow ? popover : open,
    toggle: () => (narrow ? setPopover((p) => !p) : setOpen(!open)),
    close: () => (narrow ? setPopover(false) : setOpen(false)),
  };
}

// The popover's place: below its button, right-aligned with it (window
// coordinates for the fixed list; CSS keeps phones at the bottom edge).
function usePopoverPlace(nav: HTMLElement | null, button: HTMLElement | null | undefined) {
  useLayoutSync(() => {
    if (!nav || !button) return;
    let frame = 0;
    const set = () => {
      const box = button.getBoundingClientRect();
      nav.style.setProperty("--outline-top", `${Math.round(box.bottom + 6)}px`);
      nav.style.setProperty("--outline-right", `${Math.max(8, Math.round(document.documentElement.clientWidth - box.right))}px`);
      // From there it moves with the button while the page scrolls, in the
      // same frame – up to where the button sticks (#1189).
      followScroll(nav, button);
    };
    const place = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(set);
    };
    set();
    document.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      cancelAnimationFrame(frame);
      stopFollowing(nav);
      document.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [nav, button]);
}

const headingElement = (editor: Editor, pos: number) => {
  try {
    const node = editor.view.nodeDOM(pos);
    return node instanceof HTMLElement ? node : null;
  } catch {
    return null;
  }
};

export function DocumentOutline({
  editor,
  headings,
  onClose,
  locate,
  onCopyLink,
  popover,
}: {
  editor: Editor | null;
  headings: OutlineHeading[];
  onClose: () => void;
  // A popover hanging on this button (the list gives way to the text):
  // focus moves into it, Escape and a click elsewhere close it.
  popover?: { button: HTMLButtonElement | null };
  // Copies the link to a heading (#88); only in the app's editor.
  onCopyLink?: (pos: number) => void;
  // Without an editor: the element of a heading (a read-only document).
  locate?: (pos: number) => HTMLElement | null;
}) {
  const t = useT();
  const [active, setActive] = useState<number | null>(null);
  const [nav, setNav] = useState<HTMLElement | null>(null);
  // In a dialog (a record) the list stays beside the dialog's text, not the
  // window's edge: the dialog's box goes to --dialog-top, --dialog-right and
  // --dialog-bottom (app/globals.css, ".modal .document-outline"). Layout
  // offsets, not the drawn box: the opening animation scales the dialog.
  useLayoutSync(() => {
    const dialog = nav?.parentElement?.closest<HTMLElement>(".modal");
    if (!nav || !dialog) return;
    const place = () => {
      const root = document.documentElement,
        top = dialog.offsetTop + dialog.clientTop,
        left = dialog.offsetLeft + dialog.clientLeft;
      nav.style.setProperty("--dialog-top", `${top}px`);
      nav.style.setProperty("--dialog-right", `${Math.max(0, root.clientWidth - left - dialog.clientWidth)}px`);
      nav.style.setProperty("--dialog-bottom", `${Math.max(0, root.clientHeight - top - dialog.clientHeight)}px`);
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(dialog);
    window.addEventListener("resize", place);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [nav]);
  const button = popover?.button;
  usePopoverPlace(popover ? nav : null, button);
  // The popover: focus on the current heading (else the first entry),
  // Escape closes and goes back to the button, a click elsewhere closes.
  const closeFromListener = useEffectEvent(onClose);
  const isPopover = !!popover;
  useSubscription(() => {
    if (!isPopover || !nav) return () => {};
    // Two frames: the current heading is marked in the first one.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() =>
        (nav.querySelector<HTMLElement>('li button[aria-current="location"]') || nav.querySelector<HTMLElement>("li > button") || nav.querySelector("button"))?.focus({ preventScroll: true }),
      );
    });
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      closeFromListener();
      button?.focus({ preventScroll: true });
    };
    const down = (e: PointerEvent) => {
      const target = nodeOf(e.target);
      // Its own buttons (the toggle, the toolbar's) toggle it themselves.
      if (nav.contains(target) || button?.contains(target) || (target instanceof Element && target.closest("[data-outline-toggle]"))) return;
      closeFromListener();
    };
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", down, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", down, true);
    };
  }, [isPopover, nav, button]);
  const top = Math.min(...headings.map((h) => h.level), 3);
  // The heading the reader is in: the last one above the upper fifth of the window.
  const key = headings.map((h) => h.pos).join(",");
  const element = (pos: number) => (editor ? headingElement(editor, pos) : locate?.(pos) || null);
  const hasSource = useEffectEvent((source: Editor | null) => !!source || !!locate);
  const readActive = useEffectEvent((source: Editor | null, positions: number[]) => {
    if (source?.isDestroyed) return;
    const line = window.innerHeight * 0.2;
    let current: number | null = positions[0] ?? null;
    for (const pos of positions) {
      const el = element(pos);
      // Headings in a folded section (no box) do not count.
      if (el && el.getClientRects().length && el.getBoundingClientRect().top <= line) current = pos;
    }
    setActive(current);
  });
  useSubscription(() => {
    if (!hasSource(editor)) return () => {};
    const positions = key ? key.split(",").map(Number) : [];
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        readActive(editor, positions);
      });
    };
    update();
    document.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [editor, key]);
  return (
    <nav
      ref={setNav}
      id={popover ? OUTLINE_POPOVER_ID : undefined}
      className={`document-outline${popover ? " outline-popover" : ""}`}
      aria-label={t("Inhaltsverzeichnis", "Table of contents")}
      // Beside the text: Escape in the list closes it as well (#259) and
      // goes back to its toggle (the popover has its own handler above).
      onKeyDown={
        popover
          ? undefined
          : (e) => {
              if (e.key !== "Escape" || e.defaultPrevented) return;
              e.preventDefault();
              e.stopPropagation();
              const toggle = nav?.parentElement?.querySelector<HTMLElement>(":scope > .outline-toggle");
              onClose();
              // The toggle is hidden while the list is open beside the text:
              // focusable again once the list has gone.
              requestAnimationFrame(() => requestAnimationFrame(() => toggle?.focus({ preventScroll: true })));
            }
      }
    >
      <div className="document-outline-head position-sticky -top-fixed-12 z-1 flex items-center justify-between m-[calc(-1*theme(--spacing-fixed-12))_0_0] p-[theme(--spacing-fixed-12)_0_theme(--spacing-fixed-6)] [background:var(--bg)]">
        <strong>
          <TreeView aria-hidden /> {t("Inhalt", "Contents")}
        </strong>
        {editor && headings.length > 0 && (
          <span className="document-outline-folds flex ms-auto">
            <button
              type="button"
              className="icon-button"
              aria-label={t("Alle Abschnitte einklappen", "Collapse all sections")}
              title={t("Alle Abschnitte einklappen", "Collapse all sections")}
              onClick={() => !editor.isDestroyed && setAllFolded(editor.view, true)}
            >
              <ArrowsInLineVertical size={14} />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={t("Alle Abschnitte ausklappen", "Expand all sections")}
              title={t("Alle Abschnitte ausklappen", "Expand all sections")}
              onClick={() => !editor.isDestroyed && setAllFolded(editor.view, false)}
            >
              <ArrowsOutLineVertical size={14} />
            </button>
          </span>
        )}
        <button type="button" className="icon-button" aria-label={t("Inhaltsverzeichnis schließen", "Close table of contents")} onClick={onClose}>
          <X size={14} />
        </button>
      </div>
      {headings.length ? (
        <ol>
          {headings.map((h) => (
            <li key={h.pos} className={`level-${Math.min(h.level - top + 1, 4)}`}>
              <button
                type="button"
                aria-current={active === h.pos ? "location" : undefined}
                onClick={() => {
                  // Scrolls to the heading, which then flashes briefly.
                  reveal(element(h.pos), "start", true);
                  setActive(h.pos);
                  // The caret goes to the heading, so typing continues there.
                  editor?.commands.setTextSelection(h.pos + 1 + h.text.length);
                  // The popover (the list gave way to the text) closes.
                  if (popover) onClose();
                }}
              >
                {h.text || t("Überschrift", "Heading")}
              </button>
              {onCopyLink && (
                <button
                  type="button"
                  className="icon-button document-outline-link"
                  aria-label={h.text ? t(`Link zu „${h.text}“ kopieren`, `Copy link to “${h.text}”`) : t("Link zur Überschrift kopieren", "Copy link to heading")}
                  title={t("Link zur Überschrift kopieren", "Copy link to heading")}
                  onClick={() => onCopyLink(h.pos)}
                >
                  <LinkIcon size={13} />
                </button>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted small">{t("Überschriften erscheinen hier, sobald du welche schreibst.", "Headings appear here as soon as you write some.")}</p>
      )}
    </nav>
  );
}

const OUTLINE_POPOVER_ID = "document-outline-popover";

// The button that opens the table of contents (also without a toolbar);
// for the popover it says whether that is open (aria-expanded).
export function OutlineToggle({
  open,
  count,
  onToggle,
  popover = false,
  buttonRef,
}: {
  open: boolean;
  count: number;
  onToggle: () => void;
  popover?: boolean;
  buttonRef?: (node: HTMLButtonElement | null) => void;
}) {
  const t = useT();
  return (
    <button
      ref={buttonRef}
      type="button"
      className={`outline-toggle${open ? " active" : ""}`}
      {...(popover ? { "aria-expanded": open, "aria-controls": open ? OUTLINE_POPOVER_ID : undefined } : { "aria-pressed": open })}
      title={t("Inhaltsverzeichnis", "Table of contents")}
      // The visible count is part of the name (WCAG 2.5.3).
      aria-label={
        count === 0
          ? t("Inhaltsverzeichnis", "Table of contents")
          : count === 1
            ? t("Inhaltsverzeichnis: 1 Überschrift", "Table of contents: 1 heading")
            : t(`Inhaltsverzeichnis: ${count} Überschriften`, `Table of contents: ${count} headings`)
      }
      onClick={onToggle}
    >
      <TreeView size={16} aria-hidden />
      {count > 0 && <span>{count}</span>}
    </button>
  );
}

// Shared and published pages: the outline of the read-only document in the
// page (its rendered headings), with the same toggle and list as in the
// editor. Headings in embedded pages and comments do not count.
export function PublicOutline({ windowMin }: { windowMin?: number } = {}) {
  const outline = useOutline(false, windowMin);
  const [headings, setHeadings] = useState<OutlineHeading[]>([]);
  const [elements, setElements] = useState<HTMLElement[]>([]);
  useLayoutSync(() => {
    const root = document.querySelector<HTMLElement>(".public-page .document-editor");
    if (!root) return;
    const found = Array.from(root.querySelectorAll<HTMLElement>("h1, h2, h3, h4")).filter(
      (el) => el.closest(".document-editor") === root && (el.textContent || "").trim(),
    );
    setElements(found);
    setHeadings(found.map((el, i) => ({ text: (el.textContent || "").trim(), pos: i, level: Number(el.tagName[1]) })));
  }, []);
  const { anchorRef } = outline;
  useLayoutSync(() => {
    anchorRef(document.querySelector<HTMLElement>(".public-page"));
  }, [anchorRef]);
  useLayoutSync(() => {
    document.querySelector(".public-page")?.classList.toggle("with-outline", outline.docked && headings.length > 0);
  }, [outline.docked, headings.length]);
  if (!headings.length) return null;
  return (
    <>
      <OutlineToggle open={outline.shown} count={headings.length} onToggle={outline.toggle} popover={outline.narrow} buttonRef={outline.buttonRef} />
      {outline.shown && (
        <DocumentOutline
          editor={null}
          headings={headings}
          locate={(pos) => elements[pos] || null}
          onClose={outline.close}
          popover={outline.narrow ? { button: outline.button } : undefined}
        />
      )}
    </>
  );
}

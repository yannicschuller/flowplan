"use client";
// The title card of a whiteboard page (#994): the board fills the page
// below the app's top bar, and the page's head – icon, title, tags and
// properties, related pages and sub-pages – floats in this card at the
// board's top left (app/whiteboard-title-card.css). Collapsed it shows only
// icon and title; the choice is kept per device (modules/whiteboards/whiteboard-title-card.ts),
// phones start collapsed.
//
// The card is the board's sibling in the page (not inside the board, whose
// keys, focus and region stay its own). It sets on the page two custom
// properties: --wb-head-h, the room it takes from the top, so the board
// keeps its tools clear of it, and on itself --wb-board-top, where the board
// starts below notices that stay with the page (a template draft …).
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { CaretDown, CaretUp } from "@phosphor-icons/react";
import { useId, useRef, useState, type ReactNode } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { isPhoneLayout } from "@/modules/ui/phone-media";
import { readTitleCard, titleCardCollapsed, writeTitleCard } from "@/modules/whiteboards/whiteboard-title-card";

// The gap between the card and the tools below it.
const GAP = 8;

// head: icon and title; more: tags and properties; links: related pages,
// pages linking here and sub-pages – behind a row of their own, so the card
// stays small over the board.
export function WhiteboardTitleCard({ head, more, links }: { head: ReactNode; more?: ReactNode; links?: ReactNode }) {
  const t = useT();
  const [collapsed, setCollapsed] = useState(() => titleCardCollapsed(readTitleCard(), isPhoneLayout()));
  const [linksOpen, setLinksOpen] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const moreId = useId();
  const linksId = useId();
  useLayoutSync(() => {
    const el = card.current;
    const page = el?.parentElement;
    if (!el || !page) return;
    let board: HTMLElement | null = null;
    const measure = () => {
      page.style.setProperty("--wb-head-h", `${Math.ceil(el.offsetHeight) + GAP}px`);
      el.style.setProperty("--wb-board-top", `${board?.offsetTop ?? 0}px`);
    };
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    // The board comes with its code (loaded on demand) and again with each
    // new generation of the board.
    const find = () => {
      const next = page.querySelector<HTMLElement>(":scope > .whiteboard");
      if (next !== board) {
        if (board) sizes.unobserve(board);
        board = next;
        if (board) sizes.observe(board);
      }
      measure();
    };
    find();
    const children = new MutationObserver(find);
    children.observe(page, { childList: true });
    return () => {
      sizes.disconnect();
      children.disconnect();
      page.style.removeProperty("--wb-head-h");
    };
  }, []);
  // Another board's card on this device (a split view frame) follows a change.
  useWindowListener("flowplan:whiteboard-title-card", () => {
    setCollapsed(titleCardCollapsed(readTitleCard(), isPhoneLayout()));
  });
  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    writeTitleCard(next ? "collapsed" : "open");
    window.dispatchEvent(new Event("flowplan:whiteboard-title-card"));
  };
  const label = collapsed ? t("Seitenangaben einblenden", "Show page details") : t("Seitenangaben ausblenden", "Hide page details");
  return (
    <div ref={card} className={`wb-title-card${collapsed ? " collapsed" : ""}`} role="group" aria-label={t("Seite", "Page")}>
      <div className="wb-title-card-head">
        {head}
        <button type="button" className="icon-button wb-title-card-toggle" aria-expanded={!collapsed} aria-controls={moreId} aria-label={label} title={label} onClick={toggle}>
          {collapsed ? <CaretDown size={16} /> : <CaretUp size={16} />}
        </button>
      </div>
      <div id={moreId} className="wb-title-card-more" hidden={collapsed}>
        {!collapsed && (
          <>
            {more}
            {links && (
              <>
                <button type="button" className="text-button wb-title-card-links" aria-expanded={linksOpen} aria-controls={linksId} onClick={() => setLinksOpen((open) => !open)}>
                  {linksOpen ? <CaretUp size={13} aria-hidden /> : <CaretDown size={13} aria-hidden />}
                  {t("Verwandte Seiten und Unterseiten", "Related pages and sub-pages")}
                </button>
                <div id={linksId} hidden={!linksOpen}>
                  {linksOpen && links}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

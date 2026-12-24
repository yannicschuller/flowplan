import { useEffect, useRef, type RefObject } from "react";

// The open page's row in the sidebar tree comes into view when another page
// is opened or created: a new page at the end of a long space was selected
// far below the visible part. Only the list scrolls, only as far as needed
// and only when the row is not visible; never for a row or favourite that was
// itself pressed (a tap must not move the list, #801, #1100), and never against somebody
// who is scrolling the list at that moment.
const GIVE_UP_MS = 4000;
const SCROLLING_MS = 1200;

export function useActivePageInView(scroller: RefObject<HTMLElement | null>, active: string | null) {
  const wanted = useRef<{ id: string; until: number } | null>(null);
  const pressed = useRef<{ id?: string; favourite: boolean; at: number } | null>(null);
  const scrolledAt = useRef(0);
  const known = useRef<string | null>(null);

  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const scrolls = () => {
      scrolledAt.current = Date.now();
      wanted.current = null;
    };
    const press = (e: PointerEvent) => {
      const target = e.target as Element;
      pressed.current = { id: target.closest<HTMLElement>("[data-page-id]")?.dataset.pageId, favourite: !!target.closest(".favorite-nav"), at: Date.now() };
      // The scroll bar: a press on the list itself.
      if (e.target === root) scrolls();
    };
    root.addEventListener("wheel", scrolls, { passive: true });
    root.addEventListener("touchmove", scrolls, { passive: true });
    root.addEventListener("pointerdown", press, { passive: true });
    return () => {
      root.removeEventListener("wheel", scrolls);
      root.removeEventListener("touchmove", scrolls);
      root.removeEventListener("pointerdown", press);
    };
  }, [scroller]);

  // After every render while a page waits for its row: a new page's row
  // comes with the next list from the server.
  useEffect(() => {
    if (known.current !== active) {
      const first = known.current === null;
      known.current = active;
      const press = pressed.current;
      const mine = !!active && !!press && (press.id === active || (press.favourite && Date.now() - press.at < GIVE_UP_MS));
      pressed.current = null;
      // The first page after loading: somebody may have scrolled the list
      // before the app was ready.
      const moved = Date.now() - scrolledAt.current < SCROLLING_MS || (first && !!scroller.current?.scrollTop);
      wanted.current = active && !mine && !moved ? { id: active, until: Date.now() + GIVE_UP_MS } : null;
    }
    const root = scroller.current;
    const want = wanted.current;
    if (!root || !want) return;
    if (Date.now() > want.until) {
      wanted.current = null;
      return;
    }
    const row = root.querySelector<HTMLElement>(`.page-nav[data-page-id="${CSS.escape(want.id)}"]`);
    // Not there yet, below a folded page or in a tab that is not showing.
    if (!row?.getClientRects().length) return;
    wanted.current = null;
    const view = root.getBoundingClientRect(),
      at = row.getBoundingClientRect();
    // Below the sticky filter field, as entries focused with the keyboard.
    const top = view.top + (parseFloat(getComputedStyle(root).scrollPaddingTop) || 0);
    if (at.top < top) root.scrollTop -= top - at.top + 8;
    else if (at.bottom > view.bottom) root.scrollTop += at.bottom - view.bottom + 8;
  });
}

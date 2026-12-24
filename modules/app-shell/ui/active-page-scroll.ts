import { useRef, type RefObject } from "react";
import { elementOf } from "@/modules/ui/dom-target";
import { useSubscription } from "@/modules/ui/ui/effects";

// The open page's row in the sidebar tree comes into view when another page
// is opened or created: a new page at the end of a long space was selected
// far below the visible part. Only the list scrolls, only as far as needed
// and only when the row is not visible; never for a row or favourite that was
// itself pressed (a tap must not move the list, #801, #1100), and never against somebody
// who is scrolling the list at that moment.
const GIVE_UP_MS = 4000;
const SCROLLING_MS = 1200;

// Scrolls the list to the row of a page; false while the row is not there
// yet, below a folded page or in a tab that is not showing.
function revealRow(list: HTMLElement, pageId: string) {
  const row = list.querySelector<HTMLElement>(`.page-nav[data-page-id="${CSS.escape(pageId)}"]`);
  if (!row?.getClientRects().length) return false;
  const view = list.getBoundingClientRect(),
    at = row.getBoundingClientRect();
  // Below the sticky filter field, as entries focused with the keyboard.
  const top = view.top + (parseFloat(getComputedStyle(list).scrollPaddingTop) || 0);
  if (at.top < top) list.scrollTop -= top - at.top + 8;
  else if (at.bottom > view.bottom) list.scrollTop += at.bottom - view.bottom + 8;
  return true;
}

export function useActivePageInView(scroller: RefObject<HTMLElement | null>, active: string | null) {
  const wanted = useRef<string | null>(null);
  const pressed = useRef<{ id?: string; favourite: boolean; at: number } | null>(null);
  const scrolledAt = useRef(0);
  const known = useRef<string | null>(null);

  useSubscription(() => {
    const root = scroller.current;
    if (!root) return () => {};
    const scrolls = () => {
      scrolledAt.current = Date.now();
      wanted.current = null;
    };
    const press = (e: PointerEvent) => {
      const target = elementOf(e.target);
      pressed.current = { id: target?.closest<HTMLElement>("[data-page-id]")?.dataset.pageId, favourite: !!target?.closest(".favorite-nav"), at: Date.now() };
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

  useSubscription(() => {
    const root = scroller.current;
    if (known.current !== active) {
      const first = known.current === null;
      known.current = active;
      const press = pressed.current;
      const mine = !!active && !!press && (press.id === active || (press.favourite && Date.now() - press.at < GIVE_UP_MS));
      pressed.current = null;
      // The first page after loading: somebody may have scrolled the list
      // before the app was ready.
      const moved = Date.now() - scrolledAt.current < SCROLLING_MS || (first && !!root?.scrollTop);
      wanted.current = mine || moved ? null : active;
    }
    // A new page's row comes with the next list from the server, that of a
    // folded or hidden list when it opens: looked for until then.
    const look = () => {
      const page = wanted.current;
      if (page && !(root && revealRow(root, page))) return;
      wanted.current = null;
      stop();
    };
    const rows = new MutationObserver(look);
    const size = new ResizeObserver(look);
    const giveUp = setTimeout(() => {
      wanted.current = null;
      stop();
    }, GIVE_UP_MS);
    function stop() {
      clearTimeout(giveUp);
      rows.disconnect();
      size.disconnect();
    }
    if (root) {
      rows.observe(root, { childList: true, subtree: true, attributes: true });
      size.observe(root);
    }
    look();
    return stop;
  }, [scroller, active]);
}

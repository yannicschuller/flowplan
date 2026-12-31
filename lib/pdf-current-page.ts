// Which page a PDF viewer's counter names (components/pdf-viewer-dialog.tsx,
// components/pdf-panel.tsx).

// A page jumped to, and where the scroller came to rest for it.
const jumps = new WeakMap<object, { page: number; top: number }>();

// Pages near the end cannot reach the top, so the position alone does not
// tell which one was asked for: remembered until the reader scrolls on.
export function jumpedTo(scroller: HTMLElement, page: number) {
  jumps.set(scroller, { page, top: scroller.scrollTop });
  // Also when nothing moved: the counter is worked out on scrolling.
  scroller.dispatchEvent(new Event("scroll"));
}

// The page just jumped to; at the very end the last one; else the page a
// third down from the top.
export function currentPageOf(scroller: HTMLElement | null) {
  if (!scroller) return 1;
  const { scrollTop: top, clientHeight: height, scrollHeight: full } = scroller;
  const pages = [...scroller.querySelectorAll<HTMLElement>(".pdf-page-wrap")];
  const number = (page: HTMLElement | undefined) => Number(page?.dataset.page || 1);
  const jump = jumps.get(scroller);
  if (jump) {
    const page = pages.find((p) => number(p) === jump.page);
    if (page && Math.abs(top - jump.top) <= 1 && page.offsetTop < top + height && page.offsetTop + page.offsetHeight > top) return jump.page;
    jumps.delete(scroller);
  }
  // Scrolled there: a file that fits as a whole starts at its first page.
  if (top > 0 && top + height >= full - 2) return number(pages.at(-1));
  return number(pages.findLast((p) => p.offsetTop <= top + height / 3));
}

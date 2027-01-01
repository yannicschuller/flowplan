// The annotating bar of a PDF where its tools need more than one row (#2099):
// its end (state, versions, save) stands at the right of the first row, the
// groups that find no room beside it go below. In one row as it is, and where
// not even the tools leave room for the end, it stays last.

// How many groups stand before the end in the first row; 0: nothing to move.
export function groupsBesideEnd(groups: number[], end: number, gap: number, room: number) {
  const fits = (n: number) => groups.slice(0, n).reduce((sum, width) => sum + width + gap, end) <= room + 0.05;
  let n = groups.length;
  if (fits(n)) return 0;
  while (n && !fits(n)) n--;
  return n;
}

// Keeps it so in `bar` while its width, its groups or their widths change:
// what goes below the end is marked (app/globals.css, [data-below]). The
// place the bar stands in is watched, not the bar: its height changes here.
// Returns how to stop.
export function keepEndInFirstRow(bar: HTMLElement) {
  // The laid out widths: a panel that is just opening is drawn smaller.
  const px = (el: Element, property: "width" | "columnGap" | "paddingLeft" | "paddingRight") => parseFloat(getComputedStyle(el)[property]) || 0;
  const arrange = () => {
    const end = bar.querySelector(":scope > .ink-end");
    if (!end) return;
    const groups = [...bar.children].filter((el) => el !== end);
    const room = bar.clientWidth - px(bar, "paddingLeft") - px(bar, "paddingRight");
    const beside = groupsBesideEnd(groups.map((el) => px(el, "width")), px(end, "width"), px(bar, "columnGap"), room);
    groups.forEach((el, i) => el.toggleAttribute("data-below", beside > 0 && i >= beside));
  };
  const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(arrange);
  const watch = () => {
    sizes?.disconnect();
    if (bar.parentElement) sizes?.observe(bar.parentElement);
    for (const child of bar.children) sizes?.observe(child);
    arrange();
  };
  // Another tool has other groups (an eraser no colours).
  const children = new MutationObserver(watch);
  children.observe(bar, { childList: true });
  watch();
  return () => {
    sizes?.disconnect();
    children.disconnect();
  };
}

// What a finger hits of an element: from its middle outwards, as far as
// document.elementFromPoint still finds it. For Locator.evaluate().
export const reachOf = (el: Element) => {
  el.scrollIntoView({ block: "center" });
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2,
    y = r.top + r.height / 2;
  const reach = (dx: number, dy: number) => {
    let n = 0;
    const hits = (by: number) => {
      const px = x + dx * by,
        py = y + dy * by;
      // The screen's edge ends no target, as in smallTargets.
      if (px < 0 || py < 0 || px >= innerWidth || py >= innerHeight) return true;
      const at = document.elementFromPoint(px, py);
      return !!at && (at === el || el.contains(at));
    };
    while (n < 60 && hits(n + 1)) n++;
    return n;
  };
  return { drawn: `${Math.round(r.width)}×${Math.round(r.height)}`, width: reach(-1, 0) + reach(1, 0) + 1, height: reach(0, -1) + reach(0, 1) + 1 };
};

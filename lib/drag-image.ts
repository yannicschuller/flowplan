// The picture at the pointer while something is dragged. Chrome (and the
// desktop app) paints it from the element's stacking context and, on a
// scrolled page, makes it taller than the element by the scrolled distance:
// an element without a stacking context of its own then takes along what
// lies below it, such as half of the next card (#1556). So it gets one for
// the moment the browser takes the picture, right after "dragstart".
export function ownDragImage(target: Document = document) {
  const start = (e: DragEvent) => {
    const element = e.target;
    if (!(element instanceof HTMLElement) || !element.draggable) return;
    const before = element.style.isolation;
    element.style.isolation = "isolate";
    requestAnimationFrame(() => {
      element.style.isolation = before;
    });
  };
  target.addEventListener("dragstart", start, true);
  return () => target.removeEventListener("dragstart", start, true);
}

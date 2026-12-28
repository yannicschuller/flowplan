// While the grid draws its row headers it puts one element per row into the
// page (to change the row's height) and then goes on writing on the canvas.
// Each time the browser has to work out the styles of the whole app before it
// can write: up to half a second per key on a phone. Here the elements of one
// drawing wait and go in together at its end.
const gathered = new WeakSet<Element>();

export function gatherHandles(host: HTMLElement) {
  const area = host.querySelector(".ic-worksheet-sheet-canvas")?.parentElement;
  if (!area || gathered.has(area)) return;
  gathered.add(area);
  const insert = area.insertBefore;
  let waiting: HTMLElement[] = [];
  area.insertBefore = function <T extends Node>(node: T, before: Node | null): T {
    if (!(node instanceof HTMLElement) || !node.classList.contains("row-resize-handle")) {
      insert.call(area, node, before);
      return node;
    }
    const last = waiting.at(-1);
    if (!last)
      queueMicrotask(() => {
        const all = document.createDocumentFragment();
        all.append(...waiting);
        waiting = [];
        insert.call(area, all, null);
      });
    // They come from top to bottom; one above the last: drawn once more, and
    // the earlier ones, which it takes out of the page first, are not there yet.
    else if (parseFloat(node.style.top) <= parseFloat(last.style.top)) waiting = [];
    waiting.push(node);
    return node;
  };
}

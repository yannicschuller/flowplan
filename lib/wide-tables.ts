// A table wider than the text scrolls sideways in its box (.tableWrapper,
// app/globals.css). Where the text is only read, nothing in the box takes the
// keyboard: while it scrolls, the box itself is a Tab stop with a name, and
// the arrow keys scroll it.
import { tr } from "./locale-tag";

const BOX = ".tableWrapper";
// The caption; in the editor it stands below the box (block-captions-view.ts).
const nameOf = (box: HTMLElement) =>
  (box.querySelector(":scope > table > caption") ?? box.nextElementSibling?.querySelector(".block-caption-text"))?.textContent?.trim() || tr("Tabelle", "Table");

function mark(box: HTMLElement, scrolls = box.scrollWidth > box.clientWidth + 1) {
  if (scrolls) {
    box.tabIndex = 0;
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", nameOf(box));
  } else for (const name of ["tabindex", "role", "aria-label"]) box.removeAttribute(name);
}

// Keeps the boxes of the document `root` (not those of a page shown in it) up
// to date as the screen and the tables change their width. look(): after the text changed; look(false): it is written now.
export function wideTables(root: HTMLElement) {
  const boxes = new Set<HTMLElement>();
  const sizes =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver((entries) => {
          for (const box of new Set(entries.map((entry) => entry.target.closest<HTMLElement>(BOX)))) if (box && boxes.has(box)) mark(box);
        });
  const each = (box: HTMLElement, change: (el: Element) => void) => {
    change(box);
    if (box.firstElementChild) change(box.firstElementChild);
  };
  const look = (read = true) => {
    const now = new Set(read ? [...root.querySelectorAll<HTMLElement>(BOX)].filter((box) => box.closest(".document-editor") === root) : []);
    for (const box of boxes)
      if (!now.has(box)) {
        boxes.delete(box);
        each(box, (el) => sizes?.unobserve(el));
        mark(box, false);
      }
    for (const box of now) {
      mark(box);
      if (boxes.has(box)) continue;
      boxes.add(box);
      each(box, (el) => sizes?.observe(el));
    }
  };
  look();
  return { look, stop: () => look(false) };
}

// Whether an arrow key scrolls such a box instead of changing the slide.
export const scrollsTable = (e: KeyboardEvent) => (e.key === "ArrowLeft" || e.key === "ArrowRight") && !!(e.target as HTMLElement | null)?.matches?.(`${BOX}[tabindex]`);

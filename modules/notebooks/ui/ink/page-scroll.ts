// The page under a drawing block being drawn on with pen or finger: what
// scrolls it, and holding it still against touches (touch-shield.tsx). A
// touch whose scroll began before drawing did – the browser no longer lets
// the page cancel it – would carry the page on under the pen; the held page
// goes back to where it was. The block's own scrolling (two fingers on it,
// bringing a new block into view) moves it on purpose (scrollPageBy).

// What scrolls the block: the document's pane (.main-scroll), a dialog, or
// the document itself.
export function scrollerOf(el: HTMLElement | null): HTMLElement {
  for (let at = el?.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if ((overflowY === "auto" || overflowY === "scroll") && at.scrollHeight > at.clientHeight) return at;
  }
  const scrolling = document.scrollingElement;
  return scrolling instanceof HTMLElement ? scrolling : document.documentElement;
}

let held: { el: HTMLElement; top: number } | null = null;

// Scrolls the page on purpose: a held page stays held at the new place.
export function scrollPageBy(el: HTMLElement, by: number) {
  if (!by) return;
  el.scrollBy({ top: by, behavior: "instant" });
  if (held?.el === el) held.top = el.scrollTop;
}

// How long the page may still glide after a touch that scrolled it lifted.
const FLING_MS = 2000;

// Holds `el` against touches until the returned function releases it: what
// a touch scrolls it by – while on the screen, or gliding on after it
// lifted – is undone. Other scrolling (the block's own, a link, a script)
// moves the held place along. `free()` says whether a touch's scroll right
// now is wanted after all (the block is out of sight, the wheel, a key).
export function holdPage(el: HTMLElement, free: () => boolean) {
  const own = { el, top: el.scrollTop };
  held = own;
  let touching = 0;
  let undone = false;
  let glideUntil = 0;
  const touches = (event: TouchEvent) => {
    touching = event.touches.length;
    if (touching) return;
    if (undone) glideUntil = Date.now() + FLING_MS;
    undone = false;
  };
  const scroll = (event: Event) => {
    if (held !== own || (event.target !== el && !(el === document.scrollingElement && event.target === document))) return;
    const byTouch = touching > 0 || Date.now() < glideUntil;
    if (!byTouch || free()) own.top = el.scrollTop;
    else if (Math.abs(el.scrollTop - own.top) >= 1) {
      undone = true;
      el.scrollTop = own.top;
    }
  };
  // touchmove too: a touch that came down before the hold.
  const types = ["touchstart", "touchmove", "touchend", "touchcancel"] as const;
  for (const type of types) document.addEventListener(type, touches, { capture: true, passive: true });
  document.addEventListener("scroll", scroll, { capture: true, passive: true });
  return () => {
    for (const type of types) document.removeEventListener(type, touches, { capture: true });
    document.removeEventListener("scroll", scroll, { capture: true });
    if (held === own) held = null;
  };
}

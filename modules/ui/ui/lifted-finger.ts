"use client";
// A menu opened by a long press appears under the finger that is still
// down (the page tree, a card, a row): when it lifts, the browser's
// mouse events of that touch (mousedown, click, contextmenu) land on the
// sheet – its scrim or an item – instead of the row, whose own handlers
// used to swallow them: the focus left the menu and it closed, or the
// item under the finger was chosen. They are swallowed here until a new
// finger or pointer comes down; a real tap still works.
//
// Part of the menu itself, not of the sheet's parts that load on demand
// (menu-sheet-chrome.tsx): offline, or while they still load, the lift
// chose the item under the finger ("In den Papierkorb" among them).
export function swallowLiftedFinger(menu: HTMLElement) {
  const scrim = menu.parentElement;
  if (!scrim) return () => {};
  // Only the mouse events right after the lift of the finger that was
  // down when the menu opened; anything after a new touch goes through.
  let fresh = false;
  let liftAt = Number.NEGATIVE_INFINITY;
  const down = () => {
    fresh = true;
  };
  const lift = (event: Event) => {
    if (!fresh) liftAt = event.timeStamp;
  };
  const swallow = (event: Event) => {
    // detail 0: a click by keyboard (Enter on the close button), no lift.
    if (fresh || !event.isTrusted || (event instanceof MouseEvent && event.detail === 0)) return;
    if (event.timeStamp - liftAt > 800) return;
    if (!(event.target instanceof Node) || !scrim.contains(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const kinds = ["mousedown", "mouseup", "click", "contextmenu"] as const;
  window.addEventListener("pointerdown", down, true);
  window.addEventListener("touchstart", down, true);
  window.addEventListener("touchend", lift, true);
  for (const kind of kinds) window.addEventListener(kind, swallow, true);
  return () => {
    window.removeEventListener("pointerdown", down, true);
    window.removeEventListener("touchstart", down, true);
    window.removeEventListener("touchend", lift, true);
    for (const kind of kinds) window.removeEventListener(kind, swallow, true);
  };
}

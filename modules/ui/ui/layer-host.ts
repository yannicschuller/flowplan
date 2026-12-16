import { elementOf } from "@/modules/ui/dom-target";
import { isFollowing } from "@/modules/ui/scroll-follow";

// Where a menu or popover that floats above the content is rendered: inside
// the open dialog its button sits in (a database record, #232), else in
// <body>. A modal dialog turns pointer events off on <body> and treats every
// press outside its content as one outside the dialog – a menu in <body>
// would take no clicks, and its own "click elsewhere" would close it. Inside
// the dialog it stays clickable and within the dialog's focus trap. Dialogs
// hold no transform once open (app/globals.css, .modal), so position: fixed
// still means the window there. A popover that moves with the page while it
// scrolls (modules/ui/scroll-follow.ts, #1189) is no such place: its `translate`
// makes it the frame of fixed boxes in it (placed off, cut off by its
// edges), so what opens from it goes to the dialog around it or <body>, and
// follows the page as it does.
export function layerHost(from: Element | null | undefined): HTMLElement {
  let dialog = from?.closest<HTMLElement>('[role="dialog"]') ?? null;
  while (dialog && isFollowing(dialog)) dialog = dialog.parentElement?.closest<HTMLElement>('[role="dialog"]') ?? null;
  return dialog ?? document.body;
}

// Escape while the focus is in such a menu or popover (marked data-layer)
// inside a dialog: the menu closes, not the dialog (modules/ui/ui/ui.tsx,
// Modal). Radix sees Escape on the document before the menu does; the
// dialog keeps it from closing (preventDefault) and marks the event, so the
// menu still takes it.
const layerEscapes = new WeakSet<Event>();
export function keepDialogForLayer(dialog: Element | null, event: KeyboardEvent) {
  const layer = elementOf(event.target)?.closest("[data-layer]");
  if (!dialog || !layer || !dialog.contains(layer)) return;
  event.preventDefault();
  layerEscapes.add(event);
}
// Whether Escape was left to the menu (it is defaultPrevented all the same).
export function escapeForLayer(event: Event) {
  return layerEscapes.has(event);
}

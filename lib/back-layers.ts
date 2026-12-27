// What lies open on top of a page, for "back" (lib/app-back.ts in the apps,
// lib/phone-back.ts in the browser) – apart from both, so the small
// popovers that register here do not load them.
//
// Dialogs, sheets and menus of Radix (data-state) and modal dialogs
// (aria-modal) are found in the document. Everything made by hand – a chip's
// panel, a cell's editor, a colour picker, a menu of the whiteboard – has to
// say that it is open: useBackLayer (components/use-back-layer.ts), or back
// takes the page away under it, or the sheet it stands in
// (tests/back-layers.test.ts looks for those that do not).

// Open layers that close with Escape: Radix dialogs and menus (components/
// ui.tsx Modal, dropdown menus) and other modal dialogs. The topmost one is
// the last in the document (portals go to the end of <body>).
const LAYERS =
  '[role="dialog"][data-state="open"], [role="menu"][data-state="open"], [role="alertdialog"][data-state="open"], [aria-modal="true"]';
// A record that fills a phone's screen under an address of its own is the
// place itself, not something on top of one: back leaves it through the
// history, to wherever it was opened from.
const ROUTED_RECORD = "record-routed";
export const openLayerElements = () => [...document.querySelectorAll<HTMLElement>(LAYERS)].filter((el) => el.isConnected && !el.classList.contains(ROUTED_RECORD) && !el.closest("[hidden], [inert]"));
export const topLayer = (): HTMLElement | null => openLayerElements().at(-1) ?? null;
export const isOpen = (el: HTMLElement) => el.isConnected && el.getAttribute("data-state") !== "closed";

// Parts of the interface that close on back but are no dialog (the
// navigation drawer on phones): registered while open, the last one first.
// `under`: the layers open at that moment – one opened later (a menu in the
// drawer) lies above it and closes first.
const closers: { close: () => void; under: WeakSet<Element> }[] = [];
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

export function addBackCloser(close: () => void) {
  const closer = { close, under: new WeakSet<Element>(typeof document === "undefined" ? [] : openLayerElements()) };
  closers.push(closer);
  changed();
  return () => {
    const i = closers.lastIndexOf(closer);
    if (i >= 0) closers.splice(i, 1);
    changed();
  };
}
// What lies on top: a layer, or a part that registered itself.
export function topmost(): { layer: HTMLElement } | { close: () => void } | null {
  const closer = closers.at(-1);
  const layer = topLayer();
  if (closer && (!layer || closer.under.has(layer))) return { close: closer.close };
  return layer ? { layer } : null;
}
export const openLayerCount = () => closers.length + openLayerElements().length;

// Tells when something opened or closed: the parts above, and dialogs and
// menus, which come and go as children of <body> (portals) and change their
// data-state. (Two observers: the whole tree only for those attributes, not
// for every change of the editor.)
export function watchLayers(listener: () => void): () => void {
  listeners.add(listener);
  const portals = new MutationObserver(listener),
    states = new MutationObserver(listener);
  portals.observe(document.body, { childList: true });
  states.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-state", "aria-modal"] });
  return () => {
    listeners.delete(listener);
    portals.disconnect();
    states.disconnect();
  };
}

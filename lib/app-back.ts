// "Back" for the apps (flowplan-app): the swipe from the left edge on iOS and
// the back button / gesture on Android. The workspace is one page with hash
// routes, so the web view's history is not what a person means by back: it
// holds every replaced filter, sign-in redirects and nothing of open dialogs.
// The app asks `window.FlowplanNavigation.back()` instead, which goes one
// step back the way the interface is built:
//
//   1. an open dialog, sheet or menu closes (the topmost one);
//   2. a part of a page closes: a comment thread, then an open record (one
//      opened from another place goes back there);
//   3. a section of the settings (personal or the instance's, #532) goes to
//      the settings' start page – or, opened from another place (a
//      notification of the inbox, a link on a page, #775), back to that
//      place, the step before it in the history;
//   4. a page or a screen goes to the one opened before it (the app's own
//      list, not the browser history), and finally to the start page.
//
// back() is false on the start page with nothing open: the app may then
// leave (Android). The page tells the app whether there is a step back
// (`FlowplanApp.backState`), so the iOS gesture is only there when it does
// something – and, with the person's "Wischen vom linken Rand" on "Seitenleiste
// öffnen" (#285), not at all: the edge opens the sidebar then
// (`FlowplanApp.edgeSwipe`, lib/edge-swipe.ts). backProgress() previews the step while Android's predictive
// back gesture is under way (lib/back-preview.ts). Sheets dragged down to
// close (components/sheet-drag.ts) close through the dialog's own close, as
// Escape does, so what back reports follows them.
import { parsePageLocation, pageLocationHash } from "./page-location";
import { parseSettingsHash, settingsHash } from "./settings-sections";
import { isSettingsOverview } from "./settings-back";
import { createBackPreview, type BackEdge, type BackPhase, type BackTarget } from "./back-preview";
import { browserGo, browserPlaceAt, goForward, historySteps, tabSteps } from "./history-nav";
import { noteViewDirection } from "./view-direction";

const TOP_SCREENS = ["home", "inbox", "tasks", "graph", "trash", "media", "settings", "study", "calendars"];
const MAX_STACK = 50;

// The place a fragment stands for in the list of places visited: a page
// (records and threads belong to it), the settings (with the instance's
// sections, #532) or a screen. null for what is no place (quick actions such as #search).
export function locationKey(fragment: string): string | null {
  const hash = fragment.replace(/^#/, "");
  if (!hash) return "home";
  if (hash.startsWith("page=")) {
    const target = parsePageLocation(hash);
    return target ? `page=${target.pageId}` : null;
  }
  const settings = parseSettingsHash(hash);
  if (settings) return "settings";
  // An office file in its editor (lib/office-edit.ts).
  if (/^office\/[0-9a-f-]{36}$/i.test(hash)) return hash.toLowerCase();
  return TOP_SCREENS.includes(hash) ? hash : null;
}

// Remembers a place; the same place twice in a row counts once.
export function remember(stack: string[], fragment: string) {
  const key = locationKey(fragment);
  if (!key || stack[stack.length - 1] === key) return;
  stack.push(key);
  if (stack.length > MAX_STACK) stack.splice(0, stack.length - MAX_STACK);
}

export type BackStep = { hash: string; pop: boolean } | null;

// Whether a step back is the browser's entry before this one (its place,
// lib/history-nav.ts browserPlaceAt): then back goes through the history
// (history.back()) instead of replacing the address, so the step stays
// ahead – the swipe from the right edge and the forward arrow go there
// again (#647). Not while tabs (#279) keep histories of their own.
export function backThroughHistory(step: BackStep, previousPlace: string | null, tabs = false): boolean {
  return !!step && !tabs && previousPlace !== null && previousPlace === step.hash;
}

// Where back goes from a fragment (without "#"), given the places visited
// (the current one last) and the place of the step before in the history
// (lib/history-nav.ts, historySteps().back[0]). pop: the current place
// leaves the list.
export function parentLocation(fragment: string, stack: readonly string[], before: string | null = null): BackStep {
  const hash = fragment.replace(/^#/, "");
  if (hash.startsWith("page=")) {
    const target = parsePageLocation(hash);
    if (target?.threadId) return { hash: pageLocationHash({ pageId: target.pageId, rowId: target.rowId }).slice(1), pop: false };
    // Opened from elsewhere (My tasks, a link): back there; else the database.
    if (target?.rowId && before && locationKey(before) && parsePageLocation(before)?.pageId !== target.pageId) return { hash: before, pop: true };
    if (target?.rowId) return { hash: pageLocationHash({ pageId: target.pageId }).slice(1), pop: false };
  }
  const settings = parseSettingsHash(hash);
  if (settings?.section) {
    // Opened from elsewhere (#775): back there, as the browser's back does.
    if (before && !parseSettingsHash(before)) return { hash: before, pop: true };
    // From one of the overviews: back to it.
    if (before && (isSettingsOverview(before) || before === settingsHash({ area: "admin" }).slice(1))) return { hash: before, pop: false };
    return { hash: settingsHash({ area: "settings" }).slice(1), pop: false };
  }
  // The overviews (the phone's own, the instance's): the list above them.
  if ((isSettingsOverview(hash) || settings?.area === "admin") && (!before || parseSettingsHash(before))) return { hash: settingsHash({ area: "settings" }).slice(1), pop: false };
  const key = locationKey(hash);
  if (key === "home") return null;
  // The place before this one.
  let i = stack.length - 1;
  while (i >= 0 && stack[i] === key) i--;
  const previous = i >= 0 ? stack[i] : null;
  if (previous && previous !== key) return { hash: previous, pop: true };
  return { hash: "home", pop: true };
}

// ---------------------------------------------------------------------------
// In the page.

// Open layers that close with Escape: Radix dialogs and menus (components/
// ui.tsx Modal, dropdown menus) and other modal dialogs. The topmost one is
// the last in the document (portals go to the end of <body>).
const LAYERS =
  '[role="dialog"][data-state="open"], [role="menu"][data-state="open"], [role="alertdialog"][data-state="open"], [aria-modal="true"]';
// A record that fills a phone's screen under an address of its own is the
// place itself, not something on top of one: back leaves it through the
// history, to wherever it was opened from.
const ROUTED_RECORD = "record-routed";
const openLayerElements = () => [...document.querySelectorAll<HTMLElement>(LAYERS)].filter((el) => el.isConnected && !el.classList.contains(ROUTED_RECORD) && !el.closest("[hidden], [inert]"));
const topLayer = (): HTMLElement | null => openLayerElements().at(-1) ?? null;
const isOpen = (el: HTMLElement) => el.isConnected && el.getAttribute("data-state") !== "closed";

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
function topmost(): { layer: HTMLElement } | { close: () => void } | null {
  const closer = closers.at(-1);
  const layer = topLayer();
  if (closer && (!layer || closer.under.has(layer))) return { close: closer.close };
  return layer ? { layer } : null;
}
export const openLayerCount = () => closers.length + openLayerElements().length;

// Closes what lies on top; `stubborn` is called when it is a dialog that
// Escape does not close. False: nothing is open.
export function closeTopmost(stubborn?: () => void): boolean {
  const top = topmost();
  if (!top) return false;
  if ("close" in top) {
    top.close();
    return true;
  }
  const { layer } = top;
  layer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }));
  setTimeout(() => {
    if (isOpen(layer) && topLayer() === layer) stubborn?.();
  }, 150);
  return true;
}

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

// What back would close, for the preview of Android's predictive back
// (lib/back-preview.ts): the drawer, the top sheet or dialog, else the page.
function backTarget(stack: readonly string[]): BackTarget {
  const top = topmost();
  if (top && "close" in top) {
    const drawer = document.querySelector<HTMLElement>(".nav-open .sidebar");
    return drawer ? { kind: "drawer", el: drawer } : null;
  }
  if (top) {
    const { layer } = top;
    // A sheet (components/sheet-drag.ts) while it stands on the bottom edge.
    const sheet = layer.hasAttribute("data-sheet-drag") && Math.abs(layer.getBoundingClientRect().bottom - innerHeight) < 2;
    return { kind: sheet ? "sheet" : "dialog", el: layer };
  }
  if (!parentLocation(location.hash, stack, placeBefore())) return null;
  const page = document.querySelector<HTMLElement>(".main");
  return page ? { kind: "page", el: page } : null;
}

// The place of the step before in the history (null: none).
const placeBefore = () => historySteps().back[0]?.hash ?? null;

type Navigation = {
  back: () => boolean;
  canGoBack: () => boolean;
  // Forward through the history (#647, lib/history-nav.ts): the swipe from
  // the right edge.
  forward: () => boolean;
  canGoForward: () => boolean;
  // The back gesture's progress (Android 14+): "start", "progress" (0–1),
  // then "commit" (back() follows) or "cancel". True when something shows it.
  backProgress: (phase: BackPhase, progress?: number, edge?: BackEdge) => boolean;
};
type BackApp = { backState?: (canGoBack: boolean) => void };

// Installs window.FlowplanNavigation (once per page); returns the uninstall.
export function installAppBack(): () => void {
  if (typeof window === "undefined") return () => {};
  const stack: string[] = [];
  remember(stack, location.hash);
  const routeBack = () => {
    const step = parentLocation(location.hash, stack, placeBefore());
    if (!step) return false;
    if (step.pop) {
      const key = locationKey(location.hash);
      while (stack.length && stack[stack.length - 1] === key) stack.pop();
    }
    // The page that comes slides in from the left on phones.
    noteViewDirection("back");
    // The entry before, when it is that place: forward stays possible.
    if (backThroughHistory(step, browserPlaceAt(-1), tabSteps())) {
      browserGo(-1);
      return true;
    }
    // In place: the web view's history does not grow with every step back.
    location.replace(`#${step.hash}`);
    return true;
  };
  // A layer that does not close on Escape is left by its route instead.
  const back = () => closeTopmost(routeBack) || routeBack();
  const canGoBack = () => topmost() !== null || parentLocation(location.hash, stack, placeBefore()) !== null;
  // Tells the app (once per change) whether back would do something.
  let last: boolean | null = null,
    frame = 0;
  const report = () => {
    frame = 0;
    const app = (window as unknown as { FlowplanApp?: BackApp }).FlowplanApp;
    if (!app?.backState) return;
    const value = canGoBack();
    if (value === last) return;
    last = value;
    try {
      app.backState(value);
    } catch {}
  };
  const soon = () => {
    if (!frame) frame = requestAnimationFrame(report);
  };
  const onHash = () => {
    remember(stack, location.hash);
    soon();
  };
  window.addEventListener("hashchange", onHash);
  const unwatch = watchLayers(soon);
  const preview = createBackPreview(() => backTarget(stack));
  const backProgress = (phase: BackPhase, progress?: number, edge?: BackEdge) => {
    try {
      return preview(phase, Number(progress) || 0, edge === "right" ? "right" : "left");
    } catch {
      return false;
    }
  };
  const forward = () => goForward();
  const canGoForward = () => historySteps().forward.length > 0;
  const navigation: Navigation = { back, canGoBack, forward, canGoForward, backProgress };
  (window as unknown as { FlowplanNavigation?: Navigation }).FlowplanNavigation = navigation;
  soon();
  return () => {
    window.removeEventListener("hashchange", onHash);
    unwatch();
    if (frame) cancelAnimationFrame(frame);
    const w = window as unknown as { FlowplanNavigation?: Navigation };
    if (w.FlowplanNavigation === navigation) delete w.FlowplanNavigation;
  };
}

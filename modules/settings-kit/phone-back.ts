"use client";
// "Back" of the browser on phones: with a sheet, a menu, the navigation or
// the search open it closes what lies on top, and the page under it stays –
// as the apps do it through modules/settings-kit/app-back.ts, which this shares its idea of
// "open" with. A browser only knows steps of its history, so every layer
// that opens becomes one, with the address of the page under it (modules/ui/layer-
// entry.ts):
//
//   - back takes that step, and the topmost layer closes;
//   - a layer closed otherwise leaves its step standing. It is used again by
//     the next layer; when back comes over it, the history goes on to the
//     page before in the same move, so no press of back does nothing. (Taking
//     it away at once with history.back() would race with a page that is
//     just being opened from the sheet.)
//   - a link followed inside a sheet opens its page on top of that step, and
//     a reload keeps the step but not the sheet: both are passed over the
//     same way, forward as well as back.
//
// Browsers pass over steps a page adds without the person having touched it
// (so that no page can hold them). A layer that opens by itself gets its
// step with the next touch or key. In the first page of a tab the step left
// behind costs one press: the page cannot leave the browser by itself.
//
// Not in the apps (their back asks the page) and not on wider screens, where
// dialogs stay as they are.
import { z } from "zod";
import { closeTopmost, openLayerCount, watchLayers } from "./app-back";
import { currentEntryKey, navigationApi, noteHistoryEntry } from "@/modules/ui/history-entry";
import { takePassing } from "./history-nav";
import { layerDepth, layerMove, layerState, type HistoryState } from "@/modules/ui/layer-entry";
import { PHONE_MEDIA } from "@/modules/ui/phone-media";
import { RELATED_STATE } from "@/modules/ui/related-record";
import { takeViewDirection } from "./view-direction";

const TOUCHES = ["pointerup", "touchend", "keydown", "click"] as const;
const relatedStep = z.object({ [RELATED_STATE]: z.unknown() });
const stepState = (): HistoryState => history.state;

export function installPhoneBack(): () => void {
  if (typeof window === "undefined") return () => {};
  const phone = window.matchMedia(PHONE_MEDIA);
  const related = () => !!relatedStep.safeParse(history.state).data?.[RELATED_STATE];
  const here = (own = related()) => ({ hash: location.hash, depth: layerDepth(history.state), related: own, state: stepState(), index: navigationApi()?.currentEntry?.index ?? null });
  let at = here(false);
  // The open layers at the last look; whether the current step was added by
  // this visit (nothing lies ahead of it), and a touch since the last step.
  let seen = 0,
    fresh = false,
    touched = false;
  let closing = 0;
  // The step of a viewer reached again with nothing to show for it.
  let passed = false;

  const sync = () => {
    if (closing) return;
    const depth = layerDepth(history.state);
    // A step added by a file viewer or a related record for itself.
    if (depth > at.depth || related() !== at.related) {
      at = here();
      fresh = true;
      passed = false;
    }
    // Another place already, before its event: the steps are its own.
    if (location.hash !== at.hash) at = here();
    const open = phone.matches ? openLayerCount() : 0;
    const need = open > at.depth || (open > seen && !fresh);
    if (need && !touched) return;
    seen = open;
    if (!need) return;
    do {
      history.pushState(layerState(history.state, currentEntryKey()), "");
      at = here(false);
    } while (at.depth < open);
    fresh = true;
    noteHistoryEntry();
  };

  // Closes `count` layers, each once the one above it is gone.
  const close = (count: number) => {
    window.clearTimeout(closing);
    const open = openLayerCount();
    closeTopmost();
    const started = performance.now();
    const wait = () => {
      const now = openLayerCount();
      if (now >= open && performance.now() - started < 250) {
        closing = window.setTimeout(wait, 30);
        return;
      }
      closing = 0;
      if (now < open && count > 1 && now > 0) return close(count - 1);
      // Asked "discard?" or not closed at all: the step comes back.
      seen = Math.min(seen, now);
      sync();
    };
    closing = window.setTimeout(wait, 30);
  };

  const moved = () => {
    const before = at;
    at = here();
    fresh = false;
    touched = false;
    if (takePassing() || at.hash !== before.hash) return;
    // No move: a link to this very place takes the entry a closed layer left
    // (a browser replaces it), which stays such a step.
    if (at.index !== null && at.index === before.index && at.depth < before.depth) {
      history.replaceState(before.state, "");
      at = here();
      return;
    }
    // Not back but a new step: this very address, called up once more.
    if (at.index !== null && before.index !== null && at.index > before.index && at.depth < before.depth) return;
    const open = openLayerCount();
    // A viewer or a related record closes itself when its step is left.
    if (before.related && at.depth < before.depth && (open > 0 || !passed)) return;
    if (!phone.matches && (before.related || at.related)) return;
    const move = layerMove(before.depth, at.depth, open);
    if (!move) return;
    // The page does not change: no slide is due.
    setTimeout(takeViewDirection);
    if ("close" in move) return close(move.close);
    passed = at.related;
    history.go(move.go);
  };

  const touch = (event: Event) => {
    if (!event.isTrusted) return;
    touched = true;
    sync();
  };
  const onHash = () => {
    at = here();
    passed = false;
    sync();
  };
  // Before the listeners of what is open.
  window.addEventListener("popstate", moved, true);
  window.addEventListener("hashchange", onHash);
  for (const type of TOUCHES) window.addEventListener(type, touch, { passive: true });
  const unwatch = watchLayers(sync);
  sync();
  return () => {
    unwatch();
    window.clearTimeout(closing);
    window.removeEventListener("popstate", moved, true);
    window.removeEventListener("hashchange", onHash);
    for (const type of TOUCHES) window.removeEventListener(type, touch);
  };
}

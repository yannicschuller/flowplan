// Steps of the tab's history that are no place: an open sheet, menu or the
// navigation on a phone (modules/settings-kit/phone-back.ts), a file viewer or a related
// record (modules/ui/related-record.ts). Each has the address of the page under it
// and says in its state how many such steps lie above that page's own step,
// and which step that is – the pane's scroll position belongs to it
// (modules/app-shell/pane-scroll.ts). Pure, for the tests.
import { z } from "zod";

// What a step of the history carries for this (its other fields stay as they are).
export type LayerState = { flowplanLayers: number; flowplanEntry?: string };
// history.state as read here: whatever the step was given.
export type HistoryState = LayerState | z.JSONType | undefined;
const depthField = z.object({ flowplanLayers: z.number().int().positive() });
const baseField = z.object({ flowplanEntry: z.string().min(1) });
const nextField = z.object({ __NA: z.literal(true) });

// How many of these steps lie on top of the page's own step (0: on it).
export function layerDepth(state: HistoryState): number {
  return depthField.safeParse(state).data?.flowplanLayers ?? 0;
}
// The key of the page's own step (null: this is it, or it is not known).
export function layerBase(state: HistoryState): string | null {
  return baseField.safeParse(state).data?.flowplanEntry ?? null;
}
// The state of one more step (or, `replace`, of one in the place of this one).
export function layerState(state: HistoryState, key: string | null, replace = false): LayerState {
  const next: LayerState = { flowplanLayers: Math.max(1, layerDepth(state) + (replace ? 0 : 1)) };
  const base = layerBase(state) ?? key;
  if (base) next.flowplanEntry = base;
  return next;
}

// Next.js reads the state of the step a popstate leads to and loads the page
// anew when it is not one of its own (`__NA`) – as from an open sheet's level
// back to the sheet. Such a step looks to it like an entry without a state,
// which it leaves alone; everything here reads history.state. Heard before
// Next.js: instrumentation-client.ts (upstream's entry). The fork's router
// (TanStack, src/router.tsx) reads window.history.state itself and does not
// reload on such a step, so nothing here loads that file.
export function hideLayerState(event: Pick<PopStateEvent, "state">) {
  if (layerDepth(event.state) && !nextField.safeParse(event.state).success) Object.defineProperty(event, "state", { value: null, configurable: true });
}

// What a step within the same address means on a phone. `from` and `to`:
// the depth before and after; `open`: how many layers are open.
//   close    – so many of the topmost ones close;
//   go       – nothing is open any more (closed by its button, by choosing
//              something, by a reload): the step is left behind, the history
//              goes on past it, so back never seems to do nothing;
//   null     – nothing to do.
export type LayerMove = { close: number } | { go: number } | null;
export function layerMove(from: number, to: number, open: number): LayerMove {
  if (to < from) return open > 0 ? { close: Math.max(1, open - to) } : { go: -(to + 1) };
  if (to > from && open === 0) return { go: 1 };
  return null;
}

// Steps of the tab's history that are no place: an open sheet, menu or the
// navigation on a phone (lib/phone-back.ts), a file viewer or a related
// record (lib/related-record.ts). Each has the address of the page under it
// and says in its state how many such steps lie above that page's own step,
// and which step that is – the pane's scroll position belongs to it
// (lib/pane-scroll.ts). Pure, for the tests.
const DEPTH = "flowplanLayers";
const BASE = "flowplanEntry";
type State = Record<string, unknown> | null | undefined;

// How many of these steps lie on top of the page's own step (0: on it).
export function layerDepth(state: unknown): number {
  const depth = (state as State)?.[DEPTH];
  return typeof depth === "number" && Number.isInteger(depth) && depth > 0 ? depth : 0;
}
// The key of the page's own step (null: this is it, or it is not known).
export function layerBase(state: unknown): string | null {
  const base = (state as State)?.[BASE];
  return typeof base === "string" && base ? base : null;
}
// The state of one more step (or, `replace`, of one in the place of this one).
export function layerState(state: unknown, key: string | null, replace = false): Record<string, unknown> {
  const base = layerBase(state) ?? key;
  return { [DEPTH]: Math.max(1, layerDepth(state) + (replace ? 0 : 1)), ...(base ? { [BASE]: base } : {}) };
}

// Next.js reads the state of the step a popstate leads to and loads the page
// anew when it is not one of its own (`__NA`) – as from an open sheet's level
// back to the sheet. Such a step looks to it like an entry without a state,
// which it leaves alone; everything here reads history.state. Heard before
// Next.js: instrumentation-client.ts.
export function hideLayerState(event: Pick<PopStateEvent, "state">) {
  if (layerDepth(event.state) && !(event.state as State)?.__NA) Object.defineProperty(event, "state", { value: null, configurable: true });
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

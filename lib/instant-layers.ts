// Own changes shown before the server answered, over the data a view loaded
// itself (components/use-instant-changes.ts). A layer shows while its
// request runs, and after the server took it for as long as the data cannot
// have it yet: a large database's window of the state before, or the same
// data because the reload after the change failed.
import { applyOverlays } from "./optimistic";

export type InstantLayer<T> = {
  id: number;
  apply: (data: T) => T;
  // Stored on the server; `over`: the data that was there when the reload failed.
  stored?: boolean;
  over?: T | null;
};
type Paged = { rowsPaged?: unknown; rowsWindow?: { cursor: string }; rowsCursor?: string };

const seqOf = (cursor: string | undefined) => Number.parseInt(cursor ?? "", 10) || 0;
const windowBehind = (data: Paged) => !!data.rowsPaged && !!data.rowsWindow && seqOf(data.rowsWindow.cursor) < seqOf(data.rowsCursor);

export const layerShows = <T extends object>(layer: InstantLayer<T>, data: T | null) => !layer.stored || (!!data && (layer.over === data || windowBehind(data as Paged)));

export function withLayers<T extends object>(data: T, layers: readonly InstantLayer<T>[]): T {
  const showing = layers.filter((layer) => layerShows(layer, data));
  return showing.length ? applyOverlays(data, showing) : data;
}

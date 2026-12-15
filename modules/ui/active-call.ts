// The call this tab is in, as the files below the calls module read it (the breakout rooms of a
// whiteboard, modules/whiteboards/ui/breakout-follow.ts): the holder and the listeners of
// modules/calls/ui/call-store.ts, cut verbatim out of it, which writes the call here with
// publishActiveCall on every change. Nothing is published until a call starts, so a reader
// sees "in no call". On globalThis because bundles may hold this module more than once and a
// reader must see what the writer published (as in modules/ui/host-slots.ts).
type Holder = { value: unknown; listeners: Set<() => void> };
const holder: typeof globalThis & { flowplanActiveCall?: Holder } = globalThis;
const state = (): Holder => (holder.flowplanActiveCall ??= { value: null, listeners: new Set() });

export const subscribeActiveCall = (listener: () => void) => {
  const { listeners } = state();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const publishActiveCall = (value: unknown) => {
  const current = state();
  current.value = value;
  for (const listener of Array.from(current.listeners)) listener();
};
// The value last published, typed by the reader.
export const readActiveCall = <T>() => state().value as T | null;
export const serverActiveCall = () => null;

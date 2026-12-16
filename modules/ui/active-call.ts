// The call this tab is in, as the files below the calls module read it (the breakout rooms of a
// whiteboard, modules/whiteboards/ui/breakout-follow.ts): the holder and the listeners of
// modules/calls/ui/call-store.ts, cut verbatim out of it, which writes the call here with
// publishActiveCall on every change. Nothing is published until a call starts, so a reader
// sees "in no call". On globalThis because bundles may hold this module more than once and a
// reader must see what the writer published (as in modules/ui/host-slots.ts).
export type ActiveRoom = {
  status: string;
  call: { people: { id: string; room?: number | null }[]; breakout?: { board?: { pageId: string; frames: string[] } | null } | null } | null;
  room: number;
  self: { id: string; name: string };
};
type ActiveCall = { session: { subscribe: (listener: () => void) => () => void; snapshot: () => ActiveRoom } | null };
type Holder = { value: ActiveCall | null; listeners: Set<() => void> };
const holder: typeof globalThis & { flowplanActiveCall?: Holder } = globalThis;
const state = (): Holder => (holder.flowplanActiveCall ??= { value: null, listeners: new Set() });

export const subscribeActiveCall = (listener: () => void) => {
  const { listeners } = state();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const publishActiveCall = (value: ActiveCall | null) => {
  const current = state();
  current.value = value;
  for (const listener of Array.from(current.listeners)) listener();
};
export const readActiveCall = () => state().value;
export const serverActiveCall = () => null;

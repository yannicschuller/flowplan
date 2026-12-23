// The event streams of the displays (docs/specs/displays.md §3 "events"):
// one or a few per display, kept in memory. In cluster mode, or with several
// processes on one host, every signal also goes over the bus
// (modules/platform/cluster/bus.ts). Signals, not storage: an event says "read again",
// and a display that misses one catches up with its next state.
import { all } from "@/modules/platform/db";
import { onBus, publish } from "@/modules/platform/cluster/bus";
import { onRoomChange } from "@/modules/rooms";

export type DisplayEvent = "state" | "content" | "present" | "notes" | "call" | "identify" | "reload";
// `onState`: the stream also follows the call its room may be in now.
type Stream = { send: (chunk: string) => void; stop: () => void; onState?: () => void };
// `end`: the display's token ended; its streams close, and the reconnect
// gets the 401 that sends the display to its pairing screen.
type Signal = { id: string; event: DisplayEvent | "end"; data?: unknown };
// A device that reconnects before its old connection is known to be gone.
const MAX_STREAMS = 3;

const runtime = globalThis as { flowplanDisplayStreams?: Map<string, Set<Stream>>; flowplanDisplayBus?: boolean };
const streams = (runtime.flowplanDisplayStreams ??= new Map());

export const eventText = (event: DisplayEvent, data: unknown = {}) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function here({ id, event, data }: Signal) {
  for (const stream of [...(streams.get(id) ?? [])])
    try {
      if (event === "end") stream.stop();
      else {
        stream.send(eventText(event, data));
        if (event === "state") stream.onState?.();
      }
    } catch {
      stream.stop();
    }
}
export function signalDisplay(id: string, event: Signal["event"], data?: unknown) {
  const signal: Signal = { id, event, ...(data === undefined ? {} : { data }) };
  here(signal);
  publish("display", signal);
}
// Every display of a room shows its bookings and buttons. Each instance
// hears of the change itself (modules/rooms/store.ts), so it tells only the
// streams it holds.
async function roomChanged(roomId: string) {
  for (const { id } of await all<{ id: string }>("SELECT id FROM displays WHERE room_id=? AND token_hash IS NOT NULL", roomId)) here({ id, event: "state" });
}
if (!runtime.flowplanDisplayBus) {
  runtime.flowplanDisplayBus = true;
  onBus("display", (payload) => {
    const signal = payload as Signal;
    if (signal && typeof signal.id === "string") here(signal);
  });
  onRoomChange((roomId) => void roomChanged(roomId).catch((error) => console.error("Display events: a room's displays were not told", error)));
}

// Adds a display's stream; the oldest one goes when it has too many.
export function openDisplayStream(id: string, stream: Stream) {
  let own = streams.get(id);
  if (!own) streams.set(id, (own = new Set()));
  while (own.size >= MAX_STREAMS) {
    const oldest = own.values().next().value as Stream;
    own.delete(oldest);
    oldest.stop();
  }
  own.add(stream);
  return () => {
    const set = streams.get(id);
    set?.delete(stream);
    if (set && !set.size) streams.delete(id);
  };
}
export const displayStreamCount = (id: string) => streams.get(id)?.size ?? 0;

// The event streams of the displays (docs/specs/displays.md §3 "events"):
// one or a few per display, kept in memory. In cluster mode, or with several
// processes on one host, every signal also goes over the bus
// (modules/platform/cluster/bus.ts). Signals, not storage: an event says "read again",
// and a display that misses one catches up with its next state.
import { z } from "zod";
import { all } from "@/modules/platform/db";
import { onBus, publish } from "@/modules/platform/cluster/bus";
import { onRoomChange } from "@/modules/rooms";
import { parsedJson, type JsonValue } from "@/modules/shared/json-value";

const DISPLAY_EVENTS = ["state", "content", "present", "notes", "call", "identify", "reload"] as const;
export type DisplayEvent = (typeof DISPLAY_EVENTS)[number];
// `onState`: the stream also follows the call its room may be in now.
type Stream = { send: (chunk: string) => void; stop: () => void; onState?: () => void };
// `end`: the display's token ended; its streams close, and the reconnect
// gets the 401 that sends the display to its pairing screen.
const signalSchema = z.object({ id: z.string(), event: z.enum([...DISPLAY_EVENTS, "end"]), data: parsedJson.optional() });
type Signal = { id: string; event: DisplayEvent | "end"; data?: JsonValue };
// A device that reconnects before its old connection is known to be gone.
const MAX_STREAMS = 3;

const runtime: typeof globalThis & { flowplanDisplayStreams?: Map<string, Set<Stream>>; flowplanDisplayBus?: boolean } = globalThis;
const streams = (runtime.flowplanDisplayStreams ??= new Map());

export const eventText = (event: DisplayEvent, data: JsonValue = {}) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function here({ id, event, data }: Signal) {
  // A stream that stops leaves the set.
  const open = [...(streams.get(id) ?? [])];
  for (const stream of open)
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
export function signalDisplay(id: string, event: Signal["event"], data?: JsonValue) {
  const signal: Signal = { id, event, ...(data !== undefined && { data }) };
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
    const signal = signalSchema.safeParse(payload);
    if (signal.success) here(signal.data);
  });
  onRoomChange((roomId) => {
    roomChanged(roomId).catch((error) => console.error("Display events: a room's displays were not told", error));
  });
}

// Adds a display's stream; the oldest one goes when it has too many.
export function openDisplayStream(id: string, stream: Stream) {
  let own = streams.get(id);
  if (!own) streams.set(id, (own = new Set()));
  for (const oldest of own) {
    if (own.size < MAX_STREAMS) break;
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

// Delivery to the open call screens (#952): one server-sent event stream
// per participant's tab (/api/calls/stream), kept in memory by call. In
// cluster mode – or with several processes on one host – every delivery
// also goes over the bus (lib/cluster/bus.ts) to the other instances,
// whose hubs reach the participants connected there. Signals, not storage:
// nothing said, shown or written in a call passes here, only the
// signalling of the browsers and the call's state.
import { onBus, publish } from "../cluster/bus";

type Listener = { userId: string; clientId: string; send: (event: string) => void };
// to: one person (all their streams in this call); except: everyone but them.
// client: only that tab of `to`; exceptClient: everyone but that one tab (a
// person's other devices in the call still hear it).
type Delivery = { callId: string; payload: unknown; to?: string; except?: string; client?: string; exceptClient?: string };

const runtime = globalThis as { flowplanCallHub?: Map<string, Set<Listener>>; flowplanCallBus?: boolean };
const calls = (runtime.flowplanCallHub ??= new Map());

function here(d: Delivery) {
  const listeners = calls.get(d.callId);
  if (!listeners) return;
  const event = `data: ${JSON.stringify(d.payload)}\n\n`;
  for (const listener of [...listeners]) {
    if (d.to && listener.userId !== d.to) continue;
    if (d.client && listener.clientId !== d.client) continue;
    if (d.except && listener.userId === d.except) continue;
    if (d.exceptClient && listener.clientId === d.exceptClient) continue;
    try {
      listener.send(event);
    } catch {
      listeners.delete(listener);
    }
  }
}
if (!runtime.flowplanCallBus) {
  runtime.flowplanCallBus = true;
  onBus("call", (payload) => {
    const d = payload as Delivery;
    if (d && typeof d.callId === "string") here(d);
  });
}

export function deliver(d: Delivery) {
  here(d);
  publish("call", d);
}

// A participant's tab follows the call; returns the function that stops it.
export function watchCall(callId: string, userId: string, clientId: string, send: (event: string) => void) {
  let listeners = calls.get(callId);
  if (!listeners) calls.set(callId, (listeners = new Set()));
  const listener: Listener = { userId, clientId, send };
  listeners.add(listener);
  return () => {
    const set = calls.get(callId);
    set?.delete(listener);
    if (set && !set.size) calls.delete(callId);
  };
}

// What this hub holds (tests, metrics): open call streams.
export function callStreamCount() {
  let n = 0;
  for (const set of calls.values()) n += set.size;
  return n;
}

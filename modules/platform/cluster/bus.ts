// What one instance tells the others, through Redis pub/sub (cluster mode):
// Yjs updates and "check" signals of open documents, editor and whiteboard
// presence, board signals – everything the in-process hubs
// (modules/document-model/document-live.ts, modules/whiteboards/whiteboard-presence.ts) deliver to the
// server-sent event streams of their own instance. A hub delivers locally
// first and then publishes; the other instances deliver what they receive
// to their own listeners. Messages are signals, not storage: PostgreSQL
// stays the source of truth, and a missed message is caught up by the
// clients' "check" (they fetch the current state).
//
// Several processes on one host (FLOWPLAN_PROCESSES, scripts/processes.mjs,
// modules/platform/cluster/processes.ts): the same messages go over the IPC channel to
// the supervisor, which hands them to the other processes – the same
// semantics (best effort, `origin` passed to the handlers, the sender
// delivers locally first). In cluster mode each process is an instance of
// its own on Redis, IPC is not used for the bus: Redis already reaches the
// processes next to it, and one transport means no message twice.
//
// Single process (no cluster mode): publish() does nothing, there is no
// other instance.
import { z } from "zod";
import { clusterMode, instanceId, redisPrefix } from "./config";
import { RedisClient } from "./redis";
import { errorMessage } from "../error-message";
import { multiProcess, onIpc, sendIpc, type BusMessage } from "./processes";

type Handler = (payload: BusMessage["p"], origin: string) => void;
type Subscription = Promise<void | (() => void)>;
const topicName = z.string();
type State = {
  commands: RedisClient | null;
  subscriber: RedisClient | null;
  handlers: Map<string, Set<Handler>>;
  subscribed: Subscription | null;
  published: number;
  received: number;
  failed: number;
  ipc: boolean;
};
const holder: typeof globalThis & { flowplanBus?: State } = globalThis;
const state = (): State =>
  (holder.flowplanBus ??= { commands: null, subscriber: null, handlers: new Map(), subscribed: null, published: 0, received: 0, failed: 0, ipc: false });

const busChannel = () => `${redisPrefix()}bus`;

// The command connection of this process (rate limits, heartbeats, the bus).
export function redis(): RedisClient {
  const s = state();
  const url = process.env.REDIS_URL?.trim();
  if (!url) throw new Error("REDIS_URL is not set");
  return (s.commands ??= new RedisClient(url, { name: `flowplan:${instanceId()}` }));
}
function subscriber(): RedisClient {
  const s = state();
  return (s.subscriber ??= new RedisClient(process.env.REDIS_URL!.trim(), { subscriber: true, name: `flowplan-sub:${instanceId()}` }));
}

// Starts listening to the other instances (cluster mode; idempotent).
export function startBus(): Subscription {
  const s = state();
  if (!clusterMode()) return Promise.resolve();
  return (s.subscribed ??= subscriber()
    .subscribe(busChannel(), (raw) => {
      let message: BusMessage;
      try {
        message = JSON.parse(raw);
      } catch {
        return;
      }
      deliver(s, message);
    })
    .catch((error) => {
      s.subscribed = null;
      console.error("Cluster bus: cannot subscribe", error);
    }));
}

function deliver(s: State, message: BusMessage) {
  if (!message || !topicName.safeParse(message.t).success || message.o === instanceId()) return;
  s.received++;
  for (const handler of s.handlers.get(message.t) ?? [])
    try {
      handler(message.p, message.o);
    } catch (error) {
      console.error(`Cluster bus: handler for ${message.t} failed`, error);
    }
}
// The other processes of this host (not in cluster mode, see the top).
function localBus() {
  const s = state();
  if (s.ipc || clusterMode() || !multiProcess()) return;
  s.ipc = true;
  onIpc("bus", (message) => {
    if (message.fp === "bus") deliver(s, message);
  });
}
export const startLocalBus = localBus;

// Handles messages of `topic` from the other instances.
export function onBus(topic: string, handler: Handler) {
  const s = state();
  localBus();
  let set = s.handlers.get(topic);
  if (!set) s.handlers.set(topic, (set = new Set()));
  set.add(handler);
  return () => set.delete(handler);
}

// Sends to the other instances (fire and forget; cluster mode, or the
// other processes of this host).
export function publish(topic: string, payload: BusMessage["p"]) {
  if (!clusterMode()) {
    if (!multiProcess()) return;
    const s = state();
    localBus();
    s.published++;
    if (!sendIpc({ fp: "bus", o: instanceId(), t: topic, p: payload })) s.failed++;
    return;
  }
  const s = state();
  s.published++;
  redis()
    .command("PUBLISH", busChannel(), JSON.stringify({ o: instanceId(), t: topic, p: payload }))
    .catch((error) => {
      s.failed++;
      if (s.failed % 100 === 1) console.error("Cluster bus: publish failed", errorMessage(error));
    });
}

export function busStats() {
  const s = state();
  return {
    transport: clusterMode() ? ("redis" as const) : multiProcess() ? ("ipc" as const) : null,
    connected: !!s.commands?.connected,
    subscribed: !!s.subscriber?.connected,
    published: s.published,
    received: s.received,
    failed: s.failed,
    lastError: s.commands?.lastError || s.subscriber?.lastError || null,
  };
}

export async function closeBus() {
  const s = state();
  const { commands, subscriber: sub } = s;
  s.commands = s.subscriber = null;
  s.subscribed = null;
  await Promise.all([commands?.close(), sub?.close()]);
}

// Live channel for documents and record contents: changes and cursor moves
// are pushed to everyone who has the same document open (server-sent
// events), instead of waiting for their next poll. The database stays the
// source of truth; this only shortens the way. One hub per process reaches
// the editors connected to it; in cluster mode every signal also goes to
// the other instances (modules/platform/cluster/bus.ts), whose hubs deliver it to theirs.
import { onBus, publish } from "@/modules/platform/cluster/bus";
import { pagesChanged } from "@/modules/workspaces/workspace-live";
import { audienceEvent, documentRoom, joinAudience } from "@/modules/platform/live-audience";
import { z } from "zod";
import { cursorSchema, textCursorSchema, type CursorPeer } from "./cursor-protocol";
import { documentPrefix } from "@/modules/shared/live-key";

type Listener = { clientId: string; send: (event: string) => void };

const hub: typeof globalThis & {
  flowplanDocuments?: Map<string, Set<Listener>>;
  flowplanDocumentPrefixes?: Map<string, Set<Listener>>;
} = globalThis;
const documents = (hub.flowplanDocuments ??= new Map());
// Guests on share links follow a document without its Yjs identity: they
// get "check" (fetch your projection) and "presence" signals.
const prefixes = (hub.flowplanDocumentPrefixes ??= new Map());

type Broadcast = { type: "check" | "presence" | "threads" } | { type: "update"; update: string };
type EventPayload =
  | Broadcast
  | { type: "e2ee"; seq: number; version: number; data: string }
  | { type: "cursor"; peer: CursorPeer | { id: string; cursor: null } };

function send(listeners: Set<Listener>, payload: EventPayload, except?: string) {
  const event = `data: ${JSON.stringify(payload)}\n\n`;
  for (const listener of listeners)
    if (listener.clientId !== except)
      try {
        listener.send(event);
      } catch {
        listeners.delete(listener);
      }
}
function notifyPrefix(key: string, type: "check" | "presence", except?: string) {
  const prefix = key.split(":").slice(0, 2).join(":");
  const listeners = prefixes.get(prefix);
  if (listeners) send(listeners, { type }, except);
}
function broadcast(key: string, payload: Broadcast, except?: string) {
  notifyPrefix(key, payload.type === "presence" ? "presence" : "check", except);
  const listeners = documents.get(key);
  if (listeners) send(listeners, payload, except);
}

// What the other instances may ask this hub to deliver (cluster mode).
const channel = { key: z.string(), from: z.string().optional() };
const address = { pageId: z.string(), rowId: z.string().nullish() };
const cursorPeer = z.union([
  z.object({ id: z.string(), cursor: z.null() }),
  z.object({
    id: z.string(),
    userId: z.string(),
    name: z.string(),
    cursor: cursorSchema.optional(),
    text: textCursorSchema.optional(),
    expiresInMs: z.number(),
  }),
]);
const documentSignal = z.discriminatedUnion("k", [
  z.object({ k: z.literal("update"), ...channel, update: z.string() }),
  z.object({ k: z.literal("e2ee"), ...channel, update: z.object({ seq: z.number(), version: z.number(), data: z.string() }) }),
  z.object({ k: z.literal("presence"), ...channel }),
  z.object({ k: z.literal("cursor"), ...channel, peer: cursorPeer, guests: z.boolean().optional() }),
  z.object({ k: z.literal("changed"), ...address, except: z.string().optional() }),
  z.object({ k: z.literal("presenceFor"), ...address, from: z.string().optional() }),
  z.object({ k: z.literal("threads"), ...address }),
]);
type Signal = z.infer<typeof documentSignal>;
const bus: typeof globalThis & { flowplanDocumentBus?: boolean } = globalThis;
if (!bus.flowplanDocumentBus) {
  bus.flowplanDocumentBus = true;
  onBus("document", (payload) => {
    const signal = documentSignal.safeParse(payload);
    if (signal.success) deliver(signal.data);
  });
}
function deliver(signal: Signal) {
  switch (signal.k) {
    case "update":
      return broadcast(signal.key, { type: "update", update: signal.update }, signal.from);
    case "e2ee": {
      const listeners = documents.get(signal.key);
      if (listeners) send(listeners, { type: "e2ee", ...signal.update }, signal.from);
      return;
    }
    case "presence":
      return broadcast(signal.key, { type: "presence" }, signal.from);
    case "cursor": {
      // Guests on share links ask for their projection, as for "presence".
      if (signal.guests) notifyPrefix(signal.key, "presence", signal.from);
      const listeners = documents.get(signal.key);
      if (listeners) send(listeners, { type: "cursor", peer: signal.peer }, signal.from);
      return;
    }
    case "changed":
      return changedHere(signal.pageId, signal.rowId, signal.except);
    case "presenceFor":
      return presenceHere(signal.pageId, signal.rowId, signal.from);
    case "threads":
      return threadsHere(signal.pageId, signal.rowId);
  }
}
// Here, then on the other instances.
function signal(message: Signal) {
  deliver(message);
  publish("document", message);
}

// A Yjs update (base64) that was just stored; the sender already has it.
export function publishDocumentUpdate(key: string, update: string, from?: string) {
  signal({ k: "update", key, update, from });
}

// An encrypted document update was appended (modules/auth/e2ee-server.ts): the
// ciphertext with its sequence number; only members with the key read it.
export function publishEncryptedUpdate(key: string, update: { seq: number; version: number; data: string }, from?: string) {
  signal({ k: "e2ee", key, update, from });
}

// Someone moved their cursor: the others ask for the current cursors.
export function publishPresence(key: string, from?: string) {
  signal({ k: "presence", key, from });
}

// A member's cursor as it now is (modules/documents/editor-presence.ts), to the others'
// editors with it: they draw it without asking (cursor null: it went).
// Sent when the cursor moved, went, or after a pause; a heartbeat at the
// same place stays home (the others' requests renew its lease). `guests`: the text address changed, the
// guests of share links ask again.
export function publishCursor(key: string, peer: CursorPeer | { id: string; cursor: null }, from?: string, guests = false) {
  signal({ k: "cursor", key, peer, from, ...(guests && { guests }) });
}

// Stored some other way (guest link, journal, version restore, linked
// database): open editors fetch the current state right away.
export function documentChanged(pageId: string, rowId?: string | null, except?: string) {
  signal({ k: "changed", pageId, rowId, except });
  // Tabs that show the page (or the record's database) without its editor.
  pagesChanged([pageId]);
}
function changedHere(pageId: string, rowId?: string | null, except?: string) {
  const prefix = documentPrefix(pageId, rowId);
  const guests = prefixes.get(`${pageId}:${rowId || ""}`);
  if (guests) send(guests, { type: "check" }, except);
  for (const key of documents.keys())
    if (key.startsWith(prefix)) {
      const listeners = documents.get(key);
      if (listeners) send(listeners, { type: "check" }, except);
    }
}

// A comment thread of the page or record was written: the members' open
// editors fetch the threads now instead of every few seconds (guests keep
// their own way of reading comments).
export function threadsChanged(pageId: string, rowId?: string | null) {
  signal({ k: "threads", pageId, rowId });
}
function threadsHere(pageId: string, rowId?: string | null) {
  const prefix = documentPrefix(pageId, rowId);
  for (const key of documents.keys())
    if (key.startsWith(prefix)) {
      const listeners = documents.get(key);
      if (listeners) send(listeners, { type: "threads" });
    }
}

// Guests of a share link: "check" and "presence" for one page or record.
export function watchPrefix(pageId: string, rowId: string | null | undefined, clientId: string, emit: (event: string) => void) {
  const prefix = `${pageId}:${rowId || ""}`;
  let listeners = prefixes.get(prefix);
  if (!listeners) {
    listeners = new Set();
    prefixes.set(prefix, listeners);
  }
  const listener = { clientId, send: emit };
  listeners.add(listener);
  emit(`data: ${JSON.stringify({ type: "ready" })}\n\n`);
  // A guest is an audience for the members' cursors (modules/platform/live-audience.ts).
  const leave = joinAudience(documentRoom(pageId, rowId), clientId);
  return () => {
    leave();
    const set = prefixes.get(prefix);
    set?.delete(listener);
    if (set && !set.size) prefixes.delete(prefix);
  };
}

// A guest moved their cursor: members and other guests ask again.
export function publishPresenceFor(pageId: string, rowId: string | null | undefined, from?: string) {
  signal({ k: "presenceFor", pageId, rowId, from });
}
function presenceHere(pageId: string, rowId: string | null | undefined, from?: string) {
  const prefix = `${pageId}:${rowId || ""}`;
  const guests = prefixes.get(prefix);
  if (guests) send(guests, { type: "presence" }, from);
  for (const key of documents.keys())
    if (key.startsWith(`${prefix}:`)) {
      const listeners = documents.get(key);
      if (listeners) send(listeners, { type: "presence" }, from);
    }
}

// What this hub holds (the server metrics) is counted by
// modules/platform/live-counts.ts from the two maps above.

// `catchUp`: what the editor lacks of the stored document (modules/document-model/document-catch-up.ts),
// read after the listener is in place – a change saved before is in it, one
// saved after comes as its update – and sent with "ready", so the editor
// needs no full check of the page when the channel opens.
type CatchUp = { update: string; generation: string };
export function watchDocument(key: string, clientId: string, send: (event: string) => void, catchUp?: () => Promise<CatchUp | null>) {
  let listeners = documents.get(key);
  if (!listeners) {
    listeners = new Set();
    documents.set(key, listeners);
  }
  const listener = { clientId, send };
  listeners.add(listener);
  const ready = (extra: CatchUp | null) => {
    try {
      send(`data: ${JSON.stringify({ type: "ready", ...extra })}\n\n`);
    } catch {}
  };
  if (catchUp)
    catchUp().then(ready, (error) => {
      console.error("The document's catch-up could not be read", error);
      ready(null);
    });
  else ready(null);
  // Whether anyone else has the page or record open live: alone, the
  // editor keeps its cursor moves to itself (modules/editor-kit/collaboration-cursors.ts).
  const [pageId, rowId] = key.split(":");
  const leave = joinAudience(documentRoom(pageId, rowId), clientId, (others) => {
    try {
      send(audienceEvent(others));
    } catch {}
  });
  return () => {
    leave();
    const set = documents.get(key);
    set?.delete(listener);
    if (set && !set.size) documents.delete(key);
  };
}

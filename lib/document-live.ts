// Live channel for documents and record contents: changes and cursor moves
// are pushed to everyone who has the same document open (server-sent
// events), instead of waiting for their next poll. The database stays the
// source of truth; this only shortens the way. One hub per process reaches
// the editors connected to it; in cluster mode every signal also goes to
// the other instances (lib/cluster/bus.ts), whose hubs deliver it to theirs.
import { onBus, publish } from "./cluster/bus";
import { pagesChanged } from "./workspace-live";
import { audienceEvent, documentRoom, joinAudience } from "./live-audience";
import type { CursorPeer } from "./cursor-protocol";

// `older`: an editor that does not know every block (lib/document-format.ts).
type Listener = { clientId: string; send: (event: string) => void; older?: boolean };

const hub = globalThis as unknown as {
  flowplanDocuments?: Map<string, Set<Listener>>;
  flowplanDocumentPrefixes?: Map<string, Set<Listener>>;
};
const documents = (hub.flowplanDocuments ??= new Map());
// Guests on share links follow a document without its Yjs identity: they
// get "check" (fetch your projection) and "presence" signals.
const prefixes = (hub.flowplanDocumentPrefixes ??= new Map());

export function documentKey(pageId: string, rowId: string | null | undefined, generation: string) {
  return `${pageId}:${rowId || ""}:${generation}`;
}

function send(listeners: Set<Listener>, payload: unknown, except?: string) {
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
function broadcast(key: string, payload: { type: string; [key: string]: unknown }, except?: string, newer?: boolean) {
  notifyPrefix(key, payload.type === "presence" ? "presence" : "check", except);
  const listeners = documents.get(key);
  if (!listeners) return;
  // A change of a document with newer blocks (or not known to be without):
  // an older editor only checks – and is told to reload.
  if (payload.type === "update" && newer !== false && [...listeners].some((l) => l.older)) {
    send(new Set([...listeners].filter((l) => l.older)), { type: "check" }, except);
    return send(new Set([...listeners].filter((l) => !l.older)), payload, except);
  }
  send(listeners, payload, except);
}

// What the other instances may ask this hub to deliver (cluster mode).
type Signal =
  | { k: "update"; key: string; update: string; from?: string; newer?: boolean }
  | { k: "e2ee"; key: string; update: { seq: number; version: number; data: string }; from?: string }
  | { k: "presence"; key: string; from?: string }
  | { k: "cursor"; key: string; peer: CursorPeer | { id: string; cursor: null }; from?: string; guests?: boolean }
  | { k: "changed"; pageId: string; rowId?: string | null; except?: string }
  | { k: "presenceFor"; pageId: string; rowId?: string | null; from?: string }
  | { k: "threads"; pageId: string; rowId?: string | null };
const bus = globalThis as unknown as { flowplanDocumentBus?: boolean };
if (!bus.flowplanDocumentBus) {
  bus.flowplanDocumentBus = true;
  onBus("document", (payload) => deliver(payload as Signal));
}
function deliver(signal: Signal) {
  switch (signal.k) {
    case "update":
      return broadcast(signal.key, { type: "update", update: signal.update }, signal.from, signal.newer);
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
// `newer`: whether the document now holds blocks older editors do not know
// (lib/document-format.ts); left out, they are treated as if it did.
export function publishDocumentUpdate(key: string, update: string, from?: string, newer?: boolean) {
  signal({ k: "update", key, update, from, ...(newer === undefined ? {} : { newer }) });
}

// An encrypted document update was appended (lib/e2ee-server.ts): the
// ciphertext with its sequence number; only members with the key read it.
export function publishEncryptedUpdate(key: string, update: { seq: number; version: number; data: string }, from?: string) {
  signal({ k: "e2ee", key, update, from });
}

// Someone moved their cursor: the others ask for the current cursors.
export function publishPresence(key: string, from?: string) {
  signal({ k: "presence", key, from });
}

// A member's cursor as it now is (lib/editor-presence.ts), to the others'
// editors with it: they draw it without asking (cursor null: it went).
// Sent when the cursor moved, went, or after a pause; a heartbeat at the
// same place stays home (the others' requests renew its lease). `guests`: the text address changed, the
// guests of share links ask again.
export function publishCursor(key: string, peer: CursorPeer | { id: string; cursor: null }, from?: string, guests = false) {
  signal({ k: "cursor", key, peer, from, ...(guests ? { guests } : {}) });
}

// Stored some other way (guest link, journal, version restore, linked
// database): open editors fetch the current state right away.
export function documentChanged(pageId: string, rowId?: string | null, except?: string) {
  signal({ k: "changed", pageId, rowId, except });
  // Tabs that show the page (or the record's database) without its editor.
  pagesChanged([pageId]);
}
function changedHere(pageId: string, rowId?: string | null, except?: string) {
  const prefix = `${pageId}:${rowId || ""}:`;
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
  const prefix = `${pageId}:${rowId || ""}:`;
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
  // A guest is an audience for the members' cursors (lib/live-audience.ts).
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

// What this hub holds (the server metrics, lib/server-metrics.ts): the
// documents someone has open live and the connections to them (members'
// editors and guests on share links).
export function liveHubCounts() {
  let connections = 0;
  for (const set of documents.values()) connections += set.size;
  for (const set of prefixes.values()) connections += set.size;
  return { documents: documents.size, connections };
}

// `catchUp`: what the editor lacks of the stored document (lib/document-catch-up.ts),
// read after the listener is in place – a change saved before is in it, one
// saved after comes as its update – and sent with "ready", so the editor
// needs no full check of the page when the channel opens.
export function watchDocument(key: string, clientId: string, send: (event: string) => void, catchUp?: () => Promise<Record<string, unknown> | null>, older = false) {
  let listeners = documents.get(key);
  if (!listeners) {
    listeners = new Set();
    documents.set(key, listeners);
  }
  const listener: Listener = { clientId, send, older };
  listeners.add(listener);
  const ready = (extra: Record<string, unknown> | null) => {
    try {
      send(`data: ${JSON.stringify({ type: "ready", ...(extra || {}) })}\n\n`);
    } catch {}
  };
  if (catchUp)
    void catchUp()
      .catch(() => null)
      .then(ready);
  else ready(null);
  // Whether anyone else has the page or record open live: alone, the
  // editor keeps its cursor moves to itself (lib/collaboration-cursors.ts).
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

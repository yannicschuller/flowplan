// Whiteboards decoded for the exchange with open boards, kept in memory for
// a moment. While somebody draws, everyone on the board asks for the change
// about once a second, and decoding a board of 1,500 elements takes longer
// than all the rest of that request.
//
// A decoded board is used only for exactly the bytes it was made from, which
// the caller has just read from the database: nothing here can be out of
// date, whichever process or instance wrote last.
import * as Y from "yjs";

export type BoardProps = Record<string, unknown>;
type Kept = { state: Uint8Array; doc: Y.Doc; used: number; items?: ReadonlyMap<string, BoardProps> };
const IDLE_MS = 60_000;
// All boards together, as stored: decoded they take some twenty times that.
const MAX_BYTES = 2_000_000;
const store = globalThis as { flowplanDecodedBoards?: Map<string, Kept>; flowplanDecodedBoardsTimer?: ReturnType<typeof setInterval> };
// The one used last at the end.
const kept = (store.flowplanDecodedBoards ??= new Map());

const buffer = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const same = (a: Uint8Array, b: Uint8Array) => a === b || buffer(a).equals(buffer(b));
function drop(key: string) {
  kept.get(key)?.doc.destroy();
  kept.delete(key);
}
function keep(key: string, entry: Kept) {
  if (entry.state.byteLength > MAX_BYTES) return;
  kept.set(key, entry);
  let bytes = 0;
  for (const [other, { state }] of [...kept].reverse()) if ((bytes += state.byteLength) > MAX_BYTES) drop(other);
  store.flowplanDecodedBoardsTimer ??= setInterval(() => {
    for (const [other, { used }] of kept) if (Date.now() - used > IDLE_MS) drop(other);
    if (kept.size) return;
    clearInterval(store.flowplanDecodedBoardsTimer);
    store.flowplanDecodedBoardsTimer = undefined;
  }, IDLE_MS / 2).unref();
}
function decode(state: Uint8Array) {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
  } catch (error) {
    doc.destroy();
    throw error;
  }
  return doc;
}
// Only to read from, and only until the next await: takeDecoded() may
// change it afterwards.
function reading(key: string, state: Uint8Array): Kept {
  const found = kept.get(key);
  kept.delete(key);
  if (found && same(found.state, state)) {
    found.used = Date.now();
    kept.set(key, found);
    return found;
  }
  found?.doc.destroy();
  const entry: Kept = { state, doc: decode(state), used: Date.now() };
  keep(key, entry);
  return entry;
}

// What a client is missing: with its state vector only the difference (and
// the delete set), without one – older clients – the whole state.
export function missingFor(doc: Y.Doc, vector?: string) {
  if (vector)
    try {
      return Y.encodeStateAsUpdate(doc, Buffer.from(vector, "base64"));
    } catch {
      // Not a state vector: the whole state.
    }
  return Y.encodeStateAsUpdate(doc);
}
export const missingFrom = (key: string, state: Uint8Array, vector?: string) => missingFor(reading(key, state).doc, vector);
// The elements with their properties, shared by everyone who asks: never
// changed.
export function boardProps(doc: Y.Doc): Map<string, BoardProps> {
  const out = new Map<string, BoardProps>();
  doc.getMap<unknown>("items").forEach((value, key) => {
    if (value instanceof Y.Map) out.set(key, value.toJSON() as BoardProps);
  });
  return out;
}
export function propsFrom(key: string, state: Uint8Array): ReadonlyMap<string, BoardProps> {
  const entry = reading(key, state);
  return (entry.items ??= boardProps(entry.doc));
}

// For a change: the decoded board belongs to the caller alone. Written, it
// comes back with the bytes that were (giveDecoded); refused, the caller
// destroys it.
export function takeDecoded(key: string, state: Uint8Array): Y.Doc {
  const found = kept.get(key);
  kept.delete(key);
  if (found && same(found.state, state)) return found.doc;
  found?.doc.destroy();
  return decode(state);
}
export function giveDecoded(key: string, state: Uint8Array, doc: Y.Doc) {
  drop(key);
  keep(key, { state, doc, used: Date.now() });
}

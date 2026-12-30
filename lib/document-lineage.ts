// Replacing a whole document – a version restored, a Git import, a record
// template – starts a new generation (open editors load it afresh), but
// keeps the CRDT lineage (#943): the new state is the current one with the
// difference applied as a minimal Yjs change, as guest edits are carried
// over (lib/shared-live.ts applyHtml). Changes another device wrote in the
// old generation and could not send yet still fit onto it and merge
// (mergeUnsent, lib/document-rescue.ts) instead of being lost.
import * as Y from "yjs";
import { applyDocumentUpdate, stateHtml, storedDocument } from "./document-server";
import { applyHtml } from "./shared-live";
import { maxDocumentMb } from "./document-size";
import { newerLayouts } from "./document-format";

// The state for `html` on top of `current`. A fresh state only without a
// current one, when it cannot be carried over, or when the history would
// grow the document beyond the size cap (lib/document-size.ts).
export function replacedState(current: Uint8Array | null | undefined, html: string): { state: Uint8Array; html: string } {
  if (current?.byteLength) {
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, current);
      applyHtml(doc, html);
      const state = Y.encodeStateAsUpdate(doc);
      if (state.byteLength <= maxDocumentMb() * 1024 * 1024) return { state, html: stateHtml(doc) };
    } catch {
      // Not carried over: a fresh state below.
    } finally {
      doc.destroy();
    }
  }
  return storedDocument(html);
}

export type Unsent =
  // Nothing that is not in the document already.
  | { outcome: "none" }
  // Fitted onto the document: the merged state and the part that was new.
  | { outcome: "merged"; state: Uint8Array; html: string; update: Uint8Array }
  // Does not fit (another lineage) or would lose visible text: the device's
  // document as it is, to keep as a copy.
  | { outcome: "conflict"; state: Uint8Array; html: string };

// A device's document of an older generation (`stale`, its whole state)
// against the current state. It merges when both share history, every
// change the server lacks applies cleanly – nothing left waiting for
// unknown parts – and no text the device shows ends up deleted (text typed
// into a block the replacement removed); otherwise it is a conflict. So is
// one that takes a layout away which older editors delete by themselves.
export function mergeUnsent(current: Uint8Array, stale: Uint8Array): Unsent {
  const doc = new Y.Doc(),
    device = new Y.Doc();
  try {
    Y.applyUpdate(doc, current);
    Y.applyUpdate(device, stale);
    const before = stateHtml(doc);
    const known = Y.decodeStateVector(Y.encodeStateVector(doc));
    const update = Y.diffUpdate(stale, Y.encodeStateVector(doc));
    // Another lineage (a document replaced without it): the device's
    // document shares no history with this one and would merge in a
    // second time, as a copy of everything.
    let clean = [...Y.decodeStateVector(Y.encodeStateVector(device))].some(([client, clock]) => clock > 0 && (known.get(client) || 0) > 0);
    try {
      if (clean) {
        applyDocumentUpdate(doc, update);
        clean = !doc.store.pendingStructs && !doc.store.pendingDs && !lostText(device, doc, update);
      }
    } catch {
      clean = false;
    }
    if (clean) {
      const html = stateHtml(doc);
      if (html === before) return { outcome: "none" };
      // A layout an older editor does not know is gone: perhaps its schema
      // removed it, not the person (lib/document-format.ts). Kept as a copy.
      if (newerLayouts(html) >= newerLayouts(before)) return { outcome: "merged", state: Y.encodeStateAsUpdate(doc), html, update };
    }
    const html = stateHtml(device);
    return html === before ? { outcome: "none" } : { outcome: "conflict", state: Y.encodeStateAsUpdate(device), html };
  } finally {
    doc.destroy();
    device.destroy();
  }
}

// Whether a part the update added and the device shows is deleted (or
// collected) in the merged document. Checked struct by struct, not per
// character; a very large update counts as lost (kept as a copy instead).
function lostText(device: Y.Doc, merged: Y.Doc, update: Uint8Array) {
  let steps = 0;
  for (const struct of Y.decodeUpdate(update).structs) {
    if (!(struct instanceof Y.Item)) continue;
    const { client } = struct.id;
    const end = struct.id.clock + struct.length;
    let clock = struct.id.clock;
    while (clock < end) {
      if (++steps > 200_000) return true;
      const there = Y.getItem(device.store, Y.createID(client, clock)) as Y.Item | Y.GC;
      const here = Y.getItem(merged.store, Y.createID(client, clock)) as Y.Item | Y.GC;
      if (!there.deleted && (there as Y.Item).countable && here.deleted) return true;
      clock = Math.min(there.id.clock + there.length, here.id.clock + here.length, end);
    }
  }
  return false;
}

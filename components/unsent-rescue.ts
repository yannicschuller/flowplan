"use client";
// Changes this device wrote in an older generation of a document and could
// not send (#943). Replacing a document (a version restored, a Git import, a
// record template) gives it a new generation; the editor keeps its text on
// the device per generation (IndexedDB, components/editor.tsx), so what was
// typed offline in the old one waits in that store. The editor marks a
// store "unsent" while it holds changes the server has not confirmed, and
// clears the mark after a save. When it opens a document, stores of other
// generations with the mark go to the server (document.rescue,
// lib/document-rescue.ts): merged into the current document when they fit,
// otherwise kept there as a version "Nicht gesendete Änderungen von …" –
// and the person is told. Stores without the mark are left alone (older
// ones from before the mark existed included); a store whose changes
// arrived is removed. Documents that are not opened again are sent in the
// background (components/unsent-sync.ts, #1561).
import * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
import { deviceLabel } from "@/lib/device-name";
import { tr } from "@/lib/locale-tag";
import { api, ApiError } from "./ui";
import { showToast } from "./toast";

export const UNSENT_MARK = "unsent";
const UNSENT = UNSENT_MARK;
export type RescueOutcome = "none" | "merged" | "kept";
export const documentStoreName = (userId: string, pageId: string, rowId: string | undefined, generation: string) =>
  `flowplan:${userId}:${pageId}:${rowId || "page"}:${generation}`;

// The store's mark: set with the first change that is not saved yet,
// cleared once everything is saved. Never fails the editor.
export function markUnsent(persistence: IndexeddbPersistence, unsent: boolean) {
  void persistence.set(UNSENT, unsent ? 1 : 0).catch(() => {});
}

function base64(bytes: Uint8Array) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

// One rescue per store at a time in this window (several editors of the
// same document, a remount).
const running = new Set<string>();

// The stores of other generations of this document, rescued one by one.
export async function rescueOlderGenerations(userId: string, pageId: string, rowId: string | undefined, generation: string) {
  if (typeof indexedDB === "undefined" || typeof indexedDB.databases !== "function" || !navigator.onLine) return;
  let names: string[];
  try {
    const prefix = documentStoreName(userId, pageId, rowId, "");
    const current = documentStoreName(userId, pageId, rowId, generation);
    names = (await indexedDB.databases())
      .map((d) => d.name || "")
      .filter((name) => name.startsWith(prefix) && name !== current && !name.slice(prefix.length).includes(":"));
  } catch {
    return;
  }
  for (const name of names) {
    if (running.has(name)) continue;
    running.add(name);
    try {
      await rescueStore(name, pageId, rowId);
    } catch {
      // Tried again the next time the document opens.
    } finally {
      running.delete(name);
    }
  }
}

// What became of changes of an older generation, told once.
export function announceRescue(outcome: RescueOutcome) {
  if (outcome === "merged")
    showToast({
      text: tr("Nicht gesendete Änderungen übernommen", "Unsent changes merged"),
      detail: tr(
        "Was du auf diesem Gerät noch nicht gesendet hattest, steht jetzt im aktuellen Stand.",
        "What you had not sent from this device yet is now part of the current version.",
      ),
    });
  else if (outcome === "kept")
    showToast({
      text: tr("Nicht gesendete Änderungen als Version gesichert", "Unsent changes saved as a version"),
      detail: tr(
        "Sie passten nicht mehr in den aktuellen Stand. Du findest sie im Versionsverlauf.",
        "They no longer fit into the current version. You find them in the version history.",
      ),
      duration: 12000,
    });
}

async function rescueStore(name: string, pageId: string, rowId: string | undefined) {
  const doc = new Y.Doc();
  const persistence = new IndexeddbPersistence(name, doc);
  let done = false;
  try {
    await persistence.whenSynced;
    const mark = await persistence.get(UNSENT);
    // Not marked: from before the mark (left as it was), or nothing unsent.
    if (mark === undefined) return;
    if (mark === 1 && doc.store.clients.size) {
      const result = await api<{ outcome: RescueOutcome }>("/api/command", {
        action: rowId ? "row.document.rescue" : "document.rescue",
        pageId,
        ...(rowId ? { rowId } : {}),
        update: base64(Y.encodeStateAsUpdate(doc)),
        device: deviceLabel(navigator.userAgent).slice(0, 100),
      });
      announceRescue(result.outcome);
    }
    done = true;
  } catch (e) {
    // Refused for good (no longer allowed, the document is gone): kept on
    // the device all the same, nothing is thrown away here.
    if (!(e instanceof ApiError)) throw e;
  } finally {
    if (done) await persistence.clearData().catch(() => {});
    else await persistence.destroy().catch(() => {});
    doc.destroy();
  }
}

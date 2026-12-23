"use client";
// Changes this device wrote in an older generation of a document and could
// not send (#943). Replacing a document (a version restored, a Git import, a
// record template) gives it a new generation; the editor keeps its text on
// the device per generation (IndexedDB, modules/screens/ui/editor.tsx), so what was
// typed offline in the old one waits in that store. The editor marks a
// store "unsent" while it holds changes the server has not confirmed, and
// clears the mark after a save. When it opens a document, stores of other
// generations with the mark go to the server (document.rescue,
// modules/documents/document-rescue.ts): merged into the current document when they fit,
// otherwise kept there as a version "Nicht gesendete Änderungen von …" –
// and the person is told. Stores without the mark are left alone (older
// ones from before the mark existed included); a store whose changes
// arrived is removed.
import * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
import { deviceLabel, shownDevice } from "@/modules/shared/device-name";
import { tr } from "@/modules/i18n/locale-tag";
import { api, ApiError } from "@/modules/ui/ui/ui";
import { showToast } from "@/modules/ui/ui/toast";

const UNSENT = "unsent";
export const documentStoreName = (userId: string, pageId: string, rowId: string | undefined, generation: string) =>
  `flowplan:${userId}:${pageId}:${rowId || "page"}:${generation}`;

// The store's mark: set with the first change that is not saved yet,
// cleared once everything is saved. Never fails the editor.
export function markUnsent(persistence: IndexeddbPersistence, unsent: boolean) {
  persistence.set(UNSENT, unsent ? 1 : 0).catch(() => console.warn("Document sync marker unavailable"));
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
      const result = await api<{ outcome: "none" | "merged" | "kept" }>("/api/command", {
        action: rowId ? "row.document.rescue" : "document.rescue",
        pageId,
        ...(!!rowId && { rowId }),
        update: base64(Y.encodeStateAsUpdate(doc)),
        device: shownDevice(deviceLabel(navigator.userAgent)).slice(0, 100),
      });
      if (result.outcome === "merged")
        showToast({
          text: tr("Nicht gesendete Änderungen übernommen", "Unsent changes merged"),
          detail: tr(
            "Was du auf diesem Gerät noch nicht gesendet hattest, steht jetzt im aktuellen Stand.",
            "What you had not sent from this device yet is now part of the current version.",
          ),
        });
      else if (result.outcome === "kept")
        showToast({
          text: tr("Nicht gesendete Änderungen als Version gesichert", "Unsent changes saved as a version"),
          detail: tr(
            "Sie passten nicht mehr in den aktuellen Stand. Du findest sie unter Versionen.",
            "They no longer fit into the current version. You find them under Versions.",
          ),
          duration: 12000,
        });
    }
    done = true;
  } catch (e) {
    // Refused for good (no longer allowed, the document is gone): kept on
    // the device all the same, nothing is thrown away here.
    if (!(e instanceof ApiError)) throw e;
  } finally {
    try {
      if (done) await persistence.clearData();
      else await persistence.destroy();
    } finally {
      doc.destroy();
    }
  }
}

// Changes a device could not send before the document got a new generation
// (#943: a version restored, a Git import, a record template meanwhile).
// The editor keeps them on the device under the old generation (IndexedDB)
// and sends its whole document of that generation here once it is back
// (components/editor.tsx). They merge into the current document when they
// fit onto it (lib/document-lineage.ts); otherwise the device's document is
// kept as a version of its own, "Nicht gesendete Änderungen von …", and the
// person is told. A whiteboard's changes always become a version. Nothing of it is lost silently, nothing is overwritten.
import * as Y from "yjs";
import { z } from "zod";
import { all, id, nowText, one, run, sql } from "./db";
import { HttpError } from "./auth";
import { ct } from "./content-locale";
import { htmlState } from "./document-server";
import { requireDocumentSize } from "./document-size";
import { mergeUnsent } from "./document-lineage";
import { syncDocTasks } from "./doc-tasks";
import { ensureRowDocument, requireRow } from "./row-documents";
import { whiteboardItems, whiteboardSummary } from "./whiteboard";
import { withoutPrivateChanges } from "./whiteboard-private-guard";
import type { Identity, Page } from "./types";

const input = z.object({
  update: z.string().max(8_000_000),
  // Which device the changes are from ("Chrome · macOS", lib/device-name.ts).
  device: z.string().max(100).optional(),
});
export type RescueOutcome = "none" | "merged" | "kept";
type Rescued = { outcome: RescueOutcome; generation: string; update?: string };

// The device's document matches what was saved before (a version): it held
// nothing unsent. Versions are where the state before a replacement went.
const RECENT_VERSIONS = 20;
const unsentTitle = (device: string | undefined) => {
  const name = device?.trim() || ct("einem anderen Gerät", "another device");
  return ct(`Nicht gesendete Änderungen von ${name}`, `Unsent changes from ${name}`);
};

// A page's document (the page checked for writing by the caller).
export async function rescuePageDocument(user: Identity, page: Page, body: Record<string, unknown>): Promise<Rescued> {
  if (page.kind === "whiteboard") return await rescueWhiteboard(user, page, body);
  if (page.kind !== "document") throw new HttpError(400, "Kein Dokument.");
  const b = input.parse(body);
  const existing = await one<{ state: Uint8Array | null; html: string; generation: string }>(
    `SELECT state,html,generation FROM documents WHERE page_id=?${sql.forUpdate()}`,
    page.id,
  );
  if (!existing) throw new HttpError(404, "Seite nicht gefunden.");
  const current = existing.state || htmlState(existing.html);
  const found = merge(current, b.update);
  if (found.outcome === "none") return { outcome: "none", generation: existing.generation };
  if (found.outcome === "merged") {
    requireDocumentSize(found.state, current.byteLength);
    await run("UPDATE documents SET state=?,html=?,updated_at=? WHERE page_id=?", found.state, found.html, nowText(), page.id);
    await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), page.id);
    await withDoc(found.state, (doc) => syncDocTasks(user, page, null, doc));
    return { outcome: "merged", generation: existing.generation, update: Buffer.from(found.update).toString("base64") };
  }
  const versions = await all<{ html: string }>(
    "SELECT html FROM snapshots WHERE page_id=? ORDER BY created_at DESC,seq DESC LIMIT ?",
    page.id,
    RECENT_VERSIONS,
  );
  if (versions.some((v) => v.html === found.html)) return { outcome: "none", generation: existing.generation };
  await run(
    "INSERT INTO snapshots(id,page_id,state,html,title,created_by,kind) VALUES(?,?,?,?,?,?,'unsent')",
    id(),
    page.id,
    found.state,
    found.html,
    unsentTitle(b.device),
    user.id,
  );
  return { outcome: "kept", generation: existing.generation };
}

// A whiteboard's changes of an older generation: only what the server did
// not have, on top of the version they were made on (kept when the board was
// restored, lib/whiteboard.ts) as a version of its own.
async function rescueWhiteboard(user: Identity, page: Page, body: Record<string, unknown>): Promise<Rescued> {
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  const b = input.parse(body);
  const board = await one<{ state: Uint8Array; generation: string }>(`SELECT state,generation FROM whiteboards WHERE page_id=?${sql.forUpdate()}`, page.id);
  if (!board) throw new HttpError(404, "Seite nicht gefunden.");
  const { generation } = board;
  const update = await withoutPrivateChanges(page.id, Buffer.from(b.update, "base64"));
  const versions = await all<{ state: Uint8Array | null }>("SELECT state FROM snapshots WHERE page_id=? ORDER BY created_at DESC,seq DESC LIMIT ?", page.id, RECENT_VERSIONS);
  const states = versions.flatMap((v) => (v.state ? [v.state] : []));
  // Sent before the board was replaced, or kept already.
  let kept: Uint8Array | null = null;
  for (const state of [board.state, ...states]) {
    const found = await withDoc(state, async (doc) => {
      let changed = false;
      doc.on("update", () => (changed = true));
      try {
        Y.applyUpdate(doc, update);
      } catch {
        throw new HttpError(400, "Ungültige Änderung.");
      }
      if (doc.store.pendingStructs || doc.store.pendingDs) return null;
      return changed ? Y.encodeStateAsUpdate(doc) : "known";
    });
    if (found === "known") return { outcome: "none", generation };
    // The newest version they fit on, never the board they were replaced by.
    if (found && state !== board.state) kept ??= found;
  }
  if (!kept) throw new HttpError(409, "Eine neue Version des Whiteboards ist verfügbar. Es wird neu geladen.");
  const html = await withDoc(kept, async (doc) => whiteboardSummary(whiteboardItems(doc)));
  await run("INSERT INTO snapshots(id,page_id,state,html,title,created_by,kind) VALUES(?,?,?,?,?,?,'unsent')", id(), page.id, kept, html, unsentTitle(b.device), user.id);
  return { outcome: "kept", generation };
}

// A record's document.
export async function rescueRowDocument(user: Identity, pageId: string, rowId: string, body: Record<string, unknown>): Promise<Rescued> {
  const b = input.parse(body);
  const { row, page } = await requireRow(user, pageId, rowId, true);
  const previous = await ensureRowDocument(row, true);
  const found = merge(previous.state, b.update);
  if (found.outcome === "none") return { outcome: "none", generation: previous.generation };
  if (found.outcome === "merged") {
    requireDocumentSize(found.state, previous.state.byteLength);
    await run("UPDATE row_documents SET state=?,html=?,updated_at=? WHERE row_id=?", found.state, found.html, nowText(), row.id);
    await run("UPDATE rows SET content=?,updated_at=?,updated_by=? WHERE id=?", found.html, nowText(), user.id, row.id);
    await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), pageId);
    await withDoc(found.state, (doc) => syncDocTasks(user, page, row.id, doc));
    return { outcome: "merged", generation: previous.generation, update: Buffer.from(found.update).toString("base64") };
  }
  const versions = await all<{ html: string }>(
    "SELECT html FROM row_snapshots WHERE row_id=? ORDER BY created_at DESC,seq DESC LIMIT ?",
    row.id,
    RECENT_VERSIONS,
  );
  if (versions.some((v) => v.html === found.html)) return { outcome: "none", generation: previous.generation };
  await run(
    "INSERT INTO row_snapshots(id,row_id,state,html,created_by,kind) VALUES(?,?,?,?,?,'unsent')",
    id(),
    row.id,
    found.state,
    found.html,
    user.id,
  );
  return { outcome: "kept", generation: previous.generation };
}

// The device's document merged onto the current one; an update that is
// no Yjs document at all is refused (400), not a server error.
function merge(current: Uint8Array, update: string) {
  try {
    return mergeUnsent(current, Buffer.from(update, "base64"));
  } catch {
    throw new HttpError(400, "Ungültige Änderung.");
  }
}
async function withDoc<T>(state: Uint8Array, use: (doc: Y.Doc) => Promise<T>) {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    return await use(doc);
  } finally {
    doc.destroy();
  }
}

// The previews of the records of a database (#383): what the table, the
// gallery and the feed show of a record's text (lib/document-preview.ts),
// kept in row_previews (schema 110) instead of reading and sanitising every
// record document on every opening of the database.
//
// Triggers (lib/db.ts migrateRecordPreviews()) mark a record in
// row_preview_dirty when its text changes – its record document or its
// legacy content, whoever writes it. A kept preview counts only for a
// record that is not marked and in the current format; the others are made
// from their text as before and kept for the next time. The mark goes
// first, before the text is read: a change that comes in meanwhile marks
// the record again, and its preview is made anew next time.
//
// Many at once (the first opening after an import, a new format): in parts
// with a turn of the event loop between them. A worker thread
// (lib/worker-pool.ts) only makes them for its answer; the request thread
// keeps them in the background (keepRecordPreviews()).
import { all, inTransaction, run, sql, transaction } from "./db";
import { afterTransaction, readerThread } from "./db-driver/context";
import { documentPreview, PREVIEW_FORMAT, type DocumentPreview } from "./document-preview";
import { inArea } from "./server-metrics";

// Records per part: as many as took about PART_MS last time (texts differ
// a lot), nobody else gets an answer meanwhile.
const PART_MS = 15;
const MAX_PART = 200;
const EMPTY = "";
let part = 25;
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

// Makes the previews of the first of these records (as many as fit in a
// part) and keeps them, which a worker thread cannot. Returns how many
// records it took.
async function makePart(ids: readonly string[], previews?: Map<string, DocumentPreview>): Promise<number> {
  const batch = ids.slice(0, part);
  const marks = batch.map(() => "?").join(",");
  const read = async () => {
    // Written in this order: two who keep the same previews (an opening, the
    // background) wait for each other instead of locking each other out
    // (PostgreSQL).
    const texts = await all<{ id: string; source: string }>(
      `SELECT r.id,COALESCE(d.html,r.content,'') source FROM rows r LEFT JOIN row_documents d ON d.row_id=r.id WHERE r.id IN (${marks}) ORDER BY r.id`,
      ...batch,
    );
    const started = performance.now();
    const made = texts.map((r) => {
      const preview = documentPreview(r.source || EMPTY);
      previews?.set(r.id, preview);
      return [r.id, JSON.stringify(preview), PREVIEW_FORMAT];
    });
    const fitting = Math.round((batch.length * PART_MS) / Math.max(performance.now() - started, 0.1));
    part = Math.max(1, Math.min(MAX_PART, fitting, part * 2));
    return made;
  };
  if (readerThread()) await read();
  else
    await transaction(async () => {
      await run(`DELETE FROM row_preview_dirty WHERE row_id IN (${marks})`, ...batch);
      const made = await read();
      if (made.length)
        await run(
          `INSERT INTO row_previews(row_id,preview,format) VALUES${made.map(() => "(?,?,?)").join(",")} ON CONFLICT(row_id) DO UPDATE SET preview=excluded.preview,format=excluded.format`,
          ...made.flat(),
        );
    });
  return batch.length;
}

// The databases whose previews this worker thread made without keeping
// them, once: they go back with the job's answer (lib/worker-pool.ts).
const unkept = new Set<string>();
export function takeUnkeptPreviews(): string[] {
  const databases = [...unkept];
  unkept.clear();
  return databases;
}

// The preview of every record of the database that has a text (`records`:
// its records as read, with their legacy content); records without one get
// the preview of an empty text from documentPreview("").
// `documents`: the records that have a record document.
// `only`: just these records' previews (a delta or a window of a large
// database, lib/row-delta.ts) – not every record's of the database.
export async function recordPreviews(databaseId: string, records: readonly { id: string; content?: string | null }[], options: { only?: boolean } = {}): Promise<{ previews: Map<string, DocumentPreview>; documents: Set<string> }> {
  const previews = new Map<string, DocumentPreview>();
  const only = options.only ? ` AND r.id IN ${sql.jsonValues()}` : "";
  const ids: string[] = options.only ? [JSON.stringify(records.map((r) => r.id))] : [];
  if (options.only && !records.length) return { previews, documents: new Set() };
  for (const p of await all<{ row_id: string; preview: string }>(
    `SELECT p.row_id,p.preview FROM row_previews p JOIN rows r ON r.id=p.row_id
     WHERE r.page_id=? AND p.format=? AND NOT EXISTS(SELECT 1 FROM row_preview_dirty d WHERE d.row_id=p.row_id)${only}`,
    databaseId,
    PREVIEW_FORMAT,
    ...ids,
  ))
    previews.set(p.row_id, JSON.parse(p.preview) as DocumentPreview);
  // Records with a text but no current preview.
  const documents = new Set(
    (await all<{ row_id: string }>(`SELECT d.row_id FROM row_documents d JOIN rows r ON r.id=d.row_id WHERE r.page_id=?${only}`, databaseId, ...ids)).map((d) => d.row_id),
  );
  const missing = records.filter((r) => !previews.has(r.id) && (documents.has(r.id) || !!r.content)).map((r) => r.id);
  if (missing.length && readerThread()) unkept.add(databaseId);
  for (let i = 0; i < missing.length; ) {
    i += await makePart(missing.slice(i, i + MAX_PART), previews);
    // The others first; not inside a transaction, which holds SQLite's one
    // connection.
    if (i < missing.length && !inTransaction()) await nextTurn();
  }
  return { previews, documents };
}

// Keeps the missing previews of these databases in the background: small
// parts with a pause between them. One run at a time; what comes in
// meanwhile joins it.
const PAUSE_MS = 10;
const pause = () => new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
async function makeInBackground(ids: readonly string[], until = Infinity) {
  for (let i = 0; i < ids.length; ) {
    await pause();
    i += await inArea("search", () => makePart(ids.slice(i, i + MAX_PART)));
    if (performance.now() >= until) return;
  }
}
const runtime = globalThis as typeof globalThis & { flowplanPreviews?: { wanted: Set<string>; run: Promise<void> | null; marked?: Promise<void> | null } };
const background = (runtime.flowplanPreviews ??= { wanted: new Set(), run: null });
export function keepRecordPreviews(databases: Iterable<string>) {
  for (const id of databases) background.wanted.add(id);
  if (background.wanted.size) afterTransaction(previewsKept);
}
// Until the background has kept what was asked for.
export function previewsKept(): Promise<void> {
  return (background.run ??= (async () => {
    for (;;) {
      const [databaseId] = background.wanted;
      if (!databaseId) return;
      background.wanted.delete(databaseId);
      const missing = await all<{ id: string }>(
        `SELECT r.id FROM rows r LEFT JOIN row_previews p ON p.row_id=r.id LEFT JOIN row_preview_dirty m ON m.row_id=r.id
         WHERE r.page_id=? AND (p.row_id IS NULL OR p.format<>? OR m.row_id IS NOT NULL)
         AND (COALESCE(r.content,'')<>'' OR EXISTS(SELECT 1 FROM row_documents d WHERE d.row_id=r.id)) ORDER BY r.position,r.id`,
        databaseId,
        PREVIEW_FORMAT,
      );
      await makeInBackground(missing.map((r) => r.id));
    }
  })()
    .catch((error) => console.error("Keeping record previews failed", error))
    .finally(() => {
      background.run = null;
    }));
}
// The marked records after an import or a restore, before somebody opens
// their database (lib/search-index.ts startSearchWorker). What a few edits
// leave behind is made when the database is opened next. A call goes on for
// about `budgetMs`, so that the search worker's next round is not held up;
// another during it joins it.
const BACKLOG = 50;
export function keepMarkedPreviews(budgetMs = 4000): Promise<void> {
  return (background.marked ??= (async () => {
    const until = performance.now() + budgetMs;
    while (performance.now() < until) {
      const marked = await all<{ row_id: string }>("SELECT row_id FROM row_preview_dirty ORDER BY row_id LIMIT 500");
      if (marked.length <= BACKLOG) return;
      await makeInBackground(marked.map((m) => m.row_id), until);
    }
  })()
    .catch((error) => console.error("Keeping record previews failed", error))
    .finally(() => {
      background.marked = null;
    }));
}

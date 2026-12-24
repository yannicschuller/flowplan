import { requireDocumentSize } from "@/modules/document-model/document-size";
import * as Y from "yjs";
import { z } from "zod";
import { and, desc, eq, gt, sql as dsql } from "drizzle-orm";
import { one, run, id, nowText, inSavepoint, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowSnapshotsTable } from "@/modules/platform/db-schema/row-snapshots";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { HttpError } from "@/modules/platform/http-error";
import { requireRow } from "@/modules/record-access/require-row";
import { applyDocumentUpdate, cleanHtml, escaped, stateHtml, storedCleanDocument } from "./document-server";
import type { Identity, Row } from "@/modules/shared/types";
import { documentChanged } from "./document-live";
import { recordDocumentAuthors } from "@/modules/document-model/document-authors";
import { upgradePageChips } from "@/modules/document-model/page-chip-upgrade";
import { mentionWebhook } from "@/modules/notifications/webhook-emit";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import { documentRevision } from "@/modules/document-model/document-revision";
import { replacedState } from "@/modules/document-model/document-lineage";
export type StoredDocument = { state: Uint8Array; html: string; generation: string };
// `forUpdate`: the row stays locked until the commit (PostgreSQL), for a
// merge that writes the state back (syncRowDocument).
// Raw reads: the whole row (SELECT *) goes to other modules as the stored document.
export async function ensureRowDocument(row: Row, forUpdate = false): Promise<StoredDocument> {
  const lock = forUpdate ? sql.forUpdate() : "";
  let d = await one<StoredDocument>(
    `SELECT * FROM row_documents WHERE row_id=?${lock}`,
    row.id,
  );
  if (!d) {
    const source = row.content || "";
    const html = source.startsWith("<")
      ? cleanHtml(source)
      : `<p>${escaped(source).replaceAll("\n", "</p><p>")}</p>`;
    d = { ...storedCleanDocument(html), generation: id() };
    await orm.insert(rowDocumentsTable).values({ row_id: row.id, state: d.state, html: d.html, generation: d.generation }).onConflictDoNothing();
    d = (await one<StoredDocument>(
      `SELECT * FROM row_documents WHERE row_id=?${lock}`,
      row.id,
    ))!;
  }
  return d;
}
export async function snapshotRow(user: Identity, pageId: string, rowId: string) {
  const { row } = await requireRow(user, pageId, rowId, true),
    d = await ensureRowDocument(row);
  const sid = id();
  await orm.insert(rowSnapshotsTable).values({ id: sid, row_id: rowId, state: d.state, html: d.html, created_by: user.id, kind: "manual" });
  return { id: sid };
}
// The revision of a record's document as MCP reads and writes it (#925,
// modules/document-model/document-revision.ts): of the stored document, or – before anyone
// opened it – of the record's text, without storing anything.
export async function rowDocumentRevision(row: Pick<Row, "id" | "content">) {
  const r = rowDocumentsTable;
  const [stored] = await orm.select({ state: r.state, html: r.html, generation: r.generation }).from(r).where(eq(r.row_id, row.id)).limit(1);
  return stored ? documentRevision(stored) : documentRevision({ generation: "", state: null, html: row.content || "" });
}
export async function rowDocumentData(user: Identity, pageId: string, rowId: string) {
  const { row } = await requireRow(user, pageId, rowId);
  let d = await ensureRowDocument(row);
  // Page links stored as link marks become chips (#466, modules/document-model/page-chip-upgrade.ts).
  if (await upgradePageChips(pageId, rowId, d.html)) d = await ensureRowDocument(row);
  return {
    state: Buffer.from(d.state).toString("base64"),
    html: d.html,
    generation: d.generation,
    snapshots: await orm
      .select({ id: rowSnapshotsTable.id, created_at: rowSnapshotsTable.created_at, kind: rowSnapshotsTable.kind })
      .from(rowSnapshotsTable)
      .where(eq(rowSnapshotsTable.row_id, rowId))
      .orderBy(desc(rowSnapshotsTable.created_at), desc(rowSnapshotsTable.seq))
      .limit(50),
  };
}
const versionString = z.string();
const encodedUpdate = z.string().max(8_000_000);
const snapshotUuid = z.string().uuid();

export async function syncRowDocument(
  user: Identity,
  pageId: string,
  rowId: string,
  generation: Parameters<typeof versionString.safeParse>[0],
  update: Parameters<typeof encodedUpdate.parse>[0],
  revision?: Parameters<typeof versionString.safeParse>[0],
) {
  const { row, page } = await requireRow(user, pageId, rowId, true);
  const previous = await ensureRowDocument(row, true);
  if (previous.generation !== versionString.safeParse(generation).data)
    throw new HttpError(
      409,
      "Eine neue Dokumentversion ist verfügbar. Die Seite wird neu geladen.",
    );
  // Writes without an editor (MCP update_record, #925): based on the
  // revision they read, checked under the lock.
  const expected = versionString.safeParse(revision);
  if (expected.success && expected.data !== documentRevision(previous))
    throw new HttpError(409, "Die Seite wurde inzwischen geändert. Bitte neu lesen und erneut versuchen.");
  const encoded = encodedUpdate.parse(update);
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, previous.state);
    const before = Y.encodeStateVector(doc);
    const written = applyDocumentUpdate(doc, Buffer.from(encoded, "base64"));
    const state = Y.encodeStateAsUpdate(doc);
    // Refused above the size cap (modules/document-model/document-size.ts) before anything is written.
    requireDocumentSize(state, previous.state.byteLength);
    await recordDocumentAuthors(pageId, rowId, previous.generation, user.id, before, written);
    const html = stateHtml(doc);
    if (
      html !== previous.html &&
      !(await orm
        .select({ id: rowSnapshotsTable.id })
        .from(rowSnapshotsTable)
        .where(and(eq(rowSnapshotsTable.row_id, row.id), gt(rowSnapshotsTable.created_at, nowText(Date.now() - 300_000))))
        .limit(1)).length
    )
      await snapshotRow(user, pageId, rowId);
    await orm.update(rowDocumentsTable).set({ state, html, updated_at: nowText() }).where(eq(rowDocumentsTable.row_id, row.id));
    await orm.update(rowsTable).set({ content: html, updated_at: nowText(), updated_by: user.id }).where(eq(rowsTable.id, row.id));
    await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, pageId));
    for (const match of html.matchAll(/data-mention="([^"]+)"/g)) {
      const uid = match[1];
      if (
        uid !== user.id &&
        !previous.html.includes('data-mention="' + uid + '"')
      ) {
        try {
          await requireRow({ ...user, id: uid }, pageId, rowId);
          // Raw: the notification columns are a list built at run time.
          await inSavepoint(async () =>
            await run(
              `INSERT INTO notifications(id,user_id,body,page_id,row_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,?,'mention',${NOTIFICATION_FIELD_VALUES})`,
              id(),
              uid,
              `${user.name} hat dich in einem Eintrag von „${page.title}“ erwähnt`,
              pageId,
              rowId,
              ...notificationFields({ actorId: user.id, subtype: "record_mention", params: { actor: user.name, page: page.title } }),
            ),
          );
          await mentionWebhook(page.workspace_id, pageId, rowId, uid, user.name, user.id);
        } catch {}
      }
    }
    // `changed`: whether the text is another one now (#1562).
    return { state: Buffer.from(state).toString("base64"), changed: html !== previous.html };
  } finally {
    doc.destroy();
  }
}
export async function restoreRow(
  user: Identity,
  pageId: string,
  rowId: string,
  snapshotId: Parameters<typeof snapshotUuid.parse>[0],
) {
  await requireRow(user, pageId, rowId, true);
  const sid = snapshotUuid.parse(snapshotId);
  const [s] = await orm
    .select({ html: rowSnapshotsTable.html })
    .from(rowSnapshotsTable)
    .where(and(eq(rowSnapshotsTable.id, sid), eq(rowSnapshotsTable.row_id, rowId)))
    .limit(1);
  if (!s) throw new HttpError(404, "Version nicht gefunden.");
  await snapshotRow(user, pageId, rowId);
  await replaceRowDocument(rowId, s.html, user.id);
}
export async function replaceRowDocument(
  rowId: string,
  html: string,
  userId: string,
) {
  const safe = cleanHtml(html);
  // A new generation that keeps the lineage: what a device has not sent
  // yet still merges (#943, modules/document-model/document-lineage.ts).
  // Read under a row lock (FOR UPDATE on PostgreSQL) until the write below.
  const rd = rowDocumentsTable;
  const [current] = await orm.select({ state: rd.state }).from(rd).where(eq(rd.row_id, rowId)).limit(1).for("update");
  const replaced = current ? replacedState(current.state, safe) : storedCleanDocument(safe);
  await orm
    .insert(rd)
    .values({ row_id: rowId, state: replaced.state, html: replaced.html, generation: id() })
    .onConflictDoUpdate({
      target: rd.row_id,
      set: { state: dsql`excluded.state`, html: dsql`excluded.html`, generation: dsql`excluded.generation`, updated_at: nowText() },
    });
  await orm.update(rowsTable).set({ content: safe, updated_at: nowText(), updated_by: userId }).where(eq(rowsTable.id, rowId));
  const [owner] = await orm.select({ page_id: rowsTable.page_id }).from(rowsTable).where(eq(rowsTable.id, rowId)).limit(1);
  if (owner?.page_id != null) documentChanged(owner.page_id, rowId);
}

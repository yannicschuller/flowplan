// Changes a stored document on the server (page or record document): the
// change is merged into its Yjs state as a diff, saved, and sent to open
// editors, like an edit by a person.
import { z } from "zod";
import * as Y from "yjs";
import { Node as PMNode, type Attrs } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { updateYFragment, yDocToProsemirrorJSON } from "y-prosemirror";
import { eq } from "drizzle-orm";
import { nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { documentSchema } from "./document-schema";
import { htmlState, stateHtml } from "./document-server";
import { documentChanged, publishDocumentUpdate } from "@/modules/document-model/document-live";
import { documentKey } from "@/modules/shared/live-key";
import { HttpError } from "@/modules/platform/http-error";

const attributeText = z.string();
let cachedSchema: Awaited<ReturnType<typeof documentSchema>> | undefined;
export const rewriteSchema = () => (cachedSchema ??= documentSchema());

/**
 * Passes every string attribute of nodes and marks (image sources, link
 * targets, attachments …) through `replace`; returns the changed document
 * or null when nothing changed. Attribute changes keep every position, so
 * text comments and other anchors stay where they are.
 */
export function rewriteReferences(doc: PMNode, replace: (value: string) => string): PMNode | null {
  const changed = (attrs: Attrs): Attrs | null => {
    let next: { -readonly [K in keyof Attrs]: Attrs[K] } | null = null;
    for (const [key, value] of Object.entries(attrs)) {
      if (!value) continue;
      const text = attributeText.safeParse(value);
      if (!text.success) continue;
      const replaced = replace(text.data);
      if (replaced !== text.data) (next ??= { ...attrs })[key] = replaced;
    }
    return next;
  };
  const nodes: { pos: number; attrs: Attrs }[] = [];
  const marks: { from: number; to: number; mark: PMNode["marks"][number]; attrs: Attrs }[] = [];
  doc.descendants((node, pos) => {
    const attrs = changed(node.attrs);
    if (attrs) nodes.push({ pos, attrs });
    for (const mark of node.marks) {
      const next = changed(mark.attrs);
      if (next) marks.push({ from: pos, to: pos + node.nodeSize, mark, attrs: next });
    }
    return true;
  });
  if (!nodes.length && !marks.length) return null;
  const tr = new Transform(doc);
  for (const { pos, attrs } of nodes) tr.setNodeMarkup(pos, undefined, attrs);
  for (const { from, to, mark, attrs } of marks) tr.removeMark(from, to, mark).addMark(from, to, mark.type.create(attrs));
  return tr.doc;
}

/**
 * Applies `change` to a stored document (its Yjs state, or the HTML when
 * there is none) without touching the database: for versions and other
 * copies kept beside the live document. Null when nothing changed.
 */
export function rewriteStoredDocument(
  state: Uint8Array | null,
  html: string,
  change: (doc: PMNode) => PMNode | null,
): { state: Uint8Array; html: string } | null {
  const ydoc = new Y.Doc();
  try {
    Y.applyUpdate(ydoc, state || htmlState(html));
    const next = change(PMNode.fromJSON(rewriteSchema(), yDocToProsemirrorJSON(ydoc, "default")));
    if (!next) return null;
    ydoc.transact(() => updateYFragment(ydoc, ydoc.getXmlFragment("default"), next, { mapping: new Map(), isOMark: new Map() }));
    return { state: Y.encodeStateAsUpdate(ydoc), html: stateHtml(ydoc) };
  } finally {
    ydoc.destroy();
  }
}

export async function rewriteDocument(
  pageId: string,
  rowId: string | null,
  userId: string,
  change: (doc: PMNode) => PMNode | null,
  // false: a change of form only (modules/document-model/page-chip-upgrade.ts) – the page or
  // record keeps its "changed" time and author.
  options: { touch?: boolean } = {},
) {
  // Read under a row lock (FOR UPDATE on PostgreSQL), as before: the state
  // is merged and written back in the caller's transaction.
  const rd = rowDocumentsTable,
    d = documentsTable;
  const [stored] = rowId
    ? await orm.select({ state: rd.state, html: rd.html, generation: rd.generation }).from(rd).where(eq(rd.row_id, rowId)).limit(1).for("update")
    : await orm.select({ state: d.state, html: d.html, generation: d.generation }).from(d).where(eq(d.page_id, pageId)).limit(1).for("update");
  if (!stored) throw new HttpError(404, "Dokument nicht gefunden.");
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, stored.state || htmlState(stored.html ?? ""));
  const before = Y.encodeStateVector(ydoc);
  const doc = PMNode.fromJSON(rewriteSchema(), yDocToProsemirrorJSON(ydoc, "default"));
  const next = change(doc);
  if (!next) {
    ydoc.destroy();
    return null;
  }
  ydoc.transact(() =>
    updateYFragment(ydoc, ydoc.getXmlFragment("default"), next, {
      mapping: new Map(),
      isOMark: new Map(),
    }),
  );
  const state = Y.encodeStateAsUpdate(ydoc);
  const html = stateHtml(ydoc);
  const touch = options.touch !== false;
  if (rowId) {
    await orm.update(rd).set({ state, html, updated_at: nowText() }).where(eq(rd.row_id, rowId));
    if (touch) await orm.update(rowsTable).set({ content: html, updated_at: nowText(), updated_by: userId }).where(eq(rowsTable.id, rowId));
    else await orm.update(rowsTable).set({ content: html }).where(eq(rowsTable.id, rowId));
  } else {
    await orm.update(d).set({ state, html, updated_at: nowText() }).where(eq(d.page_id, pageId));
    if (touch) await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, pageId));
  }
  const update = Buffer.from(Y.encodeStateAsUpdate(ydoc, before)).toString("base64");
  const key = documentKey(pageId, rowId, String(stored.generation));
  return {
    ydoc,
    // Run after the transaction: open editors merge the change.
    publish: () => {
      publishDocumentUpdate(key, update);
      documentChanged(pageId, rowId);
      ydoc.destroy();
    },
  };
}

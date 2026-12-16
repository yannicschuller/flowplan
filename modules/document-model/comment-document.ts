// The stored document of a page or record, opened for comment anchors:
// the comment positions (comment-positions.ts) are read and set on it.
// modules/comments/inline-comments.ts and the comment archive
// (inline-comment-archive.ts) use it.
import * as Y from "yjs";
import { initProseMirrorDoc } from "@tiptap/y-tiptap";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { HttpError } from "@/modules/platform/http-error";
import { documentSchema } from "./document-schema";
import type { CommentBinding } from "./comment-positions";

export async function withCommentDocument<T>(
  pageId: string,
  rowId: string | null,
  fn: (binding: CommentBinding, generation: string) => T,
): Promise<T> {
  const r = rowDocumentsTable,
    d = documentsTable;
  const [stored] = rowId
    ? await orm.select({ state: r.state, generation: r.generation }).from(r).where(eq(r.row_id, rowId)).limit(1)
    : await orm.select({ state: d.state, generation: d.generation }).from(d).where(eq(d.page_id, pageId)).limit(1);
  if (!stored?.state || stored.generation == null)
    throw new HttpError(409, "Das Dokument ist noch nicht gespeichert.");
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, stored.state);
    const type = doc.getXmlFragment("default"),
      result = initProseMirrorDoc(type, documentSchema());
    return fn(
      { doc, type, mapping: result.mapping, content: result.doc },
      stored.generation,
    );
  } finally {
    doc.destroy();
  }
}

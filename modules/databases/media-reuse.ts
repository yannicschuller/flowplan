// The media library's file actions (#947): "Als Eintrag in Datenbank" – a
// record for the file in a database, as files dropped onto a database view
// (#905, modules/databases/file-records.ts) but with the existing file instead of a new
// upload – and "In Seite einfügen" – the file's block (an image, a PDF or
// a file card, modules/files/file-blocks.ts) at the end of a page or record document.
// The file stays where it is and is linked to the target (modules/files/file-links.ts).
import { Fragment, Node as PMNode } from "@tiptap/pm/model";
import { z } from "zod";
import { transaction } from "@/modules/platform/db";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { HttpError } from "@/modules/platform/http-error";
import { createFileRecord, fileFieldChoiceSchema } from "./file-records";
import { fileAnswer, linkReadableFile, linkTarget } from "@/modules/files/file-links";
import { fileBlock } from "@/modules/files/file-blocks";
import { requireRow } from "@/modules/record-access/require-row";
import { rewriteDocument, rewriteSchema } from "@/modules/document-model/document-rewrite";
import type { Identity } from "@/modules/shared/types";

const uuid = z.string().uuid();

// media.toRecord: a record of the database with the file in its Files
// property (chosen, the only one, or a new one with createFileField).
export async function mediaToRecord(user: Identity, input: Parameters<CommandRunner>[1]) {
  const target = await linkTarget(user, input.pageId);
  if (target.kind !== "database") throw new HttpError(400, "Einträge gibt es nur in Datenbanken.");
  const choice = fileFieldChoiceSchema.parse({ fileField: input.fileField ?? null, createFileField: input.createFileField === true });
  return await transaction(async () => {
    const file = await linkReadableFile(user, input.fileId, target);
    const made = await createFileRecord(user, target, { id: file.id, name: file.name }, choice);
    return { ...fileAnswer(file), record: { pageId: target.id, rowId: made.rowId, fileField: made.fileField } };
  }, user);
}

// media.toPage: the file's block appended to a page's document, or to a
// record's (rowId).
export async function mediaToPage(user: Identity, input: Parameters<CommandRunner>[1]) {
  const target = await linkTarget(user, input.pageId);
  const rowId = input.rowId ? uuid.parse(input.rowId) : null;
  if (rowId) await requireRow(user, target.id, rowId, true);
  else if (target.kind !== "document") throw new HttpError(400, "In diese Seite lassen sich keine Blöcke einfügen.");
  const { answer, publish } = await transaction(async () => {
    const file = await linkReadableFile(user, input.fileId, target);
    const answer = fileAnswer(file);
    const block = fileBlock({ url: answer.url, name: answer.name, type: answer.mime });
    const change = await rewriteDocument(target.id, rowId, user.id, (doc) => {
      const node = PMNode.fromJSON(rewriteSchema(), block);
      // After the last block; an empty paragraph at the end stays last.
      const last = doc.lastChild;
      const at = last && last.type.name === "paragraph" && !last.content.size ? doc.childCount - 1 : doc.childCount;
      const children: PMNode[] = [];
      doc.forEach((child) => children.push(child));
      children.splice(at, 0, node);
      return doc.copy(Fragment.from(children));
    });
    return { answer: { ...answer, pageId: target.id, ...(!!rowId && { rowId }) }, publish: change?.publish };
  }, user);
  publish?.();
  return answer;
}

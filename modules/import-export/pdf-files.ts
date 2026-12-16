// A PDF made on the server and kept as a file in Flowplan (#1207, part 3 of
// #1203): the workflow step "PDF erzeugen" (modules/workflows/nodes/pdf.ts) and
// POST /api/pdf-files share it. The PDF is made exactly as "Download PDF"
// makes it (modules/import-export/export-native-pdf.ts, or a PDF template through
// modules/import-export/pdf-template-render.ts) with the rights of the person it is made for
// – a workflow's runner, a token's owner – and then stored as that person:
//
//   - into a Files property of a record (`rowId`, `fieldId`: that one, else
//     the only Files property the person may change), through row.update –
//     record rules, versions, activity and webhooks as for a click;
//   - as a file block at the end of a document (`pageId` alone), through
//     document.sync – locks and open editors as for every save;
//   - as a file of a page only (`attach: false`, the workflow page of a run
//     that passes the file on).
//
// Upload quota and the person's storage apply (modules/files/page-upload.ts); a
// refusal anywhere leaves no file behind (one transaction).
import * as Y from "yjs";
import { z } from "zod";
import { Node as PMNode } from "@tiptap/pm/model";
import { updateYFragment, yDocToProsemirrorJSON } from "y-prosemirror";
import { id, one, transaction } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { htmlState } from "@/modules/document-model/document-server";
import { documentSchema } from "@/modules/document-model/document-schema";
import { storeUpload } from "@/modules/files/page-upload";
import { fileBlock } from "@/modules/files/file-blocks";
import { sanitizeFileName } from "@/modules/shared/file-name";
import { resolveFileField, storedFields } from "@/modules/databases/file-records";
import { exportNativePdf, type NativePdfSelection } from "./export-native-pdf";
import { MAX_CHOSEN_ROWS } from "./export-content";
import { exportTemplatePdf } from "./pdf-template-render";
import { DEFAULT_PRINT_OPTIONS, type PrintOptions } from "@/modules/shared/print-options";
import type { PoolJobOptions } from "@/modules/platform/worker-pool";
import type { Identity, Page } from "@/modules/shared/types";
import { jsonMembers, parsedJson } from "@/modules/shared/json-value";
import { registeredCommandRunner, type CommandRunner } from "@/modules/platform/command-runner";

export type PdfRequest = { selection: NativePdfSelection; print?: PrintOptions; templateId?: string | null };
export type MadePdf = { bytes: Buffer; name: string; pages: number };
// Where the file goes (see above).
export type PdfTarget = { pageId: string; rowId?: string | null; fieldId?: string | null; replace?: boolean; attach?: boolean };
export type StoredPdf = { id: string; url: string; name: string; size: number; mime: "application/pdf"; pages: number; pageId: string; rowId: string | null; fieldId: string | null };

// The selection as JSON: POST /api/export/pdf-file and POST /api/pdf-files.
export const pdfSelectionFields = {
  pageId: z.string().uuid().optional(),
  spaceId: z.string().uuid().optional(),
  children: z.boolean().default(false),
  rowId: z.string().uuid().optional(),
  rowIds: z.array(z.string().uuid()).min(1).max(MAX_CHOSEN_ROWS).optional(),
  viewId: z.string().min(1).max(64).optional(),
  query: z.string().max(200).optional(),
  // The search only in this property (#1171), as the view shows it.
  searchIn: z.string().min(1).max(200).optional(),
  print: parsedJson.optional(),
  templateId: z.string().uuid().optional(),
};
type PdfSelectionBody = { pageId?: string; spaceId?: string; children: boolean; rowId?: string; rowIds?: string[]; viewId?: string; query?: string; searchIn?: string };
export const pdfSelectionChecks = <T extends z.ZodType<PdfSelectionBody>>(schema: T) =>
  schema
    .refine((o) => !!o.pageId !== !!o.spaceId, { message: "page or space" })
    .refine((o) => [o.rowId, o.rowIds, o.viewId].filter((x) => x !== undefined).length <= 1, { message: "one of row, rows, view" });
export const pdfSelectionOf = (o: PdfSelectionBody): NativePdfSelection => ({
  pageId: o.pageId,
  spaceId: o.spaceId,
  children: o.children,
  rowId: o.rowId,
  rowIds: o.rowIds,
  view: o.viewId ? { id: o.viewId, query: o.query || "", searchIn: o.searchIn } : undefined,
});

// The PDF, with the person's rights: the standard layout with the print
// options, or a template.
export async function makePdf(user: Identity, request: PdfRequest, job: PoolJobOptions = {}): Promise<MadePdf> {
  return request.templateId
    ? await exportTemplatePdf(user, { ...request.selection, templateId: request.templateId }, job)
    : await exportNativePdf(user, request.selection, request.print ?? DEFAULT_PRINT_OPTIONS, job);
}

// A file name that ends in ".pdf".
export function pdfFileName(name: string | null | undefined, fallback: string) {
  const clean = sanitizeFileName((name || "").trim() || fallback, "flowplan.pdf");
  return /\.pdf$/i.test(clean) ? clean : `${clean.slice(0, 196)}.pdf`;
}

// The commands run inside the caller's transaction (modules/platform/command-runner.ts:
// modules/api/api.ts composes every feature, so it is not imported here).
const command: CommandRunner = (user, body) => registeredCommandRunner()(user, body, true);

// The file links a Files property holds; other values are left out.
const fileLinks = z
  .array(z.unknown())
  .catch([])
  .transform((values) =>
    values.flatMap((value) => {
      const link = z.string().safeParse(value);
      return link.success ? [link.data] : [];
    }),
  );

// The target as the person may write it: an existing page of theirs to
// change, not in an encrypted space (the server cannot write there).
async function targetPage(user: Identity, target: PdfTarget): Promise<Page> {
  const page = await requirePage(user, target.pageId, true);
  if (await isEncryptedPage(page)) throw new HttpError(400, "Die Seite liegt in einem verschlüsselten Bereich, dort kann der Server nichts speichern.");
  if (target.rowId) {
    if (page.kind !== "database") throw new HttpError(400, "Ein Eintrag gehört zu einer Datenbank.");
    if (!(await one("SELECT 1 FROM rows WHERE id=? AND page_id=?", target.rowId, page.id))) throw new HttpError(404, "Den Eintrag gibt es nicht (mehr).");
  } else if (target.attach !== false && page.kind !== "document") throw new HttpError(400, "Eine PDF-Datei kommt in ein Dokument oder in die Dateien-Eigenschaft eines Eintrags.");
  return page;
}

// Checks the target before the PDF is made (nothing is written): a refusal
// costs no compiling.
export async function checkPdfTarget(user: Identity, target: PdfTarget) {
  const page = await targetPage(user, target);
  if (target.rowId) await resolveFileField(user, page, { fileField: target.fieldId ?? null }, true);
  return page;
}

// Stores the PDF as the person and attaches it (see above).
export async function storePdf(user: Identity, pdf: MadePdf, target: PdfTarget, fileName?: string | null): Promise<StoredPdf> {
  const name = pdfFileName(fileName, pdf.name);
  return await transaction(async () => {
    const page = await targetPage(user, target);
    // A record's file belongs to its database, as every upload of a record.
    const fieldId = target.rowId ? await resolveFileField(user, page, { fileField: target.fieldId ?? null }, true) : null;
    const fid = id();
    await storeUpload(user, page, { id: fid, name, mime: "application/pdf", content: pdf.bytes });
    const url = `/api/files/${fid}`;
    if (target.rowId && fieldId) {
      const row = await one<{ version: number; cells: string }>("SELECT version,cells FROM rows WHERE id=? AND page_id=?", target.rowId, page.id);
      if (!row) throw new HttpError(404, "Den Eintrag gibt es nicht (mehr).");
      const kept = target.replace ? [] : fileLinks.parse(jsonMembers(parsedJson.parse(JSON.parse(row.cells)))[fieldId]);
      // The field still exists (and is a Files property) when row.update runs.
      if (!(await storedFields(page.id)).some((f) => f.id === fieldId && f.type === "files")) throw new HttpError(400, "Diese Dateien-Eigenschaft gibt es nicht mehr.");
      await command(user, { action: "row.update", pageId: page.id, rowId: target.rowId, version: row.version, cells: { [fieldId]: [...kept, url] } });
    } else if (target.attach !== false) await appendBlock(user, page, fileBlock({ url, name, type: "application/pdf" }));
    return { id: fid, url, name, size: pdf.bytes.length, mime: "application/pdf" as const, pages: pdf.pages, pageId: page.id, rowId: target.rowId ?? null, fieldId };
  }, user);
}

// A block at the end of a document, as one change through "document.sync"
// (as the workflow page actions write, modules/workflows/nodes/pages.ts).
async function appendBlock(user: Identity, page: Page, block: ReturnType<typeof fileBlock>) {
  const stored = await one<{ state: Uint8Array | null; html: string; generation: string }>("SELECT state,html,generation FROM documents WHERE page_id=?", page.id);
  if (!stored) throw new HttpError(404, "Dokument nicht gefunden.");
  const schema = documentSchema();
  const ydoc = new Y.Doc();
  try {
    Y.applyUpdate(ydoc, stored.state || htmlState(stored.html));
    const before = Y.encodeStateVector(ydoc);
    const doc = PMNode.fromJSON(schema, yDocToProsemirrorJSON(ydoc, "default"));
    const children: PMNode[] = [];
    doc.content.forEach((n) => children.push(n));
    // An empty document (one empty paragraph) gets the block in its place.
    const empty = children.length === 1 && children[0].type.name === "paragraph" && !children[0].content.size;
    const next = doc.type.create(doc.attrs, [...(empty ? [] : children), PMNode.fromJSON(schema, block), schema.nodes.paragraph.create()]);
    ydoc.transact(() => updateYFragment(ydoc, ydoc.getXmlFragment("default"), next, { mapping: new Map(), isOMark: new Map() }));
    const update = stored.state ? Y.encodeStateAsUpdate(ydoc, before) : Y.encodeStateAsUpdate(ydoc);
    await command(user, { action: "document.sync", pageId: page.id, generation: stored.generation, update: Buffer.from(update).toString("base64") });
  } finally {
    ydoc.destroy();
  }
}

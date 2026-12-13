import { mapFileCell } from "@/modules/database-model/file-cells";
import { mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { z } from "zod";
import { and, eq, isNull, sql } from "drizzle-orm";
import { id, onTransactionRollback } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { templateFilesTable } from "@/modules/platform/db-schema/template-files";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { hiddenFileIds } from "@/modules/databases/row-files";
import { cleanHtml } from "@/modules/document-model/document-server";
import { HttpError } from "@/modules/platform/http-error";
import type { Identity, Field, Row } from "@/modules/shared/types";
import { publishUpload, uploadPath, uploadSource, uploadsDir } from "@/modules/platform/storage";

// The most stored files one template carries (saving, exchange).
export const MAX_TEMPLATE_FILES = 200;
const templateHtml = z.string();
type Payload = {
  appearance?: { cover: string; coverPosition: number };
  html?: string;
  database?: { fields: Field[] };
  rows?: { cells: Row["cells"]; content?: string }[];
  rowTemplates?: { cells: Row["cells"]; html: string }[];
};
// The stored file a template refers to: /api/files/<id>, with or without a
// query or anchor. Captured, exported, imported and served by this grammar.
export const templateFileId = (url: string) => /^\/api\/files\/([0-9a-f-]{36})(?:[?#].*)?$/i.exec(url)?.[1];
// Visit only rendered HTML attributes and file properties, never arbitrary text.
export function mapTemplateFiles(
  payload: string,
  map: (url: string) => string,
) {
  const data: Payload = JSON.parse(payload);
  const html = (value: string) =>
    cleanHtml(value, (tagName, attribs) => {
      const attrs = { ...attribs };
      for (const key of ["href", "src"])
        if (attrs[key]) attrs[key] = map(attrs[key]);
      return { tagName, attribs: attrs };
    });
  const cells = (values: Row["cells"]) =>
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        data.database?.fields.find((f) => f.id === key)?.type === "files"
          ? mapFileCell(value, map)
          : value,
      ]),
    );
  if (data.appearance) data.appearance.cover = map(data.appearance.cover);
  const content = templateHtml.safeParse(data.html);
  if (content.success) data.html = html(content.data);
  for (const row of data.rows || []) {
    row.content = html(row.content || "");
    row.cells = cells(row.cells);
  }
  for (const row of data.rowTemplates || []) {
    row.html = html(row.html);
    row.cells = cells(row.cells);
  }
  return JSON.stringify(data);
}
export async function captureTemplateFiles(
  user: Identity,
  templateId: string,
  payload: string,
) {
  const references = new Set<string>();
  mapTemplateFiles(payload, (url) => {
    const fid = templateFileId(url);
    if (fid) references.add(fid);
    return url;
  });
  if (references.size > MAX_TEMPLATE_FILES)
    throw new HttpError(413, "Höchstens 200 Anhänge je Vorlage.");
  let total = 0;
  const hiddenOf = new Map<string, Set<string>>();
  for (const fid of references) {
    // The old row type: a stored upload has its page, name and type.
    const [file] = await orm
      .select({ page_id: sql<string>`${filesTable.page_id}`, name: sql<string>`${filesTable.name}`, mime: sql<string>`${filesTable.mime}` })
      .from(filesTable)
      .where(and(eq(filesTable.id, fid), isNull(filesTable.deleted_at)))
      .limit(1);
    // Deleted (in the trash or for good, #164): the reference stays and
    // shows as a missing file, like in the page itself.
    if (!file) continue;
    const page = await requirePage(user, file.page_id);
    await requireUnlocked(user, page);
    // A file of a record hidden from this person is not captured; the
    // reference stays as it is (modules/databases/row-files.ts).
    if (!hiddenOf.has(page.id)) hiddenOf.set(page.id, await hiddenFileIds(user, page));
    if (hiddenOf.get(page.id)!.has(fid)) continue;
    let bytes: Buffer;
    try {
      bytes = readFileSync(
        (await uploadSource(fid)),
      );
    } catch {
      throw new HttpError(409, `Anhang „${file.name}“ fehlt auf dem Server.`);
    }
    total += bytes.length;
    if (bytes.length > 10 * 1024 * 1024 || total > 100 * 1024 * 1024)
      throw new HttpError(
        413,
        "Vorlagenanhänge überschreiten 10 MB je Datei oder 100 MB insgesamt.",
      );
    await orm.insert(templateFilesTable).values({ id: id(), template_id: templateId, original_id: fid, name: file.name, mime: file.mime, data: bytes });
  }
}
export async function instantiateTemplateFiles(
  user: Identity,
  pageId: string,
  templateId: string,
  payload: string,
) {
  const files = await orm
    .select({ original_id: templateFilesTable.original_id, name: templateFilesTable.name, mime: templateFilesTable.mime, data: templateFilesTable.data })
    .from(templateFilesTable)
    .where(eq(templateFilesTable.template_id, templateId));
  const mapping = new Map<string, string>();
  if (files.length) mkdirSync(uploadsDir(), { recursive: true });
  for (const file of files) {
    const fid = id(),
      path = uploadPath(fid);
    // Register before writing so a partial filesystem write is cleaned as well.
    onTransactionRollback(() => {
      try {
        unlinkSync(path);
      } catch (error) {
        // Not written at all: nothing to clean.
        const failure = z.object({ code: z.string().optional(), message: z.string().optional() }).safeParse(error).data;
        if (failure?.code !== "ENOENT") console.warn(`Vorlagendatei ${fid} nach dem Abbruch nicht entfernt:`, failure?.message);
      }
    });
    writeFileSync(path, file.data, { flag: "wx" });
    await publishUpload(fid);
    await orm.insert(filesTable).values({ id: fid, page_id: pageId, name: file.name, mime: file.mime, size: file.data.length, created_by: user.id });
    mapping.set(file.original_id, fid);
  }
  return mapTemplateFiles(payload, (url) => {
    const original = templateFileId(url);
    return original && mapping.has(original)
      ? url.replace(original, mapping.get(original)!)
      : url;
  });
}

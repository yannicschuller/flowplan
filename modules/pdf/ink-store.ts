// Ink on PDF files (the PDF viewer's "Annotate"): stored next to the file,
// which stays untouched. Everyone who may read the page the file belongs
// to sees the ink; who may edit the page may change it. Every save is a
// new version (file_ink_versions); a save based on an older version than
// the stored one still wins, and the answer says who saved in between.
// Format and API: modules/notebooks/ink/README.md.
import type { JsonValue } from "@/modules/shared/json-value";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { audit, lockFor, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { filesTable } from "@/modules/platform/db-schema/files";
import { fileInkTable } from "@/modules/platform/db-schema/file-ink";
import { fileInkVersionsTable } from "@/modules/platform/db-schema/file-ink-versions";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { hiddenFileIds } from "@/modules/databases/row-files";
import { publicFile } from "@/modules/publishing/publication";
import { INK_LIMITS, inkItemCount, inkText, parseInk, serializeInk, type InkDoc } from "@/modules/shared/ink/model";
import { keepShapes as preserveStrokeGeometry } from "@/modules/notebooks/ink/merge";
import { cleanRecognizedMap, parseRecognizedMap } from "@/modules/shared/ink/recognized";
import type { Identity, Page } from "@/modules/shared/types";
import { isPdfFile } from "@/modules/shared/file-url";
import { moduleOffWhere, requireModuleIn } from "@/modules/feature-modules/workspace-modules";

// Whether ink on this PDF may change (#836): not while PDF annotation is off
// for the instance; off for the workspace, only where ink exists already.
async function mayAnnotate(fileId: string, workspaceId: string) {
  const where = await moduleOffWhere("pdf", workspaceId);
  return !where || (where === "workspace" && !!(await stored(fileId)));
}

// Versions kept per file (the oldest go first).
export const INK_VERSIONS_KEPT = 50;

type FileRow = Pick<typeof filesTable.$inferSelect, "id" | "page_id" | "name" | "mime" | "version">;
type InkRow = { data: string; version: number; updated_by: string | null; updated_at: number; recognized: string };
export type InkState = {
  doc: InkDoc;
  version: number;
  canEdit: boolean;
  updatedAt: number | null;
  updatedBy: string | null;
  // Text recognised in the handwriting on the device, per PDF page
  // (modules/notebooks/ink/recognition.ts); only ever plain text.
  recognized: Record<string, string>;
  // The version of the file the ink was drawn on (#1659,
  // modules/file-versions/file-versions.ts), sent back with a save; not on public pages.
  fileVersion?: number;
};

async function userName(userId: string | null) {
  return userId ? ((await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.name ?? null) : null;
}
async function readableFile(user: Identity, fileId: string): Promise<{ file: FileRow; page: Page }> {
  const [file] = await orm
    .select({ id: filesTable.id, page_id: filesTable.page_id, name: filesTable.name, mime: filesTable.mime, version: filesTable.version })
    .from(filesTable)
    .where(eq(filesTable.id, fileId))
    .limit(1);
  if (!file) throw new HttpError(404, "Datei fehlt.");
  if (file.page_id === null) throw new HttpError(404, "Seite nicht gefunden.");
  const page = await requirePage(user, file.page_id);
  await requireUnlocked(user, page);
  if ((await hiddenFileIds(user, page)).has(file.id)) throw new HttpError(404, "Datei fehlt.");
  requirePdf(file);
  return { file, page };
}
function requirePdf(file: Pick<FileRow, "name" | "mime">) {
  if (!isPdfFile({ name: file.name ?? "", mime: file.mime ?? "" })) throw new HttpError(400, "Anmerkungen gibt es nur für PDFs.");
}
// A file whose ink this person may change: not on encrypted or locked
// pages, only with write access (read-only API tokens have none).
async function writableFile(user: Identity, fileId: string) {
  const found = await readableFile(user, fileId);
  if (await isEncryptedPage(found.page)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  await requirePage(user, found.page.id, true);
  if (found.page.locked) throw new HttpError(409, "Seite ist schreibgeschützt");
  return found;
}
// Read access is checked already and the page is not encrypted
// (readFileInk); a refusal of write access means read-only, any other
// failure is not an answer.
async function mayEdit(user: Identity, page: Page) {
  if (page.locked) return false;
  try {
    await requirePage(user, page.id, true);
    return true;
  } catch (error) {
    if (error instanceof HttpError) return false;
    throw error;
  }
}
const INK_ROW = {
  data: fileInkTable.data,
  version: fileInkTable.version,
  updated_by: fileInkTable.updated_by,
  updated_at: fileInkTable.updated_at,
  recognized: fileInkTable.recognized,
};
const stored = async (fileId: string): Promise<InkRow | undefined> =>
  (await orm.select(INK_ROW).from(fileInkTable).where(eq(fileInkTable.file_id, fileId)).limit(1))[0];
// Recognised text of pages that still have ink: `incoming` replaces a
// page's text, the stored text of other pages stays.
function mergeRecognized(storedJson: string | undefined, incoming: Parameters<typeof cleanRecognizedMap>[0], doc: InkDoc) {
  const merged = { ...parseRecognizedMap(storedJson), ...cleanRecognizedMap(incoming) };
  for (const key of Object.keys(merged)) if (!doc.pages[key]?.length) delete merged[key];
  return JSON.stringify(cleanRecognizedMap(merged));
}
// Pages of encrypted spaces hold no plaintext on the server.
const noInk = (): InkState => ({ doc: parseInk(null), version: 0, canEdit: false, updatedAt: null, updatedBy: null, recognized: {} });
async function state(fileId: string, canEdit: boolean): Promise<InkState> {
  const row = await stored(fileId);
  return {
    doc: parseInk(row?.data),
    version: row?.version ?? 0,
    canEdit,
    updatedAt: row?.updated_at ?? null,
    updatedBy: await userName(row?.updated_by ?? null),
    recognized: parseRecognizedMap(row?.recognized),
  };
}

export async function readFileInk(user: Identity, fileId: string): Promise<InkState> {
  const { file, page } = await readableFile(user, fileId);
  if (await isEncryptedPage(page)) return noInk();
  return { ...(await state(fileId, (await mayEdit(user, page)) && (await mayAnnotate(fileId, page.workspace_id)))), fileVersion: file.version };
}
// Of an earlier version of the file (#1659): as it was left there, read-only.
export async function readVersionInk(user: Identity, fileId: string, versionId: string): Promise<InkState> {
  const { versionInkData } = await import("@/modules/file-versions/file-versions");
  const row = await versionInkData(user, fileId, versionId);
  return {
    doc: parseInk(row?.data),
    version: row?.version ?? 0,
    canEdit: false,
    updatedAt: row?.created_at ?? null,
    updatedBy: await userName(row?.created_by ?? null),
    recognized: parseRecognizedMap(row?.recognized),
  };
}
export const INK_OTHER_VERSION = "Die Datei hat inzwischen eine neue Version. Deine Anmerkungen gehören zur vorigen – öffne die Datei neu.";

// Read-only through a share link or publication.
export async function publicFileInk(token: string, fileId: string): Promise<InkState> {
  const file = await publicFile(token, fileId);
  requirePdf(file);
  return await state(file.id, false);
}

export type SaveInkResult = { version: number; conflict: { by: string | null; at: number; version: number } | null };
const inkInput = z.custom<{ base?: JsonValue; doc?: JsonValue; version?: JsonValue; recognized?: JsonValue; fileVersion?: JsonValue }>((value) => z.util.isObject(value) || Array.isArray(value));
export async function saveFileInk(user: Identity, fileId: string, input: Parameters<typeof inkInput.safeParse>[0], now = Date.now()): Promise<SaveInkResult> {
  const body = inkInput.safeParse(input).data ?? {};
  const base = Number(body.base);
  if (!Number.isInteger(base) || base < 0 || (!z.util.isObject(body.doc) && !Array.isArray(body.doc))) throw new HttpError(400, "Ungültige Eingabe.");
  const { file, page } = await writableFile(user, fileId);
  // PDF annotation (#836): off for the instance, no ink changes; off for
  // the workspace, no PDF gets its first annotations – existing ones stay
  // editable.
  if (!(await mayAnnotate(file.id, page.workspace_id))) await requireModuleIn("pdf", page.workspace_id);
  const incoming = parseInk(body.doc);
  if (serializeInk(incoming).length > INK_LIMITS.bytes) throw new HttpError(413, "Zu viele Anmerkungen für eine Datei.");
  return await transaction(async () => {
    // Drawn on a content that a new version replaced meanwhile (#1659): it
    // must not land on the pages of the new one. A client that does not
    // send the file's version is recognised by ink that is gone.
    await lockFor(`file:${file.id}`);
    const current = await stored(file.id);
    const [latest] = await orm.select({ version: filesTable.version }).from(filesTable).where(eq(filesTable.id, file.id)).limit(1);
    if (!latest) throw new HttpError(404, "Datei fehlt.");
    if (body.fileVersion !== undefined ? Number(body.fileVersion) !== latest.version : base > 0 && !current && latest.version > 1) throw new HttpError(409, INK_OTHER_VERSION);
    // Strokes saved back unchanged by a version without shapes keep theirs.
    const doc = preserveStrokeGeometry(current ? parseInk(current.data) : null, incoming);
    const data = serializeInk(doc);
    if (data.length > INK_LIMITS.bytes) throw new HttpError(413, "Zu viele Anmerkungen für eine Datei.");
    const version = (current?.version ?? 0) + 1;
    // Someone else saved after this person opened the ink: theirs is kept as
    // a version, this one wins.
    const conflict =
      current && current.version !== base ? { by: await userName(current.updated_by), at: current.updated_at, version: current.version } : null;
    // Text not sent along stays until the device recognises the new state.
    const recognized = mergeRecognized(current?.recognized, body.recognized, doc);
    await orm
      .insert(fileInkTable)
      .values({
        file_id: file.id,
        data,
        text: inkText(doc).slice(0, 100000),
        recognized,
        version,
        updated_by: user.id,
        updated_at: now,
      })
      .onConflictDoUpdate({
        target: fileInkTable.file_id,
        set: {
          data: sql`excluded.data`,
          text: sql`excluded.text`,
          recognized: sql`excluded.recognized`,
          version: sql`excluded.version`,
          updated_by: sql`excluded.updated_by`,
          updated_at: sql`excluded.updated_at`,
        },
      });
    const versions = fileInkVersionsTable;
    await orm.insert(versions).values({ file_id: file.id, version, data, created_by: user.id, created_at: now });
    // Versions from the INK_VERSIONS_KEPT-th newest one down (none while there are fewer).
    const oldest = orm.select({ version: versions.version }).from(versions).where(eq(versions.file_id, file.id)).orderBy(desc(versions.version)).limit(1).offset(INK_VERSIONS_KEPT);
    await orm.delete(versions).where(and(eq(versions.file_id, file.id), sql`${versions.version} <= (${oldest})`));
    await audit(user.id, "file.ink", page.id, `${file.name} (${inkItemCount(doc)})`);
    return { version, conflict };
  });
}

// Text the device recognised on pages of the state `version`; dropped when
// the ink changed since (a newer recognition follows).
export async function saveFileRecognized(user: Identity, fileId: string, input: Parameters<typeof inkInput.safeParse>[0]) {
  const body = inkInput.safeParse(input).data ?? {};
  const version = Number(body.version);
  if (!Number.isInteger(version) || version < 1) throw new HttpError(400, "Ungültige Eingabe.");
  const { file } = await writableFile(user, fileId);
  return await transaction(async () => {
    const current = await stored(file.id);
    if (!current || current.version !== version) return { saved: false };
    await orm
      .update(fileInkTable)
      .set({ recognized: mergeRecognized(current.recognized, body.recognized, parseInk(current.data)) })
      .where(and(eq(fileInkTable.file_id, file.id), eq(fileInkTable.version, version)));
    return { saved: true };
  });
}

export async function fileInkVersions(user: Identity, fileId: string) {
  const { page } = await readableFile(user, fileId);
  if (await isEncryptedPage(page)) return [];
  const v = fileInkVersionsTable;
  return (await orm
    .select({ version: v.version, data: v.data, created_by: v.created_by, created_at: v.created_at, name: usersTable.name })
    .from(v)
    .leftJoin(usersTable, eq(usersTable.id, v.created_by))
    .where(eq(v.file_id, fileId))
    .orderBy(desc(v.version))).map((v) => ({ version: v.version, by: v.name, at: v.created_at, items: inkItemCount(parseInk(v.data)) }));
}
export async function fileInkVersion(user: Identity, fileId: string, version: number) {
  const { page } = await readableFile(user, fileId);
  const row = (await isEncryptedPage(page))
    ? null
    : (await orm
        .select({ data: fileInkVersionsTable.data })
        .from(fileInkVersionsTable)
        .where(and(eq(fileInkVersionsTable.file_id, fileId), eq(fileInkVersionsTable.version, version)))
        .limit(1))[0];
  if (!row) throw new HttpError(404, "Version nicht gefunden.");
  return { version, doc: parseInk(row.data) };
}

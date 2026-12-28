// Ink that belongs to a page (modules/notebooks/ink/README.md): the sheets of a notebook
// (surface = sheet id) and the drawing blocks of a document (surface = the
// block's id). Same rules as the ink on PDFs (modules/pdf/ink-store.ts): readers of
// the page see it, editors change it, never in encrypted spaces or on
// locked pages; every save is a version.
//
// Saves are merged: a save based on an older version than the stored one
// is merged three-way with what was saved in between (modules/notebooks/ink/merge.ts), so
// two people drawing on the same sheet or block at once both keep their
// strokes; the answer carries the merged ink and who saved in between.
//
// The ink of a drawing block lives here, not in the document's Yjs state:
// a document stays small, a stroke is one request, and concurrent strokes
// merge by id instead of one whole attribute replacing the other.
//
// Record documents (#812): a drawing block in a record's document is a
// surface of the database page with the record in `row_id`. It is read and
// written only through that record (`row`: requireRow, so record
// permissions hold), a surface stays with the record that saved it first,
// and the limits are those of a document (MAX_SURFACES per record). A
// record whose document names a surface of another record (a copy made on
// the server, a template) gets that ink as a copy to save under a new id
// (`taken`), if this person may read the other record.
import type { JsonValue } from "@/modules/shared/json-value";
import { and, count, desc, eq, gt, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { audit, lockFor, transaction, nowText } from "@/modules/platform/db";
import { orm, changes } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { fileLinksTable } from "@/modules/files/db-schema/file-links";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { usersTable } from "@/modules/platform/db-schema/users";
import { notebookSheetsTable } from "@/modules/platform/db-schema/notebook-sheets";
import { pageInkTable } from "@/modules/platform/db-schema/page-ink";
import { pageInkVersionsTable } from "@/modules/platform/db-schema/page-ink-versions";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { requireRow } from "@/modules/record-access/require-row";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { emptyInk, INK_LIMITS, inkItemCount, inkText, mapInkFiles, parseInk, serializeInk, type InkDoc, type InkItem } from "@/modules/shared/ink/model";
import { keepShapes, mergeInk } from "./ink/merge";
import { withoutRec } from "./ink/audio-sync";
import { cleanRecognizedText } from "@/modules/shared/ink/recognized";
import { recordPageEdit } from "@/modules/document-model/page-activity";
import { INK_UPDATE, inkBlockIds, stored, surfaceDoc, surfaceOf, versionsOf, writeSurface, type InkRow } from "@/modules/document-model/page-ink-surfaces";
import type { Identity, Page } from "@/modules/shared/types";

// The storage of surfaces and the drawing blocks of record documents live in
// modules/document-model/page-ink-surfaces.ts (the databases module needs them).
export { copyRecordInk, inkBlockIds, moveSurfaces, purgeRecordInk, rekeyInkBlocks, writeSurface } from "@/modules/document-model/page-ink-surfaces";
export const PAGE_INK_VERSIONS_KEPT = 30;
// Drawing blocks one document may hold.
export const MAX_SURFACES = 500;
const SURFACE = /^[\w-]{1,40}$/;
// Pages with surfaces: notebooks (sheets) and documents (drawing blocks).
const KINDS = new Set(["notebook", "document", "journal"]);

export type PageInkState = {
  doc: InkDoc;
  version: number;
  canEdit: boolean;
  updatedAt: number | null;
  updatedBy: string | null;
  recognized: string;
  // The ink came from the block it was copied from (not saved here yet).
  copied?: boolean;
  // The surface belongs to another record of the database: the block
  // takes a new id (with this ink as its copy) before it is drawn on.
  taken?: boolean;
};
// Where a surface lives: the page, and for a record document its record
// ('' for the page's own surfaces).
type InkScope = { page: Page; row: string };
const ROW = /^[0-9a-f-]{36}$/i;
const rowId = z.string().regex(ROW);
const surfaceId = z.string().regex(SURFACE);
export function checkRow(row: Parameters<typeof rowId.safeParse>[0]): string {
  if (row === undefined || row === null || row === "") return "";
  const parsed = rowId.safeParse(row);
  if (!parsed.success) throw new HttpError(400, "Ungültiger Eintrag.");
  return parsed.data;
}

const userName = async (userId: string | null) =>
  userId ? ((await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.name ?? null) : null;
export function checkSurface(surface: Parameters<typeof surfaceId.safeParse>[0]): string {
  const parsed = surfaceId.safeParse(surface);
  if (!parsed.success) throw new HttpError(400, "Ungültige Fläche.");
  return parsed.data;
}
async function inkPage(user: Identity, pageId: string): Promise<Page> {
  const page = await requirePage(user, pageId);
  await requireUnlocked(user, page);
  if (!KINDS.has(page.kind)) throw new HttpError(400, "Diese Seite hat keine Handschrift.");
  return page;
}
// A page's surfaces, or (with `row`) a record document's: the record must
// be readable (writable with `write`) for this person.
async function inkScope(user: Identity, pageId: string, row: string, write = false): Promise<InkScope> {
  if (!row) {
    const page = await inkPage(user, pageId);
    if (write) await requirePage(user, page.id, true);
    return { page, row: "" };
  }
  const { page } = await requireRow(user, pageId, row, write);
  return { page, row };
}
async function mayEditScope(user: Identity, scope: InkScope) {
  if (!scope.row) return await mayEditInk(user, scope.page);
  if (scope.page.locked || (await isEncryptedPage(scope.page)) || user.apiScope === "read") return false;
  try {
    await requireRow(user, scope.page.id, scope.row, true);
    return true;
  } catch {
    return false;
  }
}
export async function mayEditInk(user: Identity, page: Page) {
  if (page.locked || await isEncryptedPage(page) || user.apiScope === "read") return false;
  try {
    await requirePage(user, page.id, true);
    return true;
  } catch {
    return false;
  }
}
// Notebook surfaces are its sheets.
async function requireSurface(page: Page, surface: string) {
  if (page.kind !== "notebook") return;
  const [sheet] = await orm
    .select({ one: sql`1` })
    .from(notebookSheetsTable)
    .where(and(eq(notebookSheetsTable.id, surface), eq(notebookSheetsTable.page_id, page.id)))
    .limit(1);
  if (!sheet) throw new HttpError(404, "Blatt nicht gefunden.");
}
// The data of one stored version of a surface.
const versionData = async (pageId: string, surface: string, version: number) =>
  (
    await orm
      .select({ data: pageInkVersionsTable.data })
      .from(pageInkVersionsTable)
      .where(and(versionsOf(pageId, surface), eq(pageInkVersionsTable.version, version)))
      .limit(1)
  )[0];
// A stored surface of another record (or of the page, asked for a record).
const takenBy = (row: InkRow | undefined | null, scope: string) => !!row && (row.row_id || "") !== scope;
// The ink of a surface for someone already allowed to read the page.
export async function pageInkState(page: Page, surface: string, canEdit: boolean) {
  checkSurface(surface);
  return await state(page, surface, canEdit);
}
async function state(page: Page, surface: string, canEdit: boolean): Promise<PageInkState> {
  const row = await stored(page.id, surface);
  return {
    doc: surfaceDoc(parseInk(row?.data), surface),
    version: row?.version ?? 0,
    canEdit,
    updatedAt: row?.updated_at ?? null,
    updatedBy: await userName(row?.updated_by ?? null),
    recognized: row?.recognized ?? "",
  };
}

// `from` ("pageId/surface"): a copied drawing block that has no ink of its
// own yet shows the ink of its source, if this person may read that page.
// `row`: a drawing block of that record's document.
export async function readPageInk(user: Identity, pageId: string, surface: string, from?: string | null, row = ""): Promise<PageInkState> {
  const scope = await inkScope(user, pageId, checkRow(row));
  const { page } = scope;
  checkSurface(surface);
  if (await isEncryptedPage(page)) return { doc: emptyInk(), version: 0, canEdit: false, updatedAt: null, updatedBy: null, recognized: "" };
  const canEdit = await mayEditScope(user, scope);
  const current = await stored(page.id, surface);
  // Another record's surface: never its state, at most a copy of its ink.
  const taken = takenBy(current, scope.row);
  const result: PageInkState = taken
    ? { doc: emptyInk(), version: 0, canEdit, updatedAt: null, updatedBy: null, recognized: "", taken: true }
    : await state(page, surface, canEdit);
  const source = taken ? `${page.id}/${surface}` : from;
  if (result.version || !source || page.kind === "notebook") return result;
  const items = await sourceItems(user, source);
  if (!items) return result;
  const doc = emptyInk();
  if (items.length) doc.pages[surface] = items;
  return { ...result, doc, copied: true };
}
// The ink of a block another one was copied from ("pageId/surface"), if
// this person may read it (a record's surface: through its record).
async function sourceItems(user: Identity, from: string): Promise<InkItem[] | null> {
  const [sourcePage, sourceSurface] = String(from).split("/");
  try {
    checkSurface(sourceSurface);
    if (!ROW.test(sourcePage || "")) return null;
    const row = await stored(sourcePage, sourceSurface);
    if (!row) return null;
    const source = await inkScope(user, sourcePage, row.row_id || "");
    if (await isEncryptedPage(source.page)) return null;
    return parseInk(row.data).pages[sourceSurface] || [];
  } catch {
    return null;
  }
}

// The versions of all surfaces of a page (for following changes of others).
export async function pageInkVersions(user: Identity, pageId: string, row = ""): Promise<Record<string, number>> {
  const { page, row: scope } = await inkScope(user, pageId, checkRow(row));
  if (await isEncryptedPage(page)) return {};
  return Object.fromEntries(
    (
      await orm
        .select({ surface: pageInkTable.surface, version: pageInkTable.version })
        .from(pageInkTable)
        .where(and(eq(pageInkTable.page_id, page.id), eq(pageInkTable.row_id, scope)))
    ).map((r) => [r.surface, r.version]),
  );
}

// Item types a client says it knows (`knows` of a save). A save from a
// version before pictures cannot have meant to delete them: the pictures
// it does not carry are kept where they were in the stored ink.
export const KNOWN_LATER_TYPES = ["image"] as const;
export function keepUnknownItems(ours: InkItem[], stored: InkItem[], knows: readonly string[]): InkItem[] {
  const missing = new Set<InkItem["type"]>(KNOWN_LATER_TYPES.filter((type) => !knows.includes(type)));
  if (!missing.size) return ours;
  const present = new Set(ours.map((i) => i.id));
  if (!stored.some((i) => missing.has(i.type) && !present.has(i.id))) return ours;
  const out = ours.slice();
  const known = new Set(stored.map((i) => i.id));
  stored.forEach((item, index) => {
    if (!missing.has(item.type) || present.has(item.id)) return;
    // Before the item that followed it in the stored ink, if that is still
    // there; otherwise under what the save added (new items stay on top).
    const next = stored.slice(index + 1).find((i) => present.has(i.id));
    let at = next ? out.findIndex((i) => i.id === next.id) : -1;
    if (at < 0) at = out.findIndex((i) => !known.has(i.id));
    out.splice(at < 0 ? out.length : at, 0, item);
    present.add(item.id);
  });
  return out;
}
// Pictures may only show files attached to the page itself, or linked to it
// (#947: a file reused on upload or picked from the media library stays a
// file of its first page, modules/files/file-links.ts).
export async function onlyPageFiles(pageId: string, items: InkItem[]): Promise<InkItem[]> {
  if (!items.some((i) => i.type === "image" && i.file)) return items;
  const own = await orm.select({ id: filesTable.id }).from(filesTable).where(eq(filesTable.page_id, pageId));
  const linked = await orm.select({ id: fileLinksTable.file_id }).from(fileLinksTable).where(eq(fileLinksTable.page_id, pageId));
  const files = new Set([...own, ...linked].map((r) => r.id.toLowerCase()));
  const kept = items.filter((i) => i.type !== "image" || !i.file || files.has(i.file));
  return kept.length === items.length ? items : kept;
}

export type SavePageInkResult = {
  version: number;
  conflict: { by: string | null; at: number; version: number } | null;
  // The merged ink when someone saved in between.
  doc?: InkDoc;
};
type InkInput = { base?: JsonValue; doc?: JsonValue; recognized?: JsonValue; knows?: JsonValue };
const inkInput = z.custom<InkInput>((value) => z.util.isObject(value) || Array.isArray(value));
const knownType = z.string();
export async function savePageInk(user: Identity, pageId: string, surface: string, input: Parameters<typeof inkInput.safeParse>[0], now = Date.now(), row = ""): Promise<SavePageInkResult> {
  const body = inkInput.safeParse(input).data ?? {};
  const base = Number(body.base);
  if (!Number.isInteger(base) || base < 0 || (!z.util.isObject(body.doc) && !Array.isArray(body.doc))) throw new HttpError(400, "Ungültige Eingabe.");
  checkSurface(surface);
  const { page, row: scope } = await inkScope(user, pageId, checkRow(row), true);
  if (await isEncryptedPage(page)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  if (page.locked) throw new HttpError(409, "Seite ist schreibgeschützt");
  return await writePageInk(page, surface, body, { id: user.id, user }, now, scope);
}
// Who saves: a person, or a guest of an edit link (modules/publishing/share-canvas.ts, #280:
// no account, `id` null). `files`: the pictures a guest may place – only
// those already on the notebook (guests cannot upload).
export type InkWriter = { id: string | null; user?: Identity; audit?: string; files?: Set<string> };
// The save itself, once the writer's rights on `page` are checked.
export async function writePageInk(
  page: Page,
  surface: string,
  body: InkInput,
  writer: InkWriter,
  now = Date.now(),
  row = "",
): Promise<SavePageInkResult> {
  const knows = Array.isArray(body.knows) ? body.knows.filter((k): k is string => knownType.safeParse(k).success) : [];
  const base = Number(body.base);
  if (!Number.isInteger(base) || base < 0 || (!z.util.isObject(body.doc) && !Array.isArray(body.doc))) throw new HttpError(400, "Ungültige Eingabe.");
  checkSurface(surface);
  if (page.locked) throw new HttpError(409, "Seite ist schreibgeschützt");
  await requireSurface(page, surface);
  const ours = surfaceDoc(parseInk(body.doc), surface);
  return await transaction(async () => {
    // Drawings of one page are added one at a time (count, then insert).
    await lockFor(`page-ink:${page.id}`);
    const current = await stored(page.id, surface);
    if (takenBy(current, row)) throw new HttpError(409, "Diese Zeichnung gehört zu einem anderen Eintrag.");
    // A document's limit, per record for record documents.
    if (!current && page.kind !== "notebook") {
      const surfaces =
        (await orm.select({ n: count() }).from(pageInkTable).where(and(eq(pageInkTable.page_id, page.id), eq(pageInkTable.row_id, row))))[0]?.n ?? 0;
      if (surfaces >= MAX_SURFACES) throw new HttpError(413, "Zu viele Zeichnungen auf dieser Seite.");
    }
    // Strokes saved back unchanged by a version without shapes keep theirs.
    let doc = current ? keepShapes(surfaceDoc(parseInk(current.data), surface), ours) : ours;
    let merged = false;
    // Saved since `base`: always merged; a conflict to tell about only when
    // someone else saved in between – one's own earlier save (another tab,
    // a save still on its way when the sheet was opened again, #856) is no
    // one "writing at the same time". Guests have no id: any save counts.
    const stale = !!current && current.version !== base;
    let conflict: SavePageInkResult["conflict"] = null;
    if (current && stale) {
      const other = writer.id
        ? ((
            await orm
              .select({ who: pageInkVersionsTable.created_by, stamp: pageInkVersionsTable.created_at, version: pageInkVersionsTable.version })
              .from(pageInkVersionsTable)
              .where(
                and(
                  versionsOf(page.id, surface),
                  gt(pageInkVersionsTable.version, base),
                  or(isNull(pageInkVersionsTable.created_by), ne(pageInkVersionsTable.created_by, writer.id)),
                ),
              )
              .orderBy(desc(pageInkVersionsTable.version))
              .limit(1)
          )[0] ?? (current.updated_by !== writer.id ? { who: current.updated_by, stamp: current.updated_at, version: current.version } : null))
        : { who: current.updated_by, stamp: current.updated_at, version: current.version };
      if (other) conflict = { by: await userName(other.who), at: other.stamp, version: other.version };
    }
    if (current && stale) {
      // Three-way: what was saved at `base` (if still kept), ours, theirs.
      const original =
        base === 0
          ? emptyInk()
          : parseInk((await versionData(page.id, surface, base))?.data);
      const known = base === 0 || !!(await versionData(page.id, surface, base));
      if (known) {
        doc = surfaceDoc(mergeInk(original, doc, parseInk(current.data)), surface);
        merged = true;
      }
    }
    // Pictures an older client did not know stay; pictures of other pages' files go.
    const storedItems = current ? parseInk(current.data).pages[surface] || [] : [];
    const sent = doc.pages[surface] || [];
    let kept = await onlyPageFiles(page.id, keepUnknownItems(sent, storedItems, knows));
    // A guest's pictures: only files the notebook already shows.
    if (writer.files) {
      const allowed = writer.files;
      const filtered = kept.filter((i) => i.type !== "image" || !i.file || allowed.has(i.file.toLowerCase()));
      if (filtered.length !== kept.length) kept = filtered;
    }
    if (kept !== sent) {
      doc = surfaceDoc({ ...emptyInk(), pages: { [surface]: kept } }, surface);
      merged = true;
    }
    const data = serializeInk(doc);
    if (data.length > INK_LIMITS.bytes) throw new HttpError(413, "Zu viel Handschrift auf einer Fläche.");
    const version = (current?.version ?? 0) + 1;
    // Recognised text sent with the ink belongs to this state; otherwise
    // the earlier text stays until the device recognises the new one.
    const recognized = body.recognized !== undefined ? cleanRecognizedText(body.recognized) : (current?.recognized ?? "");
    await orm
      .insert(pageInkTable)
      .values({
        page_id: page.id,
        surface,
        data,
        text: inkText(doc).slice(0, 100000),
        recognized: doc.pages[surface]?.length ? recognized : "",
        version,
        updated_by: writer.id,
        updated_at: now,
        row_id: row,
      })
      .onConflictDoUpdate({ target: [pageInkTable.page_id, pageInkTable.surface], set: INK_UPDATE });
    await orm.insert(pageInkVersionsTable).values({ page_id: page.id, surface, version, data, created_by: writer.id, created_at: now });
    // The newest PAGE_INK_VERSIONS_KEPT versions stay.
    const oldest = orm
      .select({ version: pageInkVersionsTable.version })
      .from(pageInkVersionsTable)
      .where(versionsOf(page.id, surface))
      .orderBy(desc(pageInkVersionsTable.version))
      .limit(1)
      .offset(PAGE_INK_VERSIONS_KEPT);
    await orm.delete(pageInkVersionsTable).where(and(versionsOf(page.id, surface), lte(pageInkVersionsTable.version, oldest)));
    await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, page.id));
    await audit(writer.audit ?? writer.id ?? "guest", writer.user ? "page.ink" : "share.ink", page.id, `${surface} (${inkItemCount(doc)})`);
    if (writer.user) await recordPageEdit(writer.user, page.id);
    return { version, conflict, ...(merged && { doc }) };
  });
}

// Text the device recognised for the state `version` of a surface; dropped
// when the ink has changed since (a newer recognition follows).
const recognitionInput = z.custom<{ version?: JsonValue; recognized?: JsonValue }>((value) => z.util.isObject(value) || Array.isArray(value));
export async function savePageRecognized(user: Identity, pageId: string, surface: string, input: Parameters<typeof recognitionInput.safeParse>[0], row = "") {
  const body = recognitionInput.safeParse(input).data ?? {};
  const version = Number(body.version);
  if (!Number.isInteger(version) || version < 1) throw new HttpError(400, "Ungültige Eingabe.");
  checkSurface(surface);
  const { page, row: scope } = await inkScope(user, pageId, checkRow(row), true);
  if (await isEncryptedPage(page)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  if (page.locked) throw new HttpError(409, "Seite ist schreibgeschützt");
  const text = cleanRecognizedText(body.recognized);
  const changed = await changes(
    orm
      .update(pageInkTable)
      .set({ recognized: text })
      .where(and(surfaceOf(page.id, surface), eq(pageInkTable.version, version), eq(pageInkTable.row_id, scope))),
  );
  return { saved: changed > 0 };
}

export async function pageInkHistory(user: Identity, pageId: string, surface: string, row = "") {
  const { page, row: scope } = await inkScope(user, pageId, checkRow(row));
  checkSurface(surface);
  if ((await isEncryptedPage(page)) || takenBy(await stored(page.id, surface), scope)) return [];
  return (
    await orm
      .select({ version: pageInkVersionsTable.version, data: pageInkVersionsTable.data, created_at: pageInkVersionsTable.created_at, name: usersTable.name })
      .from(pageInkVersionsTable)
      .leftJoin(usersTable, eq(usersTable.id, pageInkVersionsTable.created_by))
      .where(versionsOf(page.id, surface))
      .orderBy(desc(pageInkVersionsTable.version))
  ).map((v) => ({ version: v.version, by: v.name, at: v.created_at, items: inkItemCount(parseInk(v.data)) }));
}
export async function pageInkVersion(user: Identity, pageId: string, surface: string, version: number, rowId = "") {
  const { page, row: scope } = await inkScope(user, pageId, checkRow(rowId));
  checkSurface(surface);
  const row = (await isEncryptedPage(page)) || takenBy(await stored(page.id, surface), scope)
    ? null
    : await versionData(page.id, surface, version);
  if (!row) throw new HttpError(404, "Version nicht gefunden.");
  return { version, doc: surfaceDoc(parseInk(row.data), surface) };
}

// ---- Server-side helpers (no permission checks: callers have done them) ----

// The current ink of every surface of a page (`row`: of that record's
// document; '' the page's own).
export async function pageInkDocs(pageId: string, row = "") {
  return new Map(
    (
      await orm
        .select({ surface: pageInkTable.surface, data: pageInkTable.data, version: pageInkTable.version, recognized: pageInkTable.recognized })
        .from(pageInkTable)
        .where(and(eq(pageInkTable.page_id, pageId), eq(pageInkTable.row_id, row)))
    ).map(
      (r) => [r.surface, { doc: surfaceDoc(parseInk(r.data), r.surface), version: r.version, recognized: r.recognized }],
    ),
  );
}
// Copies ink to another page (duplicates, imports); `surfaces` maps old to
// new surface ids (default: the same id). No versions are copied.
// `files` maps attachments of the source to their copies: pictures of files
// without a copy are left out (a copy of the same page keeps them all).
// `dropRec`: the copies leave the notebook without its audio recordings, so
// items lose their recording marks (modules/notebooks/ink/audio-sync.ts).
export async function copyPageInk(
  fromPage: string,
  toPage: string,
  surfaces?: Map<string, string>,
  by: string | null = null,
  files?: Map<string, string>,
  { dropRec = false }: { dropRec?: boolean } = {},
) {
  for (const row of await orm
    .select({ surface: pageInkTable.surface, data: pageInkTable.data, text: pageInkTable.text, recognized: pageInkTable.recognized })
    .from(pageInkTable)
    .where(and(eq(pageInkTable.page_id, fromPage), eq(pageInkTable.row_id, "")))) {
    const target = surfaces ? surfaces.get(row.surface) : row.surface;
    if (!target) continue;
    const doc = parseInk(row.data);
    const mapped = fromPage === toPage && !files ? doc : mapInkFiles(doc, (file) => files?.get(file) ?? files?.get(file.toLowerCase()) ?? null);
    const items = dropRec ? withoutRec(mapped.pages[row.surface] || []) : mapped.pages[row.surface] || [];
    const moved = emptyInk();
    if (items.length) moved.pages[target] = items;
    await writeSurface(toPage, target, moved, row.recognized, by);
  }
}
export async function deleteSurface(pageId: string, surface: string) {
  await orm.delete(pageInkTable).where(surfaceOf(pageId, surface));
  await orm.delete(pageInkVersionsTable).where(versionsOf(pageId, surface));
}

// Text of the page's handwriting for search: typed text and what the
// device recognised. Notebooks: their sheets; documents: the drawing
// blocks still in the document.
// `row`: a record's document (its own drawing blocks only).
export async function pageInkSearchText(pageId: string, kind: string, html: string, row = "") {
  const columns = { surface: pageInkTable.surface, text: pageInkTable.text, recognized: pageInkTable.recognized };
  const where = and(eq(pageInkTable.page_id, pageId), eq(pageInkTable.row_id, row));
  const rows =
    kind === "notebook"
      ? await orm
          .select(columns)
          .from(pageInkTable)
          .innerJoin(notebookSheetsTable, and(eq(notebookSheetsTable.id, pageInkTable.surface), eq(notebookSheetsTable.page_id, pageInkTable.page_id)))
          .where(where)
          .orderBy(notebookSheetsTable.position)
      : await orm.select(columns).from(pageInkTable).where(where);
  const blocks = kind === "notebook" ? null : new Set(inkBlockIds(html));
  return rows
    .filter((r) => !blocks || blocks.has(r.surface))
    .flatMap((r) => [r.text, r.recognized])
    .filter(Boolean)
    .join("\n");
}


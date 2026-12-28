// Ink that belongs to a page (lib/ink/README.md): the sheets of a notebook
// (surface = sheet id) and the drawing blocks of a document (surface = the
// block's id). Same rules as the ink on PDFs (lib/ink-store.ts): readers of
// the page see it, editors change it, never in encrypted spaces or on
// locked pages; every save is a version.
//
// Saves are merged: a save based on an older version than the stored one
// is merged three-way with what was saved in between (lib/ink/merge.ts), so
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
import { all, audit, lockFor, one, run, transaction, nowText } from "./db";
import { HttpError } from "./auth";
import { requirePage } from "./permissions";
import { requireUnlocked } from "./journal-extras";
import { requireRow } from "./row-documents";
import { isEncryptedPage } from "./e2ee-server";
import { emptyInk, INK_LIMITS, inkItemCount, inkText, mapInkFiles, parseInk, serializeInk, type InkDoc, type InkItem } from "./ink/model";
import { keepShapes, mergeInk } from "./ink/merge";
import { withoutRec } from "./ink/audio-sync";
import { cleanRecognizedText } from "./ink/recognized";
import { recordPageEdit } from "./page-activity";
import type { Identity, Page } from "./types";

export const PAGE_INK_VERSIONS_KEPT = 30;
// Drawing blocks one document may hold.
export const MAX_SURFACES = 500;
const SURFACE = /^[\w-]{1,40}$/;
// Pages with surfaces: notebooks (sheets) and documents (drawing blocks).
const KINDS = new Set(["notebook", "document", "journal"]);

type InkRow = { data: string; version: number; updated_by: string | null; updated_at: number; recognized: string; row_id: string };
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
export function checkRow(row: unknown): string {
  if (row === undefined || row === null || row === "") return "";
  if (typeof row !== "string" || !ROW.test(row)) throw new HttpError(400, "Ungültiger Eintrag.");
  return row;
}

const userName = async (userId: string | null) => (userId ? ((await one<{ name: string }>("SELECT name FROM users WHERE id=?", userId))?.name ?? null) : null);
export function checkSurface(surface: unknown): string {
  if (typeof surface !== "string" || !SURFACE.test(surface)) throw new HttpError(400, "Ungültige Fläche.");
  return surface;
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
  if (page.kind === "notebook" && !(await one("SELECT 1 FROM notebook_sheets WHERE id=? AND page_id=?", surface, page.id)))
    throw new HttpError(404, "Blatt nicht gefunden.");
}
const stored = async (pageId: string, surface: string) =>
  await one<InkRow>("SELECT data,version,updated_by,updated_at,recognized,row_id FROM page_ink WHERE page_id=? AND surface=?", pageId, surface);
// A stored surface of another record (or of the page, asked for a record).
const takenBy = (row: InkRow | undefined | null, scope: string) => !!row && (row.row_id || "") !== scope;
// Only the surface's own page key is kept.
function surfaceDoc(doc: InkDoc, surface: string): InkDoc {
  const out = emptyInk();
  if (doc.pages[surface]?.length) out.pages[surface] = doc.pages[surface];
  return out;
}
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
    (await all<{ surface: string; version: number }>("SELECT surface,version FROM page_ink WHERE page_id=? AND row_id=?", page.id, scope)).map((r) => [r.surface, r.version]),
  );
}

// Item types a client says it knows (`knows` of a save). A save from a
// version before pictures cannot have meant to delete them: the pictures
// it does not carry are kept where they were in the stored ink.
export const KNOWN_LATER_TYPES = ["image"] as const;
export function keepUnknownItems(ours: InkItem[], stored: InkItem[], knows: readonly string[]): InkItem[] {
  const missing = new Set(KNOWN_LATER_TYPES.filter((type) => !knows.includes(type)));
  if (!missing.size) return ours;
  const present = new Set(ours.map((i) => i.id));
  if (!stored.some((i) => missing.has(i.type as (typeof KNOWN_LATER_TYPES)[number]) && !present.has(i.id))) return ours;
  const out = ours.slice();
  const known = new Set(stored.map((i) => i.id));
  stored.forEach((item, index) => {
    if (!missing.has(item.type as (typeof KNOWN_LATER_TYPES)[number]) || present.has(item.id)) return;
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
// The files pictures on a page may show: its own and those used here from
// another page (file_links, lib/file-links.ts) – a picture uploaded again is
// not stored twice but linked, and must not vanish from the sheet.
export const pagePictureFiles = async (pageId: string) =>
  await all<{ id: string; deleted_at: string | null }>("SELECT id,deleted_at FROM files WHERE page_id=? OR id IN (SELECT file_id FROM file_links WHERE page_id=?)", pageId, pageId);
export async function onlyPageFiles(pageId: string, items: InkItem[]): Promise<InkItem[]> {
  if (!items.some((i) => i.type === "image" && i.file)) return items;
  const files = new Set((await pagePictureFiles(pageId)).map((r) => r.id.toLowerCase()));
  const kept = items.filter((i) => i.type !== "image" || !i.file || files.has(i.file));
  return kept.length === items.length ? items : kept;
}

export type SavePageInkResult = {
  version: number;
  conflict: { by: string | null; at: number; version: number } | null;
  // The merged ink when someone saved in between.
  doc?: InkDoc;
};
export async function savePageInk(user: Identity, pageId: string, surface: string, input: unknown, now = Date.now(), row = ""): Promise<SavePageInkResult> {
  const body = (input && typeof input === "object" ? input : {}) as { base?: unknown; doc?: unknown; recognized?: unknown; knows?: unknown };
  const base = Number(body.base);
  if (!Number.isInteger(base) || base < 0 || !body.doc || typeof body.doc !== "object") throw new HttpError(400, "Ungültige Eingabe.");
  checkSurface(surface);
  const { page, row: scope } = await inkScope(user, pageId, checkRow(row), true);
  if (await isEncryptedPage(page)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  if (page.locked) throw new HttpError(409, "Seite ist schreibgeschützt");
  return await writePageInk(page, surface, body, { id: user.id, user }, now, scope);
}
// Who saves: a person, or a guest of an edit link (lib/share-canvas.ts, #280:
// no account, `id` null). `files`: the pictures a guest may place – only
// those already on the notebook (guests cannot upload).
export type InkWriter = { id: string | null; user?: Identity; audit?: string; files?: Set<string> };
// The save itself, once the writer's rights on `page` are checked.
export async function writePageInk(
  page: Page,
  surface: string,
  body: { base?: unknown; doc?: unknown; recognized?: unknown; knows?: unknown },
  writer: InkWriter,
  now = Date.now(),
  row = "",
): Promise<SavePageInkResult> {
  const knows = Array.isArray(body.knows) ? body.knows.filter((k): k is string => typeof k === "string") : [];
  const base = Number(body.base);
  if (!Number.isInteger(base) || base < 0 || !body.doc || typeof body.doc !== "object") throw new HttpError(400, "Ungültige Eingabe.");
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
      const count = (await one<{ n: number }>("SELECT COUNT(*) n FROM page_ink WHERE page_id=? AND row_id=?", page.id, row))?.n ?? 0;
      if (count >= MAX_SURFACES) throw new HttpError(413, "Zu viele Zeichnungen auf dieser Seite.");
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
        ? ((await one<{ who: string | null; stamp: number; version: number }>(
            "SELECT created_by who,created_at stamp,version FROM page_ink_versions WHERE page_id=? AND surface=? AND version>? AND (created_by IS NULL OR created_by<>?) ORDER BY version DESC LIMIT 1",
            page.id,
            surface,
            base,
            writer.id,
          )) ?? (current.updated_by !== writer.id ? { who: current.updated_by, stamp: current.updated_at, version: current.version } : null))
        : { who: current.updated_by, stamp: current.updated_at, version: current.version };
      if (other) conflict = { by: await userName(other.who), at: other.stamp, version: other.version };
    }
    if (current && stale) {
      // Three-way: what was saved at `base` (if still kept), ours, theirs.
      const original =
        base === 0
          ? emptyInk()
          : parseInk((await one<{ data: string }>("SELECT data FROM page_ink_versions WHERE page_id=? AND surface=? AND version=?", page.id, surface, base))?.data);
      const known = base === 0 || !!(await one("SELECT 1 FROM page_ink_versions WHERE page_id=? AND surface=? AND version=?", page.id, surface, base));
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
    await run(
      `INSERT INTO page_ink(page_id,surface,data,text,recognized,version,updated_by,updated_at,row_id) VALUES(?,?,?,?,?,?,?,?,?)
       ON CONFLICT(page_id,surface) DO UPDATE SET data=excluded.data,text=excluded.text,recognized=excluded.recognized,version=excluded.version,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
      page.id,
      surface,
      data,
      inkText(doc).slice(0, 100000),
      doc.pages[surface]?.length ? recognized : "",
      version,
      writer.id,
      now,
      row,
    );
    await run("INSERT INTO page_ink_versions(page_id,surface,version,data,created_by,created_at) VALUES(?,?,?,?,?,?)", page.id, surface, version, data, writer.id, now);
    await run(
      "DELETE FROM page_ink_versions WHERE page_id=? AND surface=? AND version<=(SELECT version FROM page_ink_versions WHERE page_id=? AND surface=? ORDER BY version DESC LIMIT 1 OFFSET ?)",
      page.id,
      surface,
      page.id,
      surface,
      PAGE_INK_VERSIONS_KEPT,
    );
    await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), page.id);
    await audit(writer.audit ?? writer.id ?? "guest", writer.user ? "page.ink" : "share.ink", page.id, `${surface} (${inkItemCount(doc)})`);
    if (writer.user) await recordPageEdit(writer.user, page.id);
    return { version, conflict, ...(merged ? { doc } : {}) };
  });
}

// Text the device recognised for the state `version` of a surface; dropped
// when the ink has changed since (a newer recognition follows).
export async function savePageRecognized(user: Identity, pageId: string, surface: string, input: unknown, row = "") {
  const body = (input && typeof input === "object" ? input : {}) as { version?: unknown; recognized?: unknown };
  const version = Number(body.version);
  if (!Number.isInteger(version) || version < 1) throw new HttpError(400, "Ungültige Eingabe.");
  checkSurface(surface);
  const { page, row: scope } = await inkScope(user, pageId, checkRow(row), true);
  if (await isEncryptedPage(page)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  if (page.locked) throw new HttpError(409, "Seite ist schreibgeschützt");
  const text = cleanRecognizedText(body.recognized);
  const changed = await run("UPDATE page_ink SET recognized=? WHERE page_id=? AND surface=? AND version=? AND row_id=?", text, page.id, surface, version, scope);
  return { saved: Number(changed.changes) > 0 };
}

export async function pageInkHistory(user: Identity, pageId: string, surface: string, row = "") {
  const { page, row: scope } = await inkScope(user, pageId, checkRow(row));
  checkSurface(surface);
  if ((await isEncryptedPage(page)) || takenBy(await stored(page.id, surface), scope)) return [];
  return (await all<{ version: number; data: string; created_at: number; name: string | null }>(
    "SELECT v.version,v.data,v.created_at,u.name FROM page_ink_versions v LEFT JOIN users u ON u.id=v.created_by WHERE v.page_id=? AND v.surface=? ORDER BY v.version DESC",
    page.id,
    surface,
  )).map((v) => ({ version: v.version, by: v.name, at: v.created_at, items: inkItemCount(parseInk(v.data)) }));
}
export async function pageInkVersion(user: Identity, pageId: string, surface: string, version: number, rowId = "") {
  const { page, row: scope } = await inkScope(user, pageId, checkRow(rowId));
  checkSurface(surface);
  const row = (await isEncryptedPage(page)) || takenBy(await stored(page.id, surface), scope)
    ? null
    : (await one<{ data: string }>("SELECT data FROM page_ink_versions WHERE page_id=? AND surface=? AND version=?", page.id, surface, version));
  if (!row) throw new HttpError(404, "Version nicht gefunden.");
  return { version, doc: surfaceDoc(parseInk(row.data), surface) };
}

// ---- Server-side helpers (no permission checks: callers have done them) ----

// The current ink of every surface of a page (`row`: of that record's
// document; '' the page's own).
export async function pageInkDocs(pageId: string, row = "") {
  return new Map(
    (await all<{ surface: string; data: string; version: number; recognized: string }>("SELECT surface,data,version,recognized FROM page_ink WHERE page_id=? AND row_id=?", pageId, row)).map(
      (r) => [r.surface, { doc: surfaceDoc(parseInk(r.data), r.surface), version: r.version, recognized: r.recognized }],
    ),
  );
}
// Copies ink to another page (duplicates, imports); `surfaces` maps old to
// new surface ids (default: the same id). No versions are copied.
// `files` maps attachments of the source to their copies: pictures of files
// without a copy are left out (a copy of the same page keeps them all).
// `dropRec`: the copies leave the notebook without its audio recordings, so
// items lose their recording marks (lib/ink/audio-sync.ts).
export async function copyPageInk(
  fromPage: string,
  toPage: string,
  surfaces?: Map<string, string>,
  by: string | null = null,
  files?: Map<string, string>,
  { dropRec = false }: { dropRec?: boolean } = {},
) {
  for (const row of await all<{ surface: string; data: string; text: string; recognized: string }>(
    "SELECT surface,data,text,recognized FROM page_ink WHERE page_id=? AND row_id=''",
    fromPage,
  )) {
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
// Stores ink for a surface as a new version (imports, copies, templates).
export async function writeSurface(pageId: string, surface: string, doc: InkDoc, recognized = "", by: string | null = null, now = Date.now(), row = "") {
  const clean = surfaceDoc(doc, surface);
  const data = serializeInk(clean);
  if (data.length > INK_LIMITS.bytes) throw new HttpError(413, "Zu viel Handschrift auf einer Fläche.");
  const version = ((await stored(pageId, surface))?.version ?? 0) + 1;
  await run(
    `INSERT INTO page_ink(page_id,surface,data,text,recognized,version,updated_by,updated_at,row_id) VALUES(?,?,?,?,?,?,?,?,?)
     ON CONFLICT(page_id,surface) DO UPDATE SET data=excluded.data,text=excluded.text,recognized=excluded.recognized,version=excluded.version,updated_by=excluded.updated_by,updated_at=excluded.updated_at,row_id=excluded.row_id`,
    pageId,
    surface,
    data,
    inkText(clean).slice(0, 100000),
    cleanRecognizedText(recognized),
    version,
    by,
    now,
    row,
  );
  await run("INSERT INTO page_ink_versions(page_id,surface,version,data,created_by,created_at) VALUES(?,?,?,?,?,?)", pageId, surface, version, data, by, now);
}
export async function deleteSurface(pageId: string, surface: string) {
  await run("DELETE FROM page_ink WHERE page_id=? AND surface=?", pageId, surface);
  await run("DELETE FROM page_ink_versions WHERE page_id=? AND surface=?", pageId, surface);
}

// Drawing blocks a document's HTML names (data-ink-block="…").
export function inkBlockIds(html: string) {
  return [...new Set([...html.matchAll(/data-ink-block="([\w-]{1,40})"/g)].map((m) => m[1]))];
}
// Text of the page's handwriting for search: typed text and what the
// device recognised. Notebooks: their sheets; documents: the drawing
// blocks still in the document.
// `row`: a record's document (its own drawing blocks only).
export async function pageInkSearchText(pageId: string, kind: string, html: string, row = "") {
  const rows = await all<{ surface: string; text: string; recognized: string }>(
    kind === "notebook"
      ? "SELECT i.surface,i.text,i.recognized FROM page_ink i JOIN notebook_sheets s ON s.id=i.surface AND s.page_id=i.page_id WHERE i.page_id=? AND i.row_id=? ORDER BY s.position"
      : "SELECT surface,text,recognized FROM page_ink WHERE page_id=? AND row_id=?",
    pageId,
    row,
  );
  const blocks = kind === "notebook" ? null : new Set(inkBlockIds(html));
  return rows
    .filter((r) => !blocks || blocks.has(r.surface))
    .flatMap((r) => [r.text, r.recognized])
    .filter(Boolean)
    .join("\n");
}

// ---- Record documents (#812) ----

// New ids for the drawing blocks of a document's HTML (a record duplicated
// in the same database): old id → new id, and the HTML with the new ids.
export function rekeyInkBlocks(html: string, newId: () => string) {
  const ids = new Map<string, string>();
  for (const old of inkBlockIds(html)) ids.set(old, newId());
  if (!ids.size) return { html, ids };
  return { html: html.replace(/data-ink-block="([\w-]{1,40})"/g, (match, old: string) => `data-ink-block="${ids.get(old) ?? old}"`), ids };
}
// Copies the drawing blocks of a record's document to another record
// (`surfaces`: old id → new id; null keeps the ids, for another page).
// Only the record's own surfaces, without versions.
// `files`: attachments of the source → their copies (pictures of files
// without a copy are left out), as in copyPageInk.
export async function copyRecordInk(
  from: { page: string; row: string },
  to: { page: string; row: string },
  surfaces: Map<string, string> | null,
  by: string | null = null,
  files?: Map<string, string>,
) {
  for (const row of await all<{ surface: string; data: string; recognized: string }>(
    "SELECT surface,data,recognized FROM page_ink WHERE page_id=? AND row_id=?",
    from.page,
    from.row,
  )) {
    const target = surfaces ? surfaces.get(row.surface) : row.surface;
    if (!target || (await stored(to.page, target))) continue;
    const doc = parseInk(row.data);
    const items = (files ? mapInkFiles(doc, (file) => files.get(file) ?? files.get(file.toLowerCase()) ?? null) : doc).pages[row.surface] || [];
    const moved = emptyInk();
    if (items.length) moved.pages[target] = items;
    await writeSurface(to.page, target, moved, row.recognized, by, Date.now(), to.row);
  }
}
// A page becomes a record of a database (lib/page-to-record.ts) or a record
// a page (lib/record-to-page.ts): its drawing blocks keep ids, ink and
// versions.
export async function moveSurfaces(from: { page: string; row: string }, to: { page: string; row: string }) {
  for (const { surface } of await all<{ surface: string }>("SELECT surface FROM page_ink WHERE page_id=? AND row_id=?", from.page, from.row)) {
    if (from.page !== to.page && (await stored(to.page, surface))) continue;
    await run("UPDATE page_ink_versions SET page_id=? WHERE page_id=? AND surface=?", to.page, from.page, surface);
    await run("UPDATE page_ink SET page_id=?,row_id=? WHERE page_id=? AND surface=?", to.page, to.row, from.page, surface);
  }
}
// The ink of records gone for good: neither a record nor in the trash.
export async function purgeRecordInk() {
  const orphan = "i.row_id<>'' AND NOT EXISTS(SELECT 1 FROM rows r WHERE r.id=i.row_id) AND NOT EXISTS(SELECT 1 FROM row_trash t WHERE t.id=i.row_id)";
  await run(`DELETE FROM page_ink_versions WHERE EXISTS(SELECT 1 FROM page_ink i WHERE i.page_id=page_ink_versions.page_id AND i.surface=page_ink_versions.surface AND ${orphan})`);
  return Number((await run(`DELETE FROM page_ink WHERE EXISTS(SELECT 1 FROM page_ink i WHERE i.page_id=page_ink.page_id AND i.surface=page_ink.surface AND ${orphan})`)).changes);
}

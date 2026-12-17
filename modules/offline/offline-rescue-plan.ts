// "Export the offline copy" (#795): what a device's offline copy holds,
// as the entries of a ZIP a person can open without the server – the
// rescue when the server is lost. Pure (no DOM, no storage): the browser
// side (modules/offline/ui/offline-rescue.ts) reads the cached answers,
// the waiting changes and the documents kept on the device and hands them
// here; the ZIP is written by modules/offline/offline-rescue-zip.ts.
//
// What goes in, and only from the workspace whose copy it is:
// - documents and journals as HTML, databases as CSV (the properties and
//   records the cached answer shows) with the documents of their records
//   that are cached; links to files and pages inside them point into the
//   ZIP;
// - the files those exported contents refer to, when cached;
// - this person's waiting work: queued changes, failed ones and
//   conflicts, files added offline, and the document, board and
//   handwriting data kept on the device, raw (`pending/`).
// Never: encrypted spaces, pages behind a PIN or a protection, other
// kinds of pages (boards, notebooks, dashboards, workflows …: listed in
// the README), share links and tokens.
import Papa from "papaparse";
import { z } from "zod";
import { cellLabel } from "@/modules/database-model/cell-label";
import { CSV_FORMULA, cellText } from "@/modules/shared/cell-text";
import { exportName } from "@/modules/shared/export-name";
import type { Field, Row } from "@/modules/shared/types";
import { fileRefs } from "./offline-plan";

export type RescueT = (de: string, en: string) => string;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = z.string().regex(UUID).transform((value) => value.toLowerCase());
const text = z.string().catch("");
const jsonValue = z.custom<z.JSONType>(() => true);

// ---------------------------------------------------------------------------
// Whose copy it is

export type RescueOwner = {
  // The device's offline marker (null: offline use is off).
  markerUser: string | null;
  markerWorkspace: string | null;
  // The person signed in and the workspace open now.
  userId: string;
  workspaceId: string;
  // The cached bootstrap answer of that workspace (no fallback to the
  // unqualified one: it may belong to another workspace).
  bootUser: string | null;
  bootWorkspace: string | null;
};
export type RescueRefusal = "no-copy" | "other-person" | "other-workspace" | "no-workspace-copy";
// Exported only when the marker, the person signed in, the cached
// bootstrap's person and the workspace all agree.
export function rescueRefusal(owner: RescueOwner): RescueRefusal | null {
  if (!owner.markerUser) return "no-copy";
  if (owner.markerUser !== owner.userId) return "other-person";
  if (!owner.markerWorkspace || owner.markerWorkspace !== owner.workspaceId) return "other-workspace";
  if (!owner.bootUser || !owner.bootWorkspace) return "no-workspace-copy";
  if (owner.bootUser !== owner.userId) return "other-person";
  if (owner.bootWorkspace !== owner.workspaceId) return "other-workspace";
  return null;
}

// ---------------------------------------------------------------------------
// The stores the editor and the whiteboard keep on the device
// (modules/documents/ui/unsent-rescue.ts documentStoreName,
// modules/offline/ui/offline-uploads.ts boardStore):
// flowplan:<user>:<page>:<row id | "page" | "whiteboard">:<generation>.

export type KeptStore = {
  name: string;
  pageId: string;
  rowId: string | null;
  slot: "page" | "row" | "whiteboard";
  generation: string;
};
export function parseStoreName(name: string, userId: string): KeptStore | null {
  const prefix = `flowplan:${userId}:`;
  if (!name.startsWith(prefix)) return null;
  const parts = name.slice(prefix.length).split(":");
  if (parts.length !== 3) return null;
  const [page, slot, generation] = parts;
  const pageId = id.safeParse(page).data;
  if (!pageId || !generation || !/^[\w.-]{1,128}$/.test(generation)) return null;
  if (slot === "page" || slot === "whiteboard") return { name, pageId, rowId: null, slot, generation };
  const rowId = id.safeParse(slot).data;
  return rowId ? { name, pageId, rowId, slot: "row", generation } : null;
}

// ---------------------------------------------------------------------------
// Input

export type RescueStoreData = { store: KeptStore; bytes: Uint8Array; unsent: boolean };
export type RescueUpload = { fileId: string; name: string; size: number };
export type RescueInput = {
  userId: string;
  workspaceId: string;
  // Parsed JSON of the cached answers.
  bootstrap: z.JSONType;
  // /api/pages/<id> by page id (lower case).
  pages: ReadonlyMap<string, z.JSONType>;
  // /api/pages/<page>/rows/<row> by "<page>/<row>" (lower case).
  rows: ReadonlyMap<string, z.JSONType>;
  // Files cached in the copy (ids, lower case).
  cachedFiles: ReadonlySet<string>;
  // A flashcard deck is cached (not exported, said so).
  study: boolean;
  // The person's waiting work on this device (modules/offline/offline-queue.ts queueKeys).
  queue: z.JSONType;
  failed: z.JSONType;
  conflicts: z.JSONType;
  uploads: readonly RescueUpload[];
  stores: readonly RescueStoreData[];
  // Handwriting of notebooks made offline, by page id.
  ink: ReadonlyMap<string, string>;
  // The device could not list its stores (indexedDB.databases()).
  storesUnknown: boolean;
  // Stores the device listed but could not read.
  unreadableStores: readonly KeptStore[];
  // The language of the HTML files (lang attribute).
  lang: string;
  t: RescueT;
};

export type RescueSource =
  | { kind: "text"; text: string }
  | { kind: "bytes"; bytes: Uint8Array }
  // The cached /api/files/<id>.
  | { kind: "file"; fileId: string }
  // A file added offline, waiting in IndexedDB.
  | { kind: "upload"; fileId: string };
export type RescueEntry = {
  path: string;
  source: RescueSource;
  // Bytes (0 for a cached file until the browser side looked).
  size: number;
  // Text compresses; pictures, PDFs and Yjs updates barely.
  compress: boolean;
};
export type RescueTitled = { id: string; title: string };
export type RescueReport = {
  workspace: string;
  documents: number;
  databases: number;
  records: number;
  files: number;
  pending: number;
  encrypted: RescueTitled[];
  locked: RescueTitled[];
  notCached: RescueTitled[];
  otherKinds: (RescueTitled & { kind: string })[];
  partial: RescueTitled[];
  // Files the exported content refers to that are not in the copy.
  filesNotCached: number;
  // Waiting work whose content is no longer on the device.
  missing: string[];
  study: boolean;
  storesUnknown: boolean;
};
export type RescuePlan = { entries: RescueEntry[]; index: string; report: RescueReport };

// ---------------------------------------------------------------------------
// Answers as far as the export reads them

const treePage = z.object({
  id,
  space_id: z.string(),
  parent_id: z.string().nullable().catch(null),
  title: text,
  kind: text,
  workspace_id: z.string().optional(),
  position: z.number().catch(0),
});
type TreePage = z.infer<typeof treePage>;
const cachedBootstrap = z.object({
  workspace: z.object({ name: text }).catch({ name: "" }),
  pages: z.array(z.unknown()).catch([]),
  spaces: z.array(z.object({ id: z.string(), encrypted: z.union([z.number(), z.boolean()]).optional() }).catch({ id: "" })).catch([]),
  members: z.array(z.object({ id: z.string(), name: text }).catch({ id: "", name: "" })).catch([]),
});
const visibleField = z.custom<Field>((value) => z.object({ id: z.string(), name: z.string(), type: z.string() }).safeParse(value).success);
const visibleRow = z.object({ id, cells: z.record(z.string(), jsonValue).catch({}) });
const listedFile = z.object({ url: z.string(), name: text });
const pageAnswer = z.object({
  page: z.object({ kind: z.string().optional(), title: z.string().optional() }).catch({}),
  html: text,
  encrypted: jsonValue.optional(),
  locked: jsonValue.optional(),
  database: z.object({ fields: z.array(z.unknown()).catch([]) }).optional().catch(undefined),
  rows: z.array(z.unknown()).optional().catch(undefined),
  rowsPaged: jsonValue.optional(),
  rowsDelta: jsonValue.optional(),
  files: z.array(listedFile.catch({ url: "", name: "" })).catch([]),
  images: z.array(listedFile.catch({ url: "", name: "" })).catch([]),
  related: z.record(z.string(), z.array(z.unknown()).catch([])).catch({}),
  sprints: z.array(z.object({ id: z.string(), name: text }).catch({ id: "", name: "" })).catch([]),
});
type PageAnswer = z.infer<typeof pageAnswer>;
const rowAnswer = z.object({ html: text });
const cellsRecord = z.record(z.string(), jsonValue);
export const listOf = (value: z.JSONType) => z.array(jsonValue).catch([]).parse(value);
const waitingChange = z.looseObject({
  kind: z.string().optional(),
  pageId: z.string().optional(),
  rowId: z.string().optional(),
  fileId: z.string().optional(),
  workspaceId: z.string().optional(),
  spaceId: z.string().optional(),
  pageKind: z.string().optional(),
  name: z.string().optional(),
  title: z.string().optional(),
  sent: z.boolean().optional().catch(undefined),
});
type Change = z.infer<typeof waitingChange>;
// A failed change or a conflict wraps the change (modules/offline/ui/offline-queue.tsx).
const changeOf = (item: z.JSONType): Change | null => {
  const wrapped = z.object({ change: jsonValue }).safeParse(item);
  return waitingChange.safeParse(wrapped.success ? wrapped.data.change : item).data ?? null;
};

// A notebook made offline, waiting or failed: its handwriting goes in.
const notebookChange = z.object({ kind: z.literal("page"), pageKind: z.literal("notebook"), pageId: z.string() });
export const offlineNotebook = (item: z.JSONType) => {
  const wrapped = z.object({ change: z.unknown() }).safeParse(item);
  return notebookChange.safeParse(wrapped.success ? wrapped.data.change : item).data ?? null;
};

// ---------------------------------------------------------------------------
// Paths

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
// A title as part of a path: no / \ : * ? " < > |, no leading dots, at most
// 80 characters (modules/shared/export-name.ts), with the full id after it
// so equal titles never share a path.
export function rescueSegment(title: string, entityId: string, untitled: string) {
  return `${exportName(title.trim() || untitled)}--${entityId}`;
}
const fileSegment = (fileId: string, name: string) => {
  const clean = name.trim() ? exportName(name) : "";
  return clean && clean !== "Seite" ? `${fileId}-${clean}` : fileId;
};
// From one path in the ZIP to another, for links inside exported HTML.
function relative(from: string, to: string) {
  const depth = from.split("/").length - 1;
  return "../".repeat(depth) + to.split("/").map(encodeURIComponent).join("/");
}
const PAGE_LINK = /^(?:https?:\/\/[^/"]*)?\/?#page=([0-9a-f-]{36})(?:&[^"]*)?$/i;
const FILE_LINK = /^(?:https?:\/\/[^/"]*)?\/api\/files\/([0-9a-f-]{36})(?:[?#][^"]*)?$/i;
// Links to files and pages in attribute values point into the ZIP where
// the target is exported; others stay as they are.
export function rewriteLinks(html: string, from: string, pagePaths: ReadonlyMap<string, string>, filePaths: ReadonlyMap<string, string>) {
  return html.replace(/(=")([^"]*)"/g, (whole, start: string, value: string) => {
    const page = PAGE_LINK.exec(value)?.[1]?.toLowerCase();
    const file = FILE_LINK.exec(value)?.[1]?.toLowerCase();
    const target = (page && pagePaths.get(page)) || (file && filePaths.get(file));
    return target ? `${start}${relative(from, target)}"` : whole;
  });
}
function htmlPage(title: string, body: string, lang: string) {
  return `<!DOCTYPE html>\n<html lang="${lang}"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>\n<body>\n<h1>${escapeHtml(title)}</h1>\n${body}\n</body></html>\n`;
}

// ---------------------------------------------------------------------------
// The plan

const DOCUMENT_KINDS = new Set(["document", "journal", ""]);

export function planRescue(input: RescueInput): RescuePlan {
  const { t, lang } = input;
  const untitled = t("Ohne Titel", "Untitled");
  const boot = cachedBootstrap.parse(input.bootstrap);
  const pages = boot.pages
    .map((p) => treePage.safeParse(p).data)
    .filter((p): p is TreePage => !!p && (!p.workspace_id || p.workspace_id === input.workspaceId));
  const encryptedSpaces = new Set(boot.spaces.filter((sp) => !!sp.encrypted).map((sp) => sp.id));
  const children = new Map<string, TreePage[]>();
  for (const p of pages) {
    const parent = p.parent_id?.toLowerCase() ?? "";
    children.set(parent, [...(children.get(parent) || []), p]);
  }
  for (const list of children.values()) list.sort((a, b) => a.position - b.position);
  const report: RescueReport = {
    workspace: boot.workspace.name,
    documents: 0,
    databases: 0,
    records: 0,
    files: 0,
    pending: 0,
    encrypted: [],
    locked: [],
    notCached: [],
    otherKinds: [],
    partial: [],
    filesNotCached: 0,
    missing: [],
    study: input.study,
    storesUnknown: input.storesUnknown,
  };

  // 1. Which pages go in, and where.
  const answers = new Map<string, PageAnswer>();
  const skipped = new Set<string>();
  const skipTree = (page: TreePage) => {
    skipped.add(page.id);
    for (const child of children.get(page.id) || []) if (!skipped.has(child.id)) skipTree(child);
  };
  for (const p of pages) if (encryptedSpaces.has(p.space_id)) skipped.add(p.id);
  for (const p of pages) {
    if (skipped.has(p.id)) continue;
    const raw = input.pages.get(p.id);
    const answer = raw === undefined ? null : pageAnswer.safeParse(raw).data;
    if (answer?.encrypted) skipTree(p);
    else if (answer) answers.set(p.id, answer);
  }
  // Encrypted pages by id only: their titles may be ciphertext.
  report.encrypted = pages.filter((p) => skipped.has(p.id)).map((p) => ({ id: p.id, title: "" }));
  const pagePaths = new Map<string, string>();
  const exported: { page: TreePage; answer: PageAnswer; kind: "document" | "database" }[] = [];
  for (const p of pages) {
    if (skipped.has(p.id)) continue;
    const titled = { id: p.id, title: p.title || untitled };
    const answer = answers.get(p.id);
    if (!answer) {
      report.notCached.push(titled);
      continue;
    }
    if (answer.locked) {
      report.locked.push(titled);
      continue;
    }
    const kind = answer.page.kind ?? p.kind;
    const segment = rescueSegment(p.title, p.id, untitled);
    if (DOCUMENT_KINDS.has(kind)) {
      pagePaths.set(p.id, `pages/${segment}.html`);
      exported.push({ page: p, answer, kind: "document" });
    } else if (kind === "database" && answer.database) {
      pagePaths.set(p.id, `databases/${segment}.csv`);
      exported.push({ page: p, answer, kind: "database" });
    } else report.otherKinds.push({ ...titled, kind });
  }

  // 2. The content selected, before links are rewritten: which files it
  // refers to.
  const contents: { path: string; title: string; html: string; head?: string }[] = [];
  const csvs: { path: string; text: string }[] = [];
  const names = new Map<string, string>();
  const referenced = new Set<string>();
  const refer = (value: string) => {
    for (const ref of fileRefs(value)) referenced.add(ref);
  };
  const members = boot.members.filter((m) => m.id);
  // What the cached answer of a database shows: its properties, and its
  // records when the answer holds all of them.
  const visibleFieldIds = new Map<string, Set<string>>();
  const visibleRowIds = new Map<string, Set<string>>();
  for (const { page, answer, kind } of exported) {
    for (const f of [...answer.files, ...answer.images]) {
      const fileId = FILE_LINK.exec(f.url)?.[1]?.toLowerCase();
      if (fileId && f.name && !names.has(fileId)) names.set(fileId, f.name);
    }
    const path = pagePaths.get(page.id)!;
    if (kind === "document") {
      report.documents++;
      refer(answer.html);
      contents.push({ path, title: page.title || untitled, html: answer.html });
      continue;
    }
    report.databases++;
    const fields = (answer.database?.fields || []).map((f) => visibleField.safeParse(f).data).filter((f): f is Field => !!f);
    const rows = (answer.rows || []).map((r) => visibleRow.safeParse(r).data).filter((r): r is NonNullable<typeof r> => !!r);
    visibleFieldIds.set(page.id, new Set(fields.map((f) => f.id)));
    if (!answer.rows || answer.rowsPaged !== undefined || answer.rowsDelta !== undefined) report.partial.push({ id: page.id, title: page.title || untitled });
    else visibleRowIds.set(page.id, new Set(rows.map((r) => r.id)));
    const related: Record<string, { id: string; cells: Row["cells"] }[]> = {};
    for (const [database, list] of Object.entries(answer.related))
      related[database] = list.map((r) => visibleRow.safeParse(r).data).filter((r): r is NonNullable<typeof r> => !!r);
    const context = { fields, members, related, sprints: answer.sprints, files: answer.files, t };
    const label = (field: Field, value: Row["cells"][string]) =>
      field.type === "checkbox" ? (value === true ? t("Ja", "Yes") : t("Nein", "No")) : cellLabel(field, value, context);
    const titleField = fields[0];
    const recordTitle = (row: { cells: Row["cells"] }) => cellText(row.cells[titleField?.id || "title"]).trim();
    const folder = path.replace(/\.csv$/, "");
    for (const row of rows) {
      // Only what the person sees: the visible properties of visible rows.
      for (const field of fields) refer(JSON.stringify(row.cells[field.id] ?? null));
      const cached = input.rows.get(`${page.id}/${row.id}`);
      const doc = cached === undefined ? null : rowAnswer.safeParse(cached).data;
      if (!doc) continue;
      report.records++;
      refer(doc.html);
      const head = fields.length
        ? `<table>\n${fields.map((f) => `<tr><th>${escapeHtml(f.name)}</th><td>${escapeHtml(label(f, row.cells[f.id]))}</td></tr>`).join("\n")}\n</table>\n`
        : "";
      contents.push({ path: `${folder}/${rescueSegment(recordTitle(row), row.id, untitled)}.html`, title: recordTitle(row) || untitled, html: doc.html, head });
    }
    csvs.push({
      path,
      text: Papa.unparse(
        {
          fields: [...fields.map((f) => f.name), "Flowplan ID"],
          data: rows.map((row) => [...fields.map((f) => label(f, row.cells[f.id])), row.id]),
        },
        { escapeFormulae: CSV_FORMULA },
      ),
    });
  }

  // 3. Waiting work of this person, for pages of this workspace that
  // would be exported (or that were made offline in it), as far as the
  // copy shows them now.
  const lockedIds = new Set(report.locked.map((l) => l.id));
  const admitted = new Set(pages.filter((p) => !skipped.has(p.id) && !lockedIds.has(p.id)).map((p) => p.id));
  const lists = { queue: listOf(input.queue), failed: listOf(input.failed), conflicts: listOf(input.conflicts) };
  const localRows = new Set<string>();
  for (const item of [...lists.queue, ...lists.failed]) {
    const change = changeOf(item);
    const pageId = id.safeParse(change?.pageId).data;
    // A page the current copy shows as encrypted or locked stays out,
    // also when it was made on this device.
    if (change?.kind === "page" && pageId && change.workspaceId === input.workspaceId && !encryptedSpaces.has(change.spaceId || "") && !skipped.has(pageId) && !lockedIds.has(pageId))
      admitted.add(pageId);
    const rowId = id.safeParse(change?.rowId).data;
    // A record sent already (`sent`) exists on the server: the copy decides.
    if ((change?.kind === "create" || change?.kind === "capture") && !change.sent && pageId && rowId) localRows.add(`${pageId}/${rowId}`);
  }
  // A record is left out when the copy holds all records of its database
  // and not this one (no longer readable), unless it was made here.
  const rowShown = (pageId: string, rowId: string | undefined) => {
    const shown = visibleRowIds.get(pageId);
    return !shown || !rowId || shown.has(rowId) || localRows.has(`${pageId}/${rowId}`);
  };
  // Values of properties the copy does not show are left out.
  const visibleCells = (pageId: string, value: z.JSONType | undefined) => {
    const shown = visibleFieldIds.get(pageId);
    const cells = cellsRecord.safeParse(value).data;
    return shown && cells ? Object.fromEntries(Object.entries(cells).filter(([field]) => shown.has(field))) : value;
  };
  const visibleChange = (value: z.JSONType): Record<string, z.JSONType> | null => {
    const change = cellsRecord.safeParse(value).data;
    const pageId = id.safeParse(change?.pageId).data;
    if (!change || !pageId || !admitted.has(pageId)) return null;
    if (!rowShown(pageId, id.safeParse(change.rowId).data)) return null;
    const out = { ...change };
    for (const key of ["cells", "base"]) if (out[key] !== undefined) out[key] = visibleCells(pageId, out[key]) ?? null;
    return out;
  };
  // A failed change or a conflict: the wrapped change, the conflict's
  // current values and fields likewise.
  const visibleItem = (item: z.JSONType): z.JSONType | null => {
    const wrapper = cellsRecord.safeParse(item).data;
    if (!wrapper || wrapper.change === undefined) return visibleChange(item);
    const change = visibleChange(wrapper.change);
    if (!change) return null;
    const pageId = id.parse(change.pageId);
    const shown = visibleFieldIds.get(pageId);
    const fields = z.array(z.string()).safeParse(wrapper.fields).data;
    return {
      ...wrapper,
      change,
      ...(wrapper.current !== undefined && { current: visibleCells(pageId, wrapper.current) ?? null }),
      ...(shown && fields && { fields: fields.filter((f) => shown.has(f)) }),
    };
  };
  const select = (list: z.JSONType[]) => list.map(visibleItem).filter((item): item is z.JSONType => item !== null);
  const kept = { queue: select(lists.queue), failed: select(lists.failed), conflicts: select(lists.conflicts) };
  const changes = [...kept.queue, ...kept.failed, ...kept.conflicts].map(changeOf).filter((c): c is Change => !!c);
  // Files the waiting changes refer to go in as well.
  refer(JSON.stringify(kept));

  // 4. Files: only those the selected content refers to, and only cached.
  const filePaths = new Map<string, string>();
  for (const fileId of referenced) {
    if (input.cachedFiles.has(fileId)) filePaths.set(fileId, `files/${fileSegment(fileId, names.get(fileId) || "")}`);
    else report.filesNotCached++;
  }
  report.files = filePaths.size;
  const entries: RescueEntry[] = [];
  const addText = (path: string, value: string) => entries.push({ path, source: { kind: "text", text: value }, size: new TextEncoder().encode(value).length, compress: true });
  for (const c of contents) addText(c.path, htmlPage(c.title, (c.head || "") + rewriteLinks(c.html, c.path, pagePaths, filePaths), lang));
  for (const c of csvs) addText(c.path, c.text);
  for (const [fileId, path] of filePaths) entries.push({ path, source: { kind: "file", fileId }, size: 0, compress: false });

  // 5. The waiting work itself.
  const pending: RescueEntry[] = [];
  // Files added offline: their blobs, owner-checked by the browser side.
  const uploads = new Map(input.uploads.map((u) => [u.fileId.toLowerCase(), u]));
  for (const change of changes) {
    if (change.kind !== "upload") continue;
    const fileId = id.safeParse(change.fileId).data;
    if (!fileId) continue;
    const upload = uploads.get(fileId);
    if (upload) pending.push({ path: `pending/uploads/${fileSegment(fileId, upload.name)}`, source: { kind: "upload", fileId: upload.fileId }, size: upload.size, compress: false });
    else report.missing.push(t(`Datei „${change.name || fileId}“ (${fileId})`, `File “${change.name || fileId}” (${fileId})`));
  }
  // Document, record document and board data kept on the device: changes
  // not sent yet (the editor's mark), and the content of pages and records
  // made offline.
  const createdPages = new Set(changes.filter((c) => c.kind === "page").map((c) => id.safeParse(c.pageId).data));
  const createdRows = new Set(changes.filter((c) => c.kind === "create").map((c) => `${id.safeParse(c.pageId).data}/${id.safeParse(c.rowId).data}`));
  for (const { store, bytes, unsent } of input.stores) {
    if (!admitted.has(store.pageId) || !rowShown(store.pageId, store.rowId ?? undefined) || !bytes.length) continue;
    const made = store.slot === "row" ? createdRows.has(`${store.pageId}/${store.rowId}`) : createdPages.has(store.pageId);
    if (!unsent && !made) continue;
    const folder = store.slot === "whiteboard" ? "whiteboards" : "documents";
    const name = store.rowId ? `${store.pageId}--${store.rowId}` : store.pageId;
    pending.push({ path: `pending/${folder}/${name}--g${store.generation}.yjs`, source: { kind: "bytes", bytes }, size: bytes.length, compress: false });
  }
  for (const store of input.unreadableStores)
    if (admitted.has(store.pageId) && rowShown(store.pageId, store.rowId ?? undefined))
      report.missing.push(t(`Auf dem Gerät gespeichertes Dokument nicht lesbar: ${store.name}`, `Document stored on the device could not be read: ${store.name}`));
  for (const [pageId, ink] of input.ink) {
    const key = pageId.toLowerCase();
    if (createdPages.has(key) && admitted.has(key)) {
      const bytes = new TextEncoder().encode(ink);
      pending.push({ path: `pending/ink/${key}.json`, source: { kind: "bytes", bytes }, size: bytes.length, compress: true });
    }
  }
  if (kept.queue.length || kept.failed.length || kept.conflicts.length) {
    const value = `${JSON.stringify(kept, null, 2)}\n`;
    pending.unshift({ path: "pending/changes.json", source: { kind: "text", text: value }, size: new TextEncoder().encode(value).length, compress: true });
  }
  report.pending = pending.length;
  entries.push(...pending);

  return { entries, index: rescueIndex(pages.filter((p) => !skipped.has(p.id)), children, pagePaths, report, input), report };
}

// The page tree with links to what is in the ZIP.
function rescueIndex(pages: TreePage[], children: ReadonlyMap<string, TreePage[]>, paths: ReadonlyMap<string, string>, report: RescueReport, { t, lang }: Pick<RescueInput, "t" | "lang">) {
  const shown = new Set(pages.map((p) => p.id));
  const untitled = t("Ohne Titel", "Untitled");
  const item = (p: TreePage): string => {
    const title = escapeHtml(p.title || untitled);
    const path = paths.get(p.id);
    const own = path ? `<a href="${relative("index.html", path)}">${title}</a>` : `${title} <small>(${escapeHtml(t("nicht enthalten", "not included"))})</small>`;
    const below = (children.get(p.id) || []).filter((c) => shown.has(c.id));
    return `<li>${own}${below.length ? `<ul>${below.map(item).join("")}</ul>` : ""}</li>`;
  };
  const roots = pages.filter((p) => !p.parent_id || !shown.has(p.parent_id.toLowerCase()));
  const title = `${report.workspace || "Flowplan"} – ${t("Offline-Kopie", "Offline copy")}`;
  return htmlPage(title, `<p>${escapeHtml(t("Siehe README.txt: eine Rettungskopie, möglicherweise unvollständig.", "See README.txt: a rescue copy, possibly incomplete."))}</p>\n<ul>${roots.map(item).join("")}</ul>`, lang);
}

// ---------------------------------------------------------------------------
// Parts

export type RescueParts = { parts: RescueEntry[][]; tooLarge: RescueEntry[] };
// A ZIP entry costs its bytes plus two headers with its path.
const entryCost = (e: RescueEntry) => e.size + 2 * new TextEncoder().encode(e.path).length + 128;
// Entries split into parts of at most `limit` bytes and `maxEntries`
// entries each (Infinity: one part), keeping `reserve` for the README and
// index of every part. An entry larger than a part is not split: it is
// left out and listed.
export function rescueParts(entries: readonly RescueEntry[], limit: number, reserve: number, maxEntries = Number.POSITIVE_INFINITY): RescueParts {
  const room = limit - reserve;
  const parts: RescueEntry[][] = [[]];
  const tooLarge: RescueEntry[] = [];
  let used = 0;
  for (const entry of entries) {
    const cost = entryCost(entry);
    if (cost > room) {
      tooLarge.push(entry);
      continue;
    }
    if ((used + cost > room || parts[parts.length - 1].length >= maxEntries) && parts[parts.length - 1].length) {
      parts.push([]);
      used = 0;
    }
    parts[parts.length - 1].push(entry);
    used += cost;
  }
  return { parts, tooLarge };
}

// ---------------------------------------------------------------------------
// README

export type RescueReadmeMeta = {
  deviceTime: string;
  appVersion: string;
  part: number;
  parts: number;
  tooLarge: readonly RescueEntry[];
  // Entries the device could not read while writing.
  unreadable: readonly string[];
};
export function rescueReadme(report: RescueReport, meta: RescueReadmeMeta, t: RescueT) {
  const untitled = t("Ohne Titel", "Untitled");
  const list = (heading: string, items: readonly string[]) => (items.length ? `${heading}\n${items.map((i) => `- ${i}`).join("\n")}` : "");
  const titled = (items: readonly RescueTitled[]) => items.map((i) => (i.title ? `${i.title || untitled} (${i.id})` : i.id));
  const head = [
    `${report.workspace || "Flowplan"} – ${t("Offline-Kopie dieses Geräts", "Offline copy of this device")}`,
    "",
    t(
      "Eine Rettungskopie: was dieses Gerät offline gespeichert hatte. Sie kann unvollständig sein – nie geöffnete Seiten, Einträge und Dateien fehlen, wenn sie nicht gespeichert waren.",
      "A rescue copy: what this device had stored offline. It may be incomplete – pages, records and files never stored on the device are missing.",
    ),
    "",
    `${t("Erstellt (Gerätezeit)", "Created (device time)")}: ${meta.deviceTime}`,
    `${t("App-Version", "App version")}: ${meta.appVersion || "?"}`,
    ...(meta.parts > 1 ? [`${t("Teil", "Part")} ${meta.part} / ${meta.parts}`] : []),
    "",
    `${t("Dokumente", "Documents")} (pages/): ${report.documents}`,
    `${t("Datenbanken", "Databases")} (databases/*.csv): ${report.databases}`,
    `${t("Eintragsdokumente", "Record documents")} (databases/*/): ${report.records}`,
    `${t("Dateien", "Files")} (files/): ${report.files}`,
    `${t("Nicht gesendete Arbeit", "Unsent work")} (pending/): ${report.pending}`,
  ].join("\n");
  const sections = [
    t(
      "pending/ enthält, was auf diesem Gerät noch nicht beim Server war: changes.json (wartende, fehlgeschlagene und Konflikt-Änderungen an Einträgen und offline angelegte Seiten), uploads/ (offline hinzugefügte Dateien), documents/ und whiteboards/ (Yjs-Updates je Seite und Generation, .yjs), ink/ (Handschrift offline angelegter Notizbücher).",
      "pending/ holds what had not reached the server from this device: changes.json (waiting, failed and conflicting record changes and pages made offline), uploads/ (files added offline), documents/ and whiteboards/ (Yjs updates per page and generation, .yjs), ink/ (handwriting of notebooks made offline).",
    ),
    list(t("Verschlüsselte Seiten (nicht enthalten):", "Encrypted pages (not included):"), titled(report.encrypted)),
    list(t("Gesperrte Seiten – PIN oder Schutz (nicht enthalten):", "Locked pages – PIN or protection (not included):"), titled(report.locked)),
    list(t("Nicht auf dem Gerät gespeichert:", "Not stored on the device:"), titled(report.notCached)),
    list(
      t("Andere Seitenarten (strukturierte Daten, nicht enthalten):", "Other kinds of pages (structured data, not included):"),
      report.otherKinds.map((p) => `${p.title || untitled} (${p.kind}, ${p.id})`),
    ),
    list(t("Datenbanken mit nur einem Teil der Einträge:", "Databases with only part of their records:"), titled(report.partial)),
    list(t("Inhalt nicht mehr auf dem Gerät:", "Content no longer on the device:"), report.missing),
    list(
      t("Zu groß für einen Teil (nicht enthalten):", "Too large for a part (not included):"),
      meta.tooLarge.map((e) => `${e.path} (${e.size} B)`),
    ),
    list(t("Beim Schreiben nicht lesbar (nicht enthalten):", "Unreadable while writing (not included):"), meta.unreadable),
    report.filesNotCached ? t(`Dateien, auf die verwiesen wird, die aber nicht gespeichert waren: ${report.filesNotCached}`, `Files referred to but not stored: ${report.filesNotCached}`) : "",
    report.study ? t("Lernkarten-Daten werden nicht exportiert.", "Flashcard study data is not exported.") : "",
    report.storesUnknown
      ? t("Dieser Browser kann die auf dem Gerät gespeicherten Dokumente nicht auflisten: nicht gesendete Dokumentänderungen fehlen möglicherweise.", "This browser cannot list the documents stored on the device: unsent document changes may be missing.")
      : "",
  ];
  return `${[head, ...sections.filter(Boolean)].join("\n\n")}\n`;
}

import { withoutPickerFilters } from "@/modules/database-model/relation-default-filter";
import { withFlowletData } from "@/modules/document-model/flowlet-copy";
import { isTagField } from "@/modules/shared/tag-field";
import { embedPageId } from "@/modules/document-model/page-embed";
import { parseAliases } from "@/modules/documents/page-aliases";
import {
  applyHtml,
  liveKey,
  loadLive,
  newProjection,
  saveLive,
} from "@/modules/document-model/shared-live";
import { numberCell } from "@/modules/database-model/field-format";
import { createHash } from "node:crypto";
import { z } from "zod";
import * as Y from "yjs";
import { and, asc, count, eq, gt, isNull, lt, ne, sql } from "drizzle-orm";
import { one, run, id, transaction, audit, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { filesTable } from "@/modules/platform/db-schema/files";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { recordSharesTable } from "@/modules/platform/db-schema/record-shares";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowSnapshotsTable } from "@/modules/platform/db-schema/row-snapshots";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { sharedCommentsTable } from "@/modules/platform/db-schema/shared-comments";
import { snapshotsTable } from "@/modules/platform/db-schema/snapshots";
import { fileLinksTable } from "@/modules/files/db-schema/file-links";
import { shareLiveRequestsTable } from "./db-schema/share-live-requests";
import { noteDangerousHtml } from "@/modules/auth/security-events";
import { HttpError } from "@/modules/platform/http-error";
import { moduleOff, moduleOffError } from "@/modules/feature-modules/instance-modules";
import { publicPage, publicFile, publishedHtml } from "./publication";
import { cleanHtml, cleanHtmlAsync, htmlState, stateHtml } from "@/modules/document-model/document-server";
import { ensureRowDocument } from "@/modules/document-model/row-document";
import { MAX_COMMENT_TEXT } from "@/modules/document-model/comment-content";
import type { Field, Row } from "@/modules/shared/types";
import { publicField, publicFieldsOf } from "@/modules/record-access/public-fields";
import { publicHiddenFieldIds, readRestricted, stripCells, writeRestricted } from "@/modules/record-access/field-access";
import { cellText } from "@/modules/shared/cell-text";
import {
  fileIdOf,
  fileRefSchema,
  fileUrls,
  MAX_CELL_FILES,
} from "@/modules/database-model/file-cells";
import { documentChanged } from "@/modules/document-model/document-live";
import { rowChanged, rowCreated } from "@/modules/workflows/automations";
import { GUEST_LIVE_MB, takeAnonymousBudget } from "@/modules/platform/anonymous-budget";
import { flatMapAsync, mapAsync } from "@/modules/shared/each-async";
import { recordCells, recordFileIds, recordScope, recordSharePages, type RecordScope } from "./record-share";
import { withDefaults } from "@/modules/database-model/field-defaults";
import { clearedRequired, requiredMessage } from "@/modules/database-model/field-required";

// Properties a share link shows and, with edit rights, changes: the public
// ones plus relations into databases of the same share and files.
export function guestFields(fields: Field[], pages: { id: string }[]) {
  const visible = publicFieldsOf(fields),
    hiddenByRule = publicHiddenFieldIds(fields),
    published = new Set(pages.map((p) => p.id));
  return fields.filter(
    (f) =>
      visible(f) ||
      (!hiddenByRule.has(f.id) &&
        !readRestricted(f) &&
        (f.type === "files" ||
          (f.type === "relation" &&
            !!f.relationPage &&
            published.has(f.relationPage)))),
  );
}
const guestWritable = (f: Field, pages: { id: string }[], fields: Field[]) =>
  !publicHiddenFieldIds(fields).has(f.id) &&
  (writablePublicField(f) ||
  (!readRestricted(f) &&
    !writeRestricted(f) &&
    (f.type === "files" ||
      (f.type === "relation" &&
        !!f.relationPage &&
        pages.some((p) => p.id === f.relationPage)))));
export const writablePublicField = (f: Field) =>
  publicField(f) &&
  !writeRestricted(f) &&
  !["created_at", "updated_at"].includes(f.type);
export type SharedComment = {
  id: string;
  name: string;
  body: string;
  resolved: number;
  created_at: string;
};
// What a request through a link works on. A shared record (modules/publishing/record-share.ts)
// opens its record and nothing else: other ids are not found, its database
// is no page of the share (`pages` stays empty, so links, embeds and
// whiteboards of pages never resolve), and `record` names the properties
// visitors see.
async function shareContext(token: string, pageId?: string, rowId?: string) {
  const record = await recordScope(token);
  // Not the record: a page of the share – for a record, one of its
  // included sub-pages (#231, publicPage).
  if (!record || pageId !== record.page.id) return { ...(await publicPage(token, pageId)), record: undefined };
  if (rowId !== record.row.id) throw new HttpError(404, "Seite nicht veröffentlicht.");
  return { root: record.page, page: record.page, role: record.role, pages: await recordSharePages(record), record };
}
async function source(token: string, pageId?: string, rowId?: string) {
  const context = await shareContext(token, pageId, rowId);
  const { page } = context;
  // Raw: the whole record and document (SELECT *), handed on as a Row and a document.
  const row = rowId
    ? (await one<Row>(
        "SELECT * FROM rows WHERE id=? AND page_id=? AND access!='private'",
        rowId,
        page.id,
      ))
    : undefined;
  if (rowId && !row) throw new HttpError(404, "Datensatz nicht gefunden.");
  const doc = row
    ? (await ensureRowDocument(row))
    : (await one<{ html: string; state: Uint8Array | null; generation: string }>(
        "SELECT * FROM documents WHERE page_id=?",
        page.id,
      ));
  const fields: Field[] =
    page.kind === "database"
      ? JSON.parse(
          String(
            (await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1))[0]?.fields || "[]",
          ),
        )
      : [];
  // As stored (merged on write) and as guests see it (shown and hashed):
  // without what the field rules hide from public readers.
  const stored: Row["cells"] = row
    ? JSON.parse(String(row.cells))
    : {};
  const cells = context.record ? recordCells(context.record) : stripCells(stored, publicHiddenFieldIds(fields), fields);
  const version = createHash("sha256")
    .update(
      JSON.stringify([
        page.title,
        doc?.html,
        doc?.generation,
        row?.version,
        cells,
        context.record ? [context.record.titleField, ...context.record.shown] : fields,
      ]),
    )
    .digest("hex");
  return { ...context, row, doc, fields, cells, stored, version };
}
// Stored file references appear to guests as URLs of this share.
async function shareFileUrl(token: string, url: string) {
  const fid = fileIdOf(url);
  if (!fid) return url;
  try {
    await publicFile(token, fid);
    return `/api/share/${token}/files/${fid}`;
  } catch {
    return "";
  }
}
// Properties of a shared record a guest editor changes: the title and the
// shown properties that links may write – no relations (their choices
// would list other records) and nothing computed.
export function recordWritableFields(scope: RecordScope) {
  return [scope.titleField, ...scope.shown].filter(
    (f): f is Field => !!f && (writablePublicField(f) || (f.type === "files" && !writeRestricted(f))),
  );
}
// Comments switched off for the instance (#794, modules/feature-modules/instance-modules.ts):
// a link "Lesen und kommentieren" reads only, guest comments stay stored
// but out of sight, and `commentsOff` tells editors' links to offer none.
export async function sharedContent(token: string, pageId?: string, rowId?: string) {
  const content = await sharedContentOf(token, pageId, rowId);
  if (!(await moduleOff("comments"))) return content;
  const comments: SharedComment[] = [];
  return { ...content, role: content.role === "commenter" ? ("viewer" as const) : content.role, comments, commentsOff: true };
}

// Scope the one-reload draft without copying the share token into browser storage.
export async function sharedInteractionProps(token: string, pageId: string, rowId?: string) {
  const initial = await sharedContent(token, pageId, rowId);
  const draftScope = createHash("sha256").update(JSON.stringify([token, initial.pageId, initial.rowId])).digest("hex");
  return { token, initial, draftScope };
}

const shareFileColumns = {
  id: filesTable.id,
  name: sql<string>`${filesTable.name}`,
  mime: sql<string>`${filesTable.mime}`,
};
async function sharedContentOf(token: string, pageId?: string, rowId?: string) {
  const s = await source(token, pageId, rowId);
  if (s.record) return await sharedRecordContent(token, s, s.record);
  const fields = withoutPickerFilters(guestFields(s.fields, s.pages));
  // Choices for relations: records of shared databases (title only).
  const related: Record<string, { id: string; cells: { title: string } }[]> =
    {};
  if (s.row)
    for (const f of fields)
      if (f.type === "relation" && f.relationPage && !related[f.relationPage]) {
        const target: Field[] = JSON.parse(
          String(
            (await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, f.relationPage)).limit(1))[0]?.fields || "[]",
          ),
        );
        related[f.relationPage] = (
          await orm
            .select({ id: rowsTable.id, cells: rowsTable.cells })
            .from(rowsTable)
            .where(and(eq(rowsTable.page_id, f.relationPage), ne(rowsTable.access, "private")))
            .orderBy(asc(rowsTable.position))
            .limit(500)
        ).map((r) => ({
          id: r.id,
          cells: {
            title:
              cellText(JSON.parse(r.cells)[target[0]?.id || "title"]) ||
              "Ohne Titel",
          },
        }));
      }
  // A folder lists its files itself, a window at a time (modules/folders/folder-share.ts).
  const files = s.page.kind === "folder" ? [] : await flatMapAsync(
    await orm
      .select(shareFileColumns)
      .from(filesTable)
      .where(and(eq(filesTable.page_id, s.page.id), isNull(filesTable.deleted_at))),
    async (f) => {
    const url = await shareFileUrl(token, `/api/files/${f.id}`);
    return url ? [{ url, name: f.name, mime: f.mime }] : [];
  });
  return {
    pageId: s.page.id,
    rowId,
    // Read-only records take comments at most.
    role:
      s.row?.access === "readonly" && s.role === "editor"
        ? ("commenter" as const)
        : s.role,
    locked: !!s.page.locked,
    title: s.page.title,
    // Editors get placeholders for what they cannot see, so saving keeps it.
    html: await publishedHtml(
      s.doc?.html || "",
      token,
      s.pages,
      s.role === "editor" ? new Map() : undefined,
    ),
    version: s.version,
    canEditContent: s.page.kind === "document" || !!s.row,
    // Guests with edit rights may add records named by the title property.
    titleField:
      s.page.kind === "database" &&
      !s.row &&
      s.fields[0] &&
      writablePublicField(s.fields[0])
        ? s.fields[0].id
        : undefined,
    // Tag-backed properties offer only the tags of this record (#79): the
    // workspace's other tags stay unknown to the link.
    fields: s.row
      ? fields.map((f) => {
          if (!isTagField(f)) return f;
          const tags = s.cells[f.id];
          return { ...f, options: (f.options || []).filter((o) => Array.isArray(tags) && tags.includes(o)) };
        })
      : [],
    cells: s.row
      ? Object.fromEntries(
          await mapAsync(fields, async (f) => [
            f.id,
            f.type === "files"
              ? (await mapAsync(fileUrls(s.cells[f.id]), async (url) => await shareFileUrl(token, url)))
                  .filter(Boolean)
              : (s.cells[f.id] ?? null),
          ]),
        )
      : {},
    related,
    files,
    // A publication is read by anyone: guest comments stay with the links
    // (#480), as for a record publication (sharedRecordContent) – each link
    // shows only what was written through it; members see them all.
    comments:
      s.root.public_token === token
        ? []
        : await comments(and(eq(sharedCommentsTable.page_id, s.page.id), sql`${sharedCommentsTable.row_id} is not distinct from ${rowId || null}`, eq(sharedCommentsTable.token, token))),
  };
}
async function sharedRecordContent(token: string, s: Awaited<ReturnType<typeof source>>, scope: RecordScope) {
  const fields = withoutPickerFilters(recordWritableFields(scope));
  const related: Record<string, { id: string; cells: { title: string } }[]> = {};
  // Only the files this record uses (modules/publishing/record-share.ts recordFile).
  const files = await flatMapAsync([...(await recordFileIds(scope))].slice(0, 500), async (fid) => {
    const [f] = await orm
      .select(shareFileColumns)
      .from(filesTable)
      .where(and(eq(filesTable.id, fid), eq(filesTable.page_id, scope.page.id), isNull(filesTable.deleted_at)))
      .limit(1);
    const url = f ? await shareFileUrl(token, `/api/files/${f.id}`) : "";
    return f && url ? [{ url, name: f.name, mime: f.mime }] : [];
  });
  return {
    pageId: scope.page.id,
    rowId: scope.row.id,
    role: scope.row.access === "readonly" && scope.role === "editor" ? ("commenter" as const) : scope.role,
    locked: !!scope.page.locked,
    title: s.page.title,
    html: await publishedHtml(s.doc?.html || "", token, s.pages, scope.role === "editor" ? new Map() : undefined),
    version: s.version,
    canEditContent: true,
    titleField: undefined,
    fields,
    cells: Object.fromEntries(
      await mapAsync(fields, async (f) => [
        f.id,
        f.type === "files"
          ? (await mapAsync(fileUrls(s.cells[f.id]), async (url) => await shareFileUrl(token, url))).filter(Boolean)
          : (s.cells[f.id] ?? null),
      ]),
    ),
    related,
    files,
    // A publication is read by anyone: guest comments stay with the links.
    comments: scope.publication
      ? []
      : await comments(and(eq(sharedCommentsTable.page_id, scope.page.id), eq(sharedCommentsTable.row_id, scope.row.id), eq(sharedCommentsTable.token, token))),
  };
}
const cellPatch = z.record(z.string(), z.unknown());
async function validatedCells(
  input: Parameters<typeof cellPatch.parse>[0],
  fields: Field[],
  current: Row["cells"],
  // `allowed`: a shared record names the properties guests may write.
  share: { token: string; pages: { id: string }[]; pageId: string; allowed?: Set<string> },
) {
  const patch = cellPatch.parse(input);
  const cells = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    const f = fields.find((f) => f.id === key && (share.allowed ? share.allowed.has(f.id) : guestWritable(f, share.pages, fields)));
    if (!f)
      throw new HttpError(
        403,
        "Diese Eigenschaft kann über diesen Link nicht geändert werden.",
      );
    if (f.type === "relation") {
      const ids = [
        ...new Set(z.array(z.string().uuid()).max(500).parse(value)),
      ];
      for (const rid of ids)
        if (
          !(
            await orm
              .select({ id: rowsTable.id })
              .from(rowsTable)
              .where(and(eq(rowsTable.id, rid), eq(rowsTable.page_id, f.relationPage!), ne(rowsTable.access, "private")))
              .limit(1)
          ).length
        )
          throw new HttpError(400, "Verknüpfter Eintrag fehlt.");
      cells[key] = ids;
    } else if (f.type === "files") {
      // Guests keep existing files, add their own uploads or web links.
      const existing = new Set(fileUrls(current[key]));
      const list: string[] = [];
      for (const url of z
        .array(z.string().max(2000))
        .max(MAX_CELL_FILES)
        .parse(value)) {
        const shared = new RegExp(
          `^/api/share/${share.token}/files/([0-9a-f-]{36})$`,
        ).exec(url);
        if (shared) {
          const file = await publicFile(share.token, shared[1]);
          // The database's own files and those linked to it (#947,
          // modules/files/file-links.ts), e.g. a reused upload.
          if (
            file.page_id !== share.pageId &&
            !(await orm.select({ one: sql`1` }).from(fileLinksTable).where(and(eq(fileLinksTable.file_id, file.id), eq(fileLinksTable.page_id, share.pageId))).limit(1)).length
          )
            throw new HttpError(400, "Datei gehört nicht zu dieser Datenbank.");
          list.push(`/api/files/${shared[1]}`);
        } else if (
          existing.has(url) ||
          (fileRefSchema.safeParse(url).success && !fileIdOf(url))
        )
          list.push(url);
        else
          throw new HttpError(
            400,
            "Datei ist über diesen Link nicht verfügbar.",
          );
      }
      cells[key] = [...new Set(list)];
    } else if (f.type === "number") {
      try {
        cells[key] = numberCell(f, value);
      } catch (e) {
        if (!(e instanceof Error)) throw e;
        throw new HttpError(400, `${f.name}: ${e.message}`);
      }
    } else if (f.type === "checkbox") cells[key] = z.boolean().parse(value);
    else if (f.type === "multiselect") {
      const values = z.array(z.string()).max(100).parse(value);
      // Tag-backed: only the record's own tags (removing works, new or
      // other tags do not).
      const tags = current[key];
      const allowed = isTagField(f) ? (Array.isArray(tags) ? tags : []) : f.options || [];
      if (values.some((v) => !allowed.includes(v)))
        throw new HttpError(400, "Ungültige Auswahl.");
      cells[key] = [...new Set(values)];
    } else if (f.type === "aliases") cells[key] = parseAliases(value);
    else if (f.type === "checklist")
      cells[key] = z
        .array(z.object({ text: z.string().max(500), done: z.boolean() }))
        .max(100)
        .parse(value);
    else {
      const text = z
        .string()
        .max(10000)
        .parse(value ?? "");
      if (f.type === "select" && text && !f.options?.includes(text))
        throw new HttpError(400, "Ungültige Auswahl.");
      cells[key] = text;
    }
  }
  // A required property keeps its value (#443).
  const cleared = clearedRequired(fields, cells, current);
  if (cleared) throw new HttpError(400, requiredMessage(cleared));
  return cells;
}
async function writableHtml(
  html: string,
  token: string,
  pages: { id: string }[],
  original: string,
) {
  const linked = new Map<string, Record<string, string>>(),
    mentions = new Set<string>();
  cleanHtml(original, (tagName, attribs) => {
    if (attribs["data-linked-database"])
      linked.set(attribs["data-linked-database"], attribs);
    if (attribs["data-mention"]) mentions.add(attribs["data-mention"]);
    return { tagName, attribs };
  });
  // Scripts in what a guest sends are removed below; noted for the security log.
  noteDangerousHtml(html, { detail: `share link ${token.slice(0, 6)}…` });
  // Placeholders for links and files the guest cannot see map back.
  const hidden = new Map<string, string>();
  await publishedHtml(original, token, pages, hidden);
  const seen = new Set<string>();
  const written = await cleanHtmlAsync(html, async (tagName, attribs) => {
    let attrs = { ...attribs };
    if (attrs["data-linked-database"]) {
      const id = attrs["data-linked-database"];
      if (!linked.has(id) || seen.has(id))
        throw new HttpError(403, "Einbettung nicht freigegeben.");
      seen.add(id);
      attrs = { ...linked.get(id)! };
    }
    const board = attrs["data-whiteboard"];
    if (board) {
      if (hidden.has(board)) attrs["data-whiteboard"] = hidden.get(board)!;
      else if (!pages.some((p) => p.id === board))
        throw new HttpError(403, "Whiteboard nicht freigegeben.");
    }
    // A live embed (#809): one the guest cannot see keeps its source; a
    // guest embeds only pages this link shares.
    if ("data-page-embed" in attrs) {
      let restored = false;
      for (const attr of ["data-page-embed", "data-embed-block", "data-embed-heading"]) {
        const value = attrs[attr];
        if (value && hidden.has(value)) {
          attrs[attr] = hidden.get(value)!;
          restored = true;
        }
      }
      if (!restored && attrs["data-page-embed"] && !pages.some((p) => p.id === embedPageId(attrs["data-page-embed"]))) {
        delete attrs["data-page-embed"];
        delete attrs["data-embed-block"];
        delete attrs["data-embed-heading"];
      }
    }
    // Guests keep existing mentions but cannot mention anyone new.
    if (attrs["data-mention"] && !mentions.has(attrs["data-mention"]))
      delete attrs["data-mention"];
    // The same attributes publishedHtml rewrites: a PDF block (data-pdf)
    // keeps its file, also one the guest cannot see.
    for (const attr of ["href", "src", "data-pdf", "data-model"]) {
      const value = attrs[attr];
      if (!value) continue;
      if (hidden.has(value)) {
        attrs[attr] = hidden.get(value)!;
        continue;
      }
      // Only this link's already published files and pages can become internal references.
      const file = new RegExp(`^/api/share/${token}/files/([\\w-]+)$`).exec(
        value,
      );
      if (file) {
        await publicFile(token, file[1]);
        attrs[attr] = `/api/files/${file[1]}`;
      } else if (value.startsWith(`/share/${token}`)) {
        const target =
          value === `/share/${token}`
            ? pages[0]?.id
            : value.slice(`/share/${token}/`.length);
        if (!pages.some((p) => p.id === target))
          throw new HttpError(403, "Seitenlink nicht freigegeben.");
        attrs[attr] = `/#page=${target}`;
      } else if (!/^(https?:|mailto:)/i.test(value)) {
        throw new HttpError(403, "Interner Link nicht freigegeben.");
      }
    }
    return { tagName, attribs: attrs };
  });
  // Flowlets keep the state and bindings the guest was not shown (#1318).
  return await withFlowletData(written, original);
}
// At most 30 guest writes per link and minute.
// Links of single records count in their own table (modules/publishing/record-share.ts).
export async function limitShareRequests(token: string) {
  const isRecord = (await orm.select({ one: sql`1` }).from(recordSharesTable).where(eq(recordSharesTable.token, token)).limit(1)).length > 0;
  // Raw: the table is one of two (a record's link or a page's).
  const table = isRecord ? "record_share_requests" : "share_requests";
  await run(`DELETE FROM ${table} WHERE created_at<?`, Date.now() - 60000);
  if (
    ((await one<{ n: number }>(
      `SELECT count(*) n FROM ${table} WHERE token=?`,
      token,
    ))?.n || 0) >= 30
  )
    throw new HttpError(429, "Zu viele Anfragen. Bitte warte eine Minute.");
  await run(`INSERT INTO ${table}(token,created_at) VALUES(?,?)`, token, Date.now());
}
// What a guest may make of a document through a link: 3 MB of canonical
// HTML, and a stored projection of at most 8 MB before it is rebuilt.
export const MAX_GUEST_DOCUMENT = 3_000_000;
const MAX_LIVE_STATE = 8_000_000;
// Live edits have their own, larger budget (a change every half second).
export async function limitLiveChanges(token: string) {
  const t = shareLiveRequestsTable;
  await orm.delete(t).where(lt(t.created_at, Date.now() - 60000));
  if (((await orm.select({ n: count() }).from(t).where(eq(t.token, token)))[0]?.n || 0) >= 120)
    throw new HttpError(429, "Zu viele Änderungen. Bitte warte kurz.");
  await orm.insert(t).values({ token, created_at: Date.now() });
}
type Source = Awaited<ReturnType<typeof source>>;
// A link's guest comments on a page or record, oldest first.
const comments = async (where: ReturnType<typeof and>) =>
  await orm
    .select({
      id: sharedCommentsTable.id,
      name: sharedCommentsTable.name,
      body: sharedCommentsTable.body,
      resolved: sql`${sharedCommentsTable.resolved}`.mapWith(sharedCommentsTable.resolved),
      created_at: sql<SharedComment["created_at"]>`${sharedCommentsTable.created_at}`,
    })
    .from(sharedCommentsTable)
    .where(where)
    .orderBy(asc(sharedCommentsTable.created_at), asc(sharedCommentsTable.id))
    .limit(500);
const touchPage = async (pageId: string) => await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, pageId));
// The page's creator hears of a guest's record or comment.
const guestNotice = async (userId: string | null, body: string, pageId: string) =>
  await orm.insert(notificationsTable).values({ id: id(), user_id: userId, body, page_id: pageId, kind: "guest" });
// A guest's change of a record's properties (and its document's text).
const guestCells = async (rowId: string, cells: Row["cells"], content?: string) =>
  await orm
    .update(rowsTable)
    .set({ cells: JSON.stringify(cells), ...(content !== undefined && { content }), version: sql`${rowsTable.version} + 1`, updated_at: nowText(), updated_by: null })
    .where(eq(rowsTable.id, rowId));
const cellShare = (token: string, s: Source) => ({
  token,
  pages: s.pages,
  pageId: s.page.id,
  allowed: s.record ? new Set(recordWritableFields(s.record).map((f) => f.id)) : undefined,
});
// Pages a guest's links may point to: the share's pages with its root; for a
// shared record only the share's pages (none yet), never its database.
const linkTargets = (s: Source) => (s.record ? s.pages : [s.root, ...s.pages.filter((p) => p.id !== s.root.id)]);
const mutationInput = z.object({
  action: z.enum(["comment", "save", "create", "cells", "live"]),
  pageId: z.string().uuid(),
  rowId: z.string().uuid().optional(),
}).passthrough();
export async function mutateSharedContent(token: string, input: Parameters<typeof mutationInput.parse>[0]) {
  const b = mutationInput.parse(input);
  return await transaction(async () => {
    const s = await source(token, b.pageId, b.rowId);
    if (s.role === "viewer" || (b.action !== "comment" && s.role !== "editor"))
      throw new HttpError(403, "Dieser Link erlaubt diese Aktion nicht.");
    if (s.page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
    if (b.action !== "comment" && s.row?.access === "readonly")
      throw new HttpError(403, "Dieser Eintrag ist schreibgeschützt.");
    if (b.action === "comment" && (await moduleOff("comments"))) throw moduleOffError("comments");
    if (b.action === "live") return await liveSync(token, s, b);
    await limitShareRequests(token);
    if (b.action === "create") {
      // New records by guests: only public, writable properties.
      if (s.page.kind !== "database" || s.row)
        throw new HttpError(400, "Neue Einträge nur in Datenbanken.");
      const cells = await validatedCells(
        b.cells ?? {},
        s.fields,
        {},
        cellShare(token, s),
      );
      const rid = id();
      await orm.insert(rowsTable).values({
        id: rid,
        page_id: s.page.id,
        // Properties without a value get their default (#411); a guest is nobody's "Ersteller".
        cells: JSON.stringify(withDefaults(s.fields, cells, { creator: null })),
        position: sql`(select coalesce(max(${rowsTable.position}), 0) + 1 from ${rowsTable} where ${rowsTable.page_id} = ${s.page.id})`,
        created_by: null,
        updated_by: null,
      });
      await touchPage(s.page.id);
      await guestNotice(s.page.created_by, `Neuer Gasteintrag in „${s.page.title}“`, s.page.id);
      await rowCreated(null, s.page, rid);
      await audit("guest", "share.create", s.page.id, rid);
      return { ...(await sharedContent(token, b.pageId)), createdRowId: rid };
    }
    if (b.action === "cells") {
      // Single property changes, e.g. moving an entry in the calendar.
      if (!s.row) throw new HttpError(400, "Eintrag fehlt.");
      if (b.version !== s.version)
        throw new HttpError(
          409,
          "Der Eintrag wurde inzwischen geändert. Bitte neu laden.",
        );
      const cells = await validatedCells(b.cells ?? {}, s.fields, s.stored, cellShare(token, s));
      await guestCells(s.row.id, cells);
      await rowChanged(null, s.page, s.row.id, s.stored, cells, s.fields);
      await audit("guest", "share.cells", s.page.id, s.row.id);
      return await sharedContent(token, b.pageId, b.rowId);
    }
    if (b.action === "comment") {
      const name = z.string().trim().min(1).max(80).parse(b.name);
      const body = z.string().trim().min(1).max(MAX_COMMENT_TEXT).parse(b.body);
      await orm.insert(sharedCommentsTable).values({ id: id(), page_id: s.page.id, row_id: b.rowId || null, name, body, token });
      await guestNotice(s.page.created_by, `Neuer Gastkommentar auf „${s.page.title}“`, s.page.id);
      await audit("guest", "share.comment", s.page.id);
    } else {
      if (b.version !== s.version)
        throw new HttpError(
          409,
          "Die Seite wurde inzwischen geändert. Lade sie neu, bevor du erneut speicherst. Dein Entwurf bleibt hier erhalten.",
        );
      const title = z.string().trim().min(1).max(500).parse(b.title);
      // Live editing saves the content continuously; saving then only
      // changes the title or the properties.
      if (b.html === undefined && s.row) {
        const cells = await validatedCells(b.cells ?? {}, s.fields, s.stored, cellShare(token, s));
        await guestCells(s.row.id, cells);
        await rowChanged(null, s.page, s.row.id, s.stored, cells, s.fields);
      } else if (
        b.html !== undefined &&
        (s.page.kind === "document" || s.row)
      ) {
        const html = await writableHtml(
          z.string().max(2_000_000).parse(b.html),
          token,
          linkTargets(s),
          s.doc?.html || "",
        );
        const state = htmlState(html),
          doc = new Y.Doc();
        let canonical: string;
        try {
          Y.applyUpdate(doc, state);
          canonical = stateHtml(doc);
        } finally {
          doc.destroy();
        }
        if (s.row) {
          const cells = await validatedCells(b.cells ?? {}, s.fields, s.stored, cellShare(token, s));
          await orm.insert(rowSnapshotsTable).values({ id: id(), row_id: s.row.id, state: s.doc!.state!, html: s.doc!.html, created_by: "guest" });
          await orm
            .update(rowDocumentsTable)
            .set({ state, html: canonical, generation: id(), updated_at: nowText() })
            .where(eq(rowDocumentsTable.row_id, s.row.id));
          documentChanged(s.page.id, s.row.id);
          await guestCells(s.row.id, cells, canonical);
          await rowChanged(null, s.page, s.row.id, s.stored, cells, s.fields);
        } else {
          await orm.insert(snapshotsTable).values({
            id: id(),
            page_id: s.page.id,
            state: s.doc?.state || htmlState(s.doc?.html || ""),
            html: s.doc?.html || "",
            title: s.page.title,
            created_by: "guest",
          });
          await orm
            .update(documentsTable)
            .set({ state, html: canonical, generation: id(), updated_at: nowText() })
            .where(eq(documentsTable.page_id, s.page.id));
          documentChanged(s.page.id);
        }
      }
      await orm
        .update(pagesTable)
        .set({ title: s.row ? s.page.title : title, updated_at: nowText() })
        .where(eq(pagesTable.id, s.page.id));
      await audit("guest", "share.edit", s.page.id);
    }
    return await sharedContent(token, b.pageId, b.rowId);
  });
}

// Live editing (see modules/document-model/shared-live.ts). Without `update` it only pulls.
async function liveSync(
  token: string,
  s: Awaited<ReturnType<typeof source>>,
  input: z.output<typeof mutationInput>,
) {
  if (s.page.kind !== "document" && !s.row)
    throw new HttpError(
      400,
      "Nur Dokumente und Einträge sind live bearbeitbar.",
    );
  const b = z
    .object({
      pgen: z.string().max(100).optional(),
      update: z.string().max(8_000_000).optional(),
      vector: z.string().max(100_000).optional(),
    })
    .parse(input);
  const pages = linkTargets(s);
  const member = s.row
    ? (await ensureRowDocument(s.row))
    : (() => {
        const d = s.doc!;
        return {
          state: d.state || htmlState(d.html || ""),
          html: d.html || "",
          generation: d.generation,
        };
      })();
  const key = liveKey(token, s.page.id, s.row?.id);
  const stored = await loadLive(key);
  const projected = async () => await publishedHtml(member.html, token, s.pages, new Map());
  let doc: Y.Doc, pgen: string;
  // A projection that has grown fat with the history of guest edits (Yjs
  // keeps what was deleted) starts afresh; guests simply resynchronise.
  // A new generation of the members' document (a version restored) keeps
  // it: the projection only ever takes over their HTML, so a guest's
  // change made before still merges instead of being dropped (#943).
  if (!stored || stored.state.byteLength > MAX_LIVE_STATE) {
    ({ doc, pgen } = newProjection(await projected()));
  } else {
    doc = new Y.Doc();
    Y.applyUpdate(doc, stored.state);
    pgen = stored.pgen;
    // Member changes since the last exchange flow into the projection.
    if (stored.source_html !== member.html || stored.generation !== member.generation) applyHtml(doc, await projected());
  }
  let sourceHtml = member.html;
  try {
    if (b.update && b.pgen === pgen) {
      // Every update a guest sends counts, also one that changes nothing
      // visible (it could carry data outside the document).
      await limitLiveChanges(token);
      await takeAnonymousBudget(`live:${token}`, Math.ceil((b.update.length * 3) / 4), GUEST_LIVE_MB);
      const before = stateHtml(doc);
      const kept = Y.encodeStateAsUpdate(doc);
      Y.applyUpdate(doc, Buffer.from(b.update, "base64"));
      const after = stateHtml(doc);
      if (after === before) {
        // Nothing of the document changed: what else the update carried is
        // not kept in the projection.
        doc.destroy();
        doc = new Y.Doc();
        Y.applyUpdate(doc, kept);
      } else {
        // A link may grow a document only so far; what members wrote may
        // stay larger (the check is on growth, not on size).
        if (after.length > MAX_GUEST_DOCUMENT && after.length > before.length)
          throw new HttpError(413, "Das Dokument ist für die Bearbeitung über einen Link zu groß geworden.");
        const safe = await writableHtml(after, token, pages, member.html);
        const real = new Y.Doc();
        try {
          Y.applyUpdate(real, member.state);
          applyHtml(real, safe);
          const html = stateHtml(real),
            state = Y.encodeStateAsUpdate(real);
          if (html !== member.html) {
            if (s.row) {
              const recent = await orm
                .select({ id: rowSnapshotsTable.id })
                .from(rowSnapshotsTable)
                .where(and(eq(rowSnapshotsTable.row_id, s.row.id), gt(rowSnapshotsTable.created_at, nowText(Date.now() - 300_000))))
                .limit(1);
              if (!recent.length)
                await orm.insert(rowSnapshotsTable).values({ id: id(), row_id: s.row.id, state: member.state, html: member.html, created_by: "guest" });
              await orm.update(rowDocumentsTable).set({ state, html, updated_at: nowText() }).where(eq(rowDocumentsTable.row_id, s.row.id));
              await orm.update(rowsTable).set({ content: html, updated_at: nowText(), updated_by: null }).where(eq(rowsTable.id, s.row.id));
            } else {
              const recent = await orm
                .select({ id: snapshotsTable.id })
                .from(snapshotsTable)
                .where(and(eq(snapshotsTable.page_id, s.page.id), gt(snapshotsTable.created_at, nowText(Date.now() - 300_000))))
                .limit(1);
              if (!recent.length)
                await orm
                  .insert(snapshotsTable)
                  .values({ id: id(), page_id: s.page.id, state: member.state, html: member.html, title: s.page.title, created_by: "guest" });
              await orm.update(documentsTable).set({ state, html, updated_at: nowText() }).where(eq(documentsTable.page_id, s.page.id));
            }
            await touchPage(s.page.id);
            // Members with the page open see the guest's change at once.
            documentChanged(s.page.id, s.row?.id);
            sourceHtml = html;
          }
        } finally {
          real.destroy();
        }
      }
    }
    await saveLive(key, {
      state: Y.encodeStateAsUpdate(doc),
      source_html: sourceHtml,
      generation: member.generation,
      pgen,
    });
    const reset = !!b.pgen && b.pgen !== pgen;
    return {
      pgen,
      reset,
      update: Buffer.from(
        Y.encodeStateAsUpdate(
          doc,
          b.vector && !reset ? Buffer.from(b.vector, "base64") : undefined,
        ),
      ).toString("base64"),
      version: (await source(token, s.page.id, s.row?.id)).version,
    };
  } finally {
    doc.destroy();
  }
}

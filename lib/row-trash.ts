import { z } from "zod";
import { linkedTitles, recordTitle } from "./record-title";
import { purgeRecordInk } from "./page-ink-store";
import { all, id, one, run, nowText, daysAgoText, sql } from "./db";
import { HttpError } from "./auth";
import { requirePage } from "./permissions";
import { lockedPageIds, requireUnlocked } from "./journal-extras";
import { maintainRowOrders } from "./row-order-server";
import { reindexRowTasks } from "./doc-tasks";
import { rowGrants, storedRoleResolver, type RowGrant } from "./row-access";
import { keepTrashHead, readTrashHead, trashHead, TRASH_WITH_HEADS, type TrashHead } from "./row-trash-head";
import { raiseTicketCounter } from "./ticket-numbers";
import { contentLocale, ct } from "./content-locale";
import type { Field, Identity, Page, Role } from "./types";
import { filterAsync, mapAsync } from "./each-async";
import { returnRowActivity, takeRowActivity, type TrashedActivity } from "./row-activity";
import { withRowActivity } from "./row-activity-context";
import { afterTransaction } from "./db-driver/context";
import { pagesChanged } from "./workspace-live";
import { returnRecordEntries, takeRecordEntries, type TrashedEntries } from "./record-entries-trash";
import { purgeRecordSubPages, restoreRecordSubPages, trashRecordSubPages, type TrashedSubPages } from "./record-pages";

// Deleted records keep their content, document and comments in the trash so
// they can be restored under the same id (relations pointing at them work
// again). Entries are purged after ROW_TRASH_DAYS.
export const ROW_TRASH_DAYS = 30;
type Payload = {
  row: Record<string, unknown>;
  document: { state: string; html: string; generation: string } | null;
  comments: Record<string, unknown>[];
  grants?: RowGrant[];
  // Removed with the record by the foreign keys; kept so a restore is
  // lossless (entries trashed before have none).
  snapshots?: { id: string; state: string; html: string; created_by: string | null; created_at: string; kind: string }[];
  sharedComments?: Record<string, unknown>[];
  reactions?: Record<string, unknown>[];
  // Its sub-pages, moved to the trash with it (#231, lib/record-pages.ts).
  subPages?: TrashedSubPages;
  // Its activity (#1091, lib/row-activity.ts); none before schema 201.
  activity?: TrashedActivity;
  // Its calls, meetings, notes and attached mails (#1440).
  entries?: TrashedEntries;
};
// Called inside the command transaction instead of deleting a record directly.
export async function trashRow(user: Identity, page: Page, rowId: string) {
  const row = await one<Record<string, unknown> & { cells: string }>(
    "SELECT * FROM rows WHERE id=? AND page_id=?",
    rowId,
    page.id,
  );
  if (!row) return;
  const doc = await one<{ state: Uint8Array; html: string; generation: string }>(
    "SELECT state,html,generation FROM row_documents WHERE row_id=?",
    rowId,
  );
  const fields = JSON.parse(
    (await one<{ fields: string }>(
      "SELECT fields FROM databases WHERE page_id=?",
      page.id,
    ))?.fields || "[]",
  ) as Field[];
  // Its sub-pages first, while the record's rules still decide about them.
  const subPages = await trashRecordSubPages(user, page, rowId, nowText());
  const payload: Payload = {
    ...(subPages ? { subPages } : {}),
    row,
    document: doc
      ? {
          state: Buffer.from(doc.state).toString("base64"),
          html: doc.html,
          generation: doc.generation,
        }
      : null,
    comments: await all(
      "SELECT * FROM comments WHERE page_id=? AND row_id=?",
      page.id,
      rowId,
    ),
    grants: await rowGrants(rowId),
    snapshots: (await all<{ id: string; state: Uint8Array; html: string; created_by: string | null; created_at: string; kind: string }>(
      "SELECT id,state,html,created_by,created_at,kind FROM row_snapshots WHERE row_id=?",
      rowId,
    )).map((s) => ({ ...s, state: Buffer.from(s.state).toString("base64") })),
    sharedComments: await all(
      "SELECT id,name,body,resolved,created_at,token FROM shared_comments WHERE page_id=? AND row_id=?",
      page.id,
      rowId,
    ),
    reactions: await all(
      "SELECT r.comment_id,r.user_id,r.emoji,r.created_at FROM comment_reactions r JOIN comments c ON c.id=r.comment_id WHERE c.page_id=? AND c.row_id=?",
      page.id,
      rowId,
    ),
    activity: await takeRowActivity(rowId),
    entries: await takeRecordEntries(rowId),
  };
  const cells = JSON.parse(row.cells) as Record<string, unknown>;
  // Everybody who sees the trash reads the title: linked records are named
  // for each of them (listRowTrash), not with the rights of who deletes.
  const linked = fields[0]?.type === "relation" ? { relationPage: fields[0].relationPage, ids: [cells[fields[0].id]].flat().slice(0, 10) } : undefined;
  await run(
    "INSERT INTO row_trash(id,page_id,workspace_id,title,payload,deleted_by) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET page_id=excluded.page_id,workspace_id=excluded.workspace_id,title=excluded.title,payload=excluded.payload,deleted_by=excluded.deleted_by,deleted_at=excluded.deleted_at",
    rowId,
    page.id,
    page.workspace_id,
    (await recordTitle(fields, cells)).slice(0, 300) ||
      ct("Ohne Titel", "Untitled"),
    JSON.stringify(payload),
    user.id,
  );
  await keepTrashHead(rowId, { ...trashHead(payload), linked });
  await run("DELETE FROM comments WHERE page_id=? AND row_id=?", page.id, rowId);
  await run("DELETE FROM rows WHERE id=? AND page_id=?", rowId, page.id);
}

// The workspace's trashed records this person may see, newest first.
async function trashedRecords(user: Identity, workspaceId: string, limit = "") {
  // Not even the titles of records behind a journal PIN.
  const locked = await lockedPageIds(user, workspaceId);
  const entries = await all<{ id: string; head: string | null; page_id: string; title: string; deleted_at: string }>(
    `SELECT t.id,t.deleted_at,t.page_id,t.title,h.head FROM ${TRASH_WITH_HEADS}
     JOIN pages p ON p.id=t.page_id WHERE t.workspace_id=? AND p.deleted_at IS NULL
     ORDER BY t.deleted_at DESC${limit}`,
    workspaceId,
  );
  const pages = new Map<string, { page: Page; role: Awaited<ReturnType<typeof storedRoleResolver>> } | null>();
  const out: { id: string; title: string; deletedAt: string; page: Page; head: TrashHead; role: Role }[] = [];
  for (const e of entries) {
    if (locked.has(e.page_id)) continue;
    if (!pages.has(e.page_id)) {
      const page = await one<Page>("SELECT * FROM pages WHERE id=?", e.page_id);
      pages.set(e.page_id, page ? { page, role: await storedRoleResolver(user, page) } : null);
    }
    const at = pages.get(e.page_id);
    if (!at) continue;
    const head = await readTrashHead(e);
    const role = head && at.role(head.row, head.grants);
    if (role) out.push({ id: e.id, title: e.title, deletedAt: e.deleted_at, page: at.page, head, role });
  }
  return out;
}
export async function listRowTrash(user: Identity, workspaceId: string) {
  const names = new Map<string, string>();
  return await mapAsync(await trashedRecords(user, workspaceId, " LIMIT 500"), async (r) => ({
    id: r.id,
    title: (r.head.linked && (await linkedTitles(r.head.linked, r.head.linked.ids, contentLocale(), { reader: user, names })).join(", ").slice(0, 300)) || r.title,
    pageId: r.page.id,
    pageTitle: r.page.title,
    deletedAt: r.deletedAt,
  }));
}
// All of those this person may delete for good, however many there are.
export async function purgeableRecords(user: Identity, workspaceId: string) {
  const writable = new Map<string, boolean>();
  return await filterAsync(await trashedRecords(user, workspaceId), async ({ page, role }) => {
    if (role === "viewer") return false;
    if (!writable.has(page.id))
      writable.set(
        page.id,
        await writablePage(user, page.id).then(
          () => true,
          (error) => {
            if (!(error instanceof HttpError)) throw error;
            return false;
          },
        ),
      );
    return writable.get(page.id)!;
  });
}

const input = z.object({ trashId: z.string().uuid() });
async function writablePage(user: Identity, pageId: string) {
  const page = await requirePage(user, pageId, true);
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  await requireUnlocked(user, page);
  return page;
}
async function entry(user: Identity, raw: unknown) {
  const { trashId } = input.parse(raw);
  const found = await one<{ id: string; head: string | null; page_id: string; deleted_by: string | null; deleted_at: string }>(
    `SELECT t.id,t.page_id,t.deleted_by,t.deleted_at,h.head FROM ${TRASH_WITH_HEADS} WHERE t.id=?`,
    trashId,
  );
  if (!found) throw new HttpError(404, "Eintrag nicht im Papierkorb.");
  const page = await writablePage(user, found.page_id);
  const head = await readTrashHead(found);
  const role = head && (await storedRoleResolver(user, page))(head.row, head.grants);
  if (!role) throw new HttpError(404, "Eintrag nicht im Papierkorb.");
  if (role === "viewer")
    throw new HttpError(403, "Dieser Eintrag ist für dich schreibgeschützt.");
  return { trashId, page, head, deletedBy: found.deleted_by, deletedAt: Date.parse(`${String(found.deleted_at).replace(" ", "T")}Z`) || Date.now() };
}
export async function restoreTrashedRow(user: Identity, raw: unknown) {
  const { trashId, page, deletedBy, deletedAt } = await entry(user, raw);
  const payload = JSON.parse((await one<{ payload: string }>("SELECT payload FROM row_trash WHERE id=?", trashId))!.payload) as Payload;
  if (await one("SELECT 1 FROM rows WHERE id=?", trashId))
    throw new HttpError(
      409,
      "Ein Eintrag mit dieser Kennung existiert bereits.",
    );
  const r = payload.row;
  // Two-way relations sync the other side on insert, which fails for a
  // linked record deleted meanwhile: that link is dropped, as the other
  // side already dropped it when this record was deleted.
  const cells = JSON.parse(String(r.cells)) as Record<string, unknown>;
  const twoWay = new Set(
    (await all<{ field_id: string }>("SELECT field_id FROM relation_endpoints WHERE page_id=?", page.id)).map((e) => e.field_id),
  );
  const fields = JSON.parse(
    (await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))?.fields || "[]",
  ) as Field[];
  for (const f of fields) {
    if (f.type !== "relation" || !twoWay.has(f.id) || !Array.isArray(cells[f.id])) continue;
    cells[f.id] = await filterAsync(
      cells[f.id] as unknown[],
      async (target) =>
        typeof target === "string" &&
        ((f.relationPage === page.id && target === trashId) ||
          !!(await one("SELECT 1 FROM rows WHERE id=? AND page_id=?", target, f.relationPage || ""))),
    );
  }
  // A restored record is a change of its database (#369); the command names
  // only the record, so whoever has the database open hears it here.
  afterTransaction(() => pagesChanged([page.id]));
  await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), page.id);
  // The ticket number comes back too (unless another record took it); new
  // records continue after it, also when the counter was set lower since
  // ("Nächste Nummer", a takeover, #1087).
  const number =
    Number.isInteger(r.number) && !(await one("SELECT 1 FROM rows WHERE page_id=? AND number=?", page.id, r.number as number))
      ? (r.number as number)
      : null;
  if (number) await raiseTicketCounter(page.id, number);
  // Its activity comes back, with "deleted" and "restored" (#1091).
  await returnRowActivity(trashId, payload.activity);
  await withRowActivity({ k: "restore", by: deletedBy, at: deletedAt }, () => run(
    "INSERT INTO rows(id,page_id,cells,position,created_at,updated_at,created_by,updated_by,content,icon,cover,recurrence,access,number,repeat) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    trashId,
    page.id,
    JSON.stringify(cells),
    Number(r.position) || 0,
    String(r.created_at || ""), nowText(),
    (r.created_by as string | null) ?? null,
    user.id,
    String(r.content || ""),
    String(r.icon || ""),
    String(r.cover || ""),
    String(r.recurrence || ""),
    ["readonly", "private"].includes(String(r.access))
      ? String(r.access)
      : "inherit",
    number,
    String(r.repeat || ""),
  ), user.id);
  await returnRecordEntries(page.id, trashId, payload.entries);
  for (const g of payload.grants || [])
    await run(
      "INSERT INTO row_grants(row_id,user_id,group_id,role) VALUES(?,?,?,?) ON CONFLICT DO NOTHING",
      trashId,
      g.user_id,
      g.group_id,
      g.role,
    );
  if (payload.document)
    await run(
      "INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)",
      trashId,
      Buffer.from(payload.document.state, "base64"),
      payload.document.html,
      id(),
    );
  for (const c of payload.comments)
    await run(
      "INSERT INTO comments(id,page_id,row_id,author_id,body,resolved,created_at,rich_body,version,edited_at,locked_at,removed_by,removed_at,kind,external_from,mail_original,import_author,import_ref,internal,system) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
      String(c.id),
      page.id,
      trashId,
      (c.author_id as string | null) ?? null,
      String(c.body),
      Number(c.resolved) || 0,
      String(c.created_at || ""),
      // Formatted comments (#450); deleted before schema 125: none.
      typeof c.rich_body === "string" ? c.rich_body : null,
      // Edits (#450); deleted before schema 126: none.
      Number(c.version) > 0 ? Number(c.version) : 1,
      typeof c.edited_at === "string" ? c.edited_at : null,
      // Locked or removed (#1090): stays so after the trash.
      typeof c.locked_at === "string" ? c.locked_at : null,
      typeof c.removed_by === "string" ? c.removed_by : null,
      typeof c.removed_at === "string" ? c.removed_at : null,
      // Replies to requesters and their answers (#1093).
      c.kind === "external_reply" || c.kind === "external_answer" ? c.kind : null,
      typeof c.external_from === "string" ? c.external_from : null,
      typeof c.mail_original === "string" ? c.mail_original : null,
      // Imported comments (#1263): their original author's name.
      typeof c.import_author === "string" ? c.import_author : null,
      // Notes of a ticket import (#1285): external id, internal, system line.
      typeof c.import_ref === "string" ? c.import_ref : null,
      Number(c.internal) === 1 ? 1 : null,
      Number(c.system) === 1 ? 1 : null,
    );
  for (const c of payload.reactions || [])
    await run(
      // Not for people deleted meanwhile.
      "INSERT INTO comment_reactions(comment_id,user_id,emoji,created_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM users WHERE id=?) AND EXISTS(SELECT 1 FROM comments WHERE id=?) ON CONFLICT DO NOTHING",
      String(c.comment_id),
      String(c.user_id),
      String(c.emoji),
      Number(c.created_at) || Date.now(),
      String(c.user_id),
      String(c.comment_id),
    );
  for (const c of payload.sharedComments || [])
    await run(
      "INSERT INTO shared_comments(id,page_id,row_id,name,body,resolved,created_at,token) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
      String(c.id),
      page.id,
      trashId,
      String(c.name),
      String(c.body),
      Number(c.resolved) || 0,
      String(c.created_at || ""),
      typeof c.token === "string" ? c.token : null,
    );
  for (const s of payload.snapshots || [])
    await run(
      "INSERT INTO row_snapshots(id,row_id,state,html,created_by,created_at,kind) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
      s.id,
      trashId,
      Buffer.from(s.state, "base64"),
      s.html,
      s.created_by ?? null,
      s.created_at,
      s.kind || "auto",
    );
  await run("DELETE FROM row_trash WHERE id=?", trashId);
  await restoreRecordSubPages(payload.subPages);
  await maintainRowOrders(page.id);
  // Its tasks went with it (lib/db.ts, schema 76): back into "My tasks".
  await reindexRowTasks(user, page, [trashId]);
  return { ok: true, pageId: page.id, rowId: trashId };
}
export async function purgeTrashedRow(user: Identity, raw: unknown) {
  const { trashId, page, head } = await entry(user, raw);
  await purgeRecords([{ id: trashId, page, head }]);
  return { ok: true };
}
export async function purgeRecords(records: { id: string; page: Page; head: TrashHead }[]) {
  if (!records.length) return;
  for (let i = 0; i < records.length; i += 500)
    await run(`DELETE FROM row_trash WHERE id IN ${sql.jsonValues()}`, JSON.stringify(records.slice(i, i + 500).map((r) => r.id)));
  // Their handwriting goes with them (#812).
  await purgeRecordInk();
  for (const r of records) await purgeRecordSubPages(r.page.workspace_id, r.head.subPages);
}
export async function expireRowTrash(days = ROW_TRASH_DAYS) {
  const expired = Number(
    (await run(
      "DELETE FROM row_trash WHERE deleted_at<?",
      daysAgoText(days),
    )).changes,
  );
  if (expired) await purgeRecordInk();
  return expired;
}

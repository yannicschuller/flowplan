import { z } from "zod";
import { isCellText } from "@/modules/database-model/empty-value";
import { purgeRecordInk } from "@/modules/document-model/page-ink-surfaces";
import { all, id, one, run, nowText, daysAgoText, sql } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole, requirePage } from "@/modules/workspaces/permissions";
import { lockedPageIds, requireUnlocked } from "@/modules/page-locks/page-locks";
import { maintainRowOrders } from "./row-order-maintain";
import { reindexRowTasks } from "./record-hooks";
import { rowGrants } from "@/modules/record-access/row-access";
import { trashedRole, type Payload } from "./trashed-role";
import { cellText } from "@/modules/shared/cell-text";
import { raiseTicketCounter } from "@/modules/database-model/ticket-numbers";
import { ct } from "@/modules/platform/content-locale";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { filterAsync } from "@/modules/shared/each-async";
import { returnRowActivity, takeRowActivity } from "./row-activity";
import { withRowActivity } from "@/modules/platform/row-activity-context";
import { returnRecordEntries, takeRecordEntries } from "./record-entries-trash";
import { purgeRecordSubPages, restoreRecordSubPages, trashRecordSubPages } from "./record-pages";

export { trashedRole };

// Deleted records keep their content, document and comments in the trash so
// they can be restored under the same id (relations pointing at them work
// again). Entries are purged after ROW_TRASH_DAYS.
export const ROW_TRASH_DAYS = 30;
// Called inside the command transaction instead of deleting a record directly.
export async function trashRow(user: Identity, page: Page, rowId: string) {
  // Locked first: a history entry written meanwhile (record-entries.ts) is in what is read below.
  const row = await one<Payload["row"]>(
    `SELECT * FROM rows WHERE id=? AND page_id=?${sql.forUpdate()}`,
    rowId,
    page.id,
  );
  if (!row) return;
  const doc = await one<{ state: Uint8Array; html: string; generation: string }>(
    "SELECT state,html,generation FROM row_documents WHERE row_id=?",
    rowId,
  );
  const fields: Field[] = JSON.parse(
    (await one<{ fields: string }>(
      "SELECT fields FROM databases WHERE page_id=?",
      page.id,
    ))?.fields || "[]",
  );
  // Its sub-pages first, while the record's rules still decide about them.
  const subPages = await trashRecordSubPages(user, page, rowId, nowText());
  const payload: Payload = {
    ...(!!subPages && { subPages }),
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
  await run(
    "INSERT INTO row_trash(id,page_id,workspace_id,title,payload,deleted_by) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET page_id=excluded.page_id,workspace_id=excluded.workspace_id,title=excluded.title,payload=excluded.payload,deleted_by=excluded.deleted_by,deleted_at=excluded.deleted_at",
    rowId,
    page.id,
    page.workspace_id,
    cellText(JSON.parse(row.cells)[fields[0]?.id || "title"]).slice(0, 300) ||
      ct("Ohne Titel", "Untitled"),
    JSON.stringify(payload),
    user.id,
  );
  await run("DELETE FROM comments WHERE page_id=? AND row_id=?", page.id, rowId);
  await run("DELETE FROM rows WHERE id=? AND page_id=?", rowId, page.id);
}

export async function listRowTrash(user: Identity, workspaceId: string) {
  // Not even the titles of records behind a journal PIN.
  const locked = await lockedPageIds(user, workspaceId);
  return (await filterAsync(await all<
    Page & {
      trash_id: string;
      trash_title: string;
      deleted_at: string;
      payload: string;
    }
  >(
    `SELECT p.*,t.id trash_id,t.title trash_title,t.deleted_at,t.payload FROM row_trash t
     JOIN pages p ON p.id=t.page_id WHERE t.workspace_id=? AND p.deleted_at IS NULL
     ORDER BY t.deleted_at DESC LIMIT 500`,
    workspaceId,
  ), 
      async (p) =>
        await pageRole(user, p) &&
        !locked.has(p.id) &&
        await trashedRole(user, p, JSON.parse(p.payload)),
    ))
    .map((p) => ({
      id: p.trash_id,
      title: p.trash_title,
      pageId: p.id,
      pageTitle: p.title,
      deletedAt: p.deleted_at,
    }));
}

const input = z.object({ trashId: z.string().uuid() });
async function entry(user: Identity, raw: Parameters<typeof input.parse>[0]) {
  const { trashId } = input.parse(raw);
  const found = await one<{ page_id: string; payload: string; deleted_by: string | null; deleted_at: string }>(
    "SELECT page_id,payload,deleted_by,deleted_at FROM row_trash WHERE id=?",
    trashId,
  );
  if (!found) throw new HttpError(404, "Eintrag nicht im Papierkorb.");
  const page = await requirePage(user, found.page_id, true);
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  await requireUnlocked(user, page);
  const payload: Payload = JSON.parse(found.payload);
  const role = await trashedRole(user, page, payload);
  if (!role) throw new HttpError(404, "Eintrag nicht im Papierkorb.");
  if (role === "viewer")
    throw new HttpError(403, "Dieser Eintrag ist für dich schreibgeschützt.");
  return { trashId, page, payload, deletedBy: found.deleted_by, deletedAt: Date.parse(`${String(found.deleted_at).replace(" ", "T")}Z`) || Date.now() };
}
export async function restoreTrashedRow(user: Identity, raw: Parameters<typeof input.parse>[0]) {
  const { trashId, page, payload, deletedBy, deletedAt } = await entry(user, raw);
  if (await one("SELECT 1 FROM rows WHERE id=?", trashId))
    throw new HttpError(
      409,
      "Ein Eintrag mit dieser Kennung existiert bereits.",
    );
  const r = payload.row;
  // Two-way relations sync the other side on insert, which fails for a
  // linked record deleted meanwhile: that link is dropped, as the other
  // side already dropped it when this record was deleted.
  const cells: Row["cells"] = JSON.parse(String(r.cells));
  const twoWay = new Set(
    (await all<{ field_id: string }>("SELECT field_id FROM relation_endpoints WHERE page_id=?", page.id)).map((e) => e.field_id),
  );
  const fields: Field[] = JSON.parse(
    (await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))?.fields || "[]",
  );
  for (const f of fields) {
    if (f.type !== "relation" || !twoWay.has(f.id)) continue;
    const links = cells[f.id];
    if (!Array.isArray(links)) continue;
    cells[f.id] = await filterAsync(
      links,
      async (target) =>
        isCellText(target) &&
        ((f.relationPage === page.id && target === trashId) ||
          !!(await one("SELECT 1 FROM rows WHERE id=? AND page_id=?", target, f.relationPage || ""))),
    );
  }
  // A restored record is a change of its database (#369).
  await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), page.id);
  // The ticket number comes back too (unless another record took it); new
  // records continue after it, also when the counter was set lower since
  // ("Nächste Nummer", a takeover, #1087).
  const number =
    r.number != null && Number.isInteger(r.number) && !(await one("SELECT 1 FROM rows WHERE page_id=? AND number=?", page.id, r.number))
      ? r.number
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
    r.created_by ?? null,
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
      c.author_id ?? null,
      String(c.body),
      Number(c.resolved) || 0,
      String(c.created_at || ""),
      // Formatted comments (#450); deleted before schema 125: none.
      isCellText(c.rich_body) ? c.rich_body : null,
      // Edits (#450); deleted before schema 126: none.
      Number(c.version) > 0 ? Number(c.version) : 1,
      isCellText(c.edited_at) ? c.edited_at : null,
      // Locked or removed (#1090): stays so after the trash.
      isCellText(c.locked_at) ? c.locked_at : null,
      isCellText(c.removed_by) ? c.removed_by : null,
      isCellText(c.removed_at) ? c.removed_at : null,
      // Replies to requesters and their answers (#1093).
      c.kind === "external_reply" || c.kind === "external_answer" ? c.kind : null,
      isCellText(c.external_from) ? c.external_from : null,
      isCellText(c.mail_original) ? c.mail_original : null,
      // Imported comments (#1263): their original author's name.
      isCellText(c.import_author) ? c.import_author : null,
      // Notes of a ticket import (#1285): external id, internal, system line.
      isCellText(c.import_ref) ? c.import_ref : null,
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
      c.token ?? null,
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
  // Its tasks went with it (modules/platform/db.ts, schema 76): back into "My tasks".
  await reindexRowTasks(user, page, [trashId]);
  return { ok: true, pageId: page.id, rowId: trashId };
}
export async function purgeTrashedRow(user: Identity, raw: Parameters<typeof input.parse>[0]) {
  const { trashId, page, payload } = await entry(user, raw);
  await run("DELETE FROM row_trash WHERE id=?", trashId);
  // Its handwriting goes with it (#812).
  await purgeRecordInk();
  await purgeRecordSubPages(page.workspace_id, payload.subPages);
  return { ok: true };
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

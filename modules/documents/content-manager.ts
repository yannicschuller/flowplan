// The content manager (#806, GET /api/content): the pages of a space or of
// the whole workspace that need upkeep, one filter at a time –
//   stale     not edited for N months,
//   unowned   no owner, or the owner left the workspace (or was disabled),
//   overdue   the review date has come ("Überfällige Prüfungen"),
//   archived  the archived pages (each archived page once, with the number
//             of sub-pages archived with it) – the space's "Archiv".
// Bulk actions go through pages.bulk (archive, unarchive, owner, review).
//
// Who may open it: for a space the people who manage it (workspace owners,
// the space's owner); for the whole workspace its owners. The archive of
// a space is open to every member. Either way it lists only pages the
// person may read (journal PINs and guests as in the search), and says per
// page whether they may change it.
import { z } from "zod";
import { eq } from "drizzle-orm";
import { all, daysAgoText, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { HttpError } from "@/modules/platform/http-error";
import { isGuest, memberRole, pageRole, workspaceRoles } from "@/modules/workspaces/permissions";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { canManageSpace } from "@/modules/workspaces/space-manage";
import type { Identity, Page, Space } from "@/modules/shared/types";

export const CONTENT_FILTERS = ["stale", "unowned", "overdue", "archived"] as const;
export type ContentFilter = (typeof CONTENT_FILTERS)[number];
// At most this many candidates are looked at per request; the list is
// paginated over the readable ones among them.
const CANDIDATES = 5000;
export const CONTENT_PAGE_SIZE = 50;

export const contentQuery = z.object({
  workspaceId: z.uuid(),
  spaceId: z.uuid().optional(),
  filter: z.enum(CONTENT_FILTERS).default("stale"),
  // "Nicht bearbeitet seit N Monaten".
  months: z.coerce.number().int().min(1).max(120).default(6),
  offset: z.coerce.number().int().min(0).max(CANDIDATES).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(CONTENT_PAGE_SIZE),
});
export type ContentQuery = z.infer<typeof contentQuery>;

export type ContentItem = {
  id: string;
  title: string;
  icon: string;
  kind: string;
  spaceId: string;
  // Titles of the readable pages above it, outermost first.
  path: string[];
  updatedAt: string;
  ownerId: string | null;
  ownerName: string | null;
  // The owner is no longer an active member of the workspace.
  ownerGone: boolean;
  reviewAt: string | null;
  reviewEveryDays: number | null;
  verifiedAt: string | null;
  archivedAt: string | null;
  archivedBy: string | null;
  // Archived: how many sub-pages were archived with it.
  subPages: number;
  editable: boolean;
};

// Whether the person may open the list asked for (403 otherwise).
async function requireAccess(user: Identity, q: ContentQuery) {
  const role = await memberRole(user, q.workspaceId);
  if (!role) throw new HttpError(403, "Keine Berechtigung für diesen Arbeitsbereich.");
  if (q.spaceId) {
    // Raw: a whole space, it goes to canManageSpace.
    const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=? AND deleted_at IS NULL", q.spaceId, q.workspaceId);
    if (!space) throw new HttpError(404, "Bereich nicht gefunden.");
    if (q.filter === "archived") return;
    if (!(await canManageSpace(user, space))) throw new HttpError(403, "Nur wer den Bereich verwaltet, sieht seine Inhaltspflege.");
    return;
  }
  if (role !== "owner") throw new HttpError(403, "Nur Besitzer des Arbeitsbereichs sehen die Inhaltspflege des ganzen Arbeitsbereichs.");
}

type Row = Page & { owner_name: string | null; owner_active: number | null; archived_by_name: string | null };

export async function listContent(user: Identity, input: z.input<typeof contentQuery>, now = Date.now()) {
  const q = contentQuery.parse(input);
  await requireAccess(user, q);
  const today = new Date(now).toISOString().slice(0, 10);
  const where: string[] = [
    "p.workspace_id=?",
    "p.deleted_at IS NULL",
    "COALESCE(p.synced,0)=0",
    "p.template_draft IS NULL",
    "EXISTS(SELECT 1 FROM spaces s WHERE s.id=p.space_id AND s.deleted_at IS NULL)",
  ];
  const args: (string | number)[] = [q.workspaceId];
  if (q.spaceId) {
    where.push("p.space_id=?");
    args.push(q.spaceId);
  }
  let order = "p.updated_at,p.id";
  if (q.filter === "archived") {
    // Each archived page once: not the sub-pages archived with it.
    where.push("p.archived_at IS NOT NULL");
    where.push("NOT EXISTS(SELECT 1 FROM pages a WHERE a.id=p.parent_id AND a.archived_at=p.archived_at)");
    order = "p.archived_at DESC,p.title,p.id";
  } else {
    where.push("p.archived_at IS NULL");
    if (q.filter === "overdue") {
      where.push("p.review_at IS NOT NULL AND p.review_at<=?");
      args.push(today);
      order = "p.review_at,p.title,p.id";
    } else {
      // Journal days are not knowledge pages to look after.
      where.push("p.journal_date IS NULL");
      if (q.filter === "stale") {
        where.push("p.updated_at<?");
        args.push(daysAgoText(Math.round(q.months * 30.44)));
      } else where.push("(p.owner_id IS NULL OR NOT EXISTS(SELECT 1 FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=p.workspace_id AND m.user_id=p.owner_id AND u.disabled=0))");
    }
  }
  // Raw: whole pages (they go to pageRole and the list), with filters put
  // together at run time.
  const rows = await all<Row>(
    `SELECT p.*,o.name owner_name,
       (SELECT 1 FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=p.workspace_id AND m.user_id=p.owner_id AND u.disabled=0) owner_active,
       ab.name archived_by_name
     FROM pages p LEFT JOIN users o ON o.id=p.owner_id LEFT JOIN users ab ON ab.id=p.archived_by
     WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ${CANDIDATES}`,
    ...args,
  );
  // Only what the person may read (as the search: journal PINs, workflow
  // pages not for guests).
  await workspaceRoles(user, q.workspaceId);
  const locked = await lockedPageIds(user, q.workspaceId);
  const guest = await isGuest(user, q.workspaceId);
  const roles = new Map<string, string | null>();
  const readable: Row[] = [];
  for (const row of rows) {
    if (locked.has(row.id) || (guest && row.kind === "workflow")) continue;
    const role = await pageRole(user, row);
    if (!role) continue;
    roles.set(row.id, role);
    readable.push(row);
  }
  const slice = readable.slice(q.offset, q.offset + q.limit);
  // Paths: the readable pages above, from one list of the workspace.
  const tree = new Map(
    (await orm
      .select({
        id: pagesTable.id,
        parent_id: pagesTable.parent_id,
        title: pagesTable.title,
        workspace_id: pagesTable.workspace_id,
        space_id: pagesTable.space_id,
        parent_row_id: pagesTable.parent_row_id,
        deleted_at: pagesTable.deleted_at,
        kind: pagesTable.kind,
        created_by: pagesTable.created_by,
        template_draft: pagesTable.template_draft,
      })
      .from(pagesTable)
      .where(eq(pagesTable.workspace_id, q.workspaceId))).map((p) => [p.id, p]),
  );
  const items: ContentItem[] = [];
  for (const row of slice) {
    const path: string[] = [];
    let parent = row.parent_id ? tree.get(row.parent_id) : undefined;
    while (parent && path.length < 20) {
      if (!parent.workspace_id || !(await pageRole(user, { ...parent, workspace_id: parent.workspace_id, created_by: parent.created_by ?? "" }))) break;
      path.unshift(parent.title);
      parent = parent.parent_id ? tree.get(parent.parent_id) : undefined;
    }
    const subPages =
      q.filter === "archived" && row.archived_at
        ? Number(
            // Raw: WITH RECURSIVE has no builder form.
            (await one<{ n: number }>(
              `WITH RECURSIVE tree(id) AS (SELECT id FROM pages WHERE id=? UNION ALL SELECT p.id FROM pages p JOIN tree t ON p.parent_id=t.id WHERE p.archived_at=? AND p.deleted_at IS NULL)
               SELECT COUNT(*) n FROM tree`,
              row.id,
              row.archived_at,
            ))?.n ?? 1,
          ) - 1
        : 0;
    const role = roles.get(row.id);
    items.push({
      id: row.id,
      title: row.title,
      icon: row.icon,
      kind: row.kind,
      spaceId: row.space_id,
      path,
      updatedAt: row.updated_at,
      ownerId: row.owner_id ?? null,
      ownerName: row.owner_id ? row.owner_name : null,
      ownerGone: !!row.owner_id && !row.owner_active,
      reviewAt: row.review_at ?? null,
      reviewEveryDays: row.review_every_days ?? null,
      verifiedAt: row.verified_at ?? null,
      archivedAt: row.archived_at ?? null,
      archivedBy: row.archived_at ? row.archived_by_name : null,
      subPages: Math.max(0, subPages),
      editable: (role === "editor" || role === "owner") && user.apiScope !== "read",
    });
  }
  return {
    filter: q.filter,
    items,
    total: readable.length,
    // Where the next page starts, null at the end.
    next: q.offset + q.limit < readable.length ? q.offset + q.limit : null,
    // More candidates than looked at: the total is a lower bound.
    capped: rows.length >= CANDIDATES,
  };
}

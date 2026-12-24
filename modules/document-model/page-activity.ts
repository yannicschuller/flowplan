// Who looked at a page and when, what changed since one's own last visit,
// and following pages: followers get one notification per page until they
// look again (and, with e-mail on, it lands in the e-mail summary).
import { and, count, desc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { all, id, one, run, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { groupMembersTable } from "@/modules/platform/db-schema/group-members";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { pageEditsTable } from "@/modules/platform/db-schema/page-edits";
import { pageFollowsTable } from "@/modules/platform/db-schema/page-follows";
import { pageVisitsTable } from "@/modules/platform/db-schema/page-visits";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { pageRole } from "@/modules/workspaces/permissions";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { compareParagraphs, htmlParagraphs, type TextChange } from "@/modules/document-model/text-diff";
import type { Identity, Page } from "@/modules/shared/types";
import { notificationOn } from "@/modules/platform/notification-kinds";
import { filterAsync } from "@/modules/shared/each-async";
import { recordSearchVisit } from "@/modules/document-model/search-visits";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";

// Commands that change a page's content (`pageId`): recorded as an edit
// (modules/document-model/page-activity.ts); "My activity" counts them from the activity log
// (modules/home/my-activity.ts).
export const editActions = new Set([
  "document.sync",
  "database.update",
  "database.settings",
  "study.settings",
  "survey.save",
  "row.schedule",
  "timeline.cascade",
  "timeline.link",
  "timeline.unlink",
  "timeline.restore",
  "row.move",
  "rows.bulk",
  "rows.linkCheck",
  "rows.transfer",
  "row.create",
  "row.document.sync",
  "rows.import",
  "row.update",
  "row.delete",
  "whiteboard.sync",
  "notebook.sheet.add",
  "notebook.sheet.duplicate",
  "notebook.sheet.delete",
  "notebook.sheet.move",
  "notebook.sheet.paper",
  "notebook.paper",
  "notebook.import",
  "notebook.sheet.meta",
  "notebook.sheet.links",
  "notebook.sheet.tapes",
  "notebook.outline",
  "notebook.outline.add",
  "notebook.sheets.duplicate",
  "notebook.sheets.delete",
  "notebook.trash.restore",
  "notebook.sheets.transfer",
  "row.recurrence",
  "row.repeat",
  "row.detachOccurrence",
  "row.appearance",
  "snapshot.restore",
  "row.snapshot.restore",
  "page.update",
]);

const BASELINE_LIMIT = 300_000;
const now = () => Date.now();
const pv = pageVisitsTable;
const pe = pageEditsTable;
const pf = pageFollowsTable;
const visitOf = (userId: string, pageId: string) => and(eq(pv.user_id, userId), eq(pv.page_id, pageId));

export type SinceVisit = {
  seenAt: number;
  editors: string[];
  changes: TextChange[] | null;
  rows: number;
};

// Called when a person opens a page: what changed since their last visit
// (by others), then the visit is recorded with the current text.
export async function visitPage(user: Identity, page: Page, html: string | null): Promise<SinceVisit | null> {
  if (user.apiScope) return null;
  const [visit] = await orm.select({ seen_at: pv.seen_at, html: pv.html }).from(pv).where(visitOf(user.id, page.id)).limit(1);
  let since: SinceVisit | null = null;
  if (visit) {
    const editors = (
      await orm
        .select({ name: usersTable.name })
        .from(pe)
        .innerJoin(usersTable, eq(usersTable.id, pe.user_id))
        .where(and(eq(pe.page_id, page.id), ne(pe.user_id, user.id), gt(pe.at, visit.seen_at)))
        .orderBy(desc(pe.at))
        .limit(10)
    ).map((e) => e.name);
    if (editors.length) {
      let changes: TextChange[] | null = null;
      if (html !== null && visit.html !== null && visit.html !== html) {
        changes = compareParagraphs(htmlParagraphs(visit.html), htmlParagraphs(html));
        // Only the changed paragraphs and a little context around them.
        if (changes) changes = trimContext(changes);
      }
      // Only records this person may see (modules/record-access/row-access.ts).
      let rows = 0;
      if (page.kind === "database") {
        const changed = await orm
          .select({ id: rowsTable.id })
          .from(rowsTable)
          .where(
            and(
              eq(rowsTable.page_id, page.id),
              ne(rowsTable.updated_by, user.id),
              gt(rowsTable.updated_at, new Date(visit.seen_at).toISOString().replace("T", " ").slice(0, 19)),
            ),
          );
        const hidden = changed.length ? await hiddenRowIds(user, page) : new Set<string>();
        rows = changed.filter((r) => !hidden.has(r.id)).length;
      }
      since = { seenAt: visit.seen_at, editors, changes, rows };
    }
  }
  const baseline = html !== null && html.length <= BASELINE_LIMIT ? html : null;
  // The text as last seen is written again only when it changed: opening an
  // unchanged document (up to 300 KB of HTML) only moves the time.
  if (visit && (visit.html ?? null) === baseline)
    await orm.update(pv).set({ seen_at: now() }).where(and(eq(pv.user_id, user.id), eq(pv.page_id, page.id)));
  else
    await orm
      .insert(pv)
      .values({ user_id: user.id, page_id: page.id, seen_at: now(), html: baseline })
      .onConflictDoUpdate({ target: [pv.user_id, pv.page_id], set: { seen_at: sql`excluded.seen_at`, html: sql`excluded.html` } });
  // The quick search's own history of this person (#243).
  await recordSearchVisit(user, page.id);
  // Looking at the page answers its change notification.
  const n = notificationsTable;
  await orm
    .update(n)
    .set({ read_at: nowText() })
    .where(and(eq(n.user_id, user.id), eq(n.page_id, page.id), eq(n.kind, "change"), isNull(n.read_at)));
  return since;
}
function trimContext(changes: TextChange[]) {
  const keep = new Set<number>();
  changes.forEach((change, i) => {
    if (change.type === "same") return;
    for (let j = i - 1; j <= i + 1; j++) keep.add(j);
  });
  const out: TextChange[] = [];
  let skipped = false;
  changes.forEach((change, i) => {
    if (keep.has(i)) {
      if (skipped) out.push({ type: "same", text: "…" });
      skipped = false;
      out.push(change);
    } else skipped = true;
  });
  return out.slice(0, 200);
}

// People who opened the page, newest first; whether they saw the latest state.
export async function pageReaders(user: Identity, page: Page) {
  const lastEdit = Number(
    (await orm.select({ at: sql<number | null>`max(${pe.at})` }).from(pe).where(eq(pe.page_id, page.id)))[0]?.at || 0,
  );
  // Raw: whole users, they go to pageRole as an Identity.
  return (await filterAsync(await all<Identity & { seen_at: number }>(
    `SELECT u.*,v.seen_at FROM page_visits v JOIN users u ON u.id=v.user_id
     WHERE v.page_id=? AND u.disabled=0 ORDER BY v.seen_at DESC LIMIT 50`,
    page.id,
  ), async (reader) => await pageRole({ ...reader, groups: await groupsOf(reader.id), isAdmin: false }, page)))
    .map((reader) => ({
      id: reader.id,
      name: reader.name,
      avatar: reader.avatar || null,
      seenAt: reader.seen_at,
      current: reader.seen_at >= lastEdit,
      self: reader.id === user.id,
    }));
}
export async function groupsOf(userId: string) {
  return (await orm.select({ group_id: groupMembersTable.group_id }).from(groupMembersTable).where(eq(groupMembersTable.user_id, userId))).map((g) => g.group_id);
}

// Content changes: remembered per editor, followers are told.
export async function recordPageEdit(user: Identity, pageId: string) {
  // Raw: a whole page, it goes to pageRole.
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", pageId);
  if (!page) return;
  const at = now();
  const editOf = and(eq(pe.page_id, page.id), eq(pe.user_id, user.id));
  const [recent] = await orm.select({ at: pe.at }).from(pe).where(editOf).limit(1);
  // Typing sends many small changes; followers were told at the first one.
  if (recent && recent.at > at - 60_000) {
    await orm.update(pe).set({ at }).where(editOf);
    await orm.update(pv).set({ seen_at: at }).where(visitOf(user.id, page.id));
    return;
  }
  await orm
    .insert(pe)
    .values({ page_id: page.id, user_id: user.id, at })
    .onConflictDoUpdate({ target: [pe.page_id, pe.user_id], set: { at: sql`excluded.at` } });
  // The editor has seen their own change.
  await orm.update(pv).set({ seen_at: at }).where(visitOf(user.id, page.id));
  // Raw: whole users (they go to pageRole) and notificationOn(), a raw
  // fragment; the notification's columns come from notification-fields.
  const followers = await all<Identity>(
    `SELECT u.* FROM page_follows f JOIN users u ON u.id=f.user_id
     WHERE f.page_id=? AND f.user_id!=? AND u.disabled=0
     AND NOT EXISTS(SELECT 1 FROM notifications n WHERE n.user_id=f.user_id AND n.page_id=f.page_id AND n.kind='change' AND n.read_at IS NULL)
     AND ${notificationOn("inbox", "f.user_id", "'change'")}`,
    page.id,
    user.id,
  );
  for (const follower of followers) {
    if (!(await pageRole({ ...follower, groups: await groupsOf(follower.id), isAdmin: false }, page))) continue;
    await run(
      `INSERT INTO notifications(id,user_id,body,page_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,'change',${NOTIFICATION_FIELD_VALUES})`,
      id(),
      follower.id,
      `${user.name} hat „${page.title || "Ohne Titel"}“ geändert`,
      page.id,
      ...notificationFields({ actorId: user.id, subtype: "change", params: { actor: user.name, page: page.title } }),
    );
  }
}

export async function isFollowing(user: Identity, pageId: string) {
  return (await orm.select({ x: sql`1` }).from(pf).where(and(eq(pf.user_id, user.id), eq(pf.page_id, pageId))).limit(1)).length > 0;
}
export async function setFollowing(user: Identity, pageId: string, follow: boolean) {
  if (follow)
    await orm.insert(pf).values({ user_id: user.id, page_id: pageId, created_at: now() }).onConflictDoNothing();
  else await orm.delete(pf).where(and(eq(pf.user_id, user.id), eq(pf.page_id, pageId)));
}
export async function followerCount(pageId: string) {
  return Number((await orm.select({ n: count() }).from(pf).where(eq(pf.page_id, pageId)))[0]?.n || 0);
}
// Pages the person opened lately, for the start page.
export async function recentVisits(user: Identity, workspaceId: string, limit = 8) {
  return (
    await orm
      .select({ page_id: pv.page_id, seen_at: pv.seen_at })
      .from(pv)
      .innerJoin(pagesTable, eq(pagesTable.id, pv.page_id))
      .where(and(eq(pv.user_id, user.id), eq(pagesTable.workspace_id, workspaceId), isNull(pagesTable.deleted_at)))
      .orderBy(desc(pv.seen_at))
      .limit(limit)
  ).map((v) => ({ pageId: v.page_id, seenAt: v.seen_at }));
}

// Page data as a person opens it: plus what changed since their last visit,
// who read it and whether they follow it.
export async function withActivity<T extends { page: Page; html?: string; locked?: unknown }>(
  user: Identity,
  data: T,
  visit = true,
) {
  if (data.locked) return data;
  const page = data.page;
  return {
    ...data,
    // Only opening the page counts as a visit (not reloads or embeds).
    sinceVisit: visit
      ? (await visitPage(user, page, page.kind === "document" ? data.html || "" : null))
      : null,
    readers: await pageReaders(user, page),
    following: await isFollowing(user, page.id),
    followers: await followerCount(page.id),
  };
}

import { assertMayPublish } from "./public-sharing";
import { privateRecordPageIds } from "@/modules/databases/record-pages";
import { z } from "zod";
import { and, asc, count, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { all, id, lockFor } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { shareLinkPagesTable } from "@/modules/platform/db-schema/share-link-pages";
import { shareLinksTable } from "@/modules/platform/db-schema/share-links";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { requirePageSharer } from "@/modules/workspaces/permissions";
import { inPinJournal, lockedPageIds, pinJournalPageIds, PIN_JOURNAL_NOT_SHARED, requireUnlocked } from "@/modules/page-locks/page-locks";
import { HttpError } from "@/modules/platform/http-error";
import { requireModule } from "@/modules/feature-modules/instance-modules";
import { protectionChanges } from "./share-access";
import type { CommandRunner } from "@/modules/platform/command-runner";
import type { Identity, Page } from "@/modules/shared/types";
import { dropLiveProjections } from "@/modules/document-model/shared-live";
import { publicAppearanceJson } from "./public-appearance";
import { userPublicAppearance } from "./user-public-appearance";

export type ShareLink = {
  token: string;
  name: string;
  role: "viewer" | "commenter" | "editor";
  include_children: number;
  count: number;
  // Whether visitors enter a password; when the link ends (ms, or null).
  password: boolean;
  expires_at: number | null;
};
export async function listShareLinks(user: Identity, pageId: string): Promise<ShareLink[]> {
  await requirePageSharer(user, pageId);
  const l = shareLinksTable;
  const links = await orm
    .select({
      token: l.token,
      name: l.name,
      role: sql<ShareLink["role"]>`${l.role}`,
      include_children: sql`${l.include_children}`.mapWith(l.include_children),
      password: sql<number>`${isNotNull(l.password_hash)}`,
      expires_at: l.expires_at,
      // Qualified: a bare column of a one-table select renders unqualified.
      count: sql<number>`(select count(*) from ${shareLinkPagesTable} where ${shareLinkPagesTable.token} = ${l}.${sql.identifier("token")})`,
    })
    .from(l)
    .where(and(eq(l.root_id, pageId), isNull(l.call_id)))
    .orderBy(asc(l.created_at), asc(l.token));
  return links.map((link) => ({ ...link, password: !!link.password }));
}
// The links in a page's own data: none for people who may not share it – a
// reader, a read-only API token, an editing right that only a call gives.
// They still open the page.
export async function shareLinksFor(user: Identity, pageId: string): Promise<ShareLink[]> {
  try {
    return await listShareLinks(user, pageId);
  } catch (e) {
    if (e instanceof HttpError && e.status === 403) return [];
    throw e;
  }
}
// Called inside the command transaction; the explicit page set never grows implicitly.
export async function manageShareLink(
  user: Identity,
  input: Parameters<CommandRunner>[1],
) {
  const pageId = z.string().uuid().parse(input.pageId);
  const root = await requirePageSharer(user, pageId);
  // A journal behind a PIN is shared only by someone who has entered it.
  await requireUnlocked(user, root);
  if (input.action !== "share.revoke" && root.kind === "workflow") throw new HttpError(409, "Workflow-Seiten lassen sich nicht veröffentlichen oder per Link teilen.");
  if (input.action === "share.revoke") {
    const token = z.string().uuid().parse(input.token);
    if (await changes(orm.delete(shareLinksTable).where(and(eq(shareLinksTable.token, token), eq(shareLinksTable.root_id, pageId)))))
      await dropLiveProjections([token]);
    return { ok: true };
  }
  // Password and end date of an existing link (modules/publishing/share-access.ts).
  if (input.action === "share.protect") {
    const token = z.string().uuid().parse(input.token);
    const theLink = eq(shareLinksTable.token, token);
    if (!(await orm.select({ one: sql`1` }).from(shareLinksTable).where(and(theLink, eq(shareLinksTable.root_id, pageId))).limit(1)).length)
      throw new HttpError(404, "Link nicht gefunden.");
    const protection = protectionChanges(input);
    if (protection.password_hash !== undefined) await orm.update(shareLinksTable).set({ password_hash: protection.password_hash }).where(theLink);
    if (protection.expires_at !== undefined) await orm.update(shareLinksTable).set({ expires_at: protection.expires_at }).where(theLink);
    return { ok: true };
  }
  // A journal with a PIN is never shared by link (setting the PIN revoked
  // its links, modules/journal/journal-extras.ts).
  if (await inPinJournal(root)) throw new HttpError(423, PIN_JOURNAL_NOT_SHARED);
  // The right of an existing link (#1232, Settings → Freigaben): checked as
  // for a new link with that right – the comments module for "commenter",
  // who may share publicly, and an editing role on every page it opens.
  if (input.action === "share.role") {
    const token = z.string().uuid().parse(input.token);
    const role = z.enum(["viewer", "commenter", "editor"]).parse(input.role);
    const theLink = eq(shareLinksTable.token, token);
    if (!(await orm.select({ one: sql`1` }).from(shareLinksTable).where(and(theLink, eq(shareLinksTable.root_id, pageId), isNull(shareLinksTable.call_id))).limit(1)).length)
      throw new HttpError(404, "Link nicht gefunden.");
    if (role === "commenter") await requireModule("comments");
    await assertMayPublish(user, root.workspace_id);
    const locked = await lockedPageIds(user, root.workspace_id);
    const s = shareLinkPagesTable;
    for (const page of await orm
      .select({ id: s.page_id })
      .from(s)
      .innerJoin(pagesTable, eq(pagesTable.id, s.page_id))
      .where(and(eq(s.token, token), isNull(pagesTable.deleted_at)))) {
      await requirePageSharer(user, page.id);
      if (locked.has(page.id)) throw new HttpError(423, "Dieses Journal ist gesperrt.");
    }
    await orm.update(shareLinksTable).set({ role }).where(theLink);
    // Visitors on the link pick up the new right.
    await dropLiveProjections([token]);
    return { ok: true };
  }
  const protection = protectionChanges({ password: input.password, expiresAt: input.expiresAt });
  const role = z.enum(["viewer", "commenter", "editor"]).parse(input.role);
  // "Lesen und kommentieren" only while comments are on (#794).
  if (role === "commenter") await requireModule("comments");
  const name = z.string().trim().min(1).max(100).parse(input.name);
  const includeChildren = z.boolean().parse(input.includeChildren ?? false);
  // Links of one page are created one after the other (count, then insert).
  await lockFor(`share-links:${pageId}`);
  if (
    ((await orm.select({ n: count() }).from(shareLinksTable).where(eq(shareLinksTable.root_id, pageId)))[0]?.n || 0) >= 50
  )
    throw new HttpError(400, "Maximal 50 aktive Links pro Seite.");
  // With sub-pages: a journal with a PIN below stays out, with all its days.
  const pinned = includeChildren ? (await pinJournalPageIds(root.workspace_id)) : new Set<string>();
  const pages = includeChildren
    ? // WITH RECURSIVE: the query builder has none.
      (await all<Page>(
        `WITH RECURSIVE tree AS (
    SELECT * FROM pages WHERE id=? AND deleted_at IS NULL UNION ALL
    SELECT p.* FROM pages p JOIN tree t ON p.parent_id=t.id WHERE p.deleted_at IS NULL
  ) SELECT * FROM tree`,
        pageId,
      )).filter((page) => !pinned.has(page.id))
    : [root];
  // Not the pages below private records of a shared database (#231).
  const belowPrivate = includeChildren ? await privateRecordPageIds(pages.filter((p) => p.id !== pageId)) : new Set<string>();
  if (belowPrivate.size) pages.splice(0, pages.length, ...pages.filter((p) => !belowPrivate.has(p.id)));
  const locked = await lockedPageIds(user, root.workspace_id);
  for (const page of pages) {
    await requirePageSharer(user, page.id);
    if (locked.has(page.id)) throw new HttpError(423, "Dieses Journal ist gesperrt.");
  }
  // Who may share publicly (#819, modules/publishing/public-sharing.ts).
  await assertMayPublish(user, root.workspace_id);
  const token = id();
  await orm.insert(shareLinksTable).values({
    token,
    root_id: pageId,
    name,
    role,
    include_children: includeChildren ? 1 : 0,
    created_by: user.id,
    password_hash: protection.password_hash ?? null,
    expires_at: protection.expires_at ?? null,
    // The creator's page icon, font and done tasks (#526, modules/publishing/public-appearance.ts).
    appearance: publicAppearanceJson(await userPublicAppearance(user.id)),
  });
  // Workflow pages are never shared by link (#168).
  for (const page of pages)
    if (page.kind !== "workflow") await orm.insert(shareLinkPagesTable).values({ token, page_id: page.id });
  return { token };
}

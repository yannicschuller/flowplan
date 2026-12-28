import { withoutFlowletData } from "@/modules/document-model/flowlet-copy";
import { inFolder } from "@/modules/folders/folder-share";
import { assertMayPublish } from "./public-sharing";
import { moduleOff } from "@/modules/feature-modules/instance-modules";
import { publicHiddenFieldIds, stripCells } from "@/modules/record-access/field-access";
import { storedFieldsSchema } from "@/modules/shared/stored-fields";
import { embedPageId } from "@/modules/document-model/page-embed";
import { whiteboardSnapshotItems } from "@/modules/whiteboards/whiteboard";
import { previewPictures } from "@/modules/whiteboards/whiteboard-model";
import { createHash } from "node:crypto";
import { imageFileId } from "@/modules/ui/page-appearance";
import { and, asc, count, eq, isNull, like, ne, or, sql } from "drizzle-orm";
import { all, one, id, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { groupMembersTable } from "@/modules/platform/db-schema/group-members";
import { notebookSheetsTable } from "@/modules/platform/db-schema/notebook-sheets";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { publicationPagesTable } from "@/modules/platform/db-schema/publication-pages";
import { publicationParkedTable } from "@/modules/platform/db-schema/publication-parked";
import { publicationsTable } from "@/modules/platform/db-schema/publications";
import { recordSharesTable } from "@/modules/platform/db-schema/record-shares";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { shareLinkPagesTable } from "@/modules/platform/db-schema/share-link-pages";
import { shareLinksTable } from "@/modules/platform/db-schema/share-links";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { fileLinksTable } from "@/modules/files/db-schema/file-links";
import { shareUploadsTable } from "./db-schema/share-uploads";
import { HttpError } from "@/modules/platform/http-error";
import { assertSharingRight, requirePageSharer } from "@/modules/workspaces/permissions";
import { inPinJournal, lockedPageIds, pinJournalPageIds, PIN_JOURNAL_NOT_SHARED, shieldsCover } from "@/modules/page-locks/page-locks";
import { cleanHtml, cleanHtmlAsync } from "@/modules/document-model/document-server";
import { checkShareProtection } from "./share-access";
import type { Identity, Page } from "@/modules/shared/types";
import { mapAsync } from "@/modules/shared/each-async";
import { recordFile, recordScope, recordSharePages, recordSubPage } from "./record-share";
import { privateRecordPageIds, readonlyRecordPageIds } from "@/modules/databases/record-pages";
import { parsePageLocation } from "@/modules/ui/page-location";
import { userExternalLinkIcon } from "@/modules/document-model/user-external-link-icon";
import { DEFAULT_PUBLIC_APPEARANCE, publicAppearanceJson, type PublicAppearance, type PublicAppearanceChange } from "./public-appearance";
import { storedPublicAppearance, userPublicAppearance } from "./user-public-appearance";
import { withLiveFileNames } from "@/modules/document-model/file-live-names-server";

// The start page of a published space is changed in the space's menu.
export const SPACE_START_PAGE = "Diese Seite ist die Startseite des veröffentlichten Bereichs. Ändere die Veröffentlichung im Menü des Bereichs.";
export async function publicationSettings(pageId: string) {
  const p = publicationsTable;
  const [row] = await orm
    .select({
      include_children: p.include_children,
      auto_children: p.auto_children,
      allow_copy: p.allow_copy,
      external_link_icon: p.external_link_icon,
      appearance: p.appearance,
      published_by: p.published_by,
      published_at: p.published_at,
      password: sql<number>`${p.password_hash} is not null`,
      expires_at: p.expires_at,
      space_id: p.space_id,
      sidebar: p.sidebar,
    })
    .from(p)
    .where(eq(p.page_id, pageId))
    .limit(1);
  const autoChildren = !!row?.include_children && !!row.auto_children;
  return {
    includeChildren: !!row?.include_children,
    autoChildren,
    allowCopy: row ? !!row.allow_copy : true,
    // The arrow after links to the web on the published page (#217).
    externalLinkIcon: row ? !!row.external_link_icon : true,
    // Page icon placement, font and struck-through done tasks (#526).
    appearance: row ? await storedPublicAppearance(row.appearance, row.published_by) : undefined,
    publishedAt: row?.published_at || null,
    password: !!row?.password,
    expiresAt: row?.expires_at ?? null,
    // The side bar with the tree of the published pages (on by default).
    sidebar: row ? !!row.sidebar : true,
    // The page is the start page of a published space (changed in the
    // space's menu, not in the page's dialog).
    spaceId: row?.space_id || null,
    // With new sub-pages joining by themselves, the pages visitors reach
    // right now (the stored list alone would miss them).
    count: autoChildren
      ? await publishedCount(pageId)
      : (await orm.select({ count: count() }).from(publicationPagesTable).where(eq(publicationPagesTable.root_id, pageId)))[0]?.count || 0,
  };
}
async function publishedCount(pageId: string) {
  const [page] = await orm.select({ public_token: pagesTable.public_token }).from(pagesTable).where(and(eq(pagesTable.id, pageId), isNull(pagesTable.deleted_at))).limit(1);
  if (!page?.public_token) return 0;
  try {
    return (await resolveTree(page.public_token, false)).pages.length;
  } catch {
    return 0;
  }
}
// What a published page shows under its title: when it was published, and
// whether it is offered for copying – never behind a password. allow_copy is
// an integer, combined here and not with AND in SQL (PostgreSQL refuses
// integers as booleans). Also whether its links to the web show the arrow
// (#217, the publisher's choice).
export async function publicationNotice(pageId: string) {
  const p = publicationsTable;
  const [row] = await orm
    .select({
      published_at: p.published_at,
      allow_copy: p.allow_copy,
      password: sql<number>`${p.password_hash} is not null`,
      external_link_icon: p.external_link_icon,
    })
    .from(p)
    .where(eq(p.page_id, pageId))
    .limit(1);
  return row
    ? { published_at: row.published_at, allow_copy: row.allow_copy && !row.password ? 1 : 0, external_link_icon: row.external_link_icon ? 1 : 0 }
    : undefined;
}
// The look visitors of a share or publication get (#526,
// modules/publishing/public-appearance.ts): a page's publication, a page link or a
// record's link or publication, by its token. Unknown: the defaults.
export async function shareAppearance(token: string): Promise<PublicAppearance> {
  const row =
    (
      await orm
        .select({ appearance: publicationsTable.appearance, creator: publicationsTable.published_by })
        .from(publicationsTable)
        .innerJoin(pagesTable, eq(pagesTable.id, publicationsTable.page_id))
        .where(eq(pagesTable.public_token, token))
        .limit(1)
    )[0] ||
    (
      await orm
        .select({ appearance: shareLinksTable.appearance, creator: shareLinksTable.created_by })
        .from(shareLinksTable)
        .where(eq(shareLinksTable.token, token))
        .limit(1)
    )[0] ||
    (
      await orm
        .select({ appearance: recordSharesTable.appearance, creator: recordSharesTable.created_by })
        .from(recordSharesTable)
        .where(eq(recordSharesTable.token, token))
        .limit(1)
    )[0];
  return row ? await storedPublicAppearance(row.appearance, row.creator) : { ...DEFAULT_PUBLIC_APPEARANCE };
}
// A publication switched off by its owner is kept aside (#1413, the table
// publication_parked): its address, password, end date and settings. No
// reader of publications or pages.public_token sees it – off answers 404
// exactly as before – and switching on again brings back the same
// publication. Settings given explicitly win over the kept ones. A takedown
// (an administrator, a report, a PIN on the journal) forgets it.
type Parked = {
  token: string;
  space_id: string | null;
  include_children: number;
  auto_children: number;
  allow_copy: number;
  external_link_icon: number;
  appearance: string | null;
  password_hash: string | null;
  expires_at: number | null;
  sidebar: number;
};
export async function parkedPublication(pageId: string) {
  return await one<Parked>(
    "SELECT token,space_id,include_children,auto_children,allow_copy,external_link_icon,appearance,password_hash,expires_at,sidebar FROM publication_parked WHERE page_id=?",
    pageId,
  );
}
// Keeps the publication of the page aside before it ends.
export async function parkPublication(pageId: string) {
  const row = await one<Omit<Parked, "token"> & { token: string | null }>(
    "SELECT g.public_token token,u.space_id,u.include_children,u.auto_children,u.allow_copy,u.external_link_icon,u.appearance,u.password_hash,u.expires_at,u.sidebar FROM publications u JOIN pages g ON g.id=u.page_id WHERE u.page_id=?",
    pageId,
  );
  await forgetParkedPublication(pageId);
  if (!row?.token) return;
  await orm.insert(publicationParkedTable).values({
    page_id: pageId,
    token: row.token,
    space_id: row.space_id,
    include_children: row.include_children ? 1 : 0,
    auto_children: row.auto_children ? 1 : 0,
    allow_copy: row.allow_copy ? 1 : 0,
    external_link_icon: row.external_link_icon ? 1 : 0,
    appearance: row.appearance,
    password_hash: row.password_hash,
    expires_at: row.expires_at,
    sidebar: row.sidebar ? 1 : 0,
    parked_at: Date.now(),
  });
}
export async function forgetParkedPublication(pageId: string) {
  await orm.delete(publicationParkedTable).where(eq(publicationParkedTable.page_id, pageId));
}
// The kept token, unless another page has taken it meanwhile.
export async function parkedToken(parked: Pick<Parked, "token"> | undefined) {
  if (!parked?.token) return null;
  return (await one("SELECT 1 FROM pages WHERE public_token=?", parked.token)) ? null : parked.token;
}
export async function publishPage(
  user: Identity,
  page: Page,
  enabled: boolean,
  // Not given: for a publication switched on again what it had (#1413),
  // else off.
  includeChildrenGiven?: boolean,
  allowCopyGiven?: boolean,
  // New sub-pages join by themselves (only together with the sub-pages).
  autoChildrenGiven?: boolean,
  // The arrow after links to the web (#217). Not given: what the
  // publication had, or for a new one the publisher's own setting.
  externalLinkIcon?: boolean,
  // The look of the page for visitors (#526, modules/publishing/public-appearance.ts): the
  // fields given; the others what the publication had, or for a new one
  // the publisher's own settings.
  appearance?: PublicAppearanceChange,
  // The side bar with the published pages; not given: what the
  // publication had (on for a new one).
  sidebar?: boolean,
  // Off: kept aside to come back (the owner's switch); false for a takedown.
  // `takedown`: an administrator acting on a report (modules/publishing/content-reports.ts)
  // only ends the publication and needs no sharing right on the page.
  { park = true, takedown = false }: { park?: boolean; takedown?: boolean } = {},
) {
  if (takedown && enabled) throw new Error("A takedown only ends a publication.");
  // Switched on again: the publication kept aside when it was switched off.
  // (A space's kept publication comes back with the space, modules/publishing/space-publication.ts.)
  const parkedRow = enabled && !page.public_token ? await parkedPublication(page.id) : undefined;
  const parked = parkedRow?.space_id ? undefined : parkedRow;
  // Not given: the kept publication's choice, else as always (sub-pages
  // off, copying allowed).
  const includeChildren = includeChildrenGiven ?? (parked ? !!parked.include_children : false);
  const autoChildren = autoChildrenGiven ?? (parked ? !!parked.auto_children : false);
  const allowCopy = allowCopyGiven ?? (parked ? !!parked.allow_copy : true);
  // A journal with a PIN is never published (setting the PIN ended its
  // publications, modules/journal/journal-extras.ts); below a published page it stays
  // out with all its days.
  if (enabled && await inPinJournal(page)) throw new HttpError(423, PIN_JOURNAL_NOT_SHARED);
  // Only with an editing right of the person's own, not one a call gives.
  if (!takedown) await assertSharingRight(user, page);
  // Workflow pages are never published, not even below a published page (#168).
  if (enabled && page.kind === "workflow") throw new HttpError(409, "Workflow-Seiten lassen sich nicht veröffentlichen oder per Link teilen.");
  const pinned = enabled && includeChildren ? (await pinJournalPageIds(page.workspace_id)) : new Set<string>();
  const pages = includeChildren
    ? // Raw: WITH RECURSIVE, whole pages.
      (await all<Page>(
        `WITH RECURSIVE tree AS (SELECT * FROM pages WHERE id=? AND deleted_at IS NULL UNION ALL SELECT p.* FROM pages p JOIN tree t ON p.parent_id=t.id WHERE p.deleted_at IS NULL) SELECT * FROM tree`,
        page.id,
      )).filter((p) => !neverPublished(p, pinned))
    : [page];
  // Not the pages below private records of a published database (#231).
  const belowPrivate = includeChildren ? await privateRecordPageIds(pages.filter((p) => p.id !== page.id)) : new Set<string>();
  if (belowPrivate.size) pages.splice(0, pages.length, ...pages.filter((p) => !belowPrivate.has(p.id)));
  if (enabled) {
    // A new publication counts against who may share publicly (#819); a
    // change to a page that stays published does not.
    if (!page.public_token) await assertMayPublish(user, page.workspace_id);
    // Like share links: nothing below a journal whose PIN the person has not entered.
    const locked = await lockedPageIds(user, page.workspace_id);
    for (const p of pages) {
      await requirePageSharer(user, p.id);
      if (locked.has(p.id)) throw new HttpError(423, "Dieses Journal ist gesperrt.");
    }
  }
  // Password and end date stay while the page remains published.
  // So does the arrow choice when none is given.
  // Switched on again (#1413): the kept password, end date, look and side bar.
  const [current] = await orm
    .select({
      password_hash: publicationsTable.password_hash,
      expires_at: publicationsTable.expires_at,
      external_link_icon: publicationsTable.external_link_icon,
      appearance: publicationsTable.appearance,
      published_by: publicationsTable.published_by,
      space_id: publicationsTable.space_id,
      sidebar: publicationsTable.sidebar,
    })
    .from(publicationsTable)
    .where(eq(publicationsTable.page_id, page.id))
    .limit(1);
  // An end date already past is not brought back: switched on again, the
  // link works (the password stays).
  const kept =
    current ??
    (parked ? { ...parked, expires_at: parked.expires_at && parked.expires_at > Date.now() ? parked.expires_at : null, published_by: user.id, space_id: null } : undefined);
  // The start page of a published space: changed with the space
  // (publishSpace); ending it here ends the space's publication (an
  // administrator acting on a report, modules/publishing/content-reports.ts).
  if (enabled && kept?.space_id) throw new HttpError(409, SPACE_START_PAGE);
  const linkIcon = enabled
    ? externalLinkIcon ?? (kept ? !!kept.external_link_icon : await userExternalLinkIcon(user.id))
    : true;
  let look: PublicAppearance | null = null;
  if (enabled) {
    look = kept ? await storedPublicAppearance(kept.appearance, kept.published_by) : await userPublicAppearance(user.id);
    if (appearance?.pageIcon !== undefined) look.pageIcon = appearance.pageIcon;
    if (appearance?.font !== undefined) look.font = appearance.font;
    if (appearance?.strikeDoneTasks !== undefined) look.strikeDoneTasks = appearance.strikeDoneTasks;
  }
  if (!enabled) {
    if (park && page.public_token) await parkPublication(page.id);
    else if (!park) await forgetParkedPublication(page.id);
  }
  const token = enabled ? page.public_token || (await parkedToken(parked)) || id() : null;
  if (enabled) await forgetParkedPublication(page.id);
  await orm.delete(publicationPagesTable).where(eq(publicationPagesTable.root_id, page.id));
  await orm.delete(publicationsTable).where(eq(publicationsTable.page_id, page.id));
  await orm.update(pagesTable).set({ public_token: token }).where(eq(pagesTable.id, page.id));
  if (enabled) {
    await orm.insert(publicationsTable).values({
      page_id: page.id,
      include_children: includeChildren ? 1 : 0,
      auto_children: includeChildren && autoChildren ? 1 : 0,
      published_at: nowText(),
      published_by: user.id,
      allow_copy: allowCopy ? 1 : 0,
      external_link_icon: linkIcon ? 1 : 0,
      appearance: publicAppearanceJson(look!),
      password_hash: kept?.password_hash ?? null,
      expires_at: kept?.expires_at ?? null,
      sidebar: (sidebar ?? (kept ? !!kept.sidebar : true)) ? 1 : 0,
    });
    for (const p of pages) await orm.insert(publicationPagesTable).values({ root_id: page.id, page_id: p.id });
  }
}
// Never part of a publication, also not as a sub-page: workflow pages
// (#168) and every page of a journal with a PIN.
function neverPublished(p: Page, pinned: Set<string>) {
  return pinned.has(p.id) || p.kind === "workflow";
}
// "Neue Unterseiten automatisch veröffentlichen" (publications.auto_children):
// the sub-pages below the published page that are not in its stored list –
// created, duplicated, moved or restored there after it was published – join
// it as long as they are below it, with its settings (password, end date,
// copying, look: all kept per publication). Only what publishing them by hand
// would allow: the person who published it may still edit the page (so no
// private space or page grant they lack), it is no workflow, in no journal
// with a PIN and in no encrypted space. Checked on every visit, so a page
// moved out leaves the publication, and one this person may no longer edit
// (or a publisher who left) stops being published; the stored list – what
// was chosen by hand – stays as it is.
async function joinedSubPages(root: Page, publishedBy: string | null, descendants: Page[], selected: Set<string>, pinned: Set<string>) {
  // A template's open edits (modules/templates/template-drafts.ts) never join by themselves.
  const candidates = descendants.filter((p) => !selected.has(p.id) && !p.template_draft && !neverPublished(p, pinned));
  if (!candidates.length || !publishedBy) return [];
  // Raw: the whole account (SELECT *), read as an Identity.
  const account = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0", publishedBy);
  if (!account) return [];
  const publisher: Identity = {
    ...account,
    groups: (await orm.select({ group_id: groupMembersTable.group_id }).from(groupMembersTable).where(eq(groupMembersTable.user_id, publishedBy))).map((g) => g.group_id),
    isAdmin: false,
  };
  const locked = await lockedPageIds(publisher, root.workspace_id);
  const joined: string[] = [];
  for (const p of candidates) {
    if (locked.has(p.id)) continue;
    try {
      await requirePageSharer(publisher, p.id);
      joined.push(p.id);
    } catch {
      // Not theirs to publish: stays private.
    }
  }
  return joined;
}
export async function publicTree(token: string) {
  return await resolveTree(token, true);
}
// protect=false only for the owner's count in the share dialog.
async function resolveTree(token: string, protect: boolean): Promise<PublicTree> {
  const [link] = await orm
    .select({
      root_id: shareLinksTable.root_id,
      role: sql<"viewer" | "commenter" | "editor">`${shareLinksTable.role}`,
      password_hash: shareLinksTable.password_hash,
      expires_at: shareLinksTable.expires_at,
    })
    .from(shareLinksTable)
    .where(eq(shareLinksTable.token, token))
    .limit(1);
  // Raw: the whole root page (SELECT *), read as a Page.
  const root = link
    ? (await one<Page>(
        "SELECT * FROM pages WHERE id=? AND deleted_at IS NULL",
        link.root_id,
      ))
    : (await one<Page>(
        "SELECT * FROM pages WHERE public_token=? AND deleted_at IS NULL",
        token,
      ));
  // Nothing of a journal with a PIN goes out through a link or a
  // publication – also when a shared page was moved into one later.
  if (!root || await inPinJournal(root)) throw new HttpError(404, "Veröffentlichung nicht gefunden.");
  // "Veröffentlichen & öffentliche Links" switched off for the instance
  // (#836, modules/feature-modules/instance-modules.ts): nothing goes out through a link or a
  // publication; they are kept and work again once it is on.
  if (protect && (await moduleOff("publishing"))) throw new HttpError(404, "Veröffentlichung nicht gefunden.");
  // End date and password (modules/publishing/share-access.ts) hold for everything served
  // through the link: pages, records, files, live updates and guest edits.
  const publication = link
    ? undefined
    : (
        await orm
          .select({
            password_hash: publicationsTable.password_hash,
            expires_at: publicationsTable.expires_at,
            include_children: publicationsTable.include_children,
            auto_children: publicationsTable.auto_children,
            published_by: publicationsTable.published_by,
            space_id: publicationsTable.space_id,
            sidebar: publicationsTable.sidebar,
          })
          .from(publicationsTable)
          .where(eq(publicationsTable.page_id, root.id))
          .limit(1)
      )[0];
  if (protect) checkShareProtection(token, link || publication || { password_hash: null, expires_at: null });
  // A published space: its own tree (the start page holds the token).
  if (publication?.space_id) return await spaceTree(root, { ...publication, space_id: publication.space_id });
  // The explicit publication set is intersected with the current tree. Moving a page out revokes inherited publication.
  // Raw: WITH RECURSIVE, whole pages.
  const descendants = await all<Page>(
    `WITH RECURSIVE tree AS (SELECT * FROM pages WHERE id=? AND deleted_at IS NULL UNION ALL SELECT p.* FROM pages p JOIN tree t ON p.parent_id=t.id WHERE p.deleted_at IS NULL) SELECT * FROM tree ORDER BY position`,
    root.id,
  );
  const selected = new Set(
    (link
      ? await orm.select({ page_id: shareLinkPagesTable.page_id }).from(shareLinkPagesTable).where(eq(shareLinkPagesTable.token, token))
      : await orm.select({ page_id: publicationPagesTable.page_id }).from(publicationPagesTable).where(eq(publicationPagesTable.root_id, root.id))
    ).map((p) => p.page_id),
  );
  selected.add(root.id); // Existing single-page links remain valid after migration.
  const pinned = await pinJournalPageIds(root.workspace_id);
  for (const id of pinned) selected.delete(id);
  if (publication?.include_children && publication.auto_children)
    for (const id of await joinedSubPages(root, publication.published_by, descendants, selected, pinned)) selected.add(id);
  // A record made private (or moved to the trash) takes its sub-pages out (#231).
  for (const id of await privateRecordPageIds(descendants.filter((p) => p.id !== root.id))) selected.delete(id);
  const accessible = new Set([root.id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const p of descendants)
      if (
        selected.has(p.id) &&
        p.parent_id &&
        accessible.has(p.parent_id) &&
        !accessible.has(p.id)
      ) {
        accessible.add(p.id);
        changed = true;
      }
  }
  return {
    root,
    role: link?.role || ("viewer" as const),
    pages: descendants.filter((p) => accessible.has(p.id)),
    // What a publication's side bar shows (modules/publishing/public-site.ts); none for
    // links with their own permissions.
    site: publication ? { space: null, sidebar: !!publication.sidebar } : null,
  };
}
export type PublicSite = {
  // The published space, or null for a published page.
  space: { id: string; name: string; icon: string; icon_color: string } | null;
  sidebar: boolean;
};
export type PublicTree = { root: Page; role: "viewer" | "commenter" | "editor"; pages: Page[]; site: PublicSite | null };

// "Im Web veröffentlichen" of a space (publishSpace): every page of the
// space that the person who published it could publish by hand – the rule
// of "Neue Unterseiten automatisch veröffentlichen" for all of them, checked
// on every visit: created, moved in or restored later, they join; moved
// out, to the trash or out of the publisher's edit rights, they leave. Never
// an encrypted space (nor a space in the trash), workflow pages, journals
// with a PIN and what is below them, protected pages, sub-pages of private
// records. The start page (`root`, it holds the token) must still lie in
// the space; it stays published as a published page's root does. Sub-spaces
// are spaces of their own and not part of it.
async function spaceTree(root: Page, publication: { space_id: string; published_by: string | null; sidebar: number }): Promise<PublicTree> {
  const [space] = await orm
    .select({
      id: spacesTable.id,
      name: spacesTable.name,
      icon: spacesTable.icon,
      icon_color: spacesTable.icon_color,
      workspace_id: spacesTable.workspace_id,
      deleted_at: spacesTable.deleted_at,
      encrypted: spacesTable.encrypted,
    })
    .from(spacesTable)
    .where(eq(spacesTable.id, publication.space_id))
    .limit(1);
  if (!space || space.deleted_at || space.encrypted || space.workspace_id !== root.workspace_id || root.space_id !== space.id)
    throw new HttpError(404, "Veröffentlichung nicht gefunden.");
  // Raw: whole pages.
  const spacePages = await all<Page>("SELECT * FROM pages WHERE space_id=? AND deleted_at IS NULL ORDER BY position", space.id);
  const pinned = await pinJournalPageIds(root.workspace_id);
  const selected = new Set(await joinedSubPages(root, publication.published_by, spacePages, new Set([root.id]), pinned));
  selected.add(root.id);
  for (const id of await privateRecordPageIds(spacePages.filter((p) => p.id !== root.id))) selected.delete(id);
  // From the top: a page whose parent is not published is not reached
  // (the start page always is), nor one below a page of another space.
  const accessible = new Set([root.id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const p of spacePages)
      if (selected.has(p.id) && !accessible.has(p.id) && (!p.parent_id || accessible.has(p.parent_id))) {
        accessible.add(p.id);
        changed = true;
      }
  }
  return {
    root,
    role: "viewer",
    pages: spacePages.filter((p) => accessible.has(p.id)),
    site: { space: { id: space.id, name: space.name, icon: space.icon || "folder", icon_color: space.icon_color || "none" }, sidebar: !!publication.sidebar },
  };
}
// A page of a link: of the shared tree, or a sub-page of a shared record (no side bar).
export type PublicPageContext = (PublicTree & { page: Page }) | (Awaited<ReturnType<typeof recordSubPage>> & { site?: undefined });
export async function publicPage(token: string, pageId?: string): Promise<PublicPageContext> {
  // A shared record (#231): only its included sub-pages are pages of the
  // share (the record itself has its own paths, modules/publishing/record-share.ts).
  const record = await recordScope(token);
  if (record) return await recordSubPage(record, pageId);
  const tree = await publicTree(token),
    page = tree.pages.find((p) => p.id === (pageId || tree.root.id));
  if (!page) throw new HttpError(404, "Seite nicht veröffentlicht.");
  // Below a read-only record (#231, modules/databases/record-pages.ts) guest editors
  // comment only – what serves or changes a page of the link (content,
  // guest edits, live editing, uploads) takes its role from here.
  if (tree.role === "editor" && (await readonlyRecordPageIds(tree.pages)).has(page.id))
    return { ...tree, page, role: "commenter" as const };
  // Folders are read-only on every link (#1658, modules/folders/folder-share.ts).
  if (tree.role === "editor" && page.kind === "folder") return { ...tree, page, role: "commenter" as const };
  return { ...tree, page };
}
// A file a link serves, with the page of the link it is shown on
// (`shown_on`: its own page, or one it is linked to, modules/files/file-links.ts).
export async function publicFile(token: string, fileId: string) {
  // A shared record serves only the files it uses (modules/publishing/record-share.ts).
  const record = await recordScope(token);
  let pages: Page[];
  if (record) {
    try {
      return { ...(await recordFile(record, fileId)), shown_on: record.page.id };
    } catch (error) {
      // Or one of the included sub-pages uses it (#231), as on a page link.
      pages = await recordSharePages(record);
      if (!pages.length) throw error;
    }
  } else pages = (await publicTree(token)).pages;
  // Raw: the whole file (SELECT *), handed to the callers.
  const file = await one<{ id: string; page_id: string; name: string; mime: string }>(
    "SELECT * FROM files WHERE id=? AND deleted_at IS NULL",
    fileId,
  );
  // Files in the trash (modules/files/file-trash.ts) are not served.
  if (!file) throw new HttpError(404, "Datei nicht veröffentlicht.");
  // Fresh guest uploads are readable through the link that uploaded them.
  if (
    pages.some((p) => p.id === file.page_id) &&
    (await orm.select({ one: sql`1` }).from(shareUploadsTable).where(and(eq(shareUploadsTable.file_id, fileId), eq(shareUploadsTable.token, token))).limit(1)).length
  )
    return { ...file, shown_on: file.page_id };
  // Through its own page, or through a page of the link that uses it from
  // the media library or by an upload that reused it (#947,
  // modules/files/file-links.ts) – the same rule for both: that page shows it.
  const linked = await orm.select({ page_id: fileLinksTable.page_id }).from(fileLinksTable).where(eq(fileLinksTable.file_id, fileId)).orderBy(asc(fileLinksTable.page_id)).limit(200);
  for (const pageId of [file.page_id, ...linked.map((l) => l.page_id)]) {
    const page = pages.find((p) => p.id === pageId);
    // Never a file of a protected page or a PIN journal (#950).
    if (page && page.id !== file.page_id && !(await shieldsCover(file.page_id, page.id))) continue;
    if (page && (await pageShowsFile(page, fileId))) return { ...file, shown_on: page.id };
  }
  throw new HttpError(404, "Datei nicht veröffentlicht.");
}
// Whether a page of a link shows the file: its document and its public
// records (documents, files, icons, covers), its cover and icon, a
// whiteboard's items, a notebook's pages and handwriting.
async function pageShowsFile(page: Page, fileId: string) {
  // A shared folder shows the files that lie in it (#1658).
  if (page.kind === "folder" && (await inFolder(page, fileId))) return true;
  const html =
    String(
      (await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, page.id)).limit(1))[0]?.html || "",
    ) +
    (
      await orm
        .select({ html: rowDocumentsTable.html })
        .from(rowDocumentsTable)
        .innerJoin(rowsTable, eq(rowsTable.id, rowDocumentsTable.row_id))
        .where(and(eq(rowsTable.page_id, page.id), ne(rowsTable.access, "private")))
    )
      .map((d) => d.html)
      .join("");
  // An old, unused upload is not published simply because its parent page is public.
  const referenced = new Set<string>();
  // Images placed on a whiteboard, and the pictures of its link cards and
  // table previews (#898).
  if (page.kind === "whiteboard")
    for (const item of await whiteboardSnapshotItems(page))
      if ([item.src, ...previewPictures(item)].includes(`/api/files/${fileId}`)) referenced.add(fileId);
  // PDFs imported as the pages of a notebook (modules/notebooks/notebook.ts).
  if (
    page.kind === "notebook" &&
    (
      await orm
        .select({ one: sql`1` })
        .from(notebookSheetsTable)
        .where(and(eq(notebookSheetsTable.page_id, page.id), like(notebookSheetsTable.background, `%"file":"${fileId}"%`)))
        .limit(1)
    ).length
  )
    referenced.add(fileId);
  // Pictures in a notebook's handwriting and its own paper templates (#280:
  // shown on the shared notebook, read and edited by guests).
  if (
    page.kind === "notebook" &&
    // Raw: a UNION ALL of three LIKE searches.
    (await one(
      `SELECT 1 FROM page_ink WHERE page_id=? AND data LIKE ?
       UNION ALL SELECT 1 FROM notebook_sheets WHERE page_id=? AND paper LIKE ?
       UNION ALL SELECT 1 FROM notebooks WHERE page_id=? AND paper LIKE ?
       LIMIT 1`,
      page.id,
      `%"file":"${fileId}"%`,
      page.id,
      `%"file":"${fileId}"%`,
      page.id,
      `%"file":"${fileId}"%`,
    ))
  )
    referenced.add(fileId);
  const coverId = imageFileId(page.cover || "");
  if (coverId) referenced.add(coverId);
  const iconId = imageFileId(page.icon || "");
  if (iconId) referenced.add(iconId);
  // Files attached to records of a published database are published with
  // it, except in properties with a read rule (modules/record-access/field-access.ts) – and
  // in cells of no property (a removed property's, whose rule left with it).
  const dbFields = storedFieldsSchema.parse(
    JSON.parse(
      String((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1))[0]?.fields || "[]"),
    ),
  );
  const restricted = publicHiddenFieldIds(dbFields);
  const publicRows = and(eq(rowsTable.page_id, page.id), ne(rowsTable.access, "private"));
  for (const row of await orm
    .select({ cells: rowsTable.cells })
    .from(rowsTable)
    .where(and(publicRows, like(rowsTable.cells, `%/api/files/${fileId}%`))))
    if (stripCells(row.cells, restricted, dbFields).includes(`"/api/files/${fileId}"`)) referenced.add(fileId);
  for (const row of await orm
    .select({ icon: rowsTable.icon, cover: rowsTable.cover })
    .from(rowsTable)
    .where(and(publicRows, or(like(rowsTable.icon, sql`'/api/files/%'`), like(rowsTable.cover, sql`'/api/files/%'`)))))
    for (const value of [row.icon, row.cover]) {
      const fid = imageFileId(value);
      if (fid) referenced.add(fid);
    }
  cleanHtml(html, (tagName, attribs) => {
    for (const attr of ["src", "href", "data-pdf", "data-model"]) {
      const m = /^\/api\/files\/([\w-]+)$/.exec(attribs[attr] || "");
      if (m) referenced.add(m[1]);
    }
    return { tagName, attribs };
  });
  return referenced.has(fileId);
}
// The published pages with the icons links to them show (#96): uploaded
// pictures through the share's own file address, or none when the picture
// is not published.
export async function publishedLinkPages(token: string, pages: Pick<Page, "id" | "icon" | "kind">[]) {
  return await mapAsync(pages, async (p) => {
    let icon = p.icon || "";
    const fileId = imageFileId(icon);
    if (fileId) {
      try {
        await publicFile(token, fileId);
        icon = `/api/share/${token}/files/${fileId}`;
      } catch {
        icon = "";
      }
    }
    return { id: p.id, icon, kind: p.kind };
  });
}
// Links and files outside the share are removed. For guest editing, pass
// `hidden`: they become stable placeholders that saving maps back, so a
// guest edit never drops what the guest cannot see.
export function hiddenPlaceholder(token: string, value: string) {
  return `/share/${token}/hidden/${createHash("sha256")
    .update(`${token}\u0000${value}`)
    .digest("hex")
    .slice(0, 24)}`;
}
export async function publishedHtml(
  html: string,
  token: string,
  pages: { id: string }[],
  hidden?: Map<string, string>,
  // Whether the share serves a file (default: publicFile); callers that
  // publish many documents of one page pass a cached check.
  served: (fileId: string) => Promise<boolean> = async (fileId) => {
    try {
      await publicFile(token, fileId);
      return true;
    } catch {
      return false;
    }
  },
) {
  // Blocks that name a renamed file the link serves show its current name
  // (#1143, modules/document-model/file-live-names-server.ts).
  html = await withLiveFileNames(html, { readable: served });
  const pageIds = new Set(pages.map((p) => p.id));
  const hide = (attrs: Record<string, string>, attr: string) => {
    if (hidden) {
      const placeholder = hiddenPlaceholder(token, attrs[attr]);
      hidden.set(placeholder, attrs[attr]);
      attrs[attr] = placeholder;
    } else delete attrs[attr];
  };
  const published = await cleanHtmlAsync(html, async (tagName, attribs) => {
    const attrs = { ...attribs };
    if (attrs["data-linked-database"]) {
      delete attrs["data-linked-source"];
      delete attrs["data-linked-views"];
      delete attrs["data-linked-version"];
    }
    // Boards outside the share are not named.
    if (attrs["data-whiteboard"] && !pageIds.has(attrs["data-whiteboard"]))
      hide(attrs, "data-whiteboard");
    // A live embed (#809) shows its source only when the same link shares
    // it too; otherwise neither the page nor its section is named.
    if ("data-page-embed" in attrs && !pageIds.has(embedPageId(attrs["data-page-embed"])))
      for (const attr of ["data-page-embed", "data-embed-block", "data-embed-heading"]) if (attrs[attr]) hide(attrs, attr);
    for (const attr of ["src", "href", "data-pdf", "data-model"]) {
      const file = /^\/api\/files\/([\w-]+)$/.exec(attrs[attr] || "");
      if (file) {
        if (await served(file[1])) attrs[attr] = `/api/share/${token}/files/${file[1]}`;
        else hide(attrs, attr);
      }
      // Page and block links (#88: the block part stays behind).
      const link = /^\/?#page=([\w-]+)(?:&block=[\w-]{1,64})?$/.exec(attrs[attr] || "");
      if (link) {
        if (pageIds.has(link[1])) attrs[attr] = `/share/${token}/${link[1]}`;
        else hide(attrs, attr);
      } else {
        // Links to records, threads or whiteboard elements of pages outside
        // the share do not even name them (a shared record links nowhere, #231).
        const raw = attrs[attr] || "";
        const target = /^\/?#page=/.test(raw) ? parsePageLocation(raw.replace(/^\//, "")) : null;
        if (target && !pageIds.has(target.pageId)) hide(attrs, attr);
      }
    }
    return { tagName, attribs: attrs };
  });
  // A Flowlet's state, bindings and text stay with the members (#1318).
  return await withoutFlowletData(published);
}

// Password and end date of a publication (owners with write access).
export async function protectPublication(page: Page, changes: { password_hash?: string | null; expires_at?: number | null }) {
  const thePublication = eq(publicationsTable.page_id, page.id);
  if (!page.public_token || !(await orm.select({ one: sql`1` }).from(publicationsTable).where(thePublication).limit(1)).length)
    throw new HttpError(400, "Diese Seite ist nicht veröffentlicht.");
  if (changes.password_hash !== undefined) await orm.update(publicationsTable).set({ password_hash: changes.password_hash }).where(thePublication);
  if (changes.expires_at !== undefined) await orm.update(publicationsTable).set({ expires_at: changes.expires_at }).where(thePublication);
}

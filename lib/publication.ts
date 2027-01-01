import { withoutFlowletData } from "./flowlet-copy";
import { inFolder } from "./folder-share";
import { assertMayPublish } from "./public-sharing";
import { moduleOff } from "./instance-modules";
import { publicHiddenFieldIds, stripCells } from "./field-access";
import { embedPageId } from "./page-embed";
import { boardFiles, documentFiles } from "./shown-files";
import { createHash } from "node:crypto";
import { imageFileId } from "./page-appearance";
import { all, one, run, id, inTransaction, nowText, sql } from "./db";
import { HttpError } from "./auth";
import { assertSharingRight, pageRole, requirePageSharer, workspaceRoles } from "./permissions";
import { inPinJournal, lockedPageIds, pinJournalPageIds, PIN_JOURNAL_NOT_SHARED, shieldsCover } from "./journal-extras";
import { cleanHtmlAsync } from "./document-server";
import { checkShareProtection } from "./share-access";
import type { Field, Identity, Page } from "./types";
import { mapAsync } from "./each-async";
import { memoized, withReadMemo } from "./read-memo";
import { recordFile, recordScope, recordSharePages, recordSubPage } from "./record-share";
import { privateRecordPageIds, readonlyRecordPageIds } from "./record-pages";
import { parsePageLocation } from "./page-location";
import { userExternalLinkIcon } from "./user-external-link-icon";
import { DEFAULT_PUBLIC_APPEARANCE, publicAppearanceJson, type PublicAppearance, type PublicAppearanceChange } from "./public-appearance";
import { storedPublicAppearance, userPublicAppearance } from "./user-public-appearance";
import { withLiveFileNames } from "./file-live-names-server";
import { publicLabels, withLinkLabels } from "./link-labels-server";

// The start page of a published space is changed in the space's menu.
export const SPACE_START_PAGE = "Diese Seite ist die Startseite des veröffentlichten Bereichs. Ändere die Veröffentlichung im Menü des Bereichs.";
export async function publicationSettings(pageId: string) {
  const row = await one<{
    include_children: number;
    auto_children: number;
    allow_copy: number;
    external_link_icon: number;
    appearance: string | null;
    published_by: string | null;
    published_at: string | null;
    password: number;
    expires_at: number | null;
    space_id: string | null;
    sidebar: number;
  }>(
    "SELECT include_children,auto_children,allow_copy,external_link_icon,appearance,published_by,published_at,password_hash IS NOT NULL password,expires_at,space_id,sidebar FROM publications WHERE page_id=?",
    pageId,
  );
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
      : (await one<{ count: number }>(
          "SELECT count(*) count FROM publication_pages WHERE root_id=?",
          pageId,
        ))?.count || 0,
  };
}
async function publishedCount(pageId: string) {
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", pageId);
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
  const row = await one<{ published_at: string | null; allow_copy: number; password: number; external_link_icon: number }>(
    "SELECT published_at,allow_copy,password_hash IS NOT NULL password,external_link_icon FROM publications WHERE page_id=?",
    pageId,
  );
  return row
    ? { published_at: row.published_at, allow_copy: row.allow_copy && !row.password ? 1 : 0, external_link_icon: row.external_link_icon ? 1 : 0 }
    : undefined;
}
// The look visitors of a share or publication get (#526,
// lib/public-appearance.ts): a page's publication, a page link or a
// record's link or publication, by its token. Unknown: the defaults.
export async function shareAppearance(token: string): Promise<PublicAppearance> {
  const row =
    (await one<{ appearance: string | null; creator: string | null }>(
      "SELECT p.appearance,p.published_by creator FROM publications p JOIN pages g ON g.id=p.page_id WHERE g.public_token=?",
      token,
    )) ||
    (await one<{ appearance: string | null; creator: string | null }>("SELECT appearance,created_by creator FROM share_links WHERE token=?", token)) ||
    (await one<{ appearance: string | null; creator: string | null }>("SELECT appearance,created_by creator FROM record_shares WHERE token=?", token));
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
  await run(
    "INSERT INTO publication_parked(page_id,token,space_id,include_children,auto_children,allow_copy,external_link_icon,appearance,password_hash,expires_at,sidebar,parked_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    pageId,
    row.token,
    row.space_id,
    row.include_children ? 1 : 0,
    row.auto_children ? 1 : 0,
    row.allow_copy ? 1 : 0,
    row.external_link_icon ? 1 : 0,
    row.appearance,
    row.password_hash,
    row.expires_at,
    row.sidebar ? 1 : 0,
    Date.now(),
  );
}
export async function forgetParkedPublication(pageId: string) {
  await run("DELETE FROM publication_parked WHERE page_id=?", pageId);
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
  // The look of the page for visitors (#526, lib/public-appearance.ts): the
  // fields given; the others what the publication had, or for a new one
  // the publisher's own settings.
  appearance?: PublicAppearanceChange,
  // The side bar with the published pages; not given: what the
  // publication had (on for a new one).
  sidebar?: boolean,
  // Off: kept aside to come back (the owner's switch); false for a takedown.
  // `takedown`: an administrator acting on a report (lib/content-reports.ts)
  // only ends the publication and needs no sharing right on the page.
  { park = true, takedown = false }: { park?: boolean; takedown?: boolean } = {},
) {
  if (takedown && enabled) throw new Error("A takedown only ends a publication.");
  // Switched on again: the publication kept aside when it was switched off.
  // (A space's kept publication comes back with the space, lib/space-publication.ts.)
  const parkedRow = enabled && !page.public_token ? await parkedPublication(page.id) : undefined;
  const parked = parkedRow?.space_id ? undefined : parkedRow;
  // Not given: the kept publication's choice, else as always (sub-pages
  // off, copying allowed).
  const includeChildren = includeChildrenGiven ?? (parked ? !!parked.include_children : false);
  const autoChildren = autoChildrenGiven ?? (parked ? !!parked.auto_children : false);
  const allowCopy = allowCopyGiven ?? (parked ? !!parked.allow_copy : true);
  // A journal with a PIN is never published (setting the PIN ended its
  // publications, lib/journal-extras.ts); below a published page it stays
  // out with all its days.
  if (enabled && await inPinJournal(page)) throw new HttpError(423, PIN_JOURNAL_NOT_SHARED);
  // Only with an editing right of the person's own, not one a call gives.
  if (!takedown) await assertSharingRight(user, page);
  // Workflow pages are never published, not even below a published page (#168).
  if (enabled && page.kind === "workflow") throw new HttpError(409, "Workflow-Seiten lassen sich nicht veröffentlichen oder per Link teilen.");
  const pinned = enabled && includeChildren ? (await pinJournalPageIds(page.workspace_id)) : new Set<string>();
  const pages = includeChildren
    ? (await all<Page>(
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
  const kept =
    (await one<{ password_hash: string | null; expires_at: number | null; external_link_icon: number; appearance: string | null; published_by: string | null; space_id: string | null; sidebar: number }>(
      "SELECT password_hash,expires_at,external_link_icon,appearance,published_by,space_id,sidebar FROM publications WHERE page_id=?",
      page.id,
    )) ??
    // An end date already past is not brought back: switched on again, the
    // link works (the password stays).
    (parked ? { ...parked, expires_at: parked.expires_at && parked.expires_at > Date.now() ? parked.expires_at : null, published_by: user.id, space_id: null } : undefined);
  // The start page of a published space: changed with the space
  // (publishSpace); ending it here ends the space's publication (an
  // administrator acting on a report, lib/content-reports.ts).
  if (enabled && kept?.space_id) throw new HttpError(409, SPACE_START_PAGE);
  const linkIcon = enabled
    ? externalLinkIcon ?? (kept ? !!kept.external_link_icon : await userExternalLinkIcon(user.id))
    : true;
  let look: PublicAppearance | null = null;
  if (enabled) {
    look = kept ? await storedPublicAppearance(kept.appearance, kept.published_by) : await userPublicAppearance(user.id);
    for (const [key, value] of Object.entries(appearance || {}))
      if (value !== undefined) (look as Record<string, unknown>)[key] = value;
  }
  if (!enabled) {
    if (park && page.public_token) await parkPublication(page.id);
    else if (!park) await forgetParkedPublication(page.id);
  }
  const token = enabled ? page.public_token || (await parkedToken(parked)) || id() : null;
  if (enabled) await forgetParkedPublication(page.id);
  await run("DELETE FROM publication_pages WHERE root_id=?", page.id);
  await run("DELETE FROM publications WHERE page_id=?", page.id);
  await run("UPDATE pages SET public_token=? WHERE id=?", token, page.id);
  if (enabled) {
    await run(
      "INSERT INTO publications(page_id,include_children,auto_children,published_at,published_by,allow_copy,external_link_icon,appearance,password_hash,expires_at,sidebar) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      page.id,
      includeChildren ? 1 : 0, includeChildren && autoChildren ? 1 : 0, nowText(),
      user.id,
      allowCopy ? 1 : 0,
      linkIcon ? 1 : 0,
      publicAppearanceJson(look!),
      kept?.password_hash ?? null,
      kept?.expires_at ?? null,
      (sidebar ?? (kept ? !!kept.sidebar : true)) ? 1 : 0,
    );
    for (const p of pages)
      await run(
        "INSERT INTO publication_pages(root_id,page_id) VALUES(?,?)",
        page.id,
        p.id,
      );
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
  // A template's open edits (lib/template-drafts.ts) never join by themselves.
  const candidates = descendants.filter((p) => !selected.has(p.id) && !p.template_draft && !neverPublished(p, pinned));
  if (!candidates.length || !publishedBy) return [];
  const account = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0", publishedBy);
  if (!account) return [];
  const publisher: Identity = {
    ...account,
    groups: (await all<{ group_id: string }>("SELECT group_id FROM group_members WHERE user_id=?", publishedBy)).map((g) => g.group_id),
    isAdmin: false,
  };
  const locked = await lockedPageIds(publisher, root.workspace_id);
  // Many pages: the roles of all of them at once (lib/permissions.ts), which
  // pageRole() then answers from; for a few it is cheaper to ask per page.
  if (candidates.length > 20) await workspaceRoles(publisher, root.workspace_id);
  const joined: string[] = [];
  for (const p of candidates) {
    if (locked.has(p.id)) continue;
    // As requirePageSharer(), on the page as just read.
    const role = await pageRole(publisher, p);
    if (role !== "editor" && role !== "owner") continue;
    try {
      await assertSharingRight(publisher, p);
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
// The pages a link or publication serves, whoever asks (lib/link-labels-server.ts).
export async function servedPageIds(token: string): Promise<ReadonlySet<string>> {
  return new Set(await resolveTree(token, false).then((tree) => tree.pages.map((p) => p.id), () => []));
}
// What stands behind a token, as stored: the page it opens, and the link's or
// the publication's settings. Remembered for the request (lib/read-memo.ts).
type LinkRow = { root_id: string; role: "viewer" | "commenter" | "editor"; password_hash: string | null; expires_at: number | null };
type PublicationRow = { password_hash: string | null; expires_at: number | null; include_children: number; auto_children: number; published_by: string | null; space_id: string | null; sidebar: number };
const shareRoot = async (token: string) =>
  await memoized(`share-root:${token}`, async () => {
    const link = await one<LinkRow>("SELECT root_id,role,password_hash,expires_at FROM share_links WHERE token=?", token);
    const root = link
      ? await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", link.root_id)
      : await one<Page>("SELECT * FROM pages WHERE public_token=? AND deleted_at IS NULL", token);
    // Nothing of a journal with a PIN goes out through a link or a
    // publication – also when a shared page was moved into one later.
    if (!root || await inPinJournal(root)) return null;
    const publication = link
      ? undefined
      : await one<PublicationRow>(
          "SELECT password_hash,expires_at,include_children,auto_children,published_by,space_id,sidebar FROM publications WHERE page_id=?",
          root.id,
        );
    return { link, root, publication };
  });
// protect=false: only the owner's count in the share dialog and servedPageIds().
async function resolveTree(token: string, protect: boolean): Promise<PublicTree> {
  return await withReadMemo(async () => {
    const found = await shareRoot(token);
    if (!found) throw new HttpError(404, "Veröffentlichung nicht gefunden.");
    const { link, root, publication } = found;
    // "Veröffentlichen & öffentliche Links" switched off for the instance
    // (#836, lib/instance-modules.ts): nothing goes out through a link or a
    // publication; they are kept and work again once it is on.
    if (protect && (await moduleOff("publishing"))) throw new HttpError(404, "Veröffentlichung nicht gefunden.");
    // End date and password (lib/share-access.ts) hold for everything served
    // through the link: pages, records, files, live updates and guest edits.
    // Checked for every question, also when the pages are remembered.
    if (protect) checkShareProtection(token, link || publication || { password_hash: null, expires_at: null });
    // One request asks for the pages again and again (each picture of the
    // page, its links, the side bar).
    const tree = await memoized(`share-tree:${token}`, async () =>
      // A published space: its own tree (the start page holds the token).
      publication?.space_id
        ? await spaceTree(root, publication as typeof publication & { space_id: string })
        : await pageTree(token, root, link, publication),
    );
    return { ...tree, pages: [...tree.pages] };
  });
}
async function pageTree(token: string, root: Page, link: LinkRow | undefined, publication: PublicationRow | undefined): Promise<PublicTree> {
  // The explicit publication set is intersected with the current tree. Moving a page out revokes inherited publication.
  const descendants = await all<Page>(
    `WITH RECURSIVE tree AS (SELECT * FROM pages WHERE id=? AND deleted_at IS NULL UNION ALL SELECT p.* FROM pages p JOIN tree t ON p.parent_id=t.id WHERE p.deleted_at IS NULL) SELECT * FROM tree ORDER BY position`,
    root.id,
  );
  const selected = new Set(
    (await all<{ page_id: string }>(
      link
        ? "SELECT page_id FROM share_link_pages WHERE token=?"
        : "SELECT page_id FROM publication_pages WHERE root_id=?",
      link ? token : root.id,
    )).map((p) => p.page_id),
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
    // What a publication's side bar shows (lib/public-site.ts); none for
    // links with their own permissions.
    site: publication ? { space: null, sidebar: !!publication.sidebar } : null,
  } as PublicTree;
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
  const space = await one<{ id: string; name: string; icon: string | null; icon_color: string | null; workspace_id: string; deleted_at: string | null; encrypted: number }>(
    "SELECT id,name,icon,icon_color,workspace_id,deleted_at,encrypted FROM spaces WHERE id=?",
    publication.space_id,
  );
  if (!space || space.deleted_at || space.encrypted || space.workspace_id !== root.workspace_id || root.space_id !== space.id)
    throw new HttpError(404, "Veröffentlichung nicht gefunden.");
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
export async function publicPage(token: string, pageId?: string) {
  // A shared record (#231): only its included sub-pages are pages of the
  // share (the record itself has its own paths, lib/record-share.ts).
  const record = await recordScope(token);
  if (record) return await recordSubPage(record, pageId);
  const tree = await publicTree(token),
    page = tree.pages.find((p) => p.id === (pageId || tree.root.id));
  if (!page) throw new HttpError(404, "Seite nicht veröffentlicht.");
  // Below a read-only record (#231, lib/record-pages.ts) guest editors
  // comment only – what serves or changes a page of the link (content,
  // guest edits, live editing, uploads) takes its role from here.
  if (tree.role === "editor" && (await readonlyRecordPageIds(tree.pages)).has(page.id))
    return { ...tree, page, role: "commenter" as const };
  // Folders are read-only on every link (#1658, lib/folder-share.ts).
  if (tree.role === "editor" && page.kind === "folder") return { ...tree, page, role: "commenter" as const };
  return { ...tree, page };
}
// A file a link serves, with the page of the link it is shown on
// (`shown_on`: its own page, or one it is linked to, lib/file-links.ts).
export async function publicFile(token: string, fileId: string) {
  // A shared record serves only the files it uses (lib/record-share.ts).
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
  const file = await one<{ id: string; page_id: string; name: string; mime: string }>(
    "SELECT * FROM files WHERE id=? AND deleted_at IS NULL",
    fileId,
  );
  // Files in the trash (lib/file-trash.ts) are not served.
  if (!file) throw new HttpError(404, "Datei nicht veröffentlicht.");
  // Fresh guest uploads are readable through the link that uploaded them.
  if (
    pages.some((p) => p.id === file.page_id) &&
    (await one(
      "SELECT 1 FROM share_uploads WHERE file_id=? AND token=?",
      fileId,
      token,
    ))
  )
    return { ...file, shown_on: file.page_id };
  // Through its own page, or through a page of the link that uses it from
  // the media library or by an upload that reused it (#947,
  // lib/file-links.ts) – the same rule for both: that page shows it.
  const linked = await all<{ page_id: string }>("SELECT page_id FROM file_links WHERE file_id=? ORDER BY page_id LIMIT 200", fileId);
  for (const pageId of [file.page_id, ...linked.map((l) => l.page_id)]) {
    const page = pages.find((p) => p.id === pageId);
    // Never a file of a protected page or a PIN journal (#950).
    if (page && page.id !== file.page_id && !(await shieldsCover(file.page_id, page.id))) continue;
    if (page && (await pageShowsFile(page, fileId))) return { ...file, shown_on: page.id };
  }
  throw new HttpError(404, "Datei nicht veröffentlicht.");
}
// Whether a link serves a file, remembered for the request (lib/read-memo.ts).
export const linkServesFile = async (token: string, fileId: string) =>
  await memoized(`link-file:${token}:${fileId}`, () =>
    publicFile(token, fileId).then(
      () => true,
      () => false,
    ),
  );
// Whether a page of a link shows the file. The first question of a request
// looks for this one file; from the second on (a gallery's cards, a page's
// file list) the page is read once for all of them.
async function pageShowsFile(page: Page, fileId: string) {
  // A shared folder shows the files that lie in it (#1658).
  if (page.kind === "folder" && (await inFolder(page, fileId))) return true;
  const asked = await memoized(`shown-files:${page.id}`, () => ({ before: false, files: undefined as Promise<Set<string>> | undefined }));
  if (!asked.before) {
    asked.before = true;
    return (await shownFiles(page, fileId)).has(fileId);
  }
  asked.files ??= shownFiles(page);
  return (await asked.files).has(fileId);
}
// The files a page of a link shows: its document and its public records
// (documents, files, icons, covers), its cover and icon, a whiteboard's
// items, a notebook's pages and handwriting. An old, unused upload is not
// published simply because its parent page is public.
// `only`: just whether this file is among them – the places that are quick
// to read first, ending with the first one that shows it.
async function shownFiles(page: Page, only?: string): Promise<Set<string>> {
  const shown = new Set<string>();
  const found = () => only !== undefined && shown.has(only);
  for (const value of [page.cover, page.icon]) {
    const fid = imageFileId(value || "");
    if (fid) shown.add(fid);
  }
  if (found()) return shown;
  const url = `/api/files/${only ?? ""}`;
  for (const row of await all<{ icon: string; cover: string }>(
    "SELECT icon,cover FROM rows WHERE page_id=? AND access!='private' AND (icon LIKE ? OR cover LIKE ?)",
    page.id,
    `${url}%`,
    `${url}%`,
  ))
    for (const value of [row.icon, row.cover]) {
      const fid = imageFileId(value || "");
      if (fid) shown.add(fid);
    }
  if (found()) return shown;
  // Files attached to records of a published database are published with
  // it, except in properties with a read rule (lib/field-access.ts) – and
  // in cells of no property (a removed property's, whose rule left with it).
  const dbFields = JSON.parse(
    String((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))?.fields || "[]"),
  ) as Field[];
  const restricted = publicHiddenFieldIds(dbFields);
  for (const row of await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=? AND access!='private' AND cells LIKE ?", page.id, `%${url}%`))
    for (const m of stripCells(row.cells, restricted, dbFields).matchAll(/"\/api\/files\/([\w-]+)(?=")/g)) shown.add(m[1]);
  if (found()) return shown;
  if (page.kind === "notebook") {
    // PDFs imported as the pages of a notebook (lib/notebook.ts), and
    // pictures in its handwriting and its own paper templates (#280: shown
    // on the shared notebook, read and edited by guests).
    const names = `%"file":"${only === undefined ? "" : `${only}"`}%`;
    for (const row of await all<{ text: string }>(
      `SELECT background text FROM notebook_sheets WHERE page_id=? AND background LIKE ?
       UNION ALL SELECT data FROM page_ink WHERE page_id=? AND data LIKE ?
       UNION ALL SELECT paper FROM notebook_sheets WHERE page_id=? AND paper LIKE ?
       UNION ALL SELECT paper FROM notebooks WHERE page_id=? AND paper LIKE ?`,
      page.id, names, page.id, names, page.id, names, page.id, names,
    ))
      for (const m of row.text.matchAll(/"file":"([\w-]+)"/g)) shown.add(m[1]);
    if (found()) return shown;
  }
  // Images placed on a whiteboard, and the pictures of its link cards and
  // table previews (#898).
  if (page.kind === "whiteboard") {
    const board = await one<{ state: Uint8Array }>("SELECT state FROM whiteboards WHERE page_id=?", page.id);
    if (board) for (const fid of boardFiles(board.state)) shown.add(fid);
    if (found()) return shown;
  }
  // The documents last: finding their files cleans them (lib/shown-files.ts).
  // Only the ones that name a file (this file) are read at all.
  const named = sql.instr("d.html", "?");
  let since = performance.now();
  for (const table of ["documents d WHERE d.page_id=?", "row_documents d JOIN rows r ON r.id=d.row_id WHERE r.page_id=? AND r.access!='private'"])
    for (const { html } of await all<{ html: string }>(`SELECT d.html FROM ${table} AND ${named}>0`, page.id, url)) {
      for (const fid of documentFiles(html)) shown.add(fid);
      if (found()) return shown;
      // Many documents with pictures: others get their turn in between.
      if (performance.now() - since > 20 && !inTransaction()) {
        await new Promise((resolve) => setImmediate(resolve));
        since = performance.now();
      }
    }
  return shown;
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
  served: (fileId: string) => Promise<boolean> = (fileId) => linkServesFile(token, fileId),
) {
  // Blocks that name a renamed file the link serves show its current name
  // (#1143, lib/file-live-names-server.ts).
  html = await withLiveFileNames(html, { readable: served });
  const pageIds = new Set(pages.map((p) => p.id));
  // Links to pages outside the share do not name them.
  html = await withLinkLabels(html, publicLabels(pageIds));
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
    // A library block not written as links (lib/page-blocks-server.ts) names
    // neither its shelf nor its book; for guest editors the reference stays.
    if (attrs["data-library-nav"] && !hidden) attrs["data-library-nav"] = "{}";
    // Boards outside the share are not named.
    if (attrs["data-whiteboard"] && !pageIds.has(attrs["data-whiteboard"]))
      hide(attrs, "data-whiteboard");
    // A live embed (#809) shows its source only when the same link shares
    // it too; otherwise neither the page nor its section is named.
    if ("data-page-embed" in attrs && !pageIds.has(embedPageId(attrs["data-page-embed"])))
      for (const attr of ["data-page-embed", "data-embed-block", "data-embed-heading"]) if (attrs[attr]) hide(attrs, attr);
    // A record's property (#1885): neither the record nor the property is
    // named, and nobody but a member sees its value.
    if ("data-record-value" in attrs) {
      if (hidden && attrs["data-record-value"]) for (const attr of ["data-record-value", "data-record-field"]) hide(attrs, attr);
      else {
        attrs["data-record-value"] = "";
        delete attrs["data-record-field"];
      }
    }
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
  if (!page.public_token || !(await one("SELECT 1 FROM publications WHERE page_id=?", page.id)))
    throw new HttpError(400, "Diese Seite ist nicht veröffentlicht.");
  if (changes.password_hash !== undefined)
    await run("UPDATE publications SET password_hash=? WHERE page_id=?", changes.password_hash, page.id);
  if (changes.expires_at !== undefined)
    await run("UPDATE publications SET expires_at=? WHERE page_id=?", changes.expires_at, page.id);
}

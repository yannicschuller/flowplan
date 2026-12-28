import { pageTaggedEvent } from "@/modules/platform/workflow-page-hooks";
// Tags and custom properties of pages (issue #70), server side: storage,
// permissions, the commands, the search filter and the portable form that
// templates, copies, archives and Markdown carry (modules/document-model/page-properties.ts has
// the shared part).
//
// Permissions: whoever may edit a page sets its tags and values; members
// with edit rights (not guests, not read tokens) may create a new tag of the
// page's space while tagging; workspace owners create and manage tags and
// property definitions of every scope, space managers those of their space
// (#136, modules/documents/meta-scope-server.ts has the scope changes and moves). Values are read with
// the page (pageData) – private pages stay private. Pages of end-to-end
// encrypted spaces carry neither tags nor values (the server would read
// them): the commands are refused there (modules/auth/e2ee-server.ts).
import { z } from "zod";
import { anyNumber, storedObject } from "@/modules/shared/stored-object";
import { HttpError } from "@/modules/platform/http-error";
import { all, audit, id, one, run, nowText, lockFor } from "@/modules/platform/db";
import { db, uniqueViolation } from "@/modules/platform/db-driver";
import { auditAsync } from "@/modules/platform/audit";
import { and, asc, count, eq, inArray, isNotNull, isNull, ne, notInArray, sql as q } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagePropertyDefsTable } from "@/modules/platform/db-schema/page-property-defs";
import { pagePropertyValuesTable } from "@/modules/platform/db-schema/page-property-values";
import { pageTagLinksTable } from "@/modules/platform/db-schema/page-tag-links";
import { pageTagsTable } from "@/modules/platform/db-schema/page-tags";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { usersTable } from "@/modules/platform/db-schema/users";
import type { JsonValue } from "@/modules/shared/json-value";

// The SQL dialect of this instance (modules/platform/db-driver/dialect.ts): the
// synchronous functions below run on SQLite and, through the transitional
// bridge of modules/platform/db.ts, on Postgres.
const d = () => db.dialect;
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { isGuest, memberRole, pageRole, requireMember, requirePage, spaceRole } from "@/modules/workspaces/permissions";
import { lockedPageIds, requireUnlocked } from "@/modules/page-locks/page-locks";
import { guessPropertyType, type PropertyHints } from "@/modules/document-model/frontmatter-types";
import {
  cleanName,
  cleanTagName,
  isComputedProperty,
  isEmptyValue,
  matchesPropertyFilter,
  MAX_OPTION_LENGTH,
  MAX_OPTIONS,
  MAX_PROPERTIES,
  MAX_PROPERTY_NAME,
  MAX_TAGS,
  MAX_TAGS_PER_PAGE,
  PAGE_PROPERTY_TYPES,
  PAGE_TAG_COLORS,
  type PageMeta,
  type PagePropertyDef,
  type PagePropertyType,
  type PageTagColor,
  type ParsedQuery,
  type PortableMeta,
  type PropertyFilter,
  tagFilterIds,
  type WorkspaceTaxonomy,
} from "../document-model/page-properties";
import {
  foldName,
} from "@/modules/shared/fold-name";
import type { Identity, Page, Space } from "@/modules/shared/types";
import { rewriteTagValues, syncTagFieldOptions, syncTagFieldOptionsAsync, taggedRecords } from "@/modules/databases/tag-fields-sync";
// Finding and creating tags live in modules/databases/tag-resolve.ts (the tag-backed properties need them).
import { clashMessage, nextPosition, pageTagNames, resolveTag, scopeClash, scopeOf, tagCount, type MetaScope, type MetaTable, type TagLook } from "@/modules/databases/tag-resolve";
export { clashMessage, nextPosition, pageTagNames, resolveTag, scopeClash, scopeOf, type MetaScope, type MetaTable, type TagLook };
import {
  asDef,
  asTag,
  contextProperties,
  contextTags,
  listTags,
  pageInfo,
  pageMeta,
  setPageValue,
  storedValue,
  workspaceProperties,
  workspaceTags,
  type DefRow,
  type TagRow,
} from "@/modules/document-model/page-meta-read";

export {
  asDef,
  asTag,
  contextProperties,
  contextTags,
  listTags,
  pageInfo,
  pageMeta,
  setPageValue,
  workspaceProperties,
  workspaceTags,
  type DefRow,
  type TagRow,
};
import { filterAsync, forEachAsync, mapAsync } from "@/modules/shared/each-async";
import { cleanTagIcon, MAX_TAG_ICON, newTagColor, tagColorForName } from "@/modules/document-model/tag-look";
import { renamedTagPath, tagAncestors, tagCredits, tagIdsWithin, tagPath } from "@/modules/shared/tag-paths";
import { canCreateTags, canManageTaxonomy } from "@/modules/document-model/tag-rights";
import { parsePropertyValue } from "@/modules/document-model/page-property-value";
import { pageMetaSearchText, tagNamesOf } from "@/modules/document-model/page-meta-search-text";
import type { CommandRunner } from "@/modules/platform/command-runner";

// The rights to create tags, the check of a property value and the words of a
// page's tags and values for the search live in modules/document-model, where
// the AI reads them without importing documents.
export { canCreateTags, canManageTaxonomy, parsePropertyValue, pageMetaSearchText };

// color_auto and icon: schema 166 (#948, modules/document-model/tag-look.ts).

const tg = pageTagsTable,
  tl = pageTagLinksTable,
  pd = pagePropertyDefsTable,
  pv = pagePropertyValuesTable;
const propertyCount = async (workspaceId: string) => (await orm.select({ n: count() }).from(pd).where(eq(pd.workspace_id, workspaceId)))[0]?.n ?? 0;
// The members' ids and names.
const memberNames = async (workspaceId: string) =>
  await orm.select({ id: usersTable.id, name: usersTable.name }).from(usersTable).innerJoin(membersTable, eq(membersTable.user_id, usersTable.id)).where(eq(membersTable.workspace_id, workspaceId));



// ---- Who may do what ----

// A live space of the workspace for a scope, else 400/404; end-to-end
// encrypted spaces have no tags or properties.
export async function scopeSpace(workspaceId: string, spaceId: string): Promise<Space> {
  // Raw: whole spaces, they go to spaceRole and callers (here and below).
  const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=?", spaceId, workspaceId);
  if (!space || space.deleted_at) throw new HttpError(404, "Bereich nicht gefunden.");
  if (await isEncryptedPage({ space_id: space.id })) throw new HttpError(409, "Seiten verschlüsselter Bereiche haben keine Tags und Eigenschaften.");
  return space;
}
// Owners for every scope; for a space also its managers (the space's owner
// with edit rights, as for the space's settings).
export async function canManageScope(user: Identity, workspaceId: string, spaceId: string | null) {
  if (await canManageTaxonomy(user, workspaceId)) return true;
  if (!spaceId || user.apiScope === "read" || await isGuest(user, workspaceId)) return false;
  const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=?", spaceId, workspaceId);
  return !!space && !space.deleted_at && space.owner_id === user.id && (await memberRole(user, workspaceId)) === "editor";
}
async function requireManage(user: Identity, workspaceId: string, spaceId: string | null = null) {
  await requireMember(user, workspaceId, "editor");
  if (!(await canManageScope(user, workspaceId, spaceId)))
    throw new HttpError(
      403,
      spaceId
        ? "Tags und Eigenschaften eines Bereichs verwalten nur Eigentümer des Arbeitsbereichs und des Bereichs."
        : "Tags und Eigenschaften verwalten nur Eigentümer des Arbeitsbereichs.",
    );
}
// The spaces whose scoped tags and definitions a person sees: those they
// may open; owners see every scope (they manage them).
export async function visibleScopes(user: Identity, workspaceId: string): Promise<(spaceId: string | null | undefined) => boolean> {
  if (await canManageTaxonomy(user, workspaceId)) return () => true;
  const open = new Set(
    (await filterAsync(await all<Space>("SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL", workspaceId), async (s) => !!(await spaceRole(user, s))))
      .map((s) => s.id),
  );
  return (spaceId) => !spaceId || open.has(spaceId);
}

// ---- Reading ----

// The definitions and the tags of the visible pages for the bootstrap.
// Guests learn only the tags and properties used on pages shared with them.
export async function workspaceTaxonomy(user: Identity, workspaceId: string, visiblePages: Pick<Page, "id" | "space_id">[]): Promise<WorkspaceTaxonomy> {
  // Asked once per space, not per page (#383).
  const encrypted = new Set<string>();
  for (const space of new Set(visiblePages.map((p) => p.space_id))) if (await isEncryptedPage({ space_id: space })) encrypted.add(space);
  const visible = visiblePages.filter((p) => !encrypted.has(p.space_id));
  const ids = new Set(visible.map((p) => p.id));
  const links: Record<string, string[]> = {};
  for (const link of await orm
    .select({ page_id: tl.page_id, tag_id: tl.tag_id })
    .from(tl)
    .innerJoin(tg, eq(tg.id, tl.tag_id))
    .where(eq(tg.workspace_id, workspaceId))
    .orderBy(asc(tl.position), asc(tg.position)))
    if (ids.has(link.page_id)) (links[link.page_id] ||= []).push(link.tag_id);
  // A space's own ones: for who may open that space, and where they are on
  // a page one may read (a page shared from a private space, #136).
  const visibleScope = await visibleScopes(user, workspaceId);
  const onPages = new Set(Object.values(links).flat());
  const scopedValues = new Set(
    (await orm
      .select({ page_id: pv.page_id, property_id: pv.property_id })
      .from(pv)
      .innerJoin(pd, eq(pd.id, pv.property_id))
      .where(and(eq(pd.workspace_id, workspaceId), isNotNull(pd.space_id))))
      .filter((v) => ids.has(v.page_id))
      .map((v) => v.property_id),
  );
  let tags = (await workspaceTags(workspaceId)).filter((t) => visibleScope(t.spaceId) || onPages.has(t.id)),
    properties = (await workspaceProperties(workspaceId)).filter((p) => visibleScope(p.spaceId) || scopedValues.has(p.id));
  if (await isGuest(user, workspaceId)) {
    // Tags of the pages and of the records (tag-backed properties, #79)
    // shared with the guest.
    const used = new Set([...Object.values(links).flat(), ...(await taggedRecords(user, workspaceId)).flatMap((r) => r.tags)]);
    tags = tags.filter((t) => used.has(t.id));
    const valued = new Set(
      (await orm.select({ page_id: pv.page_id, property_id: pv.property_id }).from(pv).innerJoin(pd, eq(pd.id, pv.property_id)).where(eq(pd.workspace_id, workspaceId)))
        .filter((v) => ids.has(v.page_id))
        .map((v) => v.property_id),
    );
    properties = properties.filter((p) => valued.has(p.id));
  }
  const manage = await canManageTaxonomy(user, workspaceId);
  const manageSpaces = manage
    ? []
    : (await filterAsync((await orm.select({ id: spacesTable.id }).from(spacesTable).where(and(eq(spacesTable.workspace_id, workspaceId), isNull(spacesTable.deleted_at), eq(spacesTable.owner_id, user.id))))
        .map((s) => s.id), async (sid) => await canManageScope(user, workspaceId, sid)));
  return { tags, properties, links, manage, createTags: await canCreateTags(user, workspaceId), manageSpaces };
}

// What pageData hands out; nothing for encrypted pages.
export async function pageMetaFor(page: Pick<Page, "id" | "space_id">): Promise<PageMeta | undefined> {
  return (await isEncryptedPage(page)) ? undefined : (await pageMeta(page.id));
}

// ---- Values ----


// An existing tag of the context by id or name.
async function findTag(scope: MetaScope, ref: string): Promise<string | undefined> {
  return (await one<{ id: string }>(
    `SELECT id FROM page_tags WHERE workspace_id=? AND (space_id IS NULL OR space_id=?) AND (id=? OR ${d().ieq("name")})`,
    scope.workspaceId,
    scope.spaceId,
    // An id never holds a NUL, which PostgreSQL refuses in text (HTTP 500).
    ref.includes("\0") ? null : ref,
    cleanTagName(ref),
  ))?.id;
}

async function setPageTags(user: Identity | null, page: Pick<Page, "id" | "workspace_id" | "space_id">, refs: string[]) {
  const ids: string[] = [];
  for (const ref of refs) {
    const tagId = await resolveTag(user, scopeOf(page), ref);
    if (tagId && !ids.includes(tagId)) ids.push(tagId);
  }
  if (ids.length > MAX_TAGS_PER_PAGE) throw new HttpError(400, "Höchstens 50 Tags je Seite.");
  const had = new Set((await orm.select({ tag_id: tl.tag_id }).from(tl).where(eq(tl.page_id, page.id))).map((t) => t.tag_id));
  // At most MAX_TAGS_PER_PAGE ids: bound one by one.
  await orm.delete(tl).where(and(eq(tl.page_id, page.id), notInArray(tl.tag_id, ids)));
  await forEachAsync(ids, async (tagId, i) =>
    await orm
      .insert(tl)
      .values({ page_id: page.id, tag_id: tagId, position: i })
      .onConflictDoUpdate({ target: [tl.page_id, tl.tag_id], set: { position: q`excluded.position` } }),
  );
  // Workflows with a "tag added" trigger (modules/workflows/hooks.ts).
  const added = ids.filter((tagId) => !had.has(tagId));
  if (added.length)
    await pageTaggedEvent(page.id, user?.id ?? null, await orm.select({ id: tg.id, name: tg.name }).from(tg).where(inArray(tg.id, added)));
  return ids;
}
// Values by property id or name, of the definitions of the page's context
// (#136), each checked against its type: page.properties, and the values
// typed in the "New page" dialog for a template's properties (#653). The
// caller has checked that the person may edit the page.
export async function setPageValues(page: Pick<Page, "id" | "workspace_id" | "space_id">, values: PageMeta["values"]) {
  const defs = await contextProperties(page.workspace_id, page.space_id);
  for (const [key, value] of Object.entries(values)) {
    const def = defs.find((d) => d.id === key) ?? defs.find((d) => foldName(d.name) === foldName(key));
    if (!def) throw new HttpError(400, "Unbekannte Eigenschaft.");
    await setPageValue(page.id, def.id, await parsePropertyValue(def, value, page.workspace_id));
  }
}

// Tags by name added to a page from outside the editor (the browser
// extension, #990), as tagging in the app does: a tag of the page's context
// is added, a new name creates the tag where the person may create tags.
// The caller has checked that the person may edit the page. Returns the
// names that could not be set (no right to create them, a name of another
// space, the limits), so the caller can keep them as text.
export async function addPageTags(user: Identity, page: Pick<Page, "id" | "workspace_id" | "space_id">, names: string[]): Promise<string[]> {
  if (!names.length || await isEncryptedPage(page)) return names;
  const current = (await pageMeta(page.id)).tags;
  const ids = [...current];
  const left: string[] = [];
  for (const name of names) {
    try {
      const tagId = ids.length < MAX_TAGS_PER_PAGE ? await resolveTag(user, scopeOf(page), name) : null;
      if (tagId) {
        if (!ids.includes(tagId)) ids.push(tagId);
      } else left.push(name);
    } catch (e) {
      if (!(e instanceof HttpError) || ![400, 403, 409].includes(e.status)) throw e;
      left.push(name);
    }
  }
  if (ids.length > current.length) {
    await setPageTags(user, page, ids);
    await touch(page.id);
  }
  return left;
}


// ---- Commands ----

const uuid = z.string().uuid();
const tagRefs = z.array(z.string().min(1).max(200)).max(200);
const colorSchema = z.enum(PAGE_TAG_COLORS);
// tag.save's icon (#948): an emoji or "icon:<Name>"; "" or null removes it.
const iconSchema = z
  .string()
  .max(MAX_TAG_ICON)
  .nullable()
  .transform((raw) => {
    const icon = cleanTagIcon(raw ?? "");
    if (icon === null) throw new HttpError(400, "Als Symbol geht ein Emoji oder ein Symbol aus der Auswahl.");
    return icon;
  });
// What tag.save takes, on both databases.
const tagSaveSchema = z.object({
  workspaceId: uuid,
  tagId: uuid.optional(),
  name: z.string().max(1000),
  color: colorSchema.optional(),
  icon: iconSchema.optional(),
  spaceId: uuid.nullable().optional(),
});
// A renamed tag with its automatic colour takes a colour name's colour
// (#948); a chosen colour stays.
const renamedColor = (before: TagRow, name: string) => (before.color_auto !== 0 && before.name !== name ? tagColorForName(name) : null);
// The columns a tag.save changes: a chosen colour (no longer automatic) or
// the colour of a new name, and the icon when one is given.
const renamed = (before: TagRow, name: string, b: { color?: string | null; icon?: string | null }) => {
  const color = b.color ?? renamedColor(before, name);
  return {
    name,
    ...(color != null && { color }),
    ...(!!b.color && { color_auto: 0 }),
    ...(b.icon !== undefined && { icon: b.icon || null }),
  };
};
const optionsSchema = z.array(z.string().max(1000)).max(MAX_OPTIONS * 2);


export function cleanOptions(list: string[]) {
  const out: string[] = [];
  for (const raw of list) {
    const option = cleanName(raw, MAX_OPTION_LENGTH);
    if (option && !out.some((o) => foldName(o) === foldName(option))) out.push(option);
  }
  if (out.length > MAX_OPTIONS) throw new HttpError(400, "Höchstens 100 Optionen.");
  return out;
}
async function touch(pageId: string) {
  await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, pageId));
}
// The page's tags and values after a change (the command's answer).
const metaAnswer = async (pageId: string) => {
  const meta = await pageMeta(pageId);
  return { ok: true, tags: meta.tags, values: meta.values };
};

// Renaming a tag renames the tags below it (#1045): "Health" → "Wellbeing"
// makes "Health/Skin" "Wellbeing/Skin". Those of its scope and – for a
// workspace tag – of the spaces the person manages; checked before
// anything changes (a name taken refuses the whole rename).
type BranchRename = { id: string; from: string; to: string; spaceId: string | null };
async function tagBranchRenames(user: Identity, before: TagRow, name: string): Promise<BranchRename[]> {
  if (before.name === name) return [];
  const out: BranchRename[] = [];
  for (const tag of await orm.select().from(tg).where(and(eq(tg.workspace_id, before.workspace_id), ne(tg.id, before.id)))) {
    const to = renamedTagPath(tag.name, before.name, name);
    if (to === null || tag.name.toLowerCase() === before.name.toLowerCase()) continue;
    if (before.space_id ? tag.space_id !== before.space_id : tag.space_id && !(await canManageScope(user, before.workspace_id, tag.space_id))) continue;
    out.push({ id: tag.id, from: tag.name, to: tagPath(cleanTagName(to)), spaceId: tag.space_id });
  }
  const moving = new Set(out.map((r) => r.id).concat(before.id));
  for (const r of out) {
    const clash = await scopeClash("page_tags", before.workspace_id, r.spaceId, r.to, r.id);
    if (clash && !moving.has(clash.id)) throw new HttpError(409, `Einen Tag „${r.to}“ gibt es schon – so hieße ein Tag darunter.`);
  }
  return out;
}
async function renameTagBranch(user: Identity, workspaceId: string, renames: BranchRename[]) {
  // Through a name no tag can have (a leading "#" is never stored), so
  // names within the branch do not collide on the way.
  for (const r of renames) await orm.update(tg).set({ name: `#${r.id}` }).where(eq(tg.id, r.id));
  for (const r of renames) {
    await orm.update(tg).set({ name: r.to }).where(eq(tg.id, r.id));
    if (r.from !== r.to) await rewriteTagValues(user, workspaceId, r.from, r.to, r.spaceId);
  }
}

// `write` is the command's page check (editor rights, journal PIN, lock).
export async function pagePropertiesCommand(user: Identity, action: string, input: Parameters<CommandRunner>[1], write: () => (Page) | Promise<Page>) {
  switch (action) {
    // { pageId, tags?: [id or name], addTags?, removeTags?, values?: { id or name: value | null } }
    case "page.properties": {
      const b = z
        .object({
          pageId: uuid,
          tags: tagRefs.optional(),
          addTags: tagRefs.optional(),
          removeTags: tagRefs.optional(),
          values: z.record(z.string().max(200), z.unknown()).optional(),
        })
        .parse(input);
      const page = await write();
      if (await isEncryptedPage(page)) throw new HttpError(409, "Seiten verschlüsselter Bereiche haben keine Tags und Eigenschaften.");
      if (b.tags || b.addTags || b.removeTags) {
        const ids = await setPageTags(user, page, [...(b.tags ?? (await pageMeta(page.id)).tags), ...(b.addTags || [])]);
        const removed = new Set(await mapAsync((b.removeTags || []), async (ref) => await findTag(scopeOf(page), ref)));
        if (ids.some((tagId) => removed.has(tagId))) await setPageTags(user, page, ids.filter((tagId) => !removed.has(tagId)));
      }
      if (b.values) await setPageValues(page, b.values);
      await touch(page.id);
      return await metaAnswer(page.id);
    }
    // Several pages at once: { workspaceId, pageIds, addTags?, removeTags? }.
    case "pages.tag": {
      const b = z.object({ workspaceId: uuid, pageIds: z.array(uuid).min(1).max(500), addTags: tagRefs.optional(), removeTags: tagRefs.optional() }).parse(input);
      await requireMember(user, b.workspaceId);
      const pages = await mapAsync(b.pageIds, async (pid) => await requirePage(user, pid, true));
      // Like one page at a time (the command's write check): not behind a
      // journal PIN the person has not entered.
      for (const page of pages) await requireUnlocked(user, page);
      if (pages.some((p) => p.workspace_id !== b.workspaceId)) throw new HttpError(400, "Seiten aus einem anderen Arbeitsbereich.");
      if (pages.some((p) => p.locked)) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
      for (const page of pages) {
        if (await isEncryptedPage(page)) continue;
        const current = (await pageMeta(page.id)).tags;
        const removed = new Set(await mapAsync((b.removeTags || []), async (ref) => await findTag(scopeOf(page), ref)));
        await setPageTags(user, page, [...current.filter((t) => !removed.has(t)), ...(b.addTags || [])]);
        await touch(page.id);
      }
      return { ok: true, pages: pages.length };
    }
    // { workspaceId, tagId?, name, color?, icon?, spaceId? } – a new tag (of
    // the space `spaceId`, members who may write there; without it, or with
    // `spaceId: null`, of the whole workspace: owners) or a changed one
    // (owners, and space managers for their space's tags). A colour given
    // is chosen (#948): kept from then on; without one a new tag named like
    // a colour gets that colour.
    case "tag.save": {
      const b = tagSaveSchema.parse(input);
      await requireMember(user, b.workspaceId, "editor");
      // A path (#1045) without spaces around "/".
      const name = tagPath(cleanTagName(b.name));
      if (!name) throw new HttpError(400, "Bitte einen Namen angeben.");
      if (!b.tagId) {
        const spaceId = b.spaceId ?? null;
        if (spaceId) await scopeSpace(b.workspaceId, spaceId);
        // A space's rights before the name check: a clash must not tell
        // outsiders which tags a space has (workspace tags every member
        // sees anyway, so there the clash still comes first).
        if (spaceId && !(await canCreateTags(user, b.workspaceId, spaceId))) throw new HttpError(403, "Keine Schreibrechte in diesem Bereich.");
        const clash = await scopeClash("page_tags", b.workspaceId, spaceId, name);
        if (clash) throw new HttpError(409, await clashMessage("page_tags", clash));
        if (!(await canCreateTags(user, b.workspaceId, spaceId)))
          throw new HttpError(403, spaceId ? "Keine Schreibrechte in diesem Bereich." : "Tags für den ganzen Arbeitsbereich erstellen nur Eigentümer.");
        const tagId = await resolveTag(user, { workspaceId: b.workspaceId, spaceId }, name, b.color, { icon: b.icon });
        await audit(user.id, "tag.create", tagId!, `${name}${spaceId ? ` (${spaceId})` : ""}`);
        return { ok: true, id: tagId };
      }
      // Raw: whole tag and definition rows (TagRow, DefRow; here and below).
      const before = await one<TagRow>("SELECT * FROM page_tags WHERE id=? AND workspace_id=?", b.tagId, b.workspaceId);
      if (!before) throw new HttpError(404, "Schlagwort (Tag) nicht gefunden.");
      await requireManage(user, b.workspaceId, before.space_id);
      const clash = await scopeClash("page_tags", b.workspaceId, before.space_id, name, b.tagId);
      if (clash) throw new HttpError(409, `${await clashMessage("page_tags", clash)} Zum Zusammenführen „Zusammenführen“ wählen.`);
      const branch = await tagBranchRenames(user, before, name);
      await orm.update(tg).set(renamed(before, name, b)).where(eq(tg.id, b.tagId));
      // Records of tag-backed properties keep the tag under its new name.
      if (before.name !== name) await rewriteTagValues(user, b.workspaceId, before.name, name, before.space_id);
      await renameTagBranch(user, b.workspaceId, branch);
      await syncTagFieldOptions(b.workspaceId);
      await audit(user.id, "tag.save", b.tagId, name);
      return { ok: true, id: b.tagId };
    }
    case "tag.delete": {
      const b = z.object({ workspaceId: uuid, tagId: uuid }).parse(input);
      const tag = await one<TagRow>("SELECT * FROM page_tags WHERE id=? AND workspace_id=?", b.tagId, b.workspaceId);
      if (!tag) throw new HttpError(404, "Schlagwort (Tag) nicht gefunden.");
      await requireManage(user, b.workspaceId, tag.space_id);
      await orm.delete(tg).where(eq(tg.id, tag.id));
      // The tag leaves the records of tag-backed properties too.
      await rewriteTagValues(user, b.workspaceId, tag.name, null, tag.space_id);
      await syncTagFieldOptions(b.workspaceId);
      await audit(user.id, "tag.delete", tag.id, tag.name);
      return { ok: true };
    }
    // { workspaceId, tagId, into }: pages with tagId get `into`, tagId goes.
    // Only into a tag every page of the source may carry: one of the
    // workspace or of the same space (#136).
    case "tag.merge": {
      const b = z.object({ workspaceId: uuid, tagId: uuid, into: uuid }).parse(input);
      if (b.tagId === b.into) throw new HttpError(400, "Einen Tag mit sich selbst zusammenführen geht nicht.");
      const [from, into] = await mapAsync([b.tagId, b.into], async (tid) => await one<TagRow>("SELECT * FROM page_tags WHERE id=? AND workspace_id=?", tid, b.workspaceId));
      if (!from || !into) throw new HttpError(404, "Schlagwort (Tag) nicht gefunden.");
      await requireManage(user, b.workspaceId, from.space_id);
      await requireManage(user, b.workspaceId, into.space_id);
      if (into.space_id && into.space_id !== from.space_id)
        throw new HttpError(409, "Nur in einen Tag des ganzen Arbeitsbereichs oder desselben Bereichs zusammenführen.");
      await orm
        .insert(tl)
        .select(orm.select({ page_id: tl.page_id, tag_id: q<string>`${into.id}`.as("tag_id"), position: tl.position }).from(tl).where(eq(tl.tag_id, from.id)))
        .onConflictDoNothing({ target: [tl.page_id, tl.tag_id] });
      await orm.delete(tg).where(eq(tg.id, from.id));
      // Records with the source carry the target (once).
      await rewriteTagValues(user, b.workspaceId, from.name, into.name, from.space_id);
      await syncTagFieldOptions(b.workspaceId);
      await audit(user.id, "tag.merge", into.id, `${from.name} → ${into.name}`);
      return { ok: true };
    }
    case "tag.reorder":
    case "property.reorder": {
      const b = z.object({ workspaceId: uuid, order: z.array(uuid).max(MAX_TAGS) }).parse(input);
      const table = action === "tag.reorder" ? "page_tags" : "page_property_defs";
      // Space managers order their space's own ones (#136).
      // Raw: the table named at run time.
      const scopes = new Set(
        (await all<{ space_id: string | null }>(`SELECT space_id FROM ${table} WHERE workspace_id=? AND id IN ${d().jsonValues()}`, b.workspaceId, JSON.stringify(b.order))).map(
          (r) => r.space_id,
        ),
      );
      if (!scopes.size) await requireManage(user, b.workspaceId);
      for (const scope of scopes) await requireManage(user, b.workspaceId, scope);
      await forEachAsync(b.order, async (itemId, i) => await run(`UPDATE ${table} SET position=? WHERE id=? AND workspace_id=?`, i + 1, itemId, b.workspaceId));
      if (action === "tag.reorder") await syncTagFieldOptions(b.workspaceId);
      return { ok: true };
    }
    // { workspaceId, propertyId?, name, type, options? }
    case "property.save": {
      const b = z
        .object({
          workspaceId: uuid,
          propertyId: uuid.optional(),
          name: z.string().max(1000),
          type: z.enum(PAGE_PROPERTY_TYPES).optional(),
          options: optionsSchema.optional(),
          // New ones: the space they belong to; without it the workspace (#136).
          spaceId: uuid.nullable().optional(),
        })
        .parse(input);
      const name = cleanName(b.name, MAX_PROPERTY_NAME);
      if (!name) throw new HttpError(400, "Bitte einen Namen angeben.");
      const stored = b.propertyId ? (await one<DefRow>("SELECT * FROM page_property_defs WHERE id=? AND workspace_id=?", b.propertyId, b.workspaceId)) : undefined;
      if (b.propertyId && !stored) throw new HttpError(404, "Eigenschaft nicht gefunden.");
      const spaceId = stored ? stored.space_id : (b.spaceId ?? null);
      if (!stored && spaceId) await scopeSpace(b.workspaceId, spaceId);
      await requireManage(user, b.workspaceId, spaceId);
      await lockFor(`properties:${b.workspaceId}`);
      const clash = await scopeClash("page_property_defs", b.workspaceId, spaceId, name, b.propertyId);
      if (clash) throw new HttpError(409, await clashMessage("page_property_defs", clash));
      if (!stored) {
        if (!b.type) throw new HttpError(400, "Bitte einen Typ wählen.");
        if ((await propertyCount(b.workspaceId)) >= MAX_PROPERTIES)
          throw new HttpError(400, "Höchstens 100 Eigenschaften je Arbeitsbereich.");
        const propertyId = id();
        await orm.insert(pd).values({
          id: propertyId,
          workspace_id: b.workspaceId,
          space_id: spaceId,
          name,
          type: b.type,
          options: JSON.stringify(["select", "multiselect"].includes(b.type) ? cleanOptions(b.options || []) : []),
          position: nextPosition(pd, b.workspaceId),
          created_by: user.id,
          created_at: Date.now(),
        });
        await audit(user.id, "property.save", propertyId, name);
        return { ok: true, id: propertyId };
      }
      const before = asDef(stored);
      const type = b.type ?? before.type;
      const next: PagePropertyDef = {
        ...before,
        name,
        type,
        options: ["select", "multiselect"].includes(type) ? cleanOptions(b.options ?? before.options) : [],
      };
      await orm.update(pd).set({ name: next.name, type: next.type, options: JSON.stringify(next.options) }).where(eq(pd.id, next.id));
      // Values that no longer fit (another type, a removed option) are
      // converted where possible, else removed.
      if (type !== before.type || JSON.stringify(next.options) !== JSON.stringify(before.options))
        for (const v of await orm.select({ page_id: pv.page_id, value: pv.value }).from(pv).where(eq(pv.property_id, next.id))) {
          let value: Awaited<ReturnType<typeof parsePropertyValue>> = null;
          if (!isComputedProperty(type))
            try {
              value = await parsePropertyValue(next, convertValue(before, next, storedValue(v.value)), b.workspaceId);
            } catch {
              value = null;
            }
          await setPageValue(v.page_id, next.id, value);
        }
      await audit(user.id, "property.save", next.id, name);
      return { ok: true, id: next.id };
    }
    case "property.delete": {
      const b = z.object({ workspaceId: uuid, propertyId: uuid }).parse(input);
      const stored = await one<DefRow>("SELECT * FROM page_property_defs WHERE id=? AND workspace_id=?", b.propertyId, b.workspaceId);
      if (!stored) throw new HttpError(404, "Eigenschaft nicht gefunden.");
      await requireManage(user, b.workspaceId, stored.space_id);
      await orm.delete(pd).where(eq(pd.id, stored.id));
      await audit(user.id, "property.delete", stored.id, stored.name);
      return { ok: true };
    }
  }
  throw new HttpError(400, "Unbekannte Aktion.");
}
// A value of one type as the next type would take it (text ↔ select …).
export function convertValue<T>(from: PagePropertyDef, to: PagePropertyDef, value: T): PageMeta["values"][string] {
  if (from.type === to.type) return value;
  if (to.type === "multiselect") return Array.isArray(value) ? value : [String(value)];
  if (Array.isArray(value)) return to.type === "select" ? value[0] : value.join(", ");
  if (to.type === "checkbox") return z.boolean().safeParse(value).data ?? null;
  const number = anyNumber.safeParse(value);
  if (to.type === "number") return number.success ? number.data : String(value);
  if (from.type === "person" || from.type === "checkbox") return null;
  return number.success ? String(number.data) : value;
}

// ---- Search ----


// The pages of a workspace that pass the tag and property tokens of a
// search; null without tokens. Reading rights are checked by the search.
export async function filteredPageIds(user: Identity, workspaceId: string, parsed: Pick<ParsedQuery, "tags" | "properties">): Promise<Set<string> | null> {
  if (!parsed.tags.length && !parsed.properties.length) return null;
  let ids = new Set(
    (await orm.select({ id: pagesTable.id }).from(pagesTable).where(and(eq(pagesTable.workspace_id, workspaceId), isNull(pagesTable.deleted_at), eq(pagesTable.synced, 0)))).map((p) => p.id),
  );
  const keep = (next: Set<string>) => {
    ids = new Set([...ids].filter((pid) => next.has(pid)));
  };
  for (const filter of parsed.tags) {
    const tagged = new Set(
      (await orm.select({ page_id: tl.page_id }).from(tl).where(inArray(tl.tag_id, tagFilterIds(filter)))).map((l) => l.page_id),
    );
    ids = new Set([...ids].filter((pid) => tagged.has(pid) !== filter.exclude));
  }
  if (parsed.properties.length) {
    const defs = new Map((await workspaceProperties(workspaceId)).map((d) => [d.id, d]));
    const names = new Map((await memberNames(workspaceId)).map((u) => [u.id, u.name]));
    const people = (uid: string) => names.get(uid);
    // A token names a property: the one of that name in each space (#136)
    // – a page passes with the one of its context.
    const passingFor = async (filter: PropertyFilter): Promise<Set<string>> => {
      const def = defs.get(filter.propertyId);
      if (!def) return new Set();
      const own = [...ids].filter((pid) => !def.spaceId || pageSpaces.get(pid) === def.spaceId);
      if (isComputedProperty(def.type)) {
        const passing = new Set<string>();
        for (const pid of own) {
          const info = await pageInfo(pid);
          const value = { created_at: info.createdAt, updated_at: info.updatedAt, created_by: info.createdBy, updated_by: info.updatedBy }[def.type];
          if (matchesPropertyFilter(def, value, filter, people, user.id)) passing.add(pid);
        }
        return passing;
      }
      const values = new Map(
        (await orm.select({ page_id: pv.page_id, value: pv.value }).from(pv).where(eq(pv.property_id, def.id))).map((v) => [v.page_id, storedValue(v.value)]),
      );
      return new Set(own.filter((pid) => matchesPropertyFilter(def, values.get(pid), filter, people, user.id)));
    };
    const pageSpaces = new Map((await orm.select({ id: pagesTable.id, space_id: pagesTable.space_id }).from(pagesTable).where(eq(pagesTable.workspace_id, workspaceId))).map((p) => [p.id, p.space_id]));
    for (const filter of parsed.properties) {
      if (!defs.has(filter.propertyId)) continue;
      const passing = await passingFor(filter);
      for (const other of filter.also ?? []) for (const pid of await passingFor(other)) passing.add(pid);
      keep(passing);
    }
  }
  return ids;
}

// ---- Portable form (templates, copies, archives, Markdown) ----

export async function portableMeta(pageId: string): Promise<PortableMeta | undefined> {
  const tags = (await all<TagRow>(
    "SELECT t.* FROM page_tag_links l JOIN page_tags t ON t.id=l.tag_id WHERE l.page_id=? ORDER BY l.position,t.position",
    pageId,
  )).map((t) => ({ name: t.name, color: t.color, ...(!!t.icon && { icon: t.icon }), ...(!!t.space_id && { space: true }) }));
  const properties = (await all<DefRow & { value: string }>(
    "SELECT d.*,v.value FROM page_property_values v JOIN page_property_defs d ON d.id=v.property_id WHERE v.page_id=? ORDER BY d.position",
    pageId,
  )).map((v) => {
    const def = asDef(v);
    return { name: def.name, type: def.type, ...(!!def.options.length && { options: def.options }), value: storedValue(v.value), ...(!!v.space_id && { space: true }) };
  });
  return tags.length || properties.length ? { ...(!!tags.length && { tags }), ...(!!properties.length && { properties }) } : undefined;
}
export const portableMetaSchema = z
  .object({
    tags: z
      .array(z.object({ name: z.string().max(1000), color: z.string().max(100).optional(), icon: z.string().max(100).optional(), space: z.boolean().optional() }))
      .max(200)
      .optional(),
    properties: z
      .array(
        z.object({
          name: z.string().max(1000),
          type: z.enum(PAGE_PROPERTY_TYPES),
          options: z.array(z.string().max(1000)).max(500).optional(),
          value: z.unknown(),
          space: z.boolean().optional(),
        }),
      )
      .max(200)
      .optional(),
  })
  .optional();

// Puts tags and values by name onto a page, in its context (the
// workspace's and its space's, #136). Tags missing there are created for
// the page's space (when `user` may, or always for `user` null: imports run
// with the checks of their own command). Definitions missing are created
// only with `createDefinitions` (archives and imports of workspace owners;
// for one marked `space` – or listed in `createIn` – in the page's space,
// else for the workspace); values that do not fit are skipped, never fail
// the whole operation.
export async function applyPortableMeta(
  user: Identity | null,
  page: Pick<Page, "id" | "workspace_id" | "space_id">,
  meta: PortableMeta | undefined,
  // definitionsScope "marked": new definitions belong to the workspace
  // unless marked `space` (archives); by default to the page's space.
  options: { createDefinitions?: boolean; createTags?: boolean; createProperties?: Set<string>; definitionsScope?: "space" | "marked" } = {},
) {
  if (!meta || await isEncryptedPage(page)) return;
  const scope = scopeOf(page);
  const mayCreateTags = options.createTags ?? (user ? (await canCreateTags(user, page.workspace_id, page.space_id)) : true);
  // Tags for the whole workspace ("marked" archives) only from who may
  // create them (owners); everyone else gets them in the page's space.
  const workspaceTags = options.definitionsScope === "marked" && (!user || (await canCreateTags(user, page.workspace_id, null)));
  const tagIds: string[] = [...(await pageMeta(page.id)).tags];
  for (const tag of meta.tags || []) {
    const name = cleanTagName(tag.name);
    if (!name) continue;
    let tagId =
      (await one<{ id: string }>(
        `SELECT id FROM page_tags WHERE workspace_id=? AND (space_id IS NULL OR space_id=?) AND ${d().ieq("name")} ORDER BY space_id IS NOT NULL`,
        scope.workspaceId,
        scope.spaceId,
        name,
      ))?.id ?? null;
    if (!tagId && mayCreateTags)
      try {
        // A grey or unknown colour brought along gives way to a colour
        // name (#948: imports bring grey for "no colour").
        tagId = await resolveTag(null, workspaceTags && !tag.space ? { ...scope, spaceId: null } : scope, name, tag.color, { icon: tag.icon, imported: true });
      } catch {
        tagId = null;
      }
    if (tagId && !tagIds.includes(tagId)) tagIds.push(tagId);
  }
  if (tagIds.length) await setPageTags(null, page, tagIds.slice(0, MAX_TAGS_PER_PAGE));
  for (const property of meta.properties || []) {
    if (isComputedProperty(property.type)) continue;
    const name = cleanName(property.name, MAX_PROPERTY_NAME);
    if (!name) continue;
    let stored = await one<DefRow>(
      `SELECT * FROM page_property_defs WHERE workspace_id=? AND (space_id IS NULL OR space_id=?) AND ${d().ieq("name")} ORDER BY space_id IS NOT NULL`,
      page.workspace_id,
      scope.spaceId,
      name,
    );
    const copy = options.createProperties?.has(foldName(name));
    if (!stored && (options.createDefinitions || copy)) {
      await lockFor(`properties:${page.workspace_id}`);
      if ((await propertyCount(page.workspace_id)) >= MAX_PROPERTIES) continue;
      const spaceId = property.space || copy || options.definitionsScope !== "marked" ? scope.spaceId : null;
      if (await scopeClash("page_property_defs", page.workspace_id, spaceId, name)) continue;
      const propertyId = id();
      await orm.insert(pd).values({
        id: propertyId,
        workspace_id: page.workspace_id,
        space_id: spaceId,
        name,
        type: property.type,
        options: "[]",
        position: nextPosition(pd, page.workspace_id),
        created_by: user?.id ?? null,
        created_at: Date.now(),
      });
      stored = await one<DefRow>("SELECT * FROM page_property_defs WHERE id=?", propertyId);
    }
    if (!stored) continue;
    let def = asDef(stored);
    // Options a value needs are added when definitions may be created.
    if ((options.createDefinitions || copy) && ["select", "multiselect"].includes(def.type)) {
      const wanted = [...(property.options || []), ...(Array.isArray(property.value) ? property.value : [property.value])].filter(
        (v): v is string => typeof v === "string" && !!v.trim(),
      );
      const merged = cleanOptions([...def.options, ...wanted].slice(0, MAX_OPTIONS));
      if (merged.length !== def.options.length) {
        await orm.update(pd).set({ options: JSON.stringify(merged) }).where(eq(pd.id, def.id));
        def = { ...def, options: merged };
      }
    }
    try {
      const value = await parsePropertyValue(def, convertValue({ ...def, type: property.type }, def, property.value), page.workspace_id);
      if (value !== null) await setPageValue(page.id, def.id, value);
    } catch {
      // A value that does not fit this workspace is left out.
    }
  }
}

// Duplicates, templates: the copy gets the source's tags and values. By id
// for what the copy's context has (the workspace's, its space's); the rest
// by name (#136: in another space or workspace the same-named one of the
// copy's context, else tags created for its space when allowed and
// definitions copied into its space – the source keeps its own).
export async function copyPageMeta(user: Identity, fromPageId: string, to: Pick<Page, "id" | "workspace_id" | "space_id">) {
  // Raw: a whole page (isEncryptedPage) and the dialect's INSERT … ignore (d().insertIgnore).
  const from = await one<Page>("SELECT * FROM pages WHERE id=?", fromPageId);
  if (!from || await isEncryptedPage(from) || await isEncryptedPage(to)) return;
  if (from.workspace_id === to.workspace_id) {
    await run(
      d().insertIgnore("page_tag_links(page_id,tag_id,position) SELECT ?,l.tag_id,l.position FROM page_tag_links l JOIN page_tags t ON t.id=l.tag_id WHERE l.page_id=? AND (t.space_id IS NULL OR t.space_id=?)"),
      to.id,
      from.id,
      to.space_id,
    );
    await run(
      d().insertIgnore("page_property_values(page_id,property_id,value) SELECT ?,v.property_id,v.value FROM page_property_values v JOIN page_property_defs d ON d.id=v.property_id WHERE v.page_id=? AND (d.space_id IS NULL OR d.space_id=?)"),
      to.id,
      from.id,
      to.space_id,
    );
    if (from.space_id === to.space_id) return;
  }
  const meta = await portableMeta(from.id);
  if (!meta) return;
  const own = from.workspace_id === to.workspace_id;
  const foreign: PortableMeta = {
    tags: (meta.tags || []).filter((t) => !own || t.space),
    properties: (meta.properties || []).filter((p) => !own || p.space),
  };
  await applyPortableMeta(user, to, foreign, {
    createProperties: new Set((foreign.properties || []).filter((p) => p.space || !own).map((p) => foldName(p.name))),
  });
}

// ---- Frontmatter (Markdown export and import) ----

// Keys of a page's frontmatter: `tags` (as Obsidian reads them) and each
// property by its name; dates as YYYY-MM-DD…, people by name.
export async function metaFrontmatter(pageId: string, people: (id: string) => string | undefined): Promise<Record<string, string | number | boolean | string[]>> {
  const out: Record<string, string | number | boolean | string[]> = {};
  const tags = await tagNamesOf(pageId);
  if (tags.length) out.tags = tags;
  for (const v of await all<DefRow & { value: string }>(
    "SELECT d.*,v.value FROM page_property_values v JOIN page_property_defs d ON d.id=v.property_id WHERE v.page_id=? ORDER BY d.position",
    pageId,
  )) {
    const def = asDef(v),
      value = storedValue(v.value);
    if (isEmptyValue(value)) continue;
    // Our own keys keep their meaning; a property named like them gets its id.
    const key = ["tags", "tag", "aliases", "alias", "flowplan"].includes(foldName(def.name)) || def.name in out ? `${def.name} (${def.id})` : def.name;
    if (def.type === "multiselect" && Array.isArray(value)) out[key] = value.map(String);
    else if (def.type === "checkbox") out[key] = !!value;
    else if (def.type === "number" && anyNumber.safeParse(value).success) out[key] = Number(value);
    else if (def.type === "person") {
      const name = people(String(value));
      if (name) out[key] = name;
    } else out[key] = String(value);
  }
  return out;
}

// Keys a Markdown import never turns into properties: the page's own
// (aliases, tags, Flowplan's) and what publishing tools keep there.
export const NOT_PROPERTIES = new Set([
  "aliases",
  "alias",
  "tags",
  "tag",
  "flowplan",
  "title",
  "cssclass",
  "cssclasses",
  "publish",
  "permalink",
  "layout",
  "slug",
  "draft",
  "weight",
  "position",
  "sidebar_position",
  "template",
]);

// What a frontmatter carries for a page: the tags (`tags:`/`tag:` as a
// list or "a, b" / "a b") and properties – existing definitions by name,
// unknown keys as new ones when definitions may be created (the type
// guessed from the value, or taken from `hints`: what an import decided for
// the whole vault, modules/import-export/frontmatter-types.ts, #598). `consumed` lists the
// keys taken. `ownNames`: keys of NOT_PROPERTIES count as well when a
// property has that name (what read_page wrote, #1749).
const tagItem = z.union([z.string(), anyNumber]);
export async function frontmatterMeta(
  data: Record<string, JsonValue | undefined>,
  workspaceId: string,
  people: (name: string) => string | undefined,
  options: { createDefinitions?: boolean; spaceId?: string | null; hints?: PropertyHints; ownNames?: boolean } = {},
): Promise<{ meta: PortableMeta; consumed: string[] }> {
  const meta: PortableMeta = { tags: [], properties: [] },
    consumed: string[] = [];
  // The definitions of the page's context (#136); without a space all.
  const defs = options.spaceId === undefined ? (await workspaceProperties(workspaceId)) : (await contextProperties(workspaceId, options.spaceId));
  for (const [key, raw] of Object.entries(data)) {
    const folded = foldName(key);
    if (folded === "tags" || folded === "tag") {
      for (const item of Array.isArray(raw) ? raw : [raw])
        if (tagItem.safeParse(item).success)
          for (const name of String(item).split(Array.isArray(raw) ? /,/ : /[,\s]+/)) {
            const tag = cleanTagName(name);
            if (tag && !meta.tags!.some((t) => foldName(t.name) === foldName(tag))) meta.tags!.push({ name: tag });
          }
      consumed.push(key);
      continue;
    }
    if ((!options.ownNames && NOT_PROPERTIES.has(folded)) || raw === null || storedObject.safeParse(raw).success) continue;
    // "Name (id)" as the export writes a name that clashes.
    const name = key.replace(/ \([0-9a-f-]{36}\)$/i, "");
    const def = defs.find((d) => foldName(d.name) === foldName(name));
    if (!def && !options.createDefinitions) continue;
    // An existing definition keeps its type; a new one takes the import's.
    const hint = def ? undefined : options.hints?.get(foldName(name));
    const type: PagePropertyType = def?.type ?? hint?.type ?? guessPropertyType(raw);
    if (isComputedProperty(type)) {
      consumed.push(key);
      continue;
    }
    let value: unknown = raw;
    const text = z.string().safeParse(raw);
    if (type === "person") value = text.success ? (people(text.data) ?? null) : null;
    // A scalar on a property the vault uses as a list is one item, as
    // Obsidian shows it.
    else if (type === "multiselect") value = (Array.isArray(raw) ? raw : hint ? [raw] : String(raw).split(",")).map((v) => String(v).trim()).filter(Boolean);
    else if (type === "select" && Array.isArray(raw)) value = raw[0] == null ? null : String(raw[0]);
    else if (type === "checkbox") value = z.boolean().safeParse(raw).data ?? /^(true|yes|ja|x|1)$/i.test(String(raw));
    else if (Array.isArray(raw)) value = raw.map(String).join(", ");
    else if (type !== "number" && !text.success) value = String(raw);
    if (value === null) continue;
    // The options of the whole vault: the definition is complete with the
    // first page that creates it.
    meta.properties!.push({ name: def?.name ?? cleanName(name, MAX_PROPERTY_NAME), type, ...(!!hint?.options && { options: hint.options }), value });
    consumed.push(key);
  }
  return { meta, consumed };
}
// GET /api/tags: the workspace's tags with how many readable pages and
// records (tag-backed database properties, #79) carry each, the property
// definitions and – with `tagId` – those pages and records.
// `sameName`: also the tags of that name in other spaces (#136; by default
// a tag is one id).
export async function tagListing(user: Identity, workspaceId: string, tagId?: string, sameName = false) {
  await requireMember(user, workspaceId);
  const locked = await lockedPageIds(user, workspaceId);
  const pages = await filterAsync(await all<Page>("SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND synced=0 ORDER BY updated_at DESC", workspaceId), 
    async (p) => !locked.has(p.id) && !(await isEncryptedPage(p)) && !!(await pageRole(user, p)),
  );
  const taxonomy = await workspaceTaxonomy(user, workspaceId, pages);
  const counts = new Map<string, number>(),
    recordCounts = new Map<string, number>();
  for (const ids of Object.values(taxonomy.links)) for (const t of ids) counts.set(t, (counts.get(t) || 0) + 1);
  const records = await taggedRecords(user, workspaceId);
  for (const r of records) for (const t of r.tags) recordCounts.set(t, (recordCounts.get(t) || 0) + 1);
  const chosen = taxonomy.tags.find((t) => t.id === tagId);
  if (tagId && !chosen) throw new HttpError(404, "Schlagwort (Tag) nicht gefunden.");
  // A tag counts as each of its ancestors (#1045): the tags below the
  // chosen one come along.
  const wanted = new Set(
    chosen ? (sameName ? taxonomy.tags.filter((t) => foldName(t.name) === foldName(chosen.name)) : [chosen]).flatMap((t) => tagIdsWithin(taxonomy.tags, t)) : [],
  );
  const carries = (ids: string[] | undefined) => !!ids?.some((t) => wanted.has(t));
  // How many pages and records carry a tag or one below it (each once).
  const within = (lists: (string[] | undefined)[]) => {
    const credited = tagCredits(taxonomy.tags);
    const out = new Map<string, number>();
    for (const list of lists) {
      const ids = new Set((list ?? []).flatMap((x) => credited.get(x) ?? []));
      for (const x of ids) out.set(x, (out.get(x) || 0) + 1);
    }
    return out;
  };
  const branches = taxonomy.tags.some((t) => t.name.includes("/"));
  const pagesWithin = branches ? within(Object.values(taxonomy.links)) : counts,
    recordsWithin = branches ? within(records.map((r) => r.tags)) : recordCounts;
  return {
    tags: taxonomy.tags.map((t) => {
      const pagesHere = counts.get(t.id) || 0,
        recordsHere = recordCounts.get(t.id) || 0;
      return {
        ...t,
        pages: pagesHere,
        records: recordsHere,
        pagesWithin: pagesWithin.get(t.id) || 0,
        recordsWithin: recordsWithin.get(t.id) || 0,
      };
    }),
    properties: taxonomy.properties,
    ...(!!tagId &&
        {
          pages: pages
            .filter((p) => carries(taxonomy.links[p.id]))
            .map((p) => ({ id: p.id, title: p.title, icon: p.icon, kind: p.kind, space_id: p.space_id, parent_id: p.parent_id, updated_at: p.updated_at, tags: taxonomy.links[p.id] })),
          records: records
            .filter((r) => carries(r.tags))
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .map((r) => ({
              page_id: r.pageId,
              row_id: r.rowId,
              title: r.title,
              icon: r.icon,
              database: r.databaseTitle,
              space_id: r.spaceId,
              updated_at: r.updatedAt,
              tags: r.tags,
            })),
        }),
  };
}

// Members by name (frontmatter names people).
export async function memberByName(workspaceId: string) {
  const members = await memberNames(workspaceId);
  return (name: string) => members.find((m) => foldName(m.name) === foldName(name))?.id;
}

// Git export: a file changed in the repository brings its tags and values
// back – they replace the page's (as its aliases do). True when they changed.
export async function syncMetaFromFrontmatter(user: Identity, page: Page, data: Record<string, JsonValue | undefined>): Promise<boolean> {
  if (await isEncryptedPage(page)) return false;
  const before = JSON.stringify(await portableMeta(page.id) ?? {});
  const { meta } = await frontmatterMeta(data, page.workspace_id, await memberByName(page.workspace_id), { spaceId: page.space_id });
  await orm.delete(tl).where(eq(tl.page_id, page.id));
  await orm.delete(pv).where(eq(pv.page_id, page.id));
  await applyPortableMeta(user, page, meta);
  const changed = before !== JSON.stringify(await portableMeta(page.id) ?? {});
  if (changed) await touch(page.id);
  return changed;
}

// Archives: the workspace's tags and definitions by name; existing names
// are kept as they are.
export async function importTaxonomy(
  user: Identity,
  workspaceId: string,
  taxonomy: { tags: { name: string; color?: string; icon?: string; autoColor?: boolean; spaceId?: string }[]; properties: { name: string; type: PagePropertyType; options?: string[]; spaceId?: string }[] } | undefined,
  createDefinitions: boolean,
  spaceMap?: Map<string, string>,
) {
  if (!taxonomy) return;
  // A space's own ones go to the space it was restored as (#136); without
  // that space they are left out (its pages bring the ones they use).
  const scopeFor = (spaceId: string | undefined) => (spaceId ? (spaceMap?.get(spaceId) ?? undefined) : null);
  // Tags for the whole workspace only from its owners; the pages of the
  // others bring theirs into their space (applyPortableMeta).
  const workspaceTags = await canCreateTags(user, workspaceId, null);
  if (await canCreateTags(user, workspaceId))
    for (const tag of taxonomy.tags) {
      const spaceId = scopeFor(tag.spaceId);
      if (spaceId === undefined || (spaceId === null && !workspaceTags) || await scopeClash("page_tags", workspaceId, spaceId, cleanTagName(tag.name))) continue;
      try {
        // Whether the colour was automatic (#948); archives from before
        // do not say: like an import.
        await resolveTag(null, { workspaceId, spaceId }, tag.name, tag.color, {
          icon: tag.icon,
          auto: tag.autoColor === true,
          imported: tag.autoColor === undefined,
        });
      } catch {
        break;
      }
    }
  if (!createDefinitions) return;
  for (const property of taxonomy.properties) {
    const name = cleanName(property.name, MAX_PROPERTY_NAME);
    const spaceId = scopeFor(property.spaceId);
    if (!name || spaceId === undefined || await scopeClash("page_property_defs", workspaceId, spaceId, name)) continue;
    if ((await propertyCount(workspaceId)) >= MAX_PROPERTIES) break;
    await orm.insert(pd).values({
      id: id(),
      workspace_id: workspaceId,
      space_id: spaceId,
      name,
      type: property.type,
      options: JSON.stringify(["select", "multiselect"].includes(property.type) ? cleanOptions(property.options || []) : []),
      position: nextPosition(pd, workspaceId),
      created_by: user.id,
      created_at: Date.now(),
    });
  }
}

// ---- On the asynchronous database (modules/platform/db-driver) ----
//
// The tag list and tag.save on `db`: the shape this module takes once its
// callers are asynchronous (docs/architecture/database.md). Until then the
// synchronous functions above stay for them – workspaceTags/contextTags
// alone reach 121 functions (scripts/db-async-impact.mjs) and tag.save runs
// inside command() (modules/api/api.ts), which is synchronous. The permission
// checks (modules/workspaces/permissions.ts) stay synchronous reads: inside db.tx() on
// Postgres they read what was committed before the transaction, which is
// what they need.

async function tagClash(workspaceId: string, spaceId: string | null, name: string, exceptId?: string) {
  const d = db.dialect;
  return db.one<{ id: string; space_id: string | null; name: string }>(
    `SELECT id,space_id,name FROM page_tags WHERE workspace_id=? AND ${d.ieq("name")} AND ${d.isNot("id")}${spaceId ? " AND (space_id IS NULL OR space_id=?)" : ""} ORDER BY space_id IS NOT NULL LIMIT 1`,
    workspaceId,
    name,
    exceptId ?? null,
    ...(spaceId ? [spaceId] : []),
  );
}
// A new tag `name` in the scope (checks done by the caller), or the one
// that won a race for the same name (Postgres: two requests at once).
async function createTag(user: Identity, workspaceId: string, spaceId: string | null, name: string, color?: PageTagColor, icon?: string) {
  const n = await tagCount(workspaceId);
  if (n >= MAX_TAGS) throw new HttpError(400, "Höchstens 1000 Tags je Arbeitsbereich.");
  // New tags take the colours in turn, so neighbours differ – a name like
  // a colour that colour (#948).
  const palette = PAGE_TAG_COLORS.filter((c) => c !== "gray");
  const chosen = newTagColor(name, color, palette[n % palette.length]);
  const tagId = id();
  try {
    // A savepoint: on Postgres a failed statement spoils the whole
    // transaction unless it ran in one – catching the error and going on
    // needs it there (SQLite does not care).
    await db.tx(async () => {
      await orm.insert(tg).values({
        id: tagId,
        workspace_id: workspaceId,
        space_id: spaceId,
        name,
        color: chosen.color,
        color_auto: chosen.auto ? 1 : 0,
        icon: icon || null,
        position: nextPosition(tg, workspaceId),
        created_by: user.id,
        created_at: Date.now(),
      });
    });
  } catch (error) {
    if (!uniqueViolation(error)) throw error;
    const clash = await tagClash(workspaceId, spaceId, name);
    throw new HttpError(409, clash ? (await clashMessage("page_tags", clash)) : "Diesen Tag gibt es schon.");
  }
  return tagId;
}
// tag.save: { workspaceId, tagId?, name, color?, icon?, spaceId? } – the
// same rules as the command (pagePropertiesCommand) in one transaction.
export async function saveTag(user: Identity, input: z.input<typeof tagSaveSchema>): Promise<{ ok: true; id: string }> {
  const b = tagSaveSchema.parse(input);
  return db.tx(async () => {
    await requireMember(user, b.workspaceId, "editor");
    const name = tagPath(cleanTagName(b.name));
    if (!name) throw new HttpError(400, "Bitte einen Namen angeben.");
    if (!b.tagId) {
      const spaceId = b.spaceId ?? null;
      if (spaceId) await scopeSpace(b.workspaceId, spaceId);
      if (spaceId && !(await canCreateTags(user, b.workspaceId, spaceId))) throw new HttpError(403, "Keine Schreibrechte in diesem Bereich.");
      const clash = await tagClash(b.workspaceId, spaceId, name);
      if (clash) throw new HttpError(409, await clashMessage("page_tags", clash));
      if (!(await canCreateTags(user, b.workspaceId, spaceId)))
        throw new HttpError(403, spaceId ? "Keine Schreibrechte in diesem Bereich." : "Tags für den ganzen Arbeitsbereich erstellen nur Eigentümer.");
      // Missing ancestors come along (#1045), as in resolveTag().
      for (const ancestor of tagAncestors(name))
        if (!(await tagClash(b.workspaceId, spaceId, ancestor))) await createTag(user, b.workspaceId, spaceId, ancestor);
      const tagId = await createTag(user, b.workspaceId, spaceId, name, b.color, b.icon);
      await syncTagFieldOptionsAsync(b.workspaceId);
      await auditAsync(user.id, "tag.create", tagId, `${name}${spaceId ? ` (${spaceId})` : ""}`);
      return { ok: true as const, id: tagId };
    }
    const before = await db.one<TagRow>("SELECT * FROM page_tags WHERE id=? AND workspace_id=?", b.tagId, b.workspaceId);
    if (!before) throw new HttpError(404, "Schlagwort (Tag) nicht gefunden.");
    await requireManage(user, b.workspaceId, before.space_id);
    const clash = await tagClash(b.workspaceId, before.space_id, name, b.tagId);
    if (clash) throw new HttpError(409, `${await clashMessage("page_tags", clash)} Zum Zusammenführen „Zusammenführen“ wählen.`);
    const branch = await tagBranchRenames(user, before, name);
    await orm.update(tg).set(renamed(before, name, b)).where(eq(tg.id, b.tagId));
    // Still synchronous (records of tag-backed properties): on Postgres it
    // refuses inside this transaction once it has records to rewrite.
    if (before.name !== name) await rewriteTagValues(user, b.workspaceId, before.name, name, before.space_id);
    await renameTagBranch(user, b.workspaceId, branch);
    await syncTagFieldOptionsAsync(b.workspaceId);
    await auditAsync(user.id, "tag.save", b.tagId, name);
    return { ok: true as const, id: b.tagId };
  });
}

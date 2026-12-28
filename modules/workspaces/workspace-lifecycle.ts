import { spacePageModeOf } from "@/modules/shared/page-mode";
import { FOR_ALL_WORKSPACES } from "@/modules/shared/template-rules";
import { duplicatePages } from "./duplicate-pages";
import { purgePages, revokePage } from "./page-purge";

export { purgePages };
import { placeAfter } from "./space-order";
import { claimTicketPrefix } from "@/modules/workspaces/ticket-prefixes";
import { z } from "zod";
import { and, asc, count, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { all, one, run, id, nowText, lockMembership } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { collectionsTable } from "@/modules/platform/db-schema/collections";
import { grantsTable } from "@/modules/platform/db-schema/grants";
import { groupMembersTable } from "@/modules/platform/db-schema/group-members";
import { groupsTable } from "@/modules/platform/db-schema/groups";
import { inviteGrantsTable } from "@/modules/platform/db-schema/invite-grants";
import { inviteLinksTable } from "@/modules/platform/db-schema/invite-links";
import { invitesTable } from "@/modules/platform/db-schema/invites";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowGrantsTable } from "@/modules/platform/db-schema/row-grants";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { schedAttendeesTable } from "@/modules/platform/db-schema/sched-attendees";
import { schedMeetingsTable } from "@/modules/platform/db-schema/sched-meetings";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { ssoSourcesTable } from "@/modules/platform/db-schema/sso-sources";
import { templatesTable } from "@/modules/platform/db-schema/templates";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { spaceTrashPagesTable } from "./db-schema/space-trash-pages";
import { HttpError } from "@/modules/platform/http-error";
import { requireMember, spaceRole } from "./permissions";
import type { Identity, Page, Space } from "@/modules/shared/types";
import { emptyIntoParent } from "./subspace-empty";
import { storedDescendants } from "./subspace-descendants";
import { canManageSpace, storedAncestors } from "./space-manage";
import { spaceContentSteps } from "./space-content-registry";
import { pinnedIds } from "./subspace-tree";
import { inWorkspaceOrder } from "./user-workspace-order";

export { canManageSpace };
const uuid = z.string().uuid();
// The ids of the pages and of the spaces of a workspace (`IN (SELECT id FROM pages … UNION SELECT id FROM spaces …)` as two lists).
const pagesOf = (wid: string) => orm.select({ id: pagesTable.id }).from(pagesTable).where(eq(pagesTable.workspace_id, wid));
const spacesOf = (wid: string) => orm.select({ id: spacesTable.id }).from(spacesTable).where(eq(spacesTable.workspace_id, wid));
// A space with its version counted up.
const bumped = (set: { deleted_at: string | null } | { owner_id: string }) => ({ ...set, version: sql`${spacesTable.version} + 1` });
export async function requireSpaceManager(user: Identity, spaceId: string) {
  const space = await one<Space>("SELECT * FROM spaces WHERE id=?", spaceId);
  if (!space) throw new HttpError(404, "Bereich nicht gefunden.");
  if (!(await canManageSpace(user, space)))
    throw new HttpError(
      403,
      "Nur Bereichs- oder Arbeitsbereichseigentümer dürfen diesen Bereich verwalten.",
    );
  return space;
}
const confirmation = z.string().max(500);
function confirmName(input: Parameters<typeof confirmation.parse>[0], name: string) {
  if (confirmation.parse(input) !== name)
    throw new HttpError(
      409,
      "Der Name stimmt nicht mehr überein. Bitte neu laden und den aktuellen Namen bestätigen.",
    );
}
// A space in the trash with all its pages, for good. Inside a transaction.
// With its sub-spaces (#818), the deepest first; one already gone is skipped.
export async function purgeSpace(space: Space) {
  for (const sub of (await storedDescendants(space.id)).reverse()) await purgeOne(sub);
  await purgeOne(space);
}
async function purgeOne(space: Space) {
  await purgePages(
    space.workspace_id,
    await all<Page>("SELECT * FROM pages WHERE space_id=?", space.id),
  );
  await orm.delete(grantsTable).where(eq(grantsTable.resource_id, space.id));
  await keepSpaceTemplates(space.id);
  await orm.delete(spacesTable).where(eq(spacesTable.id, space.id));
}
// The templates of a space deleted for good (#136) are not lost: they
// become private templates of their creators (nobody else could see the
// space's content before either).
export async function keepSpaceTemplates(spaceId: string) {
  const t = templatesTable;
  await orm
    .update(t)
    .set({ space_id: null, visibility: sql`case when ${inArray(t.visibility, [...FOR_ALL_WORKSPACES])} then ${t.visibility} else 'private' end`, version: sql`${t.version} + 1` })
    .where(eq(t.space_id, spaceId));
}
// Removes a workspace with everything in it. Inside a transaction.
export async function purgeWorkspace(wid: string) {
  // Booked appointments (#1655) are cancelled, their visitors told.
  await spaceContentSteps().endAppointments({ workspaceId: wid });
  await purgePages(wid, await all<Page>("SELECT * FROM pages WHERE workspace_id=?", wid), true);
  await orm
    .delete(grantsTable)
    .where(or(inArray(grantsTable.resource_id, spacesOf(wid)), inArray(grantsTable.group_id, orm.select({ id: groupsTable.id }).from(groupsTable).where(eq(groupsTable.workspace_id, wid)))));
  await orm.delete(templatesTable).where(eq(templatesTable.workspace_id, wid));
  await orm.delete(invitesTable).where(eq(invitesTable.workspace_id, wid));
  await orm.delete(inviteLinksTable).where(eq(inviteLinksTable.workspace_id, wid));
  await orm.delete(workspacesTable).where(eq(workspacesTable.id, wid));
}
// A space to the trash with its pages (kept in space_trash_pages for
// restoring); public pages, share links and forms are switched off.
async function trashSpace(space: Space, stamp: string) {
  const st = spaceTrashPagesTable;
  await orm.delete(st).where(eq(st.space_id, space.id));
  await orm
    .insert(st)
    .select(orm.select({ space_id: sql<string>`${space.id}`.as("space_id"), page_id: pagesTable.id }).from(pagesTable).where(and(eq(pagesTable.space_id, space.id), isNull(pagesTable.deleted_at))));
  for (const page of await all<Page>("SELECT * FROM pages WHERE space_id=?", space.id)) await revokePage(page.id);
  await orm.update(pagesTable).set({ deleted_at: stamp }).where(and(eq(pagesTable.space_id, space.id), isNull(pagesTable.deleted_at)));
  await orm.update(spacesTable).set(bumped({ deleted_at: stamp })).where(eq(spacesTable.id, space.id));
}
async function restoreSpace(space: Space) {
  const st = spaceTrashPagesTable;
  const trashed = () => orm.select({ page_id: st.page_id }).from(st).where(eq(st.space_id, space.id));
  await orm.update(spacesTable).set(bumped({ deleted_at: null })).where(eq(spacesTable.id, space.id));
  await orm.update(pagesTable).set({ deleted_at: null }).where(and(eq(pagesTable.space_id, space.id), inArray(pagesTable.id, trashed())));
  // Prefixes taken meanwhile by another database: new ones (WEB2).
  for (const p of await trashed()) await claimTicketPrefix(p.page_id);
  await orm.delete(st).where(eq(st.space_id, space.id));
}
export async function manageSpace(user: Identity, input: { spaceId?: unknown; version?: unknown; action?: unknown; confirmName?: unknown; pagesTo?: unknown }) {
  const space = await requireSpaceManager(user, uuid.parse(input.spaceId));
  if (z.number().int().positive().parse(input.version) !== space.version)
    throw new HttpError(
      409,
      "Der Bereich wurde inzwischen geändert. Bitte neu laden.",
    );
  if (input.action === "space.delete") {
    // The last top-level space stays; sub-spaces (#818) do not count.
    if (
      !space.parent_id &&
      ((
        await orm
          .select({ n: count() })
          .from(spacesTable)
          .where(and(eq(spacesTable.workspace_id, space.workspace_id), isNull(spacesTable.deleted_at), isNull(spacesTable.parent_id)))
      )[0]?.n || 0) <= 1
    )
      throw new HttpError(
        409,
        "Lege zuerst einen weiteren Bereich an. Der letzte aktive Bereich muss erhalten bleiben.",
      );
    if (space.deleted_at)
      throw new HttpError(409, "Der Bereich liegt bereits im Papierkorb.");
    confirmName(input.confirmName, space.name);
    // A sub-space's pages and sub-spaces into the space it sits in (#818),
    // as chosen; otherwise everything below goes along to the trash.
    const pagesTo = z.enum(["trash", "parent"]).optional().parse(input.pagesTo) ?? "trash";
    if (pagesTo === "parent") {
      if (!space.parent_id) throw new HttpError(400, "Nur ein Unterbereich gibt seine Seiten an den übergeordneten Bereich.");
      await emptyIntoParent(user, space);
    }
    // Together: restoring brings back what went with it (same deleted_at).
    const stamp = nowText();
    const below = pagesTo === "parent" ? [] : (await storedDescendants(space.id)).filter((s) => !s.deleted_at);
    for (const s of [space, ...below]) await trashSpace(s, stamp);
  } else if (input.action === "space.restore") {
    if (!space.deleted_at)
      throw new HttpError(409, "Der Bereich ist nicht gelöscht.");
    // A sub-space whose parent is in the trash comes back with it.
    if ((await storedAncestors(space)).some((s) => s.deleted_at))
      throw new HttpError(409, "Stelle zuerst den übergeordneten Bereich wieder her.");
    const below = (await storedDescendants(space.id)).filter((s) => s.deleted_at === space.deleted_at);
    for (const s of [space, ...below]) await restoreSpace(s);
  } else if (input.action === "space.purge") {
    if (!space.deleted_at)
      throw new HttpError(
        409,
        "Den Bereich zuerst in den Papierkorb verschieben.",
      );
    confirmName(input.confirmName, space.name);
    // Its sub-spaces (#818) go with it (purgeSpace()).
    await purgeSpace(space);
  } else throw new HttpError(400, "Unbekannte Bereichsaktion.");
  return { ok: true };
}
export async function manageWorkspace(
  user: Identity,
  input: { workspaceId?: unknown; action?: unknown; confirmName?: unknown; transferTo?: unknown },
) {
  const wid = uuid.parse(input.workspaceId);
  // Leaving checks that another owner remains, then removes: owners leaving
  // (or demoting each other) at once take turns (PostgreSQL).
  await lockMembership(wid);
  const role = await requireMember(user, wid);
  const workspace = (await orm.select({ name: workspacesTable.name }).from(workspacesTable).where(eq(workspacesTable.id, wid)).limit(1))[0]!;
  // The first of the others in the person's own order (#991).
  const next =
    (
      await inWorkspaceOrder(
        user.id,
        await orm
          .select({ id: workspacesTable.id })
          .from(workspacesTable)
          .innerJoin(membersTable, eq(membersTable.workspace_id, workspacesTable.id))
          .where(and(eq(membersTable.user_id, user.id), ne(workspacesTable.id, wid)))
          .orderBy(asc(workspacesTable.created_at), asc(workspacesTable.id)),
      )
    )[0]?.id || null;
  if (input.action === "workspace.delete") {
    await requireMember(user, wid, "owner");
    if (!next)
      throw new HttpError(
        409,
        "Lege zuerst einen weiteren Arbeitsbereich an. Dein einziger Arbeitsbereich kann nicht gelöscht werden.",
      );
    confirmName(input.confirmName, workspace.name);
    await purgeWorkspace(wid);
  } else if (input.action === "workspace.leave") {
    confirmName(input.confirmName, workspace.name);
    const owners = await orm
      .select({ id: usersTable.id })
      .from(membersTable)
      .innerJoin(usersTable, eq(usersTable.id, membersTable.user_id))
      .where(and(eq(membersTable.workspace_id, wid), eq(membersTable.role, "owner"), ne(usersTable.id, user.id), eq(usersTable.disabled, 0)));
    if (role === "owner" && !owners.length)
      throw new HttpError(
        409,
        "Übertrage zuerst die Eigentümerrolle an ein aktives Mitglied.",
      );
    const [owned] = await orm.select({ id: spacesTable.id }).from(spacesTable).where(and(eq(spacesTable.workspace_id, wid), eq(spacesTable.owner_id, user.id))).limit(1);
    if (owned) {
      const target = uuid.parse(input.transferTo);
      if (!owners.some((owner) => owner.id === target))
        throw new HttpError(
          409,
          "Für die Bereichsübergabe ist ein aktiver verbleibender Eigentümer erforderlich.",
        );
      await orm.update(spacesTable).set(bumped({ owner_id: target })).where(and(eq(spacesTable.workspace_id, wid), eq(spacesTable.owner_id, user.id)));
    }
    await removeFromWorkspace(user.id, wid);
  } else throw new HttpError(400, "Unbekannte Arbeitsbereichsaktion.");
  return { ok: true, nextWorkspaceId: next };
}

// Everything that ties a person to a workspace: membership, guest status,
// grants (pages, spaces, records), groups and personal traces. Used when
// someone leaves, is removed, or a guest loses the last shared page – so a
// later invitation starts from nothing instead of reviving old access.
// Spaces they own go to `spacesTo` (or stay, when none is given and they
// own none).
export async function removeFromWorkspace(userId: string, wid: string, spacesTo?: string) {
  await lockMembership(wid);
  if (spacesTo)
    await orm.update(spacesTable).set(bumped({ owner_id: spacesTo })).where(and(eq(spacesTable.workspace_id, wid), eq(spacesTable.owner_id, userId)));
  await orm.delete(grantsTable).where(and(eq(grantsTable.user_id, userId), or(inArray(grantsTable.resource_id, pagesOf(wid)), inArray(grantsTable.resource_id, spacesOf(wid)))));
  await orm
    .delete(rowGrantsTable)
    .where(
      and(
        eq(rowGrantsTable.user_id, userId),
        inArray(rowGrantsTable.row_id, orm.select({ id: rowsTable.id }).from(rowsTable).innerJoin(pagesTable, eq(pagesTable.id, rowsTable.page_id)).where(eq(pagesTable.workspace_id, wid))),
      ),
    );
  await orm
    .delete(groupMembersTable)
    .where(and(eq(groupMembersTable.user_id, userId), inArray(groupMembersTable.group_id, orm.select({ id: groupsTable.id }).from(groupsTable).where(eq(groupsTable.workspace_id, wid)))));
  // Own collections of the workspace (#86) leave with the person.
  await orm.delete(collectionsTable).where(and(eq(collectionsTable.owner_id, userId), eq(collectionsTable.workspace_id, wid)));
  // Their booking page (#1655): upcoming appointments are cancelled.
  await spaceContentSteps().endAppointments({ userId, workspaceId: wid });
  // Invitations to the workspace's meetings (#953) leave with the person.
  await orm
    .delete(schedAttendeesTable)
    .where(and(eq(schedAttendeesTable.user_id, userId), inArray(schedAttendeesTable.meeting_id, orm.select({ id: schedMeetingsTable.id }).from(schedMeetingsTable).where(eq(schedMeetingsTable.workspace_id, wid)))));
  // Raw: table names from a list.
  for (const table of ["favorites", "today_favorites", "date_reminders", "page_reminders", "notifications", "presence", "page_follows", "page_view_prefs", "view_personal_filters", "search_visits", "study_prefs"])
    await run(`DELETE FROM ${table} WHERE user_id=? AND page_id IN (SELECT id FROM pages WHERE workspace_id=?)`, userId, wid);
  const email = (await orm.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.email || "";
  await orm.delete(invitesTable).where(and(eq(invitesTable.workspace_id, wid), sql`lower(${invitesTable.email}) = lower(${email})`));
  await orm.delete(inviteGrantsTable).where(and(eq(inviteGrantsTable.workspace_id, wid), sql`lower(${inviteGrantsTable.email}) = lower(${email})`));
  await orm.delete(workspaceGuestsTable).where(and(eq(workspaceGuestsTable.workspace_id, wid), eq(workspaceGuestsTable.user_id, userId)));
  await orm.delete(ssoSourcesTable).where(and(eq(ssoSourcesTable.workspace_id, wid), eq(ssoSourcesTable.user_id, userId)));
  await orm.delete(membersTable).where(and(eq(membersTable.workspace_id, wid), eq(membersTable.user_id, userId)));
}

export async function duplicateSpace(user: Identity, input: { spaceId?: unknown; version?: unknown; name?: unknown; visibility?: unknown }) {
  const space = await requireSpaceManager(
    user,
    z.string().uuid().parse(input.spaceId),
  );
  await requireMember(user, space.workspace_id, "editor");
  if (space.deleted_at)
    throw new HttpError(409, "Den Bereich zuerst wiederherstellen.");
  if (!(await spaceRole(user, space)))
    throw new HttpError(
      403,
      "Zum Duplizieren ist Zugriff auf den Bereichsinhalt erforderlich.",
    );
  if (z.number().int().positive().parse(input.version) !== space.version)
    throw new HttpError(
      409,
      "Der Bereich wurde inzwischen geändert. Bitte neu laden.",
    );
  const name = z.string().trim().min(1).max(500).parse(input.name);
  const visibility = z.enum(["team", "private"]).parse(input.visibility);
  const pages = await all<Page>(
    // A template's open edits (modules/templates/template-drafts.ts) are no page to copy.
    "SELECT * FROM pages WHERE space_id=? AND workspace_id=? AND deleted_at IS NULL AND template_draft IS NULL ORDER BY position,id",
    space.id,
    space.workspace_id,
  );
  const copySpace = async (source: Space, parentId: string | null, name: string, visibility: string) => {
    const target = id();
    await orm.insert(spacesTable).values({
      id: target,
      workspace_id: source.workspace_id,
      name,
      icon: source.icon,
      icon_color: source.icon_color || "none",
      visibility,
      owner_id: user.id,
      library: source.library ? 1 : 0,
      parent_id: parentId,
      description: source.description ?? "",
      overview: source.overview ?? "wiki",
      // How its pages open (#938).
      page_mode: spacePageModeOf(source.page_mode),
    });
    return target;
  };
  // The overview's pinned pages and page (#818), as their copies.
  const copyOverview = async (source: Space, target: string, pageIds: Map<string, string>) => {
    const pinned = pinnedIds(source.pinned).flatMap((p) => (pageIds.has(p) ? [pageIds.get(p)!] : []));
    const page = source.overview_page ? (pageIds.get(source.overview_page) ?? null) : null;
    await orm
      .update(spacesTable)
      .set({
        pinned: JSON.stringify(pinned),
        overview_page: page,
        overview: source.overview === "page" && !page ? "wiki" : (source.overview ?? "wiki"),
        // What the cards show (#858): the same properties, in the same workspace.
        card_fields: source.card_fields ?? null,
      })
      .where(eq(spacesTable.id, target));
  };
  const target = await copySpace(space, space.parent_id ?? null, name, visibility);
  // Right after the original in the sidebar.
  await placeAfter(target, space.id);
  const copied = await duplicatePages(user, pages, space.workspace_id, target);
  await copyOverview(space, target, copied.pageIds);
  let count = copied.pages;
  // Its sub-spaces (#818) with their pages, as far as the person sees them
  // (one they cannot see stays out, with everything below it). Rights of
  // their own are not copied, as for the space itself: a copy with own
  // access is the copier's alone until shared.
  const copies = new Map([[space.id, target]]);
  for (const sub of await storedDescendants(space.id)) {
    const parent = copies.get(sub.parent_id!);
    if (!parent || sub.deleted_at || !(await spaceRole(user, sub))) continue;
    const copy = await copySpace(sub, parent, sub.name, sub.visibility);
    copies.set(sub.id, copy);
    const subPages = await all<Page>("SELECT * FROM pages WHERE space_id=? AND deleted_at IS NULL AND template_draft IS NULL ORDER BY position,id", sub.id);
    const done = await duplicatePages(user, subPages, sub.workspace_id, copy);
    await copyOverview(sub, copy, done.pageIds);
    count += done.pages;
  }
  return { id: target, pages: count };
}

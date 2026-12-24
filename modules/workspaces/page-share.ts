// Sharing one page (document, database, whiteboard …) with a person without
// making them a member of the whole workspace: they become a guest of the
// workspace, who sees only what is shared with them, with a grant on this
// page and its sub-pages. Someone with an account gets access right away
// (and a notification); for anyone else an invitation is sent and the grant
// waits in invite_grants until they sign in (modules/auth/auth.ts acceptInvites).
import { z } from "zod";
import { and, asc, eq, exists, inArray, isNull, ne, notLike, or, sql } from "drizzle-orm";
import { id, lockMembership, run } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { grantsTable } from "@/modules/platform/db-schema/grants";
import { inviteGrantsTable } from "@/modules/platform/db-schema/invite-grants";
import { invitesTable } from "@/modules/platform/db-schema/invites";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { securityEvent } from "@/modules/platform/security-recorder";
import { inviteToken } from "./invite-token";
import { HttpError } from "@/modules/platform/http-error";
import { memberRole, requirePage, isGuest, rank } from "./permissions";
import { removeFromWorkspace } from "./workspace-lifecycle";
import { queueShareMail, shareMailSent } from "./share-mail";
import { limitInviter, mailAllowed } from "@/modules/platform/action-limits";
import type { Identity, Role } from "@/modules/shared/types";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import { canSharePage } from "./share-rights";
export { canSharePage } from "./share-rights";

const found = async (query: PromiseLike<unknown[]>) => (await query).length > 0;
// The membership of a person in a workspace, as stored.
const memberOf = (workspaceId: string, userId: string) => and(eq(membersTable.workspace_id, workspaceId), eq(membersTable.user_id, userId));
const isMember = (workspaceId: string, userId: string) => found(orm.select({ one: sql`1` }).from(membersTable).where(memberOf(workspaceId, userId)).limit(1));
const isGuestOf = (workspaceId: string, userId: string) =>
  found(orm.select({ one: sql`1` }).from(workspaceGuestsTable).where(and(eq(workspaceGuestsTable.workspace_id, workspaceId), eq(workspaceGuestsTable.user_id, userId))).limit(1));
const workspaceName = async (workspaceId: string) => (await orm.select({ name: workspacesTable.name }).from(workspacesTable).where(eq(workspacesTable.id, workspaceId)).limit(1))[0];
// A person's own grant on a page (not one through a group), replaced.
async function setPageGrant(pageId: string, userId: string, role: string, workspaceId: string) {
  await deletePageGrant(pageId, userId);
  await orm.insert(grantsTable).values({ resource_id: pageId, user_id: userId, group_id: "", role, resource_kind: "page", workspace_id: workspaceId });
}
const deletePageGrant = async (pageId: string, userId: string) =>
  await orm.delete(grantsTable).where(and(eq(grantsTable.resource_id, pageId), eq(grantsTable.user_id, userId), eq(grantsTable.group_id, "")));
const input = z.object({
  pageId: z.uuid(),
  email: z.email().max(320),
  role: z.enum(["editor", "viewer"]),
});

async function requireSharer(user: Identity, pageId: string) {
  const page = await requirePage(user, pageId);
  if (!(await canSharePage(user, page)))
    throw new HttpError(403, "Nur Eigentümer des Arbeitsbereichs oder des Bereichs dürfen Seiten mit weiteren Personen teilen.");
  return page;
}

// People and pending invitations with access to exactly this page, and
// the requests for someone (#528, modules/workspaces/share-requests.ts): all open ones for
// those who manage it, their own for someone who may ask.
export async function pageShares(user: Identity, pageId: string) {
  const page = await requirePage(user, pageId);
  const manage = await canSharePage(user, page);
  const requests = await (await import("./share-request-view")).shareRequestsFor(user, page, manage);
  // Who else has access is for those who manage it; members see names,
  // guests see nobody else.
  if (!manage && await isGuest(user, page.workspace_id)) return { manage, people: [], pending: [], ...requests };
  const g = grantsTable,
    w = workspaceGuestsTable;
  const people = (
    await orm
      .select({
        id: usersTable.id,
        name: usersTable.name,
        email: usersTable.email,
        role: sql<Role>`${g.role}`,
        guest: sql<number>`${exists(orm.select({ one: sql`1` }).from(w).where(and(eq(w.workspace_id, page.workspace_id), eq(w.user_id, usersTable.id))))}`,
      })
      .from(g)
      .innerJoin(usersTable, eq(usersTable.id, g.user_id))
      .where(and(eq(g.resource_id, page.id), eq(g.resource_kind, "page"), eq(g.workspace_id, page.workspace_id), ne(g.user_id, "")))
      .orderBy(asc(usersTable.name))
  ).map((p) => ({ ...p, email: manage ? p.email : "", guest: !!p.guest }));
  // Where the instance sends no e-mail, the invitation's own link is the
  // only way in: owners of the workspace, who find it under Settings →
  // Members as well, can copy it here. The owner of a space cannot: the link
  // takes over the whole invitation, also what somebody else shared with the
  // address or a membership added to it later.
  const links = manage && !shareMailSent() && (await memberRole(user, page.workspace_id)) === "owner";
  const pending: { email: string; role: Role; inviteToken?: string }[] = manage
    ? (await orm
        .select({
          email: inviteGrantsTable.email,
          role: sql<Role>`${inviteGrantsTable.role}`,
          token: links
            ? // Qualified: a bare column of a one-table select renders unqualified, and the invitation would be compared with itself.
              sql<string | null>`(SELECT i.token FROM invites i WHERE i.workspace_id=invite_grants.workspace_id AND lower(i.email)=lower(invite_grants.email))`
            : sql<null>`NULL`,
        })
        .from(inviteGrantsTable)
        .where(eq(inviteGrantsTable.resource_id, page.id))
        .orderBy(asc(inviteGrantsTable.email))
      ).map(({ token, ...p }) => ({ ...p, ...(!!token && { inviteToken: token }) }))
    : [];
  return { manage, people, pending, ...requests };
}

export async function sharePage(user: Identity, raw: Partial<z.input<typeof input>>) {
  const b = input.parse(raw);
  const page = await requireSharer(user, b.pageId);
  limitInviter(user.id);
  // Membership, guest state and grants are read and then written: changes
  // to one workspace's people take turns (PostgreSQL, several instances).
  await lockMembership(page.workspace_id);
  const email = b.email.trim().toLowerCase();
  // Only an account whose address is confirmed counts as this person; for
  // any other the invitation path applies (link or confirmed address).
  const u = usersTable;
  const [target] = await orm
    .select({ id: u.id, name: u.name })
    .from(u)
    .where(and(sql`lower(${u.email}) = ${email}`, eq(u.email_verified, 1), eq(u.disabled, 0), isNull(u.demo_until), notLike(u.subject, "deleted:%")))
    .orderBy(asc(u.created_at))
    .limit(1);
  if (target?.id === user.id) throw new HttpError(400, "Du hast bereits Zugriff.");
  // Workflow pages: shared with full members only, never with guests (#168).
  if (page.kind === "workflow" && (!target || !(await isMember(page.workspace_id, target.id)) || (await isGuestOf(page.workspace_id, target.id))))
    throw new HttpError(409, "Workflow-Seiten lassen sich nur mit Mitgliedern teilen, nicht mit Gästen.");
  if (target) {
    const [membership] = await orm.select({ role: sql<Role>`${membersTable.role}` }).from(membersTable).where(memberOf(page.workspace_id, target.id)).limit(1);
    const guest = await isGuestOf(page.workspace_id, target.id);
    if (!membership) {
      await orm.insert(membersTable).values({ workspace_id: page.workspace_id, user_id: target.id, role: b.role });
      await orm.insert(workspaceGuestsTable).values({ workspace_id: page.workspace_id, user_id: target.id }).onConflictDoNothing();
    } else if (guest && rank[membership.role] < rank[b.role])
      // A guest's role caps their grants: raise it to what this page needs.
      await orm.update(membersTable).set({ role: b.role }).where(memberOf(page.workspace_id, target.id));
    await setPageGrant(page.id, target.id, b.role, page.workspace_id);
    const workspace = await workspaceName(page.workspace_id);
    // The e-mail goes out right away; the summary then leaves this one out.
    const mailed = mailAllowed(email) && await queueShareMail({ userId: target.id, inviter: user.name, pageId: page.id, page: page.title, workspace: workspace?.name || "K-Note" });
    // Raw: NOTIFICATION_FIELDS lists the shared columns as SQL text.
    await run(
      `INSERT INTO notifications(id,user_id,body,page_id,kind,emailed_at,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,'share',?,${NOTIFICATION_FIELD_VALUES})`,
      id(),
      target.id,
      `${user.name} hat „${page.title}“ mit dir geteilt`,
      page.id,
      mailed ? new Date().toISOString().replace("T", " ").slice(0, 19) : null,
      ...notificationFields({ actorId: user.id, subtype: "share", params: { actor: user.name, page: page.title } }),
    );
    return { status: "added" as const, name: target.name, mailed, ...(await pageShares(user, page.id)) };
  }
  // No account yet: an invitation as a guest, the grant waits for sign-in.
  securityEvent("invite.created", { actorId: user.id, subject: email, detail: `guest ${b.role} page ${page.id}` });
  const inviteOf = and(eq(invitesTable.workspace_id, page.workspace_id), eq(invitesTable.email, email));
  const [invite] = await orm.select({ guest: invitesTable.guest, role: sql<Role>`${invitesTable.role}` }).from(invitesTable).where(inviteOf).limit(1);
  if (!invite)
    await orm.insert(invitesTable).values({
      id: id(),
      workspace_id: page.workspace_id,
      email,
      role: b.role,
      created_by: user.id,
      guest: 1,
      created_at: Date.now(),
      token: inviteToken(),
    });
  else if (invite.guest && rank[invite.role] < rank[b.role]) await orm.update(invitesTable).set({ role: b.role }).where(inviteOf);
  await orm
    .insert(inviteGrantsTable)
    .values({ workspace_id: page.workspace_id, email, resource_id: page.id, role: b.role })
    .onConflictDoUpdate({ target: [inviteGrantsTable.email, inviteGrantsTable.resource_id], set: { role: sql`excluded.role` } });
  const workspace = await workspaceName(page.workspace_id);
  return {
    status: "invited" as const,
    send: mailAllowed(email),
    mail: {
      email,
      inviter: user.name,
      workspace: workspace?.name || "K-Note",
      guest: true,
      page: page.title,
      token: (await orm.select({ token: invitesTable.token }).from(invitesTable).where(inviteOf).limit(1))[0]?.token || undefined,
    },
    ...(await pageShares(user, page.id)),
  };
}

// Changes the role, or removes the person from this page. A guest without
// any shared page left is no longer in the workspace either.
const updateInput = z.object({ pageId: z.uuid(), userId: z.uuid().optional(), email: z.email().optional(), role: z.enum(["editor", "viewer", "remove"]) });
export async function updatePageShare(user: Identity, raw: Partial<z.input<typeof updateInput>>) {
  const b = updateInput.parse(raw);
  const page = await requireSharer(user, b.pageId);
  await lockMembership(page.workspace_id);
  if (b.email) {
    const email = b.email.toLowerCase();
    if (b.role === "remove") {
      const ig = inviteGrantsTable;
      await orm.delete(ig).where(and(eq(ig.email, email), eq(ig.resource_id, page.id)));
      // An invitation that only existed for shared pages goes with the last one.
      if (!(await found(orm.select({ one: sql`1` }).from(ig).where(and(eq(ig.email, email), eq(ig.workspace_id, page.workspace_id))).limit(1))))
        await orm.delete(invitesTable).where(and(eq(invitesTable.workspace_id, page.workspace_id), eq(invitesTable.email, email), eq(invitesTable.guest, 1)));
    } else
      await orm
        .update(inviteGrantsTable)
        .set({ role: b.role })
        .where(and(eq(inviteGrantsTable.email, email), eq(inviteGrantsTable.resource_id, page.id)));
    return await pageShares(user, page.id);
  }
  if (!b.userId) throw new HttpError(400, "Person fehlt.");
  if (b.role === "remove") {
    await deletePageGrant(page.id, b.userId);
    const guest = await isGuestOf(page.workspace_id, b.userId);
    // resource_id IN (pages UNION spaces of the workspace), as two lists.
    const left = await found(
      orm
        .select({ one: sql`1` })
        .from(grantsTable)
        .where(
          and(
            eq(grantsTable.user_id, b.userId),
            or(
              inArray(grantsTable.resource_id, orm.select({ id: pagesTable.id }).from(pagesTable).where(eq(pagesTable.workspace_id, page.workspace_id))),
              inArray(grantsTable.resource_id, orm.select({ id: spacesTable.id }).from(spacesTable).where(eq(spacesTable.workspace_id, page.workspace_id))),
            ),
          ),
        )
        .limit(1),
    );
    if (guest && !left) await removeFromWorkspace(b.userId, page.workspace_id);
  } else {
    if (!(await isMember(page.workspace_id, b.userId))) throw new HttpError(400, "Mitglied fehlt.");
    await setPageGrant(page.id, b.userId, b.role, page.workspace_id);
    if (b.role === "editor" && (await isGuestOf(page.workspace_id, b.userId)))
      await orm.update(membersTable).set({ role: "editor" }).where(and(memberOf(page.workspace_id, b.userId), eq(membersTable.role, "viewer")));
  }
  return await pageShares(user, page.id);
}

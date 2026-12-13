// "Zugang für jemanden anfragen" (#528): someone who may read a page but
// not add people to it (Share → People) asks those who may to give another
// person read access. The people who decide are exactly those who may add
// people to the page (modules/workspaces/page-share.ts canSharePage) and can read it: the
// workspace's owners and the space's owner. They get a notification of the
// kind "share_request" (inbox, push and e-mail per their settings) with
// "Genehmigen" and "Ablehnen", and see open requests in the page's Share
// dialog. Approving does what Share → People → View → Add does for that
// address (modules/workspaces/page-share.ts sharePage: a guest for a non-member, an
// invitation for an address without an account, the usual e-mail, the
// invitation limits). The first decision wins; whoever asked hears the
// outcome.
//
// Only "View" can be asked for, never more than the person asking has.
// Requests of several people for the same page and address are one request
// for those who decide (one notification, one decision). Limits: a few open
// requests per person and page, a few new ones per hour (besides the
// invitation limit); a request expires after SHARE_REQUEST_DAYS. Only open
// requests are stored (table access_requests, modules/platform/db.ts schema 146).
//
// Nothing leaks: the person asking never learns who has access, whether the
// address has an account or already has access; the addresses are shown
// only to those who decide, who see them in Share → People anyway.
import { z } from "zod";
import { and, asc, count, eq, isNull, lte, notExists, notLike, sql, type SQL } from "drizzle-orm";
import { all, audit, id, lockMembership, one, run } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { accessRequestsTable } from "@/modules/platform/db-schema/access-requests";
import { groupMembersTable } from "@/modules/platform/db-schema/group-members";
import { inviteGrantsTable } from "@/modules/platform/db-schema/invite-grants";
import { membersTable } from "@/modules/platform/db-schema/members";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { limitInviter, requireAllowed } from "@/modules/platform/action-limits";
import { isGuest, pageRole, requirePage } from "./permissions";
import { canSharePage } from "./share-rights";
import { sharePage } from "./page-share";
import { encryptedSpace } from "./encrypted-space";
import { requireUnlocked } from "./page-lock-check";
import { notificationsChanged } from "@/modules/workspaces/workspace-live";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import type { Identity, Page } from "@/modules/shared/types";
import { type RequestRow, REQUEST } from "./share-request-view";
export { mayRequestShare, shareRequestsFor } from "./share-request-view";

export const SHARE_REQUEST_DAYS = 30;
// Open requests of one person for one page, and in all.
export const SHARE_REQUESTS_PER_PAGE = 3;
export const SHARE_REQUESTS_OPEN = 20;
// New requests of one person per hour (besides the invitation limit).
export const SHARE_REQUESTS_PER_HOUR = 10;
export const SHARE_REQUEST_MESSAGE = 500;
const DAY = 86_400_000;
const HOUR = 3_600_000;

const ar = accessRequestsTable;
const found = async (query: PromiseLike<unknown[]>) => (await query).length > 0;
const anyRequest = (where: SQL | undefined) => found(orm.select({ one: sql`1` }).from(ar).where(where).limit(1));
const requestsFor = (pageId: string, email: string) => and(eq(ar.page_id, pageId), eq(ar.email, email));
// The deciders' notification of one request (page and address).
const linkOf = (email: string) => `share-request:${email}`;

const requestInput = z.object({
  pageId: z.uuid(),
  email: z.email().max(320),
  // Only reading, never more.
  role: z.literal("viewer").optional(),
  message: z.string().max(SHARE_REQUEST_MESSAGE).optional(),
});
const decideInput = z.object({ pageId: z.uuid(), email: z.email().max(320), decision: z.enum(["approve", "decline"]) });
const withdrawInput = z.object({ requestId: z.uuid() });

const notRequester = () => new HttpError(403, ct("Zugang anfragen können nur Mitglieder mit Zugriff auf die Seite.", "Only members with access to the page can request access."));
const gone = () => new HttpError(409, ct("Diese Anfrage ist schon entschieden, zurückgezogen oder abgelaufen.", "This request has already been decided, withdrawn or has expired."));

async function personOf(userId: string): Promise<Identity | null> {
  const account = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0 AND demo_until IS NULL", userId);
  if (!account) return null;
  const groups = (await orm.select({ group_id: groupMembersTable.group_id }).from(groupMembersTable).where(eq(groupMembersTable.user_id, userId))).map((g) => g.group_id);
  return { ...account, groups, isAdmin: false };
}

// Who decides: whoever may add people to the page (Share → People) and can
// read it – the workspace's owners and the space's owner.
export async function shareRequestDeciders(page: Page) {
  // Raw: a UNION of two selects.
  const candidates = await all<{ user_id: string }>(
    `SELECT user_id FROM members WHERE workspace_id=? AND role='owner'
     UNION SELECT s.owner_id FROM spaces s JOIN members m ON m.workspace_id=s.workspace_id AND m.user_id=s.owner_id WHERE s.id=?`,
    page.workspace_id,
    page.space_id,
  );
  const out: Identity[] = [];
  for (const { user_id } of candidates) {
    const person = user_id ? await personOf(user_id) : null;
    if (person && (await canSharePage(person, page)) && (await pageRole(person, page))) out.push(person);
  }
  return out;
}

// The deciders' notifications of one request go once it is decided,
// withdrawn by everyone or expired.
async function dropNotices(pageId: string, email: string) {
  const link = linkOf(email);
  const n = notificationsTable;
  const these = and(eq(n.kind, "share_request"), eq(n.page_id, pageId), eq(n.link, link));
  const users = await orm.select({ user_id: n.user_id }).from(n).where(these);
  await orm.delete(n).where(these);
  notificationsChanged(users.map((u) => u.user_id));
}

// Expired requests go, with their notifications.
export async function sweepShareRequests(now = Date.now()) {
  const expired = await orm.selectDistinct({ page_id: ar.page_id, email: ar.email }).from(ar).where(lte(ar.expires_at, now));
  if (!expired.length) return 0;
  await orm.delete(ar).where(lte(ar.expires_at, now));
  for (const r of expired) if (!(await anyRequest(requestsFor(r.page_id, r.email)))) await dropNotices(r.page_id, r.email);
  return expired.length;
}

async function sharesAfter(user: Identity, pageId: string) {
  const { pageShares } = await import("./page-share");
  return await pageShares(user, pageId);
}

// share.request: ask for read access for `email`.
export async function requestShare(user: Identity, raw: Partial<z.input<typeof requestInput>>, now = Date.now()) {
  const b = requestInput.parse(raw);
  const page = await requirePage(user, b.pageId);
  if (user.apiScope || user.demo) throw notRequester();
  if (await isGuest(user, page.workspace_id))
    throw new HttpError(403, ct("Gäste können keinen Zugang für andere anfragen.", "Guests can't request access for others."));
  if (await canSharePage(user, page))
    throw new HttpError(409, ct("Du kannst Personen unter „Personen“ selbst hinzufügen.", "You can add people yourself under “People”."));
  if (await encryptedSpace(page.space_id))
    throw new HttpError(409, ct("Seiten verschlüsselter Bereiche lassen sich nicht so teilen.", "Pages of encrypted spaces can't be shared this way."));
  await requireUnlocked(user, page);
  const email = b.email.trim().toLowerCase();
  if (email === (user.email || "").toLowerCase()) throw new HttpError(400, ct("Du hast bereits Zugriff.", "You already have access."));
  // Workflow pages are shared with full members only (#168, as sharePage).
  if (page.kind === "workflow") {
    const u = usersTable,
      m = membersTable,
      g = workspaceGuestsTable;
    const member = await found(
      orm
        .select({ one: sql`1` })
        .from(u)
        .innerJoin(m, and(eq(m.user_id, u.id), eq(m.workspace_id, page.workspace_id)))
        .where(
          and(
            sql`lower(${u.email}) = ${email}`,
            eq(u.email_verified, 1),
            notExists(orm.select({ one: sql`1` }).from(g).where(and(eq(g.workspace_id, m.workspace_id), eq(g.user_id, u.id)))),
          ),
        )
        .limit(1),
    );
    if (!member) throw new HttpError(409, ct("Workflow-Seiten lassen sich nur mit Mitgliedern teilen, nicht mit Gästen.", "Workflow pages can only be shared with members, not with guests."));
  }
  await lockMembership(page.workspace_id);
  await sweepShareRequests(now);
  const message = (b.message || "").replace(/\s+/g, " ").trim();
  const [own] = await orm.select({ id: ar.id }).from(ar).where(and(requestsFor(page.id, email), eq(ar.requested_by, user.id))).limit(1);
  // Asked again: the same request, with the newer message.
  if (own) {
    if (message) await orm.update(ar).set({ message }).where(eq(ar.id, own.id));
    return { status: "requested" as const, ...(await sharesAfter(user, page.id)) };
  }
  const open = async (where: SQL | undefined) => Number((await orm.select({ n: count() }).from(ar).where(where))[0]?.n || 0);
  if ((await open(and(eq(ar.page_id, page.id), eq(ar.requested_by, user.id)))) >= SHARE_REQUESTS_PER_PAGE)
    throw new HttpError(429, ct(`Du hast für diese Seite schon ${SHARE_REQUESTS_PER_PAGE} offene Anfragen.`, `You already have ${SHARE_REQUESTS_PER_PAGE} open requests for this page.`));
  if ((await open(eq(ar.requested_by, user.id))) >= SHARE_REQUESTS_OPEN)
    throw new HttpError(429, ct("Du hast schon viele offene Anfragen. Warte, bis über sie entschieden ist.", "You already have many open requests. Wait until they are decided."));
  requireAllowed(`share-request:${user.id}`, SHARE_REQUESTS_PER_HOUR, HOUR);
  limitInviter(user.id);
  const deciders = await shareRequestDeciders(page);
  if (!deciders.length) throw new HttpError(409, ct("Niemand kann diese Seite gerade teilen.", "Nobody can share this page right now."));
  // Someone else asked for this address already: one request for those who decide.
  const merged = await anyRequest(requestsFor(page.id, email));
  await orm.insert(ar).values({
    id: id(),
    workspace_id: page.workspace_id,
    page_id: page.id,
    email,
    role: "viewer",
    message,
    requested_by: user.id,
    created_at: now,
    expires_at: now + SHARE_REQUEST_DAYS * DAY,
  });
  // Raw: NOTIFICATION_FIELDS lists the shared columns as SQL text.
  if (!merged)
    for (const decider of deciders)
      await run(
        `INSERT INTO notifications(id,user_id,body,page_id,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,'share_request',?,${NOTIFICATION_FIELD_VALUES})`,
        id(),
        decider.id,
        `${user.name} bittet um Zugang zu „${page.title}“ für ${email}`,
        page.id,
        linkOf(email),
        ...notificationFields({ actorId: user.id, subtype: "share_request", params: { actor: user.name, page: page.title, email }, excerpt: message || null }),
      );
  return { status: "requested" as const, ...(await sharesAfter(user, page.id)) };
}

// share.request.withdraw: the person who asked takes their request back.
export async function withdrawShareRequest(user: Identity, raw: Partial<z.input<typeof withdrawInput>>) {
  const b = withdrawInput.parse(raw);
  const [row]: RequestRow[] = await orm.select(REQUEST).from(ar).where(and(eq(ar.id, b.requestId), eq(ar.requested_by, user.id))).limit(1);
  if (!row) throw gone();
  await orm.delete(ar).where(eq(ar.id, row.id));
  if (!(await anyRequest(requestsFor(row.page_id, row.email)))) await dropNotices(row.page_id, row.email);
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", row.page_id);
  return page && (await pageRole(user, page)) ? await sharesAfter(user, page.id) : { ok: true };
}

// share.request.decide: approve or decline the request for `email` – the
// first decision wins. Approving is Share → People → View → Add; `shared`
// is that result (the command sends its e-mail, modules/api/api.ts).
export async function decideShareRequest(user: Identity, raw: Partial<z.input<typeof decideInput>>, now = Date.now()) {
  const b = decideInput.parse(raw);
  const page = await requirePage(user, b.pageId);
  if (!(await canSharePage(user, page)))
    throw new HttpError(403, "Nur Eigentümer des Arbeitsbereichs oder des Bereichs dürfen Seiten mit weiteren Personen teilen.");
  await requireUnlocked(user, page);
  const email = b.email.trim().toLowerCase();
  // Decisions on one workspace's people take turns: the first one wins.
  await lockMembership(page.workspace_id);
  await sweepShareRequests(now);
  const rows: RequestRow[] = await orm.select(REQUEST).from(ar).where(requestsFor(page.id, email));
  if (!rows.length) throw gone();
  let shared: Awaited<ReturnType<typeof sharePage>> | null = null;
  let already = false;
  if (b.decision === "approve") {
    // Someone with access already keeps what they have (a grant for viewing
    // would narrow an editor's access); a waiting invitation stays as it is.
    const u = usersTable;
    const [target] = await orm
      .select({ id: u.id })
      .from(u)
      .where(and(sql`lower(${u.email}) = ${email}`, eq(u.email_verified, 1), eq(u.disabled, 0), isNull(u.demo_until), notLike(u.subject, "deleted:%")))
      .orderBy(asc(u.created_at))
      .limit(1);
    const person = target ? await personOf(target.id) : null;
    already =
      (!!person && !!(await pageRole(person, page))) ||
      (await found(orm.select({ one: sql`1` }).from(inviteGrantsTable).where(and(eq(inviteGrantsTable.email, email), eq(inviteGrantsTable.resource_id, page.id))).limit(1)));
    if (!already) shared = await sharePage(user, { pageId: page.id, email, role: "viewer" });
  }
  await orm.delete(ar).where(requestsFor(page.id, email));
  await dropNotices(page.id, email);
  const approved = b.decision === "approve";
  for (const requester of new Set(rows.map((r) => r.requested_by)))
    await run(
      `INSERT INTO notifications(id,user_id,body,page_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,'share_request',${NOTIFICATION_FIELD_VALUES})`,
      id(),
      requester,
      approved ? `Zugang zu „${page.title}“ für ${email} genehmigt` : `Zugang zu „${page.title}“ für ${email} abgelehnt`,
      page.id,
      ...notificationFields({ actorId: user.id, subtype: approved ? "share_request_approved" : "share_request_declined", params: { actor: user.name, page: page.title, email } }),
    );
  // The address stays out of the activity log: only the page and how many asked.
  await audit(user.id, approved ? "share.request.approved" : "share.request.declined", page.id, `${rows.length}`);
  return { decision: b.decision, already, shared, ...(await sharesAfter(user, page.id)) };
}

// "Zugang für jemanden anfragen" (#528): someone who may read a page but
// not add people to it (Share → People) asks those who may to give another
// person read access. The people who decide are exactly those who may add
// people to the page (lib/page-share.ts canSharePage) and can read it: the
// workspace's owners and the space's owner. They get a notification of the
// kind "share_request" (inbox, push and e-mail per their settings) with
// "Genehmigen" and "Ablehnen", and see open requests in the page's Share
// dialog. Approving does what Share → People → View → Add does for that
// address (lib/page-share.ts sharePage: a guest for a non-member, an
// invitation for an address without an account, the usual e-mail, the
// invitation limits). The first decision wins; whoever asked hears the
// outcome.
//
// Only "View" can be asked for, never more than the person asking has.
// Requests of several people for the same page and address are one request
// for those who decide (one notification, one decision). Limits: a few open
// requests per person and page, a few new ones per hour (besides the
// invitation limit); a request expires after SHARE_REQUEST_DAYS. Only open
// requests are stored (table access_requests, lib/db.ts schema 146).
//
// Nothing leaks: the person asking never learns who has access, whether the
// address has an account or already has access; the addresses are shown
// only to those who decide, who see them in Share → People anyway.
import { z } from "zod";
import { all, audit, id, lockMembership, one, run } from "./db";
import { HttpError } from "./auth";
import { ct } from "./content-locale";
import { limitInviter, requireAllowed } from "./action-limits";
import { isGuest, pageRole, requirePage } from "./permissions";
import { canSharePage, sharePage } from "./page-share";
import { encryptedSpace } from "./e2ee-server";
import { journalLocked, requireUnlocked } from "./journal-extras";
import { notificationsChanged } from "./workspace-live";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "./notification-fields";
import type { Identity, Page } from "./types";

export const SHARE_REQUEST_DAYS = 30;
// Open requests of one person for one page, and in all.
export const SHARE_REQUESTS_PER_PAGE = 3;
export const SHARE_REQUESTS_OPEN = 20;
// New requests of one person per hour (besides the invitation limit).
export const SHARE_REQUESTS_PER_HOUR = 10;
export const SHARE_REQUEST_MESSAGE = 500;
const DAY = 86_400_000;
const HOUR = 3_600_000;

type RequestRow = { id: string; workspace_id: string; page_id: string; email: string; message: string; requested_by: string; created_at: number; expires_at: number };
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

// Who may ask: a member (not a guest, not through a token or a share link)
// who can read the page but not add people to it – outside encrypted
// spaces and behind a journal PIN only once it is entered.
export async function mayRequestShare(user: Identity, page: Page) {
  if (user.apiScope || user.demo) return false;
  if (!(await pageRole(user, page))) return false;
  if (await isGuest(user, page.workspace_id)) return false;
  if (await canSharePage(user, page)) return false;
  if (await encryptedSpace(page.space_id)) return false;
  return !(await journalLocked(user, page));
}

async function personOf(userId: string): Promise<Identity | null> {
  const account = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0 AND demo_until IS NULL", userId);
  if (!account) return null;
  const groups = (await all<{ group_id: string }>("SELECT group_id FROM group_members WHERE user_id=?", userId)).map((g) => g.group_id);
  return { ...account, groups, isAdmin: false } as Identity;
}

// Who decides: whoever may add people to the page (Share → People) and can
// read it – the workspace's owners and the space's owner.
export async function shareRequestDeciders(page: Page) {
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
  const users = await all<{ user_id: string }>("SELECT user_id FROM notifications WHERE kind='share_request' AND page_id=? AND link=?", pageId, link);
  await run("DELETE FROM notifications WHERE kind='share_request' AND page_id=? AND link=?", pageId, link);
  notificationsChanged(users.map((u) => u.user_id));
}

// Expired requests go, with their notifications.
export async function sweepShareRequests(now = Date.now()) {
  const expired = await all<{ page_id: string; email: string }>("SELECT DISTINCT page_id,email FROM access_requests WHERE expires_at<=?", now);
  if (!expired.length) return 0;
  await run("DELETE FROM access_requests WHERE expires_at<=?", now);
  for (const r of expired) if (!(await one("SELECT 1 FROM access_requests WHERE page_id=? AND email=?", r.page_id, r.email))) await dropNotices(r.page_id, r.email);
  return expired.length;
}

// What the Share dialog shows about requests (lib/page-share.ts pageShares):
// to those who decide every open request of the page, grouped by address;
// to someone who may ask only their own.
export async function shareRequestsFor(user: Identity, page: Page, manage: boolean, now = Date.now()) {
  if (manage) {
    const rows = await all<RequestRow & { name: string }>(
      "SELECT r.*,u.name FROM access_requests r JOIN users u ON u.id=r.requested_by WHERE r.page_id=? AND r.expires_at>? ORDER BY r.created_at",
      page.id,
      now,
    );
    const byEmail = new Map<string, { email: string; requestedBy: string[]; messages: string[]; createdAt: number; expiresAt: number }>();
    for (const r of rows) {
      const entry = byEmail.get(r.email) ?? { email: r.email, requestedBy: [], messages: [], createdAt: r.created_at, expiresAt: r.expires_at };
      if (!entry.requestedBy.includes(r.name)) entry.requestedBy.push(r.name);
      if (r.message) entry.messages.push(r.message);
      entry.expiresAt = Math.max(entry.expiresAt, r.expires_at);
      byEmail.set(r.email, entry);
    }
    return { requests: [...byEmail.values()], mayRequest: false, mine: [] };
  }
  if (!(await mayRequestShare(user, page))) return { requests: [], mayRequest: false, mine: [] };
  const mine = await all<{ id: string; email: string; created_at: number; expires_at: number }>(
    "SELECT id,email,created_at,expires_at FROM access_requests WHERE page_id=? AND requested_by=? AND expires_at>? ORDER BY created_at",
    page.id,
    user.id,
    now,
  );
  return { requests: [], mayRequest: true, mine: mine.map((r) => ({ id: r.id, email: r.email, createdAt: r.created_at, expiresAt: r.expires_at })) };
}

async function sharesAfter(user: Identity, pageId: string) {
  const { pageShares } = await import("./page-share");
  return await pageShares(user, pageId);
}

// share.request: ask for read access for `email`.
export async function requestShare(user: Identity, raw: unknown, now = Date.now()) {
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
    const member = await one(
      `SELECT 1 FROM users u JOIN members m ON m.user_id=u.id AND m.workspace_id=? WHERE lower(u.email)=? AND u.email_verified=1
       AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=m.workspace_id AND g.user_id=u.id)`,
      page.workspace_id,
      email,
    );
    if (!member) throw new HttpError(409, ct("Workflow-Seiten lassen sich nur mit Mitgliedern teilen, nicht mit Gästen.", "Workflow pages can only be shared with members, not with guests."));
  }
  await lockMembership(page.workspace_id);
  await sweepShareRequests(now);
  const message = (b.message || "").replace(/\s+/g, " ").trim();
  const own = await one<{ id: string }>("SELECT id FROM access_requests WHERE page_id=? AND email=? AND requested_by=?", page.id, email, user.id);
  // Asked again: the same request, with the newer message.
  if (own) {
    if (message) await run("UPDATE access_requests SET message=? WHERE id=?", message, own.id);
    return { status: "requested" as const, ...(await sharesAfter(user, page.id)) };
  }
  const open = async (sql: string, ...args: (string | number)[]) => Number((await one<{ n: number }>(sql, ...args))?.n || 0);
  if ((await open("SELECT COUNT(*) n FROM access_requests WHERE page_id=? AND requested_by=?", page.id, user.id)) >= SHARE_REQUESTS_PER_PAGE)
    throw new HttpError(429, ct(`Du hast für diese Seite schon ${SHARE_REQUESTS_PER_PAGE} offene Anfragen.`, `You already have ${SHARE_REQUESTS_PER_PAGE} open requests for this page.`));
  if ((await open("SELECT COUNT(*) n FROM access_requests WHERE requested_by=?", user.id)) >= SHARE_REQUESTS_OPEN)
    throw new HttpError(429, ct("Du hast schon viele offene Anfragen. Warte, bis über sie entschieden ist.", "You already have many open requests. Wait until they are decided."));
  requireAllowed(`share-request:${user.id}`, SHARE_REQUESTS_PER_HOUR, HOUR);
  limitInviter(user.id);
  const deciders = await shareRequestDeciders(page);
  if (!deciders.length) throw new HttpError(409, ct("Niemand kann diese Seite gerade teilen.", "Nobody can share this page right now."));
  // Someone else asked for this address already: one request for those who decide.
  const merged = !!(await one("SELECT 1 FROM access_requests WHERE page_id=? AND email=?", page.id, email));
  await run(
    "INSERT INTO access_requests(id,workspace_id,page_id,email,role,message,requested_by,created_at,expires_at) VALUES(?,?,?,?,'viewer',?,?,?,?)",
    id(),
    page.workspace_id,
    page.id,
    email,
    message,
    user.id,
    now,
    now + SHARE_REQUEST_DAYS * DAY,
  );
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
export async function withdrawShareRequest(user: Identity, raw: unknown) {
  const b = withdrawInput.parse(raw);
  const row = await one<RequestRow>("SELECT * FROM access_requests WHERE id=? AND requested_by=?", b.requestId, user.id);
  if (!row) throw gone();
  await run("DELETE FROM access_requests WHERE id=?", row.id);
  if (!(await one("SELECT 1 FROM access_requests WHERE page_id=? AND email=?", row.page_id, row.email))) await dropNotices(row.page_id, row.email);
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", row.page_id);
  return page && (await pageRole(user, page)) ? await sharesAfter(user, page.id) : { ok: true };
}

// share.request.decide: approve or decline the request for `email` – the
// first decision wins. Approving is Share → People → View → Add; `shared`
// is that result (the command sends its e-mail, lib/api.ts).
export async function decideShareRequest(user: Identity, raw: unknown, now = Date.now()) {
  const b = decideInput.parse(raw);
  const page = await requirePage(user, b.pageId);
  if (!(await canSharePage(user, page)))
    throw new HttpError(403, "Nur Eigentümer des Arbeitsbereichs oder des Bereichs dürfen Seiten mit weiteren Personen teilen.");
  await requireUnlocked(user, page);
  const email = b.email.trim().toLowerCase();
  // Decisions on one workspace's people take turns: the first one wins.
  await lockMembership(page.workspace_id);
  await sweepShareRequests(now);
  const rows = await all<RequestRow>("SELECT * FROM access_requests WHERE page_id=? AND email=?", page.id, email);
  if (!rows.length) throw gone();
  let shared: Awaited<ReturnType<typeof sharePage>> | null = null;
  let already = false;
  if (b.decision === "approve") {
    // Someone with access already keeps what they have (a grant for viewing
    // would narrow an editor's access); a waiting invitation stays as it is.
    const target = await one<{ id: string }>(
      "SELECT id FROM users WHERE lower(email)=? AND email_verified=1 AND disabled=0 AND demo_until IS NULL AND subject NOT LIKE 'deleted:%' ORDER BY created_at LIMIT 1",
      email,
    );
    const person = target ? await personOf(target.id) : null;
    already =
      (!!person && !!(await pageRole(person, page))) ||
      !!(await one("SELECT 1 FROM invite_grants WHERE email=? AND resource_id=?", email, page.id));
    if (!already) shared = await sharePage(user, { pageId: page.id, email, role: "viewer" });
  }
  await run("DELETE FROM access_requests WHERE page_id=? AND email=?", page.id, email);
  await dropNotices(page.id, email);
  const approved = b.decision === "approve";
  for (const requester of [...new Set(rows.map((r) => r.requested_by))])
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

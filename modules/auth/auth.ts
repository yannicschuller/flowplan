import { z } from "zod";
import type { groupsClaimMissing } from "./sso-group-report";
import { cookies, headers } from "@/modules/platform/http-context";
import { randomBytes, createHash } from "node:crypto";
import { and, desc, eq, isNull, ne, sql, type AnyColumn } from "drizzle-orm";
import { all, id, lockMembership, one, transaction } from "@/modules/platform/db";
import { db } from "@/modules/platform/db-driver";
import { changes, orm } from "@/modules/platform/orm";
import { grantsTable } from "@/modules/platform/db-schema/grants";
import { inviteGrantsTable } from "@/modules/platform/db-schema/invite-grants";
import { invitesTable } from "@/modules/platform/db-schema/invites";
import { membersTable } from "@/modules/platform/db-schema/members";
import { mobileDevicesTable } from "@/modules/platform/db-schema/mobile-devices";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { pushSubscriptionsTable } from "@/modules/platform/db-schema/push-subscriptions";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import type { Identity, User } from "@/modules/shared/types";
import { isPublicApiPath, publicPagesOrigin } from "@/modules/instance/public-origin";
import { aliasOriginAllowed } from "@/modules/instance/branding-hosts";
import { identityFromApiToken } from "./api-tokens";
import { needsTwoFactorSetup } from "./two-factor-policy";
import { recordOpsEvent } from "@/modules/platform/ops-events";
import { blockedRequest, securityEvent } from "./security-events";
import { noteActive } from "@/modules/platform/metrics";
import { noteRequestCaller } from "@/modules/platform/request-context";
import { HttpError } from "@/modules/platform/http-error";
import { appUrl } from "@/modules/platform/app-url";
import { readOnlyRefusal } from "@/modules/instance/instance-read-only";
import { rememberPolicy, rememberedEnd, sessionTerms } from "./session-policy";
import { adminGroup } from "@/modules/instance/admin-ids";
import { proxySessionEnds } from "./proxy-auth-config";
import { notificationFields } from "@/modules/platform/notification-fields";
import { addInviteGroups } from "@/modules/workspaces/invite-groups";
import { cookieName } from "@/modules/platform/session-cookie";

export { cookieName } from "@/modules/platform/session-cookie";
import { hash } from "@/modules/platform/hash";
export { hash };
// The admin group and who belongs to it (modules/instance/admin-ids.ts):
// cut out so the security detection rules can name the administrators
// without importing all of this file; re-exported here for the
// remaining callers.
export { adminGroup, adminUserIds } from "@/modules/instance/admin-ids";
type ProviderClaims = Parameters<typeof groupsClaimMissing>[0];
const groupName = z.string();
function isClaimContainer(value: ProviderClaims[string]): value is ProviderClaims {
  return z.util.isObject(value) || Array.isArray(value);
}

export function extractGroups(claims: ProviderClaims): string[] {
  const val = (process.env.OIDC_GROUPS_CLAIM || "groups")
    .split(".")
    .reduce<ProviderClaims[string]>((a, k) => isClaimContainer(a) ? a[k] : undefined, claims);
  return Array.isArray(val)
    ? val.filter((g): g is string => groupName.safeParse(g).success)
    : [];
}
// How long sessions last: modules/auth/session-policy.ts (Administration → Anmeldung
// & SSO → Sitzungen, else SESSION_* in the environment).
export { rememberPolicy, sessionHours, isAppAgent } from "./session-policy";
type SessionUse = { token: string; expires: number; created_at: number | null; remember: number; sso: number; app?: number; last_seen: number | null; demo_until?: number | null };
// A session in use: a remembered one lives on (written at most every few
// minutes; turning the option off on the instance ends the sliding), every
// other one notes when it was last used. Called for the cookie and for the
// apps' device tokens (modules/mobile/mobile-devices.ts), so widgets that refresh in the
// background keep the session of their app alive like the app itself.
export async function touchSession(s: SessionUse, now = Date.now()) {
  if (s.demo_until) return;
  const policy = s.remember ? (await rememberPolicy(s.app ? "app" : "browser")) : null;
  const stale = now - (s.last_seen || 0) > 5 * 60_000;
  if (policy && s.created_at) {
    const next = Math.min(now + policy.idleHours * 3_600_000, rememberedEnd(s.created_at, !!s.sso, policy));
    if (next - s.expires > 5 * 60_000) {
      await orm.update(sessionsTable).set({ expires: next, last_seen: now }).where(eq(sessionsTable.token, s.token));
      return;
    }
  }
  if (stale) await orm.update(sessionsTable).set({ last_seen: now }).where(eq(sessionsTable.token, s.token));
}
// requestHeaders: the request the session came with. A session that the
// sign-in through the reverse proxy created (modules/auth/proxy-auth.ts) ends when
// the proxy no longer names its person – signed out or switched at the
// portal. Other sessions do not depend on those headers.
export async function identityFromToken(token: string, requestHeaders?: Headers): Promise<Identity | null> {
  const now = Date.now();
  // Raw: a whole-row read of users (u.*) that becomes the Identity.
  const s = await db.one<User & { groups_json: string; expires: number; created_at_s: number | null; remember: number; sso: number; app: number; last_seen: number | null; proxy_user: string | null }>(
    "SELECT u.*,s.groups_json,s.expires,s.created_at created_at_s,s.remember,s.sso,s.app,s.last_seen,s.proxy_user FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.disabled=0",
    hash(token),
    now,
  );
  if (!s) return null;
  if (s.proxy_user && requestHeaders && proxySessionEnds(s.proxy_user, requestHeaders)) {
    await orm.delete(sessionsTable).where(eq(sessionsTable.token, hash(token)));
    return null;
  }
  const groups = z.array(z.string()).parse(JSON.parse(s.groups_json));
  await touchSession({ token: hash(token), expires: s.expires, created_at: s.created_at_s, remember: s.remember, sso: s.sso, app: s.app, last_seen: s.last_seen, demo_until: s.demo_until }, now);
  // Active people per hour (modules/platform/metrics.ts): counted in memory, never stored.
  if (!s.demo_until) noteActive(s.id, now);
  // Demo sessions live on while used: 45 minutes after the last request,
  // never beyond the end of the demo.
  if (s.demo_until) {
    const next = Math.min(Date.now() + 45 * 60_000, s.demo_until);
    if (next - s.expires > 60_000)
      await orm.update(sessionsTable).set({ expires: next }).where(eq(sessionsTable.token, hash(token)));
  }
  return {
    id: s.id,
    name: s.name,
    email: s.email,
    disabled: s.disabled,
    created_at: s.created_at,
    avatar: s.avatar,
    demo_until: s.demo_until ?? null,
    demo: !!s.demo_until,
    groups,
    isAdmin: !s.demo_until && groups.includes(adminGroup()),
    ...(!s.demo_until && await needsTwoFactorSetup(s.id) && { twoFactorSetup: true }),
    // Spaces with protected pages unlock per session (#950).
    unlockKey: sessionUnlockKey(hash(token)),
  };
}
// The stored hash of the session cookie a request carries: what an office
// editor opened from this session is tied to (#1664, modules/office/office-sessions.ts).
export function requestSessionHash(req: Request): string | null {
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name !== cookieName) continue;
    try {
      return hash(decodeURIComponent(value.join("=")));
    } catch {
      return null;
    }
  }
  return null;
}
// The person of a session, by its stored hash and without its cookie: as
// long as it lasts, with the groups and rights of this moment. It does not
// count as a use of the session.
export async function identityOfSession(sessionHash: string): Promise<Identity | null> {
  const s = await db.one<User & { groups_json: string }>("SELECT u.*,s.groups_json FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.disabled=0", sessionHash, Date.now());
  if (!s) return null;
  const groups = z.array(z.string()).parse(JSON.parse(s.groups_json));
  return {
    id: s.id,
    name: s.name,
    email: s.email,
    disabled: s.disabled,
    created_at: s.created_at,
    avatar: s.avatar,
    demo_until: s.demo_until ?? null,
    demo: !!s.demo_until,
    groups,
    isAdmin: !s.demo_until && groups.includes(adminGroup()),
    ...(!s.demo_until && (await needsTwoFactorSetup(s.id)) && { twoFactorSetup: true }),
    unlockKey: sessionUnlockKey(sessionHash),
  };
}
// The key the unlocked spaces of a session are kept under (#950): derived
// from the stored hash of its token, so neither the cookie nor the stored
// session can be told from it.
export function sessionUnlockKey(sessionHash: string) {
  return createHash("sha256").update(`space-unlock:${sessionHash}`).digest("base64url");
}
// The public id of a session in the person's own listings (the devices list
// and the security check): derived from the stored token hash, so it can
// neither sign in nor be turned back into the hash. Both listings share it,
// so an id from one names the same session in the other.
export const sessionPublicId = (tokenHash: string) =>
  createHash("sha256").update(`session:${tokenHash}`).digest("hex").slice(0, 20);
export async function currentUser() {
  const user = await currentIdentity();
  // The caller's role only, for the error details (modules/platform/request-context.ts).
  noteRequestCaller(user);
  return user;
}
async function currentIdentity() {
  const requestHeaders = await headers();
  // Blocked addresses (Administration → Sicherheit) are signed out.
  if (await blockedRequest(requestHeaders)) return null;
  // Scripts and integrations sign in with a personal API token.
  const authorization = requestHeaders.get("authorization");
  if (authorization?.startsWith("Bearer ")) return identityFromApiToken(authorization);
  const jar = await cookies();
  const token = jar.get(cookieName)?.value;
  return token ? identityFromToken(token, requestHeaders) : null;
}
// The same from a request's own headers (route handlers that also run in
// tests without a Next.js request around them): a personal API token, or
// the session cookie.
export async function identityFromRequest(req: Request): Promise<Identity | null> {
  if (await blockedRequest(req.headers)) return null;
  const authorization = req.headers.get("authorization");
  const user = authorization?.startsWith("Bearer ") ? await identityFromApiToken(authorization) : await sessionIdentityFromRequest(req);
  noteRequestCaller(user);
  return user;
}
// Only the session cookie of a request (never an API token).
export async function sessionIdentityFromRequest(req: Request): Promise<Identity | null> {
  // Blocked addresses are signed out, as in identityFromRequest.
  if (await blockedRequest(req.headers)) return null;
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name !== cookieName) continue;
    let token: string;
    try {
      token = decodeURIComponent(value.join("="));
    } catch {
      return null;
    }
    return identityFromToken(token, req.headers);
  }
  return null;
}
// The signed-in person, unless they still have to set up the second factor
// the instance requires (then they count as not signed in).
export async function activeUser() {
  const u = await currentUser();
  return u?.twoFactorSetup ? null : u;
}
// The same from a request's own headers (identityFromRequest).
export async function activeUserFromRequest(req: Request) {
  const u = await identityFromRequest(req);
  return u?.twoFactorSetup ? null : u;
}
// State-changing handlers that accept API tokens: read tokens only read.
export function refuseReadToken(user: Pick<Identity, "apiScope"> | null | undefined) {
  if (user?.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
}
// Ends the person's other sessions (after a password change), keeping this one.
export async function endOtherSessions(userId: string) {
  const token = (await cookies()).get(cookieName)?.value;
  const st = sessionsTable;
  await orm.delete(st).where(and(eq(st.user_id, userId), ne(st.token, token ? hash(token) : "")));
}
export async function requireUser() {
  const u = await currentUser();
  if (!u) throw new HttpError(401, "Bitte melde dich an.");
  if (u.twoFactorSetup) throw new HttpError(403, "Bitte richte zuerst die Zwei-Faktor-Anmeldung ein.");
  return u;
}
export async function issueSession(
  userId: string,
  groups: string[],
  // Demo sessions: their own end (the cookie lasts until the demo's end).
  demo?: { expires: number; until: number },
  // "Stay signed in on this device" (only when the instance allows it),
  // whether the groups came from an SSO provider, and whether the app proved
  // this sign-in its own (modules/auth/app-devices.ts: the hand-off or its device key).
  options: SessionOptions = {},
) {
  const jar = await cookies();
  const { token, maxAge } = await createSession(userId, groups, demo, options, await headers(), jar.get(cookieName)?.value);
  jar.set(cookieName, token, sessionCookie(maxAge));
}
export type SessionOptions = {
  remember?: boolean;
  sso?: boolean;
  app?: boolean;
  authenticatedAt?: number | null;
  // Sign-in through the reverse proxy (modules/auth/proxy-auth.ts): the user name the
  // proxy named. The session ends when it names someone else or nobody.
  proxyUser?: string;
};
// The attributes of the session cookie.
export const sessionCookie = (maxAge: number) => ({
  httpOnly: true,
  secure: new URL(appUrl()).protocol === "https:",
  sameSite: "lax" as const,
  path: "/",
  maxAge,
});
// A new session for a request's headers – issueSession, and the sign-in
// through the reverse proxy (modules/auth/proxy-auth.ts), which runs in proxy.ts
// before the request scope opens. previousToken: the session cookie the device had
// (its app installations move over). Returns the token and how long its
// cookie lasts, in seconds.
export async function createSession(
  userId: string,
  groups: string[],
  demo: { expires: number; until: number } | undefined,
  options: SessionOptions,
  requestHeaders: Headers,
  previousToken?: string,
) {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  if (!demo) {
    await orm.update(usersTable).set({ last_login_at: now }).where(eq(usersTable.id, userId));
    // Counted for the sign-in chart of the monitoring (modules/admin/admin-ops.ts).
    recordOpsEvent("login_success", now);
  }
  const agent = (requestHeaders.get("user-agent") || "").slice(0, 300);
  // How long it lasts (modules/auth/session-policy.ts): the desktop and mobile apps
  // stay signed in unless the instance says otherwise – when they proved the
  // sign-in theirs; the user agent alone does not.
  const terms = demo ? null : (await sessionTerms({ app: !!options.app, remember: options.remember, sso: options.sso }, now));
  const expires = terms ? terms.expires : demo!.expires;
  // A security event (modules/auth/security-events.ts): the detection compares it
  // with earlier sign-ins and failures of the same account.
  if (!demo) {
    const email = (await orm.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.email || "";
    securityEvent("login.success", { actorId: userId, subject: email, headers: requestHeaders, detail: options.proxyUser ? "proxy" : options.sso ? "sso" : "" });
    // Admin rights that came with this sign-in (SSO or directory group) and
    // were not there at the previous one.
    const st = sessionsTable;
    const [previous] = await orm
      .select({ groups_json: st.groups_json })
      .from(st)
      .where(eq(st.user_id, userId))
      .orderBy(desc(sql`coalesce(${st.created_at}, 0)`))
      .limit(1);
    const admin = groups.includes(adminGroup());
    if (previous && admin !== (z.array(z.string()).parse(JSON.parse(previous.groups_json))).includes(adminGroup()))
      securityEvent(admin ? "admin.granted" : "admin.revoked", { actorId: userId, headers: requestHeaders, detail: `${options.proxyUser ? "proxy" : options.sso ? "SSO" : "directory"} group at sign-in` });
  }
  await orm.insert(sessionsTable).values({
    token: hash(token),
    user_id: userId,
    groups_json: JSON.stringify(groups),
    expires,
    created_at: now,
    remember: terms?.remember ? 1 : 0,
    sso: options.sso ? 1 : 0,
    app: terms?.app ? 1 : 0,
    last_seen: now,
    agent,
    // A sign-in proves the person now; a hand-off from an older browser
    // session does not (#audit F3).
    authenticated_at: options.authenticatedAt === undefined ? now : options.authenticatedAt,
    proxy_user: options.proxyUser || null,
  });
  // Signing in again on the same device (the session ran out, or the app
  // signs in anew): its app installations move over to the new session.
  if (previousToken && !demo) await carryOverSession(hash(previousToken), hash(token), userId);
  // A remembered session keeps its cookie until its latest possible end;
  // the server decides earlier whether it is still alive.
  return { token, maxAge: terms ? terms.maxAge : Math.max(60, Math.round((demo!.until - now) / 1000)) };
}
// The session a device signed in with before is replaced by a new one of the
// same person: the mobile app installations (device tokens for widgets,
// Live Activities and Shortcuts) and their push subscriptions are bound to
// the new session instead of dying with the old one, and the old session
// ends. A session of someone else on that device keeps its own (signing out
// or ending a session still removes them: ON DELETE CASCADE).
// One transaction: the devices move and the old session goes together.
export async function carryOverSession(previousHash: string, nextHash: string, userId: string) {
  if (previousHash === nextHash) return 0;
  return db.tx(async () => {
    const st = sessionsTable, md = mobileDevicesTable, ps = pushSubscriptionsTable;
    if (!(await orm.select({ one: sql`1` }).from(st).where(and(eq(st.token, previousHash), eq(st.user_id, userId))).limit(1)).length) return 0;
    const moved = await changes(orm.update(md).set({ session_token: nextHash }).where(and(eq(md.session_token, previousHash), eq(md.user_id, userId))));
    await orm.update(ps).set({ session_token: nextHash }).where(and(eq(ps.session_token, previousHash), eq(ps.user_id, userId)));
    // The watches issued from the app (#1471, modules/mobile/watch-tokens.ts) stay signed in with it.
    await db.run("UPDATE watch_tokens SET session_token=? WHERE session_token=? AND user_id=?", nextHash, previousHash, userId);
    await orm.delete(st).where(and(eq(st.token, previousHash), eq(st.user_id, userId)));
    return moved;
  });
}
export async function upsertUser(subject: string, name: string, email: string) {
  // Raw: whole-row reads of users (the User handed on).
  let user = await db.one<User>("SELECT * FROM users WHERE subject=?", subject);
  if (user?.disabled) throw new HttpError(403, "Dieses Konto ist deaktiviert.");
  if (!user) {
    const uid = id();
    await orm.insert(usersTable).values({ id: uid, subject, name, email });
    user = (await db.one<User>("SELECT * FROM users WHERE id=?", uid))!;
  } else
    await orm.update(usersTable).set({ name, email }).where(eq(usersTable.id, user.id));
  return user;
}
// Invitations waiting for an account whose address is confirmed: taken
// over at sign-in and when the app loads, so an account that already exists
// gets a later invitation too. SSO accounts take them over at sign-in, when
// the provider confirms the address.
// lower(column) = lower(address): invitations and their pages are kept by address, in any case.
const sameAddress = (column: AnyColumn, address: string | null) =>
  sql`lower(${column}) = lower(${address})`;
export async function acceptPendingInvites(userId: string) {
  // Raw: a whole-row read of users (the User handed on).
  const user = await one<User>("SELECT * FROM users WHERE id=?", userId);
  const iv = invitesTable, u = usersTable;
  if (!user || !(await orm.select({ one: sql`1` }).from(iv).where(sameAddress(iv.email, user.email)).limit(1)).length) return;
  // Only a confirmed address (by e-mail link, an administrator or the SSO
  // provider) proves it is this person's.
  if ((await orm.select({ one: sql`1` }).from(u).where(and(eq(u.id, userId), eq(u.email_verified, 1))).limit(1)).length) await acceptInvites(user, true);
}
export async function acceptInvites(user: User, emailVerified: boolean) {
  if (!emailVerified) return;
  // Raw: a whole-row read of invites (each Invite handed on).
  for (const inv of await all<Invite>("SELECT * FROM invites WHERE lower(email)=lower(?)", user.email)) await acceptInvite(user, inv);
}
export type Invite = { id: string; workspace_id: string; email: string; role: string; guest: number; group_ids?: string | null };
// One invitation for this person: membership (as guest when invited so),
// the groups chosen with it (#861, modules/workspaces/invite-groups.ts – also for a member
// already), the pages that waited for it, and a note in the inbox. Also right away
// when an owner invites an address whose account is confirmed (#320,
// member.invite in modules/api/api.ts). Returns whether the person was added.
export async function acceptInvite(user: Pick<User, "id">, inv: Invite) {
  let joined = false;
  // Two sign-ins at once (two devices, two instances) accept it once.
  await transaction(async () => {
    await lockMembership(inv.workspace_id);
    const iv = invitesTable;
    const [stored] = await orm.select({ group_ids: iv.group_ids }).from(iv).where(eq(iv.id, inv.id)).limit(1);
    if (!stored) return;
    const added = await changes(
      orm.insert(membersTable).values({ workspace_id: inv.workspace_id, user_id: user.id, role: inv.role }).onConflictDoNothing(),
    );
    // The person finds the workspace (or the shared page) in the inbox,
    // with "Öffnen" and "Verlassen" for a workspace (link workspace:<id>).
    if (added) {
      joined = true;
      const w = workspacesTable, u = usersTable, ig = inviteGrantsTable, p = pagesTable;
      const [ws] = await orm.select({ name: w.name }).from(w).where(eq(w.id, inv.workspace_id)).limit(1);
      const [by] = await orm.select({ id: u.id, name: u.name }).from(iv).innerJoin(u, eq(u.id, iv.created_by)).where(eq(iv.id, inv.id)).limit(1);
      const [page] = await orm
        .select({ id: p.id, title: p.title })
        .from(ig)
        .innerJoin(p, eq(p.id, ig.resource_id))
        .where(and(sameAddress(ig.email, inv.email), eq(ig.workspace_id, inv.workspace_id), isNull(p.deleted_at)))
        .limit(1);
      const sharedPage = inv.guest && page ? page : null;
      const [actor_id, subtype, severity, params, excerpt] = notificationFields(
        sharedPage
          ? { actorId: by?.id, subtype: "share", params: { actor: by?.name, page: sharedPage.title } }
          : { actorId: by?.id, subtype: "workspace_added", params: { actor: by?.name, workspace: ws?.name } },
      );
      await orm.insert(notificationsTable).values({
        id: id(),
        user_id: user.id,
        body: sharedPage
          ? `${by?.name || "Jemand"} hat „${sharedPage.title}“ mit dir geteilt`
          : `${by?.name || "Jemand"} hat dich zu „${ws?.name || ""}“ hinzugefügt`,
        page_id: page?.id ?? null,
        kind: "share",
        link: sharedPage ? null : `workspace:${inv.workspace_id}`,
        actor_id,
        subtype,
        severity,
        params,
        excerpt,
      });
    }
    // An existing membership is never downgraded to guest by an invite.
    if (added && inv.guest)
      await orm.insert(workspaceGuestsTable).values({ workspace_id: inv.workspace_id, user_id: user.id }).onConflictDoNothing();
    await addInviteGroups(user.id, inv.workspace_id, stored.group_ids, `invite:${inv.id}`);
    // Pages shared before the account existed (modules/workspaces/page-share.ts).
    const ig = inviteGrantsTable, p = pagesTable, g = grantsTable;
    const waiting = await orm
      .select({ resource_id: ig.resource_id, role: ig.role })
      .from(ig)
      .where(and(sameAddress(ig.email, inv.email), eq(ig.workspace_id, inv.workspace_id)));
    for (const grant of waiting) {
      const live = await orm
        .select({ one: sql`1` })
        .from(p)
        .where(and(eq(p.id, grant.resource_id), eq(p.workspace_id, inv.workspace_id), isNull(p.deleted_at)))
        .limit(1);
      if (!live.length) continue;
      await orm.delete(g).where(and(eq(g.resource_id, grant.resource_id), eq(g.user_id, user.id), eq(g.group_id, "")));
      await orm
        .insert(g)
        .values({ resource_id: grant.resource_id, user_id: user.id, group_id: "", role: grant.role, resource_kind: "page", workspace_id: inv.workspace_id });
    }
    await orm.delete(ig).where(and(sameAddress(ig.email, inv.email), eq(ig.workspace_id, inv.workspace_id)));
    await orm.delete(iv).where(eq(iv.id, inv.id));
  });
  return joined;
}
// The link from an invitation (?invite=…): whoever opens it signed in takes
// the invitation over, whatever their address – the link is the proof. This
// is the way in on instances without e-mail, where an address cannot be
// confirmed. Returns the workspace, or null for an unknown or used link.
const inviteTokenPattern = /^[A-Za-z0-9_-]{20,64}$/;
export { inviteTokenPattern };
export async function acceptInviteToken(user: User, token: string) {
  if (!inviteTokenPattern.test(token)) return null;
  // Raw: a whole-row read of invites (the Invite handed on).
  const inv = await one<Invite>("SELECT * FROM invites WHERE token=?", token);
  if (!inv) return null;
  await acceptInvite(user, inv);
  return inv.workspace_id;
}
export { inviteToken } from "@/modules/workspaces/invite-token";
// Changes that do not pass checkOrigin (tokens in the address: webhooks,
// inbound mail, Git, CalDAV) call this themselves.
export async function refuseWhileReadOnly(req: Request) {
  let path = "";
  try {
    path = new URL(req.url).pathname;
  } catch {}
  const refusal = await readOnlyRefusal(path);
  if (refusal) throw new HttpError(423, refusal);
}
export async function checkOrigin(req: Request) {
  // Every change passes here: while the instance moves (modules/admin/instance-move.ts)
  // it is read-only, for API tokens as well. 423, not 503: a final answer
  // the offline queue does not retry.
  await refuseWhileReadOnly(req);
  // Browsers never add a bearer token on their own, so such requests cannot
  // be forged by another site (the cookie is ignored for them).
  if (req.headers.get("authorization")?.startsWith("Bearer fp_")) return;
  const origin = req.headers.get("origin");
  // The address for public pages (PUBLIC_PAGES_URL, #819) sends only to the
  // public APIs: shares, forms and reports.
  const publicPages = publicPagesOrigin();
  if (publicPages && origin === publicPages && isPublicApiPath(new URL(req.url).pathname)) return;
  // A further address of the app (APP_ALIASES, #1127, modules/instance/branding-hosts.ts):
  // only for requests that arrive on that address itself.
  if (aliasOriginAllowed(origin, req.headers.get("host"))) return;
  if (origin !== new URL(appUrl()).origin) {
    securityEvent("request.origin", { headers: req.headers, detail: `${origin || "no origin"} → ${new URL(req.url).pathname}` });
    throw new HttpError(403, "Ungültiger Anfrageursprung.");
  }
}

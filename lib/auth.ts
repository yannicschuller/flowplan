import { cookies, headers } from "next/headers";
import { randomBytes, createHash } from "node:crypto";
import { all, id, lockMembership, one, run, transaction } from "./db";
import { db } from "./db-driver";
import type { Identity, User } from "./types";
import { isPublicApiPath, publicPagesOrigin } from "./public-pages";
import { aliasOriginAllowed } from "./branding-hosts";
import { identityFromApiToken } from "./api-tokens";
import { needsTwoFactorSetup } from "./two-factor-policy";
import { recordOpsEvent } from "./ops-events";
import { blockedRequest, securityEvent } from "./security-events";
import { noteActive } from "./metrics";
import { noteRequestCaller, noteRequestUpstream, requestContext, type RequestContext } from "./request-context";
import { readOnlyRefusal } from "./instance-read-only";
import { rememberPolicy, rememberedEnd, sessionTerms } from "./session-policy";
import { proxySessionEnds } from "./proxy-auth-config";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "./notification-fields";
import { addInviteGroups } from "./invite-groups";
export const cookieName = "flowplan_session";
export const appUrl = () => process.env.APP_URL || "http://localhost:3000";
export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export function adminGroup() {
  return process.env.OIDC_ADMIN_GROUP || "flowplan-admins";
}
// Who is an administrator, for the lists of the administration: the group
// of their latest sign-in (SSO, local accounts and LDAP all write it into
// the session), else the flag of a local or directory account. Accounts
// without a session since then keep the last state they signed in with.
// Read once per GET request (the administration's pages ask several of
// their parts, lib/unconfirmed-deletion.ts, lib/security-admin.ts …);
// a request that writes may change who is an administrator, so it reads
// anew each time, as does work outside a request.
const adminIdsOfRequest = new WeakMap<RequestContext, Promise<string[]>>();
export async function adminUserIds(): Promise<string[]> {
  const context = requestContext();
  if (!context || context.method !== "GET") return await readAdminUserIds();
  let found = adminIdsOfRequest.get(context);
  if (!found) {
    found = readAdminUserIds();
    adminIdsOfRequest.set(context, found);
    found.catch(() => adminIdsOfRequest.delete(context));
  }
  return [...(await found)];
}
async function readAdminUserIds(): Promise<string[]> {
  // The group as a JSON string inside the list; % and _ in its name are
  // literal characters, not LIKE wildcards.
  const needle = `%${JSON.stringify(adminGroup()).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return (await all<{ id: string }>(
    `SELECT u.id FROM users u WHERE u.disabled=0 AND (
       (SELECT s.groups_json FROM sessions s WHERE s.user_id=u.id ORDER BY COALESCE(s.created_at,0) DESC, s.expires DESC LIMIT 1) LIKE ? ESCAPE '\\'
       OR EXISTS (SELECT 1 FROM local_accounts a WHERE a.user_id=u.id AND a.is_admin=1)
       OR EXISTS (SELECT 1 FROM ldap_accounts l WHERE l.user_id=u.id AND l.is_admin=1))`,
    needle,
  )).map((r) => r.id);
}
export function extractGroups(claims: Record<string, unknown>): string[] {
  const val = (process.env.OIDC_GROUPS_CLAIM || "groups")
    .split(".")
    .reduce<unknown>(
      (a, k) =>
        a && typeof a === "object"
          ? (a as Record<string, unknown>)[k]
          : undefined,
      claims,
    );
  return Array.isArray(val)
    ? val.filter((g): g is string => typeof g === "string")
    : [];
}
// How long sessions last: lib/session-policy.ts (Administration → Anmeldung
// & SSO → Sitzungen, else SESSION_* in the environment).
export { rememberPolicy, sessionHours, isAppAgent } from "./session-policy";
type SessionUse = { token: string; expires: number; created_at: number | null; remember: number; sso: number; app?: number; last_seen: number | null; demo_until?: number | null };
// A session in use: a remembered one lives on (written at most every few
// minutes; turning the option off on the instance ends the sliding), every
// other one notes when it was last used. Called for the cookie and for the
// apps' device tokens (lib/mobile-devices.ts), so widgets that refresh in the
// background keep the session of their app alive like the app itself.
export async function touchSession(s: SessionUse, now = Date.now()) {
  if (s.demo_until) return;
  const policy = s.remember ? (await rememberPolicy(s.app ? "app" : "browser")) : null;
  const stale = now - (s.last_seen || 0) > 5 * 60_000;
  if (policy && s.created_at) {
    const next = Math.min(now + policy.idleHours * 3_600_000, rememberedEnd(s.created_at, !!s.sso, policy));
    if (next - s.expires > 5 * 60_000) {
      await db.run("UPDATE sessions SET expires=?,last_seen=? WHERE token=?", next, now, s.token);
      return;
    }
  }
  if (stale) await db.run("UPDATE sessions SET last_seen=? WHERE token=?", now, s.token);
}
// requestHeaders: the request the session came with. A session that the
// sign-in through the reverse proxy created (lib/proxy-auth.ts) ends when
// the proxy no longer names its person – signed out or switched at the
// portal. Other sessions do not depend on those headers.
export async function identityFromToken(token: string, requestHeaders?: Headers): Promise<Identity | null> {
  const now = Date.now();
  const s = await db.one<User & { groups_json: string; expires: number; created_at_s: number | null; remember: number; sso: number; app: number; last_seen: number | null; proxy_user: string | null }>(
    "SELECT u.*,s.groups_json,s.expires,s.created_at created_at_s,s.remember,s.sso,s.app,s.last_seen,s.proxy_user FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.disabled=0",
    hash(token),
    now,
  );
  if (!s) return null;
  if (s.proxy_user && requestHeaders && proxySessionEnds(s.proxy_user, requestHeaders)) {
    await db.run("DELETE FROM sessions WHERE token=?", hash(token));
    return null;
  }
  const groups = JSON.parse(s.groups_json) as string[];
  await touchSession({ token: hash(token), expires: s.expires, created_at: s.created_at_s, remember: s.remember, sso: s.sso, app: s.app, last_seen: s.last_seen, demo_until: s.demo_until }, now);
  // Active people per hour (lib/metrics.ts): counted in memory, never stored.
  if (!s.demo_until) noteActive(s.id, now);
  // Demo sessions live on while used: 45 minutes after the last request,
  // never beyond the end of the demo.
  if (s.demo_until) {
    const next = Math.min(Date.now() + 45 * 60_000, s.demo_until);
    if (next - s.expires > 60_000)
      await db.run("UPDATE sessions SET expires=? WHERE token=?", next, hash(token));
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
    ...(!s.demo_until && await needsTwoFactorSetup(s.id) ? { twoFactorSetup: true } : {}),
    // Spaces with protected pages unlock per session (#950).
    unlockKey: sessionUnlockKey(hash(token)),
  };
}
// The stored hash of the session cookie a request carries: what an office
// editor opened from this session is tied to (#1664, lib/office-sessions.ts).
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
  const groups = JSON.parse(s.groups_json) as string[];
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
    ...(!s.demo_until && (await needsTwoFactorSetup(s.id)) ? { twoFactorSetup: true } : {}),
    unlockKey: sessionUnlockKey(sessionHash),
  };
}
// The key the unlocked spaces of a session are kept under (#950): derived
// from the stored hash of its token, so neither the cookie nor the stored
// session can be told from it.
export function sessionUnlockKey(sessionHash: string) {
  return createHash("sha256").update(`space-unlock:${sessionHash}`).digest("base64url");
}
export async function currentUser() {
  const user = await currentIdentity();
  // The caller's role only, for the error details (lib/request-context.ts).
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
  await db.run("DELETE FROM sessions WHERE user_id=? AND token<>?", userId, token ? hash(token) : "");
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
  // this sign-in its own (lib/app-devices.ts: the hand-off or its device key).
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
  // Sign-in through the reverse proxy (lib/proxy-auth.ts): the user name the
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
// through the reverse proxy (lib/proxy-auth.ts), which runs in proxy.ts
// without next/headers. previousToken: the session cookie the device had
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
    await db.run("UPDATE users SET last_login_at=? WHERE id=?", now, userId);
    // Counted for the sign-in chart of the monitoring (lib/admin-ops.ts).
    recordOpsEvent("login_success", now);
  }
  const agent = (requestHeaders.get("user-agent") || "").slice(0, 300);
  // How long it lasts (lib/session-policy.ts): the desktop and mobile apps
  // stay signed in unless the instance says otherwise – when they proved the
  // sign-in theirs; the user agent alone does not.
  const terms = demo ? null : (await sessionTerms({ app: !!options.app, remember: options.remember, sso: options.sso }, now));
  const expires = terms ? terms.expires : demo!.expires;
  // A security event (lib/security-events.ts): the detection compares it
  // with earlier sign-ins and failures of the same account.
  if (!demo) {
    const email = (await db.one<{ email: string }>("SELECT email FROM users WHERE id=?", userId))?.email || "";
    securityEvent("login.success", { actorId: userId, subject: email, headers: requestHeaders, detail: options.proxyUser ? "proxy" : options.sso ? "sso" : "" });
    // Admin rights that came with this sign-in (SSO or directory group) and
    // were not there at the previous one.
    const previous = await db.one<{ groups_json: string }>("SELECT groups_json FROM sessions WHERE user_id=? ORDER BY COALESCE(created_at,0) DESC LIMIT 1", userId);
    const admin = groups.includes(adminGroup());
    if (previous && admin !== (JSON.parse(previous.groups_json) as string[]).includes(adminGroup()))
      securityEvent(admin ? "admin.granted" : "admin.revoked", { actorId: userId, headers: requestHeaders, detail: `${options.proxyUser ? "proxy" : options.sso ? "SSO" : "directory"} group at sign-in` });
  }
  await db.run(
    "INSERT INTO sessions(token,user_id,groups_json,expires,created_at,remember,sso,app,last_seen,agent,authenticated_at,proxy_user) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    hash(token),
    userId,
    JSON.stringify(groups),
    expires,
    now,
    terms?.remember ? 1 : 0,
    options.sso ? 1 : 0,
    terms?.app ? 1 : 0,
    now,
    agent,
    // A sign-in proves the person now; a hand-off from an older browser
    // session does not (#audit F3).
    options.authenticatedAt === undefined ? now : options.authenticatedAt,
    options.proxyUser || null,
  );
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
    if (!(await db.one("SELECT 1 FROM sessions WHERE token=? AND user_id=?", previousHash, userId))) return 0;
    const moved = (await db.run("UPDATE mobile_devices SET session_token=? WHERE session_token=? AND user_id=?", nextHash, previousHash, userId)).changes;
    await db.run("UPDATE push_subscriptions SET session_token=? WHERE session_token=? AND user_id=?", nextHash, previousHash, userId);
    // The watches issued from the app (#1471, lib/watch-tokens.ts) stay signed in with it.
    await db.run("UPDATE watch_tokens SET session_token=? WHERE session_token=? AND user_id=?", nextHash, previousHash, userId);
    await db.run("DELETE FROM sessions WHERE token=? AND user_id=?", previousHash, userId);
    return moved;
  });
}
export async function upsertUser(subject: string, name: string, email: string) {
  let user = await db.one<User>("SELECT * FROM users WHERE subject=?", subject);
  if (user?.disabled) throw new HttpError(403, "Dieses Konto ist deaktiviert.");
  if (!user) {
    const uid = id();
    await db.run(
      "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
      uid,
      subject,
      name,
      email,
    );
    user = (await db.one<User>("SELECT * FROM users WHERE id=?", uid))!;
  } else
    await db.run("UPDATE users SET name=?,email=? WHERE id=?", name, email, user.id);
  return user;
}
// Invitations waiting for an account whose address is confirmed: taken
// over at sign-in and when the app loads, so an account that already exists
// gets a later invitation too. SSO accounts take them over at sign-in, when
// the provider confirms the address.
export async function acceptPendingInvites(userId: string) {
  const user = await one<User>("SELECT * FROM users WHERE id=?", userId);
  if (!user || !(await one("SELECT 1 FROM invites WHERE lower(email)=lower(?)", user.email))) return;
  // Only a confirmed address (by e-mail link, an administrator or the SSO
  // provider) proves it is this person's.
  if (await one("SELECT 1 FROM users WHERE id=? AND email_verified=1", userId)) await acceptInvites(user, true);
}
export async function acceptInvites(user: User, emailVerified: boolean) {
  if (!emailVerified) return;
  for (const inv of await all<Invite>("SELECT * FROM invites WHERE lower(email)=lower(?)", user.email)) await acceptInvite(user, inv);
}
export type Invite = { id: string; workspace_id: string; email: string; role: string; guest: number; group_ids?: string | null };
// One invitation for this person: membership (as guest when invited so),
// the groups chosen with it (#861, lib/invite-groups.ts – also for a member
// already), the pages that waited for it, and a note in the inbox. Also right away
// when an owner invites an address whose account is confirmed (#320,
// member.invite in lib/api.ts). Returns whether the person was added.
export async function acceptInvite(user: Pick<User, "id">, inv: Invite) {
  let joined = false;
  // Two sign-ins at once (two devices, two instances) accept it once.
  await transaction(async () => {
    await lockMembership(inv.workspace_id);
    const stored = await one<{ group_ids: string | null }>("SELECT group_ids FROM invites WHERE id=?", inv.id);
    if (!stored) return;
    const added = (await run(
      "INSERT INTO members VALUES(?,?,?) ON CONFLICT DO NOTHING",
      inv.workspace_id,
      user.id,
      inv.role,
    )).changes;
    // The person finds the workspace (or the shared page) in the inbox,
    // with "Öffnen" and "Verlassen" for a workspace (link workspace:<id>).
    if (added) {
      joined = true;
      const ws = await one<{ name: string }>("SELECT name FROM workspaces WHERE id=?", inv.workspace_id);
      const by = await one<{ id: string; name: string }>("SELECT u.id,u.name FROM invites i JOIN users u ON u.id=i.created_by WHERE i.id=?", inv.id);
      const page = await one<{ id: string; title: string }>(
        "SELECT p.id,p.title FROM invite_grants g JOIN pages p ON p.id=g.resource_id WHERE lower(g.email)=lower(?) AND g.workspace_id=? AND p.deleted_at IS NULL",
        inv.email,
        inv.workspace_id,
      );
      const sharedPage = inv.guest && page ? page : null;
      await run(
        `INSERT INTO notifications(id,user_id,body,page_id,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,'share',?,${NOTIFICATION_FIELD_VALUES})`,
        id(),
        user.id,
        sharedPage
          ? `${by?.name || "Jemand"} hat „${sharedPage.title}“ mit dir geteilt`
          : `${by?.name || "Jemand"} hat dich zu „${ws?.name || ""}“ hinzugefügt`,
        page?.id ?? null,
        sharedPage ? null : `workspace:${inv.workspace_id}`,
        ...notificationFields(
          sharedPage
            ? { actorId: by?.id, subtype: "share", params: { actor: by?.name, page: sharedPage.title } }
            : { actorId: by?.id, subtype: "workspace_added", params: { actor: by?.name, workspace: ws?.name } },
        ),
      );
    }
    // An existing membership is never downgraded to guest by an invite.
    if (added && inv.guest)
      await run(
        "INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?) ON CONFLICT DO NOTHING",
        inv.workspace_id,
        user.id,
      );
    // Already here as a guest: the role caps what is shared with them
    // (as lib/page-share.ts sharePage), so it follows the invitation.
    if (!added && inv.guest && inv.role === "editor")
      await run(
        "UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=? AND role='viewer' AND EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=members.workspace_id AND g.user_id=members.user_id)",
        inv.workspace_id,
        user.id,
      );
    const by = added ? null : await one<{ id: string; name: string }>("SELECT u.id,u.name FROM invites i JOIN users u ON u.id=i.created_by WHERE i.id=?", inv.id);
    await addInviteGroups(user.id, inv.workspace_id, stored.group_ids, `invite:${inv.id}`);
    // Pages shared before the account existed (lib/page-share.ts).
    for (const g of await all<{ resource_id: string; role: string }>(
      "SELECT resource_id,role FROM invite_grants WHERE lower(email)=lower(?) AND workspace_id=?",
      inv.email,
      inv.workspace_id,
    )) {
      const page = await one<{ title: string }>("SELECT title FROM pages WHERE id=? AND workspace_id=? AND deleted_at IS NULL", g.resource_id, inv.workspace_id);
      if (!page) continue;
      await run("DELETE FROM grants WHERE resource_id=? AND user_id=? AND group_id=''", g.resource_id, user.id);
      await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,?,?,'page',?)", g.resource_id, user.id, "", g.role, inv.workspace_id);
      // Who just joined hears of it with the workspace (above); who was here
      // already hears of each page, as when it is shared directly.
      if (!added)
        await run(
          `INSERT INTO notifications(id,user_id,body,page_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,'share',${NOTIFICATION_FIELD_VALUES})`,
          id(),
          user.id,
          `${by?.name || "Jemand"} hat „${page.title}“ mit dir geteilt`,
          g.resource_id,
          ...notificationFields({ actorId: by?.id, subtype: "share", params: { actor: by?.name, page: page.title } }),
        );
    }
    await run("DELETE FROM invite_grants WHERE lower(email)=lower(?) AND workspace_id=?", inv.email, inv.workspace_id);
    await run("DELETE FROM invites WHERE id=?", inv.id);
  });
  return joined;
}
// The link from an invitation (?invite=…): whoever opens it signed in takes
// the invitation over, whatever their address – the link is the proof. This
// is the way in on instances without e-mail, where an address cannot be
// confirmed. Returns the workspace, or null for an unknown or used link.
export const inviteTokenShape = /^[A-Za-z0-9_-]{20,64}$/;
export async function acceptInviteToken(user: User, token: string) {
  if (!inviteTokenShape.test(token)) return null;
  const inv = await one<Invite>("SELECT * FROM invites WHERE token=?", token);
  if (!inv) return null;
  await acceptInvite(user, inv);
  return inv.workspace_id;
}
export const inviteToken = () => randomBytes(24).toString("base64url");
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
// A third-party service that failed (#514): its kind ("ai", "oembed",
// "calendar" …) and, where known, its host (a URL is cut to its host).
export type Upstream = { service: string; host?: string | URL | null };
export type UpstreamMark = { service: string; host: string };
const SERVICE = /^[a-z][a-z0-9-]{0,31}$/;
// Only the host: no path, no credentials, no port; IP addresses (a
// person's own server) as "[IP]".
export function upstreamHost(host: string | URL | null | undefined): string {
  let name = "";
  try {
    name = host instanceof URL ? host.hostname : String(host || "").includes("://") ? new URL(String(host)).hostname : String(host || "").split(/[/:?#]/)[0];
  } catch {
    name = "";
  }
  name = name.replace(/^\[|\]$/g, "").toLowerCase();
  if (/^[\d.]+$/.test(name) || name.includes(":")) return name ? "[IP]" : "";
  return /^[a-z0-9.-]{1,253}$/.test(name) ? name : "";
}
export class HttpError extends Error {
  // Set when a third-party service failed, not Flowplan (#514): the
  // monitoring counts such an answer apart from the server errors.
  upstream?: UpstreamMark;
  constructor(
    public status: number,
    message: string,
    upstream?: Upstream,
  ) {
    super(message);
    // Every limit that refuses with 429 counts for the operations dashboard.
    if (status === 429) recordOpsEvent("rate_limited");
    if (upstream && status >= 500) {
      this.upstream = { service: SERVICE.test(upstream.service) ? upstream.service : "other", host: upstreamHost(upstream.host) };
      noteRequestUpstream({ status, ...this.upstream, message });
    }
  }
}
// A third-party service failed (the AI provider, a linked site, the image
// search, a calendar server …): 502 by default, 503/504 where that fits.
export const upstreamError = (message: string, service: string, host?: string | URL | null, status: 502 | 503 | 504 = 502) => new HttpError(status, message, { service, host });
// An HttpError that reports a third-party failure.
export const isUpstreamError = (error: unknown): error is HttpError & { upstream: UpstreamMark } => error instanceof HttpError && !!error.upstream;
export async function checkOrigin(req: Request) {
  // Every change passes here: while the instance moves (lib/instance-move.ts)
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
  // A further address of the app (APP_ALIASES, #1127, lib/branding-hosts.ts):
  // only for requests that arrive on that address itself.
  if (aliasOriginAllowed(origin, req.headers.get("host"))) return;
  if (origin !== new URL(appUrl()).origin) {
    securityEvent("request.origin", { headers: req.headers, detail: `${origin || "no origin"} → ${new URL(req.url).pathname}` });
    throw new HttpError(403, "Ungültiger Anfrageursprung.");
  }
}

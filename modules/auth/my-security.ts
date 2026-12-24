// Settings → Sicherheitscheck: the security of one's own account – what is
// set up and what is missing (second factor, passkeys, recovery codes,
// devices, tokens, notices), what one has shared (links, public pages,
// people with access to one's pages), the HTML files whose scripts always
// run for one (#425, added by the route: RememberedHtmlFile) and the latest sign-ins and
// changes of the account (modules/auth/security-events.ts).
import { and, asc, count as countRows, desc, eq, gt, gte, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { apiTokensTable } from "@/modules/platform/db-schema/api-tokens";
import { grantsTable } from "@/modules/platform/db-schema/grants";
import { inviteGrantsTable } from "@/modules/platform/db-schema/invite-grants";
import { localAccountsTable } from "@/modules/platform/db-schema/local-accounts";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { passkeysTable } from "@/modules/platform/db-schema/passkeys";
import { recordSharesTable } from "@/modules/platform/db-schema/record-shares";
import { securityEventsTable } from "@/modules/platform/db-schema/security-events";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { shareLinksTable } from "@/modules/platform/db-schema/share-links";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { hash, sessionPublicId } from "./auth";
import { HttpError } from "@/modules/platform/http-error";
import { isLocalAccount } from "./local-auth";
import { isLdapAccount } from "./ldap-auth";
import { twoFactorStatus } from "./two-factor";
import { notificationPrefs } from "@/modules/notifications/notification-prefs";
import { deviceLabel } from "@/modules/shared/device-name";
import { subjectHash } from "./security-events";
import type { Identity } from "@/modules/shared/types";
import { ct } from "@/modules/platform/content-locale";

const DAY = 86_400_000;
export type CheckState = "ok" | "todo" | "info";
export type SecurityCheck = {
  id: string;
  state: CheckState;
  // Where the fix is (a settings anchor) or what the page does itself.
  anchor?: string;
  count?: number;
};

// The kinds of security events the page lists.
const ACTIVITY_KINDS = ['login.success','login.failure','login.refused','login.new_device','session.revoked','account.password','account.password_reset','account.passkey_added','account.passkey_removed','account.passkey_app_link','account.passkey_app_link_used','account.2fa_on','account.2fa_off','account.token_created','account.token_revoked','account.webdav_created','account.webdav_revoked','account.messenger_added','account.messenger_removed','account.email_change_requested','account.email_change_cancelled','account.email_changed','account.reactivated','admin.granted','admin.revoked','share.public','data.export'];

export async function mySecurity(user: Identity, currentToken: string | undefined, now = Date.now()) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht möglich.");
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar.");
  const local = await isLocalAccount(user.id);
  const ldap = await isLdapAccount(user.id);
  const factor = local ? (await twoFactorStatus(user.id)) : null;
  const pk = passkeysTable, la = localAccountsTable;
  const passkeys = local ? Number((await orm.select({ n: countRows() }).from(pk).where(eq(pk.user_id, user.id)))[0]?.n || 0) : 0;
  const unconfirmed =
    local && !!(await orm.select({ one: sql`1` }).from(la).where(and(eq(la.user_id, user.id), eq(la.email_verified, 0))).limit(1)).length;

  // Devices: how many, and which have not been used for a month.
  const current = currentToken ? hash(currentToken) : "";
  const se = sessionsTable;
  const sessions = await orm
    .select({ token: se.token, created_at: se.created_at, last_seen: se.last_seen, agent: se.agent })
    .from(se)
    .where(and(eq(se.user_id, user.id), gt(se.expires, now)));
  const stale = sessions.filter((s) => s.token !== current && (s.last_seen ?? s.created_at ?? 0) < now - 30 * DAY);

  // API tokens: without end, or not used for three months.
  const at = apiTokensTable;
  const tokens = await orm
    .select({ id: at.id, name: at.name, scope: at.scope, created_at: at.created_at, last_used_at: at.last_used_at, expires_at: at.expires_at })
    .from(at)
    .where(and(eq(at.user_id, user.id), or(isNull(at.expires_at), gt(at.expires_at, now))));
  const idleTokens = tokens.filter((t) => (t.last_used_at ?? t.created_at) < now - 90 * DAY);
  const endlessTokens = tokens.filter((t) => !t.expires_at);

  // What this person shared.
  const l = shareLinksTable, p = pagesTable;
  const links = await orm
    .select({
      token: l.token,
      name: l.name,
      role: l.role,
      root_id: l.root_id,
      title: p.title,
      created_at: l.created_at,
      include_children: l.include_children,
      password: sql<number>`${isNotNull(l.password_hash)}`,
      expires_at: l.expires_at,
    })
    .from(l)
    .innerJoin(p, eq(p.id, l.root_id))
    .where(and(eq(l.created_by, user.id), isNull(p.deleted_at), or(isNull(l.expires_at), gt(l.expires_at, now))))
    .orderBy(desc(l.created_at))
    .limit(200);
  // Links of single records (#231, modules/publishing/record-share.ts), revoked with
  // "record.share.revoke" (rowId).
  const rs = recordSharesTable;
  const recordLinks = await orm
    .select({
      token: rs.token,
      name: rs.name,
      role: rs.role,
      page_id: rs.page_id,
      row_id: rs.row_id,
      title: p.title,
      created_at: rs.created_at,
      password: sql<number>`${isNotNull(rs.password_hash)}`,
      expires_at: rs.expires_at,
    })
    .from(rs)
    .innerJoin(p, eq(p.id, rs.page_id))
    .where(and(eq(rs.created_by, user.id), eq(rs.kind, "link"), isNull(p.deleted_at), or(isNull(rs.expires_at), gt(rs.expires_at, now))))
    .orderBy(desc(rs.created_at))
    .limit(200);
  const openEditorLinks = [...links, ...recordLinks].filter((l) => l.role === "editor" && !l.password && !l.expires_at);
  const published = await orm
    .select({ id: p.id, title: p.title, updated_at: p.updated_at })
    .from(p)
    .where(and(eq(p.created_by, user.id), isNotNull(p.public_token), isNull(p.deleted_at)))
    .orderBy(desc(p.updated_at))
    .limit(200);
  // People (and pending invitations) with their own access to pages this
  // person created – not the whole workspace.
  const g = grantsTable, u = usersTable, wg = workspaceGuestsTable, ig = inviteGrantsTable;
  const people = [
    ...(await orm
      .select({
        page_id: p.id,
        title: p.title,
        user_id: u.id,
        name: u.name,
        email: u.email,
        role: g.role,
        guest: sql<number>`exists(select 1 from ${wg} where ${wg.workspace_id} = ${p.workspace_id} and ${wg.user_id} = ${u.id})`,
      })
      .from(g)
      .innerJoin(p, and(eq(p.id, g.resource_id), eq(g.resource_kind, "page"), eq(g.workspace_id, p.workspace_id)))
      .innerJoin(u, eq(u.id, g.user_id))
      .where(and(eq(p.created_by, user.id), eq(g.group_id, ""), ne(g.user_id, user.id), isNull(p.deleted_at)))
      .orderBy(asc(p.title))
      .limit(300)).map((r) => ({ pageId: r.page_id, page: r.title, userId: r.user_id, email: r.email, name: r.name, role: r.role, guest: !!r.guest, pending: false })),
    ...(await orm
      .select({ page_id: p.id, title: p.title, email: ig.email, role: ig.role })
      .from(ig)
      .innerJoin(p, eq(p.id, ig.resource_id))
      .where(and(eq(p.created_by, user.id), isNull(p.deleted_at)))
      .orderBy(asc(p.title))
      .limit(100)).map((r) => ({ pageId: r.page_id, page: r.title, userId: "", email: r.email, name: "", role: r.role, guest: true, pending: true })),
  ];

  // Sign-ins and changes of the account, and failed attempts with its address.
  const subject = await subjectHash(user.email || "");
  const ev = securityEventsTable;
  const activity = await orm
    .select({ id: ev.id, at: ev.at, kind: ev.kind, network: ev.network, country: ev.country, device: ev.device, detail: ev.detail })
    .from(ev)
    .where(
      and(
        gte(ev.at, now - 30 * DAY),
        or(eq(ev.actor_id, user.id), and(ne(ev.subject_key, ""), eq(ev.subject_key, subject))),
        inArray(ev.kind, ACTIVITY_KINDS),
      ),
    )
    .orderBy(desc(ev.id))
    .limit(40);
  const failures = Number(
    (
      await orm
        .select({ n: countRows() })
        .from(ev)
        .where(and(ne(ev.subject_key, ""), eq(ev.subject_key, subject), inArray(ev.kind, ["login.failure", "login.refused"]), gte(ev.at, now - 30 * DAY)))
    )[0]?.n || 0,
  );

  const prefs = (await notificationPrefs(user)).security;
  const secondFactor = !!factor && (factor.enabled || factor.passkey);
  const checks: SecurityCheck[] = [];
  if (local) {
    checks.push({ id: "second-factor", state: secondFactor ? "ok" : "todo", anchor: "two-factor" });
    checks.push({ id: "passkey", state: passkeys ? "ok" : "todo", anchor: "passkeys", count: passkeys });
    if (factor?.enabled) checks.push({ id: "recovery", state: factor.recoveryLeft >= 3 ? "ok" : "todo", anchor: "two-factor", count: factor.recoveryLeft });
    if (unconfirmed) checks.push({ id: "email", state: "todo", anchor: "profile" });
  } else checks.push({ id: ldap ? "directory" : "provider", state: "info" });
  checks.push({ id: "devices", state: stale.length ? "todo" : "ok", anchor: "sessions", count: stale.length });
  if (tokens.length) checks.push({ id: "tokens", state: idleTokens.length || endlessTokens.length ? "todo" : "ok", count: idleTokens.length + endlessTokens.length });
  checks.push({ id: "links", state: openEditorLinks.length ? "todo" : "ok", count: openEditorLinks.length });
  checks.push({ id: "notices", state: prefs.email || prefs.push ? "ok" : "todo" });
  checks.push({ id: "failures", state: failures >= 5 ? "todo" : failures ? "info" : "ok", count: failures });

  return {
    account: { kind: local ? ("local" as const) : ldap ? ("ldap" as const) : ("sso" as const), email: user.email },
    checks,
    sessions: {
      count: sessions.length,
      stale: stale.map((s) => ({ id: sessionPublicId(s.token), device: deviceLabel(s.agent || ""), lastSeen: s.last_seen ?? s.created_at })),
    },
    tokens: tokens.map((t) => ({
      id: t.id,
      name: t.name,
      scope: t.scope,
      lastUsedAt: t.last_used_at,
      expiresAt: t.expires_at,
      idle: (t.last_used_at ?? t.created_at) < now - 90 * DAY,
    })),
    links: [
      ...links.map((l) => ({
      token: l.token,
      pageId: l.root_id,
      page: l.title,
      name: l.name,
      role: l.role,
      subpages: !!l.include_children,
      password: !!l.password,
      expiresAt: l.expires_at,
      createdAt: l.created_at,
      rowId: undefined,
    })),
      ...recordLinks.map((l) => ({
        token: l.token,
        pageId: l.page_id,
        page: `${l.title} · ${ct("Eintrag", "Record||database noun")}`,
        name: l.name,
        role: l.role,
        subpages: false,
        password: !!l.password,
        expiresAt: l.expires_at,
        createdAt: new Date(l.created_at).toISOString().replace("T", " ").slice(0, 19),
        rowId: l.row_id,
      })),
    ],
    published: published.map((p) => ({ pageId: p.id, page: p.title })),
    people,
    activity,
  };
}
// The HTML files whose scripts always run for the person (#425): read by
// modules/viewers/html-scripts-trust.ts htmlScriptsList, which the route adds
// (app/api/[...path]/handler.ts), so auth does not import the viewers.
export type RememberedHtmlFile = { fileId: string; name: string; pageId: string; page: string; at: number; available: boolean };
export type MySecurity = Awaited<ReturnType<typeof mySecurity>> & { htmlScripts: RememberedHtmlFile[] };

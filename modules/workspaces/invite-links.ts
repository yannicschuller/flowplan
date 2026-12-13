// Invitation links for several people (#320): an owner creates a link with a
// role (editor or viewer, optionally as guest – never owner), an expiry
// (24 hours, 7 or 30 days) and an optional number of joins. Whoever opens it
// signs in or signs up – also while sign-ups are closed (modules/auth/local-auth.ts
// register) – and joins the workspace with the link's role.
//
// Security:
// - the token is 32 random bytes (256 bit, base64url). The database keeps
//   its SHA-256 for the lookup, compared once more in constant time, and a
//   sealed copy (AES-256-GCM, modules/platform/secrets.ts, bound to the link's id) so
//   owners can copy the link again. A database copy alone opens no link; a
//   backup restored without the secrets key just cannot show "Copy" any more.
// - the token never goes into a log or a security event; events name the
//   link's id.
// - joining is limited per person and per address, takes the workspace's
//   membership lock and counts a join with a conditional update, so two
//   joins at once cannot pass the limit. Joining as a member already is a
//   no-op and costs no use.
// - administrators switch links off for the instance (Administration →
//   Anmeldung & SSO, instance setting inviteLinks); FLOWPLAN_INVITE_LINKS=off
//   in the environment wins. Switched off, existing links do not open.
// - a link may carry workspace groups (#861, modules/workspaces/invite-groups.ts): whoever
//   joins through it – or opens it as a member already – is added to them
//   in the join's transaction. They are fixed with the link: to change
//   them, revoke the link and create a new one.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { and, count, desc, eq, getTableColumns, gt, isNull, lt, or, sql } from "drizzle-orm";
import { id, lockMembership, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { inviteLinksTable } from "@/modules/platform/db-schema/invite-links";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { hash } from "@/modules/platform/hash";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { allow, limitInviter } from "@/modules/platform/action-limits";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { openSecret, sealSecret } from "@/modules/platform/secrets";
import { securityEvent } from "@/modules/platform/security-recorder";
import { addInviteGroups, chosenInviteGroups, inviteGroupIdsInput, inviteGroupNames, storedInviteGroups, workspaceGroupMap } from "./invite-groups";
import type { User } from "@/modules/shared/types";

export const INVITE_LINK_EXPIRY = { "24h": 24, "7d": 7 * 24, "30d": 30 * 24 } as const;
export type InviteLinkExpiry = keyof typeof INVITE_LINK_EXPIRY;
// Links per workspace that may be open at the same time.
export const MAX_ACTIVE_LINKS = 50;
// Expired or revoked links stay visible in no list; their rows go after this.
const KEEP_ENDED_MS = 30 * 24 * 3_600_000;
export const inviteLinkPattern = /^[A-Za-z0-9_-]{43}$/;
const aad = (linkId: string) => `invite-link:${linkId}`;
export const inviteLinkUrl = (token: string) => `${appUrl().replace(/\/$/, "")}/?join=${token}`;

export const inviteLinksForcedOff = () => /^(off|false|0|no)$/i.test(process.env.FLOWPLAN_INVITE_LINKS?.trim() || "");
export async function inviteLinksEnabled() {
  return !inviteLinksForcedOff() && (await instanceSettings()).inviteLinks;
}

export const inviteLinkInput = z.object({
  role: z.enum(["editor", "viewer"]),
  guest: z.boolean().optional(),
  expires: z.enum(["24h", "7d", "30d"] satisfies InviteLinkExpiry[]),
  maxUses: z.number().int().min(1).max(1000).nullable().optional(),
  // Workspace groups whoever joins is added to (#861).
  groupIds: inviteGroupIdsInput,
});

type Row = {
  id: string;
  workspace_id: string;
  token_hash: string;
  token_sealed: string | null;
  role: "editor" | "viewer";
  guest: number;
  max_uses: number | null;
  uses: number;
  expires_at: number;
  created_by: string | null;
  created_at: number;
  revoked_at: number | null;
  group_ids: string | null;
};

const links = inviteLinksTable;
// One link as stored (role narrowed).
const linkColumns = { ...getTableColumns(links), role: sql<Row["role"]>`${links.role}` };
const linkWhere = async (where: ReturnType<typeof eq>): Promise<Row | undefined> => (await orm.select(linkColumns).from(links).where(where).limit(1))[0];
const exists = async (query: PromiseLike<unknown[]>) => (await query).length > 0;

const off = () => new HttpError(403, "Einladungslinks sind auf dieser Instanz ausgeschaltet.");

// Owners only (checked by the caller, modules/api/api.ts, under the membership lock)
// – also for the groups: owners are who manage group membership.
export async function createInviteLink(user: Pick<User, "id">, workspaceId: string, raw: Partial<z.input<typeof inviteLinkInput>>, now = Date.now()) {
  if (!(await inviteLinksEnabled())) throw off();
  const input = inviteLinkInput.parse(raw);
  limitInviter(user.id);
  const active = Number((await orm.select({ n: count() }).from(links).where(and(eq(links.workspace_id, workspaceId), isNull(links.revoked_at), gt(links.expires_at, now))))[0]?.n || 0);
  if (active >= MAX_ACTIVE_LINKS) throw new HttpError(409, `Höchstens ${MAX_ACTIVE_LINKS} Einladungslinks können gleichzeitig offen sein. Zieh zuerst einen zurück.`);
  const groupIds = await chosenInviteGroups(workspaceId, input.groupIds);
  const linkId = id(),
    token = randomBytes(32).toString("base64url"),
    expiresAt = now + INVITE_LINK_EXPIRY[input.expires] * 3_600_000;
  let sealed: string | null = null;
  try {
    sealed = sealSecret(token, aad(linkId));
  } catch {
    // Without a usable secrets key the link is shown once, not again.
  }
  await orm.insert(links).values({
    id: linkId,
    workspace_id: workspaceId,
    token_hash: hash(token),
    token_sealed: sealed,
    role: input.role,
    guest: input.guest ? 1 : 0,
    max_uses: input.maxUses ?? null,
    uses: 0,
    expires_at: expiresAt,
    created_by: user.id,
    created_at: now,
    group_ids: groupIds,
  });
  const groups = storedInviteGroups(groupIds);
  securityEvent("invite_link.created", {
    actorId: user.id,
    detail: `link ${linkId} workspace ${workspaceId} ${input.role}${input.guest ? " guest" : ""} expires ${new Date(expiresAt).toISOString()} max ${input.maxUses ?? "unlimited"}${groups.length ? ` groups ${groups.join(",")}` : ""}`,
  });
  return { id: linkId, url: inviteLinkUrl(token), expiresAt, maxUses: input.maxUses ?? null, role: input.role, guest: !!input.guest, groupIds: groups };
}

export async function revokeInviteLink(user: Pick<User, "id">, workspaceId: string, linkId: string, now = Date.now()) {
  const changed = await changes(
    orm.update(links).set({ revoked_at: now, token_sealed: null }).where(and(eq(links.id, linkId), eq(links.workspace_id, workspaceId), isNull(links.revoked_at))),
  );
  if (!changed && !(await exists(orm.select({ one: sql`1` }).from(links).where(and(eq(links.id, linkId), eq(links.workspace_id, workspaceId))).limit(1))))
    throw new HttpError(404, "Einladungslink nicht gefunden.");
  if (changed) securityEvent("invite_link.revoked", { actorId: user.id, detail: `link ${linkId} workspace ${workspaceId}` });
  return { ok: true as const };
}

// The open links of a workspace for its owners: neither revoked nor expired
// (used-up ones stay until they expire, marked as such).
export async function listInviteLinks(workspaceId: string, now = Date.now()) {
  await orm.delete(links).where(and(eq(links.workspace_id, workspaceId), or(lt(links.expires_at, now - KEEP_ENDED_MS), lt(links.revoked_at, now - KEEP_ENDED_MS))));
  const rows = await orm
    .select({ ...linkColumns, creator: usersTable.name })
    .from(links)
    .leftJoin(usersTable, eq(usersTable.id, links.created_by))
    .where(and(eq(links.workspace_id, workspaceId), isNull(links.revoked_at), gt(links.expires_at, now)))
    .orderBy(desc(links.created_at));
  const groups = await workspaceGroupMap(workspaceId);
  return rows.map((r) => {
    let url: string | null = null;
    if (r.token_sealed)
      try {
        url = inviteLinkUrl(openSecret(r.token_sealed, aad(r.id)));
      } catch {}
    return {
      id: r.id,
      role: r.role,
      guest: !!r.guest,
      uses: r.uses,
      maxUses: r.max_uses,
      usedUp: r.max_uses !== null && r.uses >= r.max_uses,
      expiresAt: r.expires_at,
      createdAt: r.created_at,
      creator: r.creator,
      // The groups that still exist (a deleted one is skipped when joining).
      groups: inviteGroupNames(r.group_ids, groups),
      url,
    };
  });
}

export type InviteLinkRefusal = "invalid" | "expired" | "revoked" | "used_up" | "disabled" | "limited";
// What a refusal says, in German (translated by modules/i18n/i18n-errors.ts).
export const inviteLinkMessages = {
  invalid: "Dieser Einladungslink ist ungültig.",
  expired: "Dieser Einladungslink ist abgelaufen. Bitte frag nach einem neuen.",
  revoked: "Dieser Einladungslink wurde zurückgezogen.",
  used_up: "Dieser Einladungslink wurde schon so oft verwendet wie erlaubt.",
  disabled: "Einladungslinks sind auf dieser Instanz ausgeschaltet.",
  limited: "Zu viele Versuche mit Einladungslinks. Bitte versuch es später erneut.",
} satisfies Record<InviteLinkRefusal, string>;

// The link behind a token, compared in constant time; null when unknown.
async function findLink(token: string) {
  if (!inviteLinkPattern.test(token)) return null;
  const digest = hash(token);
  const row = await linkWhere(eq(links.token_hash, digest));
  if (!row) return null;
  const a = Buffer.from(row.token_hash, "hex"),
    b = Buffer.from(digest, "hex");
  return a.length === b.length && timingSafeEqual(a, b) ? row : null;
}
function refusal(row: Row | null, now: number): InviteLinkRefusal | null {
  if (!row) return "invalid";
  if (row.revoked_at) return "revoked";
  if (row.expires_at <= now) return "expired";
  if (row.max_uses !== null && row.uses >= row.max_uses) return "used_up";
  return null;
}

// For the sign-in page: whether the link opens sign-up, and which workspace
// it leads to. `address`: the visitor's address (rate limit; never stored).
export async function inviteLinkPreview(token: string | undefined, address = "", now = Date.now()): Promise<{ ok: true; workspace: string } | { ok: false; reason: InviteLinkRefusal } | null> {
  if (!token) return null;
  if (!(await inviteLinksEnabled())) return { ok: false, reason: "disabled" };
  if (address && !allow(`join-view:${address}`, 60, 10 * 60_000)) return { ok: false, reason: "limited" };
  const row = await findLink(token);
  const reason = refusal(row, now);
  if (reason || !row) return { ok: false, reason: reason || "invalid" };
  const [ws] = await orm.select({ name: workspacesTable.name }).from(workspacesTable).where(eq(workspacesTable.id, row.workspace_id)).limit(1);
  return { ok: true, workspace: ws?.name || "" };
}
// Whether a sign-up may go ahead through this link (closed sign-ups).
export async function inviteLinkOpensSignup(token: string | undefined, now = Date.now()) {
  if (!token || !(await inviteLinksEnabled())) return false;
  return refusal(await findLink(token), now) === null;
}

export type JoinResult = { status: "joined" | "member"; workspaceId: string } | { status: "refused"; reason: InviteLinkRefusal };
// Joins `user` to the link's workspace with the link's role and groups. A
// member already keeps their role (no use counted, never more or less
// rights from the role) and is added to the link's groups (#861) while the
// link is neither revoked nor expired.
export async function acceptInviteLink(user: Pick<User, "id"> & { demo_until?: number | null; disabled?: number }, token: string, address = "", now = Date.now()): Promise<JoinResult> {
  const refuse = (reason: InviteLinkRefusal, linkId?: string): JoinResult => {
    securityEvent("invite_link.refused", { actorId: user.id, detail: `${reason}${linkId ? ` link ${linkId}` : ""}` });
    return { status: "refused", reason };
  };
  if (!(await inviteLinksEnabled())) return refuse("disabled");
  if (!allow(`join:${user.id}`, 20, 3_600_000) || (address && !allow(`join-ip:${address}`, 60, 3_600_000))) return refuse("limited");
  if (user.demo_until || user.disabled) return refuse("invalid");
  const found = await findLink(token);
  if (!found) return refuse("invalid");
  return await transaction(async () => {
    await lockMembership(found.workspace_id);
    const row = await linkWhere(eq(links.id, found.id));
    if (await exists(orm.select({ one: sql`1` }).from(membersTable).where(and(eq(membersTable.workspace_id, found.workspace_id), eq(membersTable.user_id, user.id))).limit(1))) {
      // Revoked or expired links give nothing; a used-up one still gives
      // its groups, as a member costs no use.
      if (row && !row.revoked_at && row.expires_at > now) {
        const added = await addInviteGroups(user.id, row.workspace_id, row.group_ids, `invite_link:${row.id}`);
        if (added.length) securityEvent("invite_link.used", { actorId: user.id, detail: `link ${row.id} workspace ${row.workspace_id} member groups ${added.join(",")}` });
      }
      return { status: "member" as const, workspaceId: found.workspace_id };
    }
    const reason = refusal(row ?? null, now);
    if (reason || !row) return refuse(reason || "invalid", found.id);
    if (!(await exists(orm.select({ one: sql`1` }).from(workspacesTable).where(eq(workspacesTable.id, row.workspace_id)).limit(1)))) return refuse("invalid", found.id);
    // Counted only while there is room: a parallel join on another
    // instance cannot pass the limit.
    const counted = await changes(
      orm
        .update(links)
        .set({ uses: sql`${links.uses} + 1` })
        .where(and(eq(links.id, row.id), isNull(links.revoked_at), gt(links.expires_at, now), or(isNull(links.max_uses), lt(links.uses, links.max_uses)))),
    );
    if (!counted) return refuse("used_up", row.id);
    await orm.insert(membersTable).values({ workspace_id: row.workspace_id, user_id: user.id, role: row.role }).onConflictDoNothing();
    if (row.guest) await orm.insert(workspaceGuestsTable).values({ workspace_id: row.workspace_id, user_id: user.id }).onConflictDoNothing();
    const added = await addInviteGroups(user.id, row.workspace_id, row.group_ids, `invite_link:${row.id}`);
    securityEvent("invite_link.used", { actorId: user.id, detail: `link ${row.id} workspace ${row.workspace_id} ${row.role}${row.guest ? " guest" : ""}${added.length ? ` groups ${added.join(",")}` : ""}` });
    return { status: "joined" as const, workspaceId: row.workspace_id };
  });
}

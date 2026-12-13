// SCIM 2.0 provisioning (RFC 7643/7644) at /api/scim/v2: identity providers
// such as Okta, Microsoft Entra ID, Authentik or Keycloak create, update and
// deactivate Flowplan accounts and push their groups.
//
// - Authentication: a bearer token created by an administrator
//   (Administration → Users → User provisioning); only its SHA-256 hash is
//   stored, the token is shown once.
// - Users are SSO accounts: a new one gets the subject "scim:<externalId or
//   userName>" until its first OIDC sign-in claims it (by externalId = the
//   provider's "sub", or by a verified e-mail address, see
//   claimProvisionedAccount). An existing account with the same e-mail
//   address is linked instead of creating a second one.
// - "active": false disables the account through the same path as the
//   administration (sessions end at once, API tokens stop working); DELETE
//   deactivates and unlinks, it never deletes data. The last enabled
//   administrator with e-mail and password is never disabled from here.
// - Groups are directory groups, identified by their displayName. They do
//   not create workspace groups themselves: a group's name is matched by the
//   SSO group mappings (modules/auth/sso-mappings.ts) exactly like an SSO group from
//   the OIDC groups claim, so roles and workspace groups follow the mapping
//   rules ("SSO always wins", the last owner stays). A membership change is
//   applied right away.
// - Accounts with e-mail and password can be linked (and deactivated), but
//   mappings never change their memberships, as for SSO. Linked, they keep
//   their address, password and sign-in; a POST that links an existing
//   account changes its name only when the request names the person, and
//   its "active" state only when the request says so. Their SCIM groups
//   still count as directory groups for the limits per group and the AI
//   quotas (modules/auth/person-groups.ts).
// - Administrators may add members to a group by hand (#451,
//   modules/auth/directory-groups.ts): ordinary rows of scim_group_members marked
//   with added_by. The client sees those that are SCIM users; replacing the
//   members never removes those it cannot see (no SCIM user), and DELETE
//   /Users keeps the hand-made ones. Responses keep the standard shape.
// - Only linking: a POST /Users with the Flowplan extension
//   {"urn:ietf:params:scim:schemas:extension:flowplan:2.0:User":
//   {"linkExisting": true}} never creates an account – without an existing
//   one with that confirmed address it is answered 404 (for services that
//   manage what existing accounts get, not who has one).
import { z } from "zod";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, exists as exists_, inArray, isNull, lte, ne, notInArray, notLike, or, sql } from "drizzle-orm";
import { all, audit, id, lockFor, one, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { localAccountsTable } from "@/modules/platform/db-schema/local-accounts";
import { scimGroupsTable } from "@/modules/platform/db-schema/scim-groups";
import { scimTokensTable } from "@/modules/platform/db-schema/scim-tokens";
import { scimUsersTable } from "@/modules/auth/db-schema/scim-users";
import { userIdentitiesTable } from "@/modules/platform/db-schema/user-identities";
import { usersTable } from "@/modules/platform/db-schema/users";
import { scimGroupMembersTable } from "./db-schema/scim-group-members";
import { scimRequestsTable } from "./db-schema/scim-requests";
import { appUrl } from "@/modules/platform/app-url";
import { readOnlyRefusal } from "@/modules/instance/instance-read-only";
import { lastAdmin, setUserDisabled } from "./account-deletion";
import { reapplySsoUser } from "./sso-mappings";
import { identityOwner } from "./identities";
import {
  ENTERPRISE_SCHEMA,
  GROUP_SCHEMA,
  ScimFilterError,
  USER_SCHEMA,
  attributePath,
  getKey,
  matches,
  parseFilter,
  parsePatchPath,
  isScimObject,
  type ScimObject as Json,
  type ScimValue,
  type Filter,
  type PatchPath,
} from "./scim-filter";
import { mapAsync } from "@/modules/shared/each-async";

const ERROR_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:Error";
const LIST_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
const PATCH_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:PatchOp";
export const FLOWPLAN_USER_SCHEMA = "urn:ietf:params:scim:schemas:extension:flowplan:2.0:User";
export const SCIM_CONTENT_TYPE = "application/scim+json; charset=utf-8";
const MAX_COUNT = 200;
const MAX_TOKENS = 20;
const KEEP_REQUESTS = 200;

export type ScimRequest = { method: string; path: string[]; query: URLSearchParams; authorization: string | null; body: string };
export type ScimResult = { status: number; body?: unknown; headers?: Record<string, string> };

export class ScimError extends Error {
  constructor(
    public status: number,
    message: string,
    public scimType?: string,
  ) {
    super(message);
  }
}
const errorBody = (e: ScimError) => ({
  schemas: [ERROR_SCHEMA],
  status: String(e.status),
  ...(!!e.scimType && { scimType: e.scimType }),
  detail: e.message,
});

const st = scimTokensTable,
  su = scimUsersTable,
  sg = scimGroupsTable,
  sm = scimGroupMembersTable,
  sr = scimRequestsTable,
  u = usersTable;
const exists = async (query: { limit(n: number): Promise<unknown[]> }) => (await query.limit(1)).length > 0;
const countOf = async (table: typeof st | typeof su | typeof sg) => Number((await orm.select({ n: sql<number>`count(*)` }).from(table))[0]?.n || 0);

export const scimBase = () => `${appUrl().replace(/\/$/, "")}/api/scim/v2`;

// ---- Tokens ----

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const tokenName = z.string().trim();
export async function createScimToken(createdBy: string, name: Parameters<typeof tokenName.safeParse>[0]) {
  const label = tokenName.safeParse(name).data?.slice(0, 80) || "SCIM";
  const token = `fpscim_${randomBytes(32).toString("base64url")}`;
  const tokenId = id();
  // Counted and written in one go: parallel requests cannot pass the limit.
  await transaction(async () => {
    await lockFor("scim-tokens");
    if ((await countOf(st)) >= MAX_TOKENS)
      throw new ScimError(409, `At most ${MAX_TOKENS} SCIM tokens.`);
    await orm.insert(st).values({ id: tokenId, name: label, scope: "scim", token_hash: hashToken(token), prefix: token.slice(0, 12), created_by: createdBy, created_at: Date.now() });
    await audit(createdBy, "scim.token.create", tokenId, label);
  });
  return { id: tokenId, token };
}
const tokenKey = z.string().max(100);
export async function revokeScimToken(actor: string, raw: Parameters<typeof tokenKey.safeParse>[0]) {
  const tokenId = tokenKey.safeParse(raw).data;
  if (tokenId === undefined) return;
  if (await changes(orm.delete(st).where(eq(st.id, tokenId)))) await audit(actor, "scim.token.revoke", tokenId);
}
async function tokenFromHeader(header: string | null) {
  const match = header?.match(/^Bearer\s+(fpscim_[A-Za-z0-9_-]{20,80})\s*$/);
  if (!match) return null;
  const [row] = await orm
    .select({ id: st.id, last_used_at: st.last_used_at })
    .from(st)
    .where(and(eq(st.token_hash, hashToken(match[1])), eq(st.scope, "scim")))
    .limit(1);
  if (row && (!row.last_used_at || Date.now() - row.last_used_at > 60_000))
    await orm.update(st).set({ last_used_at: Date.now() }).where(eq(st.id, row.id));
  return row || null;
}
export async function scimOverview() {
  return {
    baseUrl: scimBase(),
    tokens: await orm
      .select({ id: st.id, name: st.name, prefix: st.prefix, created_at: st.created_at, last_used_at: st.last_used_at })
      .from(st)
      .orderBy(desc(st.created_at)),
    users: await countOf(su),
    groups: await countOf(sg),
    requests: await orm
      .select({ id: sr.id, at: sr.at, method: sr.method, path: sr.path, status: sr.status, detail: sr.detail })
      .from(sr)
      .orderBy(desc(sr.id))
      .limit(25),
  };
}
export type ScimOverview = Awaited<ReturnType<typeof scimOverview>>;

// ---- OIDC sign-in of a provisioned account ----

// Before the OIDC sign-in looks the person up by subject: an account the
// provider provisioned over SCIM (subject "scim:…") takes over the OIDC
// subject when its externalId is the provider's "sub", or – with a verified
// address – when its e-mail matches. Only an unambiguous match counts.
// The claimed account also gets the identity (user_identities, #101).
export async function claimProvisionedAccount(subject: string, sub: string, email: string, emailVerified: boolean) {
  const issuer = subject.slice(0, subject.length - sub.length - 1);
  if (await identityOwner(issuer, sub)) return;
  const byAddress = and(ne(u.email, ""), sql`lower(${u.email}) = lower(${email})`);
  const candidates = await orm
    .select({ id: u.id })
    .from(su)
    .innerJoin(u, eq(u.id, su.user_id))
    .where(and(sql`${u.subject} like 'scim:%'`, emailVerified ? or(eq(su.external_id, sub), byAddress) : eq(su.external_id, sub)));
  if (candidates.length !== 1) return;
  await orm.update(u).set({ subject }).where(eq(u.id, candidates[0].id));
  await orm
    .insert(userIdentitiesTable)
    .values({ id: id(), user_id: candidates[0].id, provider: "oidc", issuer, subject: sub, email, created_at: Date.now() })
    .onConflictDoNothing();
}

// ---- Resources ----

type UserRow = {
  id: string;
  user_id: string;
  user_name: string;
  external_id: string | null;
  given_name: string | null;
  family_name: string | null;
  display_name: string | null;
  version: number;
  created_at: number;
  updated_at: number;
  name: string;
  email: string;
  disabled: number;
};
type GroupRow = { id: string; display_name: string; external_id: string | null; version: number; created_at: number; updated_at: number };

const iso = (ms: number) => new Date(ms).toISOString();
const meta = (type: "User" | "Group", row: { id: string; version: number; created_at: number; updated_at: number }) => ({
  resourceType: type,
  created: iso(row.created_at),
  lastModified: iso(row.updated_at),
  location: `${scimBase()}/${type}s/${row.id}`,
  version: `W/"${row.version}"`,
});
// Raw: whole rows (s.*) of scim_users.
const USER_SELECT =
  "SELECT s.*,u.name,u.email,u.disabled FROM scim_users s JOIN users u ON u.id=s.user_id";

async function renderUser(row: UserRow) {
  const groups = await orm
    .select({ id: sg.id, display_name: sg.display_name })
    .from(sm)
    .innerJoin(sg, eq(sg.id, sm.group_id))
    .where(eq(sm.user_id, row.user_id))
    .orderBy(sql`lower(${sg.display_name})`);
  const formatted = [row.given_name, row.family_name].filter(Boolean).join(" ");
  return {
    schemas: [USER_SCHEMA],
    id: row.id,
    ...(!!row.external_id && { externalId: row.external_id }),
    userName: row.user_name,
    name: {
      ...(!!formatted && { formatted }),
      ...(!!row.given_name && { givenName: row.given_name }),
      ...(!!row.family_name && { familyName: row.family_name }),
    },
    displayName: row.display_name || row.name,
    ...(!!row.email && { emails: [{ value: row.email, type: "work", primary: true }] }),
    active: !row.disabled,
    groups: groups.map((g) => ({ value: g.id, display: g.display_name, $ref: `${scimBase()}/Groups/${g.id}` })),
    meta: meta("User", row),
  };
}
async function renderGroup(row: GroupRow, withMembers = true) {
  const members = withMembers
    ? await orm
        .select({ id: su.id, name: u.name })
        .from(sm)
        .innerJoin(su, eq(su.user_id, sm.user_id))
        .innerJoin(u, eq(u.id, sm.user_id))
        .where(eq(sm.group_id, row.id))
        .orderBy(asc(u.name))
    : [];
  return {
    schemas: [GROUP_SCHEMA],
    id: row.id,
    ...(!!row.external_id && { externalId: row.external_id }),
    displayName: row.display_name,
    ...(withMembers && { members: members.map((m) => ({ value: m.id, display: m.name, type: "User", $ref: `${scimBase()}/Users/${m.id}` })) }),
    meta: meta("Group", row),
  };
}
const userRow = async (scimId: string) => await one<UserRow>(`${USER_SELECT} WHERE s.id=?`, scimId);
// Raw: whole rows of scim_groups.
const groupRow = async (scimId: string) => await one<GroupRow>("SELECT * FROM scim_groups WHERE id=?", scimId);

// ---- Input ----

const text = z.string();
const str = (value: ScimValue, field: string, max = 200) => {
  if (value === undefined || value === null) return null;
  const parsed = text.safeParse(value);
  if (!parsed.success) throw new ScimError(400, `${field} must be a string.`, "invalidValue");
  const v = parsed.data.trim();
  if (v.length > max) throw new ScimError(400, `${field} is too long.`, "invalidValue");
  return v || null;
};
const bool = (value: ScimValue, fallback: boolean) => {
  if (value === undefined || value === null) return fallback;
  if (value === true || value === false) return value;
  // Entra ID sends "True" and "False" as strings.
  const raw = text.safeParse(value).data;
  if (raw && /^(true|false)$/i.test(raw)) return raw.toLowerCase() === "true";
  throw new ScimError(400, "active must be a boolean.", "invalidValue");
};
// named: the request names the person (displayName, name); activeGiven:
// it says whether the account is active.
type UserInput = { userName: string; externalId: string | null; givenName: string | null; familyName: string | null; displayName: string | null; email: string; active: boolean; named: boolean; activeGiven: boolean; linkExisting: boolean };
function userInput(r: ScimValue): UserInput {
  if (!isScimObject(r)) throw new ScimError(400, "A JSON object is expected.", "invalidSyntax");
  const userName = str(getKey(r, "userName"), "userName");
  if (!userName) throw new ScimError(400, "userName is required.", "invalidValue");
  const name = getKey(r, "name");
  const emails = getKey(r, "emails");
  let email = "";
  if (Array.isArray(emails) && emails.length) {
    const chosen = emails.find((e) => bool(getKey(e, "primary"), false)) || emails.find((e) => str(getKey(e, "type"), "type") === "work") || emails[0];
    email = str(getKey(chosen, "value"), "emails.value") || "";
  }
  if (!email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(userName)) email = userName;
  if (email && !/^[^@\s]+@[^@\s]+$/.test(email)) throw new ScimError(400, "Invalid e-mail address.", "invalidValue");
  const givenName = str(getKey(name, "givenName"), "name.givenName", 100),
    familyName = str(getKey(name, "familyName"), "name.familyName", 100),
    displayName = str(getKey(r, "displayName"), "displayName", 100) || str(getKey(name, "formatted"), "name.formatted", 100);
  const rawActive = getKey(r, "active");
  return {
    userName,
    externalId: str(getKey(r, "externalId"), "externalId"),
    givenName,
    familyName,
    displayName,
    email: email.toLowerCase(),
    active: bool(rawActive, true),
    named: !!(givenName || familyName || displayName),
    activeGiven: rawActive !== undefined && rawActive !== null,
    linkExisting: bool(getKey(getKey(r, FLOWPLAN_USER_SCHEMA), "linkExisting"), false),
  };
}
const flowplanName = (u: UserInput) => (u.displayName || [u.givenName, u.familyName].filter(Boolean).join(" ") || u.userName).slice(0, 80);
type GroupInput = { displayName: string; externalId: string | null; members: string[] | null };
function groupInput(r: ScimValue): GroupInput {
  if (!isScimObject(r)) throw new ScimError(400, "A JSON object is expected.", "invalidSyntax");
  const displayName = str(getKey(r, "displayName"), "displayName");
  if (!displayName) throw new ScimError(400, "displayName is required.", "invalidValue");
  const raw = getKey(r, "members");
  let members: string[] | null = null;
  if (raw !== undefined && raw !== null) {
    if (!Array.isArray(raw)) throw new ScimError(400, "members must be a list.", "invalidValue");
    if (raw.length > 50_000) throw new ScimError(400, "Too many members.", "invalidValue");
    members = raw.map((m) => str(getKey(m, "value"), "members.value", 100)).filter((v): v is string => !!v);
  }
  return { displayName, externalId: str(getKey(r, "externalId"), "externalId"), members };
}

// ---- PATCH (RFC 7644 §3.5.2) ----

function setKey(obj: Json, key: string, value: ScimValue) {
  const existing = Object.keys(obj).find((k) => k.toLowerCase() === key.toLowerCase());
  if (value === undefined) {
    if (existing) delete obj[existing];
  } else obj[existing ?? key] = value;
}
function containerFor(resource: Json, segments: string[]) {
  let obj = resource;
  for (const segment of segments.slice(0, -1)) {
    let next = getKey(obj, segment);
    if (!isScimObject(next)) {
      next = {};
      setKey(obj, segment, next);
    }
    obj = next;
  }
  return obj;
}
const valueOf = (item: ScimValue) => (isScimObject(item) || Array.isArray(item) ? getKey(item, "value") : item);
function sameValue(a: ScimValue, b: ScimValue) {
  const x = valueOf(a),
    y = valueOf(b);
  return x !== undefined && y !== undefined && String(x) === String(y);
}
function merge(target: ScimValue, value: ScimValue) {
  if (isScimObject(target) && isScimObject(value)) {
    const out = { ...target };
    for (const [k, v] of Object.entries(value)) setKey(out, k, v);
    return out;
  }
  return value;
}
// The attribute/value pairs an "eq" filter names (to create a missing value).
function equalities(filter: Filter) {
  const entries: [string, ScimValue][] = [];
  function collect(part: Filter) {
    if (part.kind === "cmp" && part.op === "eq" && part.path.length === 1) entries.push([part.path[0], part.value]);
    if (part.kind === "and") {
      collect(part.left);
      collect(part.right);
    }
  }
  collect(filter);
  return Object.fromEntries(entries);
}
function applyAt(resource: Json, path: PatchPath, op: string, value: ScimValue) {
  const container = containerFor(resource, path.attr);
  const key = path.attr[path.attr.length - 1];
  const current = getKey(container, key);
  if (!path.filter) {
    if (op === "remove") {
      // Entra ID removes members by listing them as the value.
      if (Array.isArray(current) && Array.isArray(value)) setKey(container, key, current.filter((c) => !value.some((v) => sameValue(c, v))));
      else setKey(container, key, undefined);
      return;
    }
    if (Array.isArray(current) || Array.isArray(value)) {
      const list = Array.isArray(value) ? value : [value];
      if (op === "replace") return setKey(container, key, list);
      const existing = Array.isArray(current) ? [...current] : current === undefined || current === null ? [] : [current];
      for (const item of list) if (!existing.some((e) => sameValue(e, item))) existing.push(item);
      return setKey(container, key, existing);
    }
    return setKey(container, key, op === "add" || op === "replace" ? merge(current, value) : value);
  }
  const list = Array.isArray(current) ? [...current] : [];
  const hit = (item: ScimValue) => matches(item, path.filter!);
  if (op === "remove") {
    if (path.sub) {
      for (const item of list) if (hit(item) && isScimObject(item)) setKey(item, path.sub, undefined);
      return setKey(container, key, list);
    }
    return setKey(container, key, list.filter((item) => !hit(item)));
  }
  const found = list.filter(hit);
  if (!found.length) {
    list.push(path.sub ? { ...equalities(path.filter), [path.sub]: value } : merge(equalities(path.filter), value));
    return setKey(container, key, list);
  }
  setKey(
    container,
    key,
    list.map((item) => (!hit(item) ? item : path.sub ? merge(item, { [path.sub]: value }) : merge(item, value))),
  );
}
function applyPatch(resource: Json, body: ScimValue): Json {
  const ops = getKey(body, "Operations");
  if (!Array.isArray(ops) || !ops.length) throw new ScimError(400, "Operations are required.", "invalidSyntax");
  if (ops.length > 1000) throw new ScimError(400, "Too many operations.", "tooMany");
  const result = structuredClone(resource);
  for (const operation of ops) {
    const op = String(getKey(operation, "op") || "").toLowerCase();
    if (!["add", "replace", "remove"].includes(op)) throw new ScimError(400, `Unknown operation ${String(getKey(operation, "op"))}.`, "invalidSyntax");
    const rawPath = text.safeParse(getKey(operation, "path")).data;
    const value = getKey(operation, "value");
    try {
      if (rawPath?.trim()) applyAt(result, parsePatchPath(rawPath), op, value);
      else {
        if (op === "remove") throw new ScimError(400, "remove needs a path.", "noTarget");
        if (!isScimObject(value)) throw new ScimError(400, "The value must be an object.", "invalidValue");
        for (const [k, v] of Object.entries(value)) applyAt(result, { attr: attributePath(k) }, op, v);
      }
    } catch (e) {
      if (e instanceof ScimFilterError) throw new ScimError(400, e.message, "invalidPath");
      throw e;
    }
  }
  return result;
}

// ---- Users ----

async function setActive(userId: string, active: boolean) {
  const [user] = await orm.select({ disabled: u.disabled }).from(u).where(eq(u.id, userId)).limit(1);
  if (!user) return;
  if (!active && !user.disabled) {
    if (await lastAdmin(userId)) throw new ScimError(409, "The last administrator cannot be deactivated.", "mutability");
    await setUserDisabled(userId, true);
    await audit("", "scim.user.deactivate", userId);
  } else if (active && user.disabled) {
    await setUserDisabled(userId, false);
    await audit("", "scim.user.activate", userId);
  }
}
const isLocal = async (userId: string) => await exists(orm.select({ one: sql`1` }).from(localAccountsTable).where(eq(localAccountsTable.user_id, userId)));
async function updateProfile(userId: string, input: UserInput, linking = false) {
  // Linking an existing account: its name stays unless the request names
  // the person (the userName alone is no name).
  if (!linking || input.named) await orm.update(u).set({ name: flowplanName(input) }).where(eq(u.id, userId));
  // An account with e-mail and password keeps its address: it signs in with it.
  // A different address is confirmed by nobody yet: the old confirmation goes.
  if (input.email && !(await isLocal(userId)))
    await orm
      .update(u)
      .set({ email_verified: sql`case when lower(${u.email}) = lower(${input.email}) then ${u.email_verified} else 0 end`, email: input.email })
      .where(eq(u.id, userId));
}
async function uniqueUserName(userName: string, except?: string) {
  if (await exists(orm.select({ one: sql`1` }).from(su).where(and(sql`lower(${su.user_name}) = lower(${userName})`, ne(su.id, except || "")))))
    throw new ScimError(409, "userName is already in use.", "uniqueness");
}

async function createUser(body: ScimValue) {
  const input = userInput(body);
  return await transaction(async () => {
    await uniqueUserName(input.userName);
    const subject = `scim:${input.externalId || input.userName}`;
    const la = localAccountsTable;
    let userId =
      (await orm.select({ id: u.id }).from(u).where(eq(u.subject, subject)).limit(1))[0]?.id ||
      (input.email
        ? (
            await orm
              .select({ id: u.id })
              .from(u)
              .where(
                and(
                  sql`lower(${u.email}) = lower(${input.email})`,
                  ne(u.email, ""),
                  or(eq(u.email_verified, 1), inArray(u.id, orm.select({ user_id: la.user_id }).from(la).where(eq(la.email_verified, 1)))),
                  isNull(u.demo_until),
                  notLike(u.subject, "deleted:%"),
                  ne(u.subject, "local-development"),
                  notInArray(u.id, orm.select({ user_id: su.user_id }).from(su)),
                ),
              )
              .orderBy(asc(u.created_at))
              .limit(1)
          )[0]?.id
        : undefined);
    if (userId && (await exists(orm.select({ one: sql`1` }).from(su).where(eq(su.user_id, userId))))) throw new ScimError(409, "This account is already provisioned.", "uniqueness");
    const linking = !!userId;
    if (!userId) {
      if (input.linkExisting) throw new ScimError(404, "No account with this confirmed e-mail address.", "noTarget");
      userId = id();
      await orm.insert(u).values({ id: userId, subject, name: flowplanName(input), email: input.email });
    } else await updateProfile(userId, input, true);
    const scimId = id();
    const now = Date.now();
    await orm.insert(su).values({
      id: scimId,
      user_id: userId,
      user_name: input.userName,
      external_id: input.externalId,
      given_name: input.givenName,
      family_name: input.familyName,
      display_name: input.displayName,
      version: 1,
      created_at: now,
      updated_at: now,
    });
    // A linked account keeps its state unless the request says otherwise.
    if (!linking || input.activeGiven) await setActive(userId, input.active);
    await reapplySsoUser(userId);
    await audit("", linking ? "scim.user.link" : "scim.user.create", userId, input.userName);
    return await renderUser((await userRow(scimId))!);
  });
}
async function replaceUser(scimId: string, input: UserInput) {
  return await transaction(async () => {
    const row = await userRow(scimId);
    if (!row) throw new ScimError(404, "User not found.");
    await uniqueUserName(input.userName, scimId);
    await orm
      .update(su)
      .set({
        user_name: input.userName,
        external_id: input.externalId,
        given_name: input.givenName,
        family_name: input.familyName,
        display_name: input.displayName,
        version: sql`${su.version} + 1`,
        updated_at: Date.now(),
      })
      .where(eq(su.id, scimId));
    await updateProfile(row.user_id, input);
    await setActive(row.user_id, input.active);
    return await renderUser((await userRow(scimId))!);
  });
}
async function deleteUser(scimId: string) {
  await transaction(async () => {
    const row = await userRow(scimId);
    if (!row) throw new ScimError(404, "User not found.");
    await setActive(row.user_id, false);
    // Memberships an administrator made by hand stay (modules/auth/directory-groups.ts).
    await orm.delete(sm).where(and(eq(sm.user_id, row.user_id), isNull(sm.added_by)));
    await orm.delete(su).where(eq(su.id, scimId));
    await audit("", "scim.user.delete", row.user_id, row.user_name);
  });
}

// ---- Groups ----

async function memberUserIds(scimIds: string[]) {
  const ids = new Set<string>();
  for (const scimId of scimIds) {
    const userId = (await orm.select({ user_id: su.user_id }).from(su).where(eq(su.id, scimId)).limit(1))[0]?.user_id;
    if (userId) ids.add(userId);
  }
  return ids;
}
async function uniqueGroupName(name: string, except?: string) {
  if (await exists(orm.select({ one: sql`1` }).from(sg).where(and(sql`lower(${sg.display_name}) = lower(${name})`, ne(sg.id, except || "")))))
    throw new ScimError(409, "displayName is already in use.", "uniqueness");
}
// Sets the members; returns everyone whose groups changed. Members without
// a SCIM user (accounts an administrator added by hand that the client
// never provisioned, modules/auth/directory-groups.ts) are not part of the resource
// the client sees, so its list cannot name them: they stay.
async function setMembers(groupId: string, wanted: Set<string>) {
  const current = new Set(
    (
      await orm
        .select({ user_id: sm.user_id })
        .from(sm)
        .where(and(eq(sm.group_id, groupId), exists_(orm.select({ one: sql`1` }).from(su).where(eq(su.user_id, sm.user_id)))))
    ).map((m) => m.user_id),
  );
  const changed = new Set<string>();
  for (const userId of current)
    if (!wanted.has(userId)) {
      await orm.delete(sm).where(and(eq(sm.group_id, groupId), eq(sm.user_id, userId)));
      changed.add(userId);
    }
  for (const userId of wanted)
    if (!current.has(userId)) {
      await orm.insert(sm).values({ group_id: groupId, user_id: userId });
      changed.add(userId);
    }
  return changed;
}
const groupMembers = async (groupId: string) => (await orm.select({ user_id: sm.user_id }).from(sm).where(eq(sm.group_id, groupId))).map((m) => m.user_id);

async function createGroup(body: ScimValue) {
  const input = groupInput(body);
  return await transaction(async () => {
    await uniqueGroupName(input.displayName);
    const groupId = id();
    const now = Date.now();
    await orm.insert(sg).values({ id: groupId, display_name: input.displayName, external_id: input.externalId, version: 1, created_at: now, updated_at: now });
    for (const userId of await setMembers(groupId, await memberUserIds(input.members || []))) await reapplySsoUser(userId);
    await audit("", "scim.group.create", groupId, input.displayName);
    return await renderGroup((await groupRow(groupId))!);
  });
}
async function replaceGroup(groupId: string, input: GroupInput) {
  return await transaction(async () => {
    const row = await groupRow(groupId);
    if (!row) throw new ScimError(404, "Group not found.");
    await uniqueGroupName(input.displayName, groupId);
    const renamed = row.display_name !== input.displayName;
    await orm
      .update(sg)
      .set({ display_name: input.displayName, external_id: input.externalId, version: sql`${sg.version} + 1`, updated_at: Date.now() })
      .where(eq(sg.id, groupId));
    const affected = input.members ? (await setMembers(groupId, await memberUserIds(input.members))) : new Set<string>();
    if (renamed) for (const userId of await groupMembers(groupId)) affected.add(userId);
    for (const userId of affected) await reapplySsoUser(userId);
    return await renderGroup((await groupRow(groupId))!);
  });
}
async function deleteGroup(groupId: string) {
  await transaction(async () => {
    const row = await groupRow(groupId);
    if (!row) throw new ScimError(404, "Group not found.");
    const members = await groupMembers(groupId);
    await orm.delete(sg).where(eq(sg.id, groupId));
    for (const userId of members) await reapplySsoUser(userId);
    await audit("", "scim.group.delete", groupId, row.display_name);
  });
}

// ---- Listing ----

function listParams(query: URLSearchParams) {
  const start = Math.max(1, Math.floor(Number(query.get("startIndex")) || 1));
  const rawCount = query.get("count");
  const count = rawCount === null ? 100 : Math.min(MAX_COUNT, Math.max(0, Math.floor(Number(rawCount) || 0)));
  let filter: Filter | null = null;
  const raw = query.get("filter");
  if (raw)
    try {
      filter = parseFilter(raw);
    } catch (e) {
      throw new ScimError(400, e instanceof Error ? e.message : "Invalid filter.", "invalidFilter");
    }
  return { start, count, filter };
}
// "attributes" and "excludedAttributes" (top-level names); id and schemas
// always stay.
function project(resource: Json, query: URLSearchParams) {
  const names = (key: string) =>
    (query.get(key) || "")
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean)
      .map((a) => attributePathSafe(a)[0]?.toLowerCase())
      .filter(Boolean);
  const include = names("attributes");
  const exclude = names("excludedAttributes");
  const out: Json = {};
  for (const [k, v] of Object.entries(resource)) {
    const lower = k.toLowerCase();
    const always = lower === "id" || lower === "schemas";
    if (!always && include.length && !include.includes(lower)) continue;
    if (!always && exclude.includes(lower)) continue;
    out[k] = v;
  }
  return out;
}
function attributePathSafe(a: string) {
  try {
    return attributePath(a);
  } catch {
    return [];
  }
}
function list(resources: Json[], query: URLSearchParams) {
  const { start, count, filter } = listParams(query);
  const matching = filter ? resources.filter((r) => matches(r, filter)) : resources;
  return {
    schemas: [LIST_SCHEMA],
    totalResults: matching.length,
    startIndex: start,
    itemsPerPage: Math.min(count, Math.max(0, matching.length - start + 1)),
    Resources: matching.slice(start - 1, start - 1 + count).map((r) => project(r, query)),
  };
}

// ---- Discovery ----

function serviceProviderConfig() {
  return {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
    documentationUri: "https://docs.flowplan.org/en/scim-and-ldap#user-provisioning-scim",
    patch: { supported: true },
    bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
    filter: { supported: true, maxResults: MAX_COUNT },
    changePassword: { supported: false },
    sort: { supported: false },
    etag: { supported: false },
    authenticationSchemes: [
      {
        type: "oauthbearertoken",
        name: "Bearer token",
        description: "A SCIM token from Settings → Instance → Sign-in & SSO.",
        primary: true,
      },
    ],
    meta: { resourceType: "ServiceProviderConfig", location: `${scimBase()}/ServiceProviderConfig` },
  };
}
const resourceTypes = () => [
  {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"],
    id: "User",
    name: "User",
    endpoint: "/Users",
    description: "Flowplan account",
    schema: USER_SCHEMA,
    schemaExtensions: [
      { schema: ENTERPRISE_SCHEMA, required: false },
      { schema: FLOWPLAN_USER_SCHEMA, required: false },
    ],
    meta: { resourceType: "ResourceType", location: `${scimBase()}/ResourceTypes/User` },
  },
  {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"],
    id: "Group",
    name: "Group",
    endpoint: "/Groups",
    description: "Directory group, matched by the SSO group mappings",
    schema: GROUP_SCHEMA,
    meta: { resourceType: "ResourceType", location: `${scimBase()}/ResourceTypes/Group` },
  },
];
const attribute = (name: string, extra: Json = {}) => ({
  name,
  type: "string",
  multiValued: false,
  required: false,
  caseExact: false,
  mutability: "readWrite",
  returned: "default",
  uniqueness: "none",
  ...extra,
});
const schemas = () => [
  {
    id: USER_SCHEMA,
    name: "User",
    description: "User Account",
    attributes: [
      attribute("userName", { required: true, uniqueness: "server" }),
      attribute("externalId", { caseExact: true }),
      attribute("name", {
        type: "complex",
        subAttributes: [attribute("formatted"), attribute("givenName"), attribute("familyName")],
      }),
      attribute("displayName"),
      attribute("active", { type: "boolean" }),
      attribute("emails", {
        type: "complex",
        multiValued: true,
        subAttributes: [attribute("value"), attribute("type"), attribute("primary", { type: "boolean" })],
      }),
      attribute("groups", {
        type: "complex",
        multiValued: true,
        mutability: "readOnly",
        subAttributes: [attribute("value", { mutability: "readOnly" }), attribute("display", { mutability: "readOnly" })],
      }),
    ],
    meta: { resourceType: "Schema", location: `${scimBase()}/Schemas/${USER_SCHEMA}` },
  },
  {
    id: FLOWPLAN_USER_SCHEMA,
    name: "FlowplanUser",
    description: "Flowplan's request-only options for creating users",
    attributes: [
      attribute("linkExisting", {
        type: "boolean",
        mutability: "writeOnly",
        returned: "never",
        description: "Only link an existing account with this confirmed e-mail address; never create one (404 without).",
      }),
    ],
    meta: { resourceType: "Schema", location: `${scimBase()}/Schemas/${FLOWPLAN_USER_SCHEMA}` },
  },
  {
    id: GROUP_SCHEMA,
    name: "Group",
    description: "Group",
    attributes: [
      attribute("displayName", { required: true, uniqueness: "server" }),
      attribute("externalId", { caseExact: true }),
      attribute("members", {
        type: "complex",
        multiValued: true,
        subAttributes: [attribute("value", { mutability: "immutable" }), attribute("display", { mutability: "readOnly" })],
      }),
    ],
    meta: { resourceType: "Schema", location: `${scimBase()}/Schemas/${GROUP_SCHEMA}` },
  },
];

// ---- Requests ----

function parseBody(body: string): z.JSONType {
  if (!body.trim()) throw new ScimError(400, "A JSON body is expected.", "invalidSyntax");
  try {
    return JSON.parse(body);
  } catch {
    throw new ScimError(400, "The body is not valid JSON.", "invalidSyntax");
  }
}
function patchSchema(body: ScimValue) {
  const s = getKey(body, "schemas");
  if (Array.isArray(s) && !s.includes(PATCH_SCHEMA)) throw new ScimError(400, "PATCH needs the PatchOp schema.", "invalidSyntax");
}

async function route(req: ScimRequest): Promise<ScimResult> {
  const [resource, resourceId, ...rest] = req.path;
  const method = req.method.toUpperCase();
  if (rest.length) throw new ScimError(404, "Not found.");
  const only = (...allowed: string[]) => {
    if (!allowed.includes(method)) throw new ScimError(405, "Method not allowed.");
  };
  switch (resource) {
    case "ServiceProviderConfig":
      only("GET");
      return { status: 200, body: serviceProviderConfig() };
    case "ResourceTypes": {
      only("GET");
      const types = resourceTypes();
      if (!resourceId) return { status: 200, body: { schemas: [LIST_SCHEMA], totalResults: types.length, startIndex: 1, itemsPerPage: types.length, Resources: types } };
      const type = types.find((t) => t.id === resourceId);
      if (!type) throw new ScimError(404, "Resource type not found.");
      return { status: 200, body: type };
    }
    case "Schemas": {
      only("GET");
      const all = schemas();
      if (!resourceId) return { status: 200, body: { schemas: [LIST_SCHEMA], totalResults: all.length, startIndex: 1, itemsPerPage: all.length, Resources: all } };
      const schema = all.find((s) => s.id === resourceId);
      if (!schema) throw new ScimError(404, "Schema not found.");
      return { status: 200, body: schema };
    }
    case "Users": {
      if (!resourceId) {
        only("GET", "POST");
        if (method === "POST") {
          const created = await createUser(parseBody(req.body));
          return { status: 201, body: created, headers: { Location: created.meta.location } };
        }
        const users = await mapAsync(await all<UserRow>(`${USER_SELECT} ORDER BY s.created_at,s.seq`), renderUser);
        return { status: 200, body: list(users, req.query) };
      }
      only("GET", "PUT", "PATCH", "DELETE");
      const row = await userRow(resourceId);
      if (!row) throw new ScimError(404, "User not found.");
      if (method === "GET") return { status: 200, body: project(await renderUser(row), req.query) };
      if (method === "DELETE") {
        await deleteUser(resourceId);
        return { status: 204 };
      }
      const body = parseBody(req.body);
      if (method === "PUT") return { status: 200, body: await replaceUser(resourceId, userInput(body)) };
      patchSchema(body);
      return { status: 200, body: await replaceUser(resourceId, userInput(applyPatch(await renderUser(row), body))) };
    }
    case "Groups": {
      if (!resourceId) {
        only("GET", "POST");
        if (method === "POST") {
          const created = await createGroup(parseBody(req.body));
          return { status: 201, body: created, headers: { Location: created.meta.location } };
        }
        const withMembers = !/\bmembers\b/i.test(req.query.get("excludedAttributes") || "");
        const groups = await mapAsync(await all<GroupRow>("SELECT * FROM scim_groups ORDER BY created_at,seq"), async (g) => await renderGroup(g, withMembers));
        return { status: 200, body: list(groups, req.query) };
      }
      only("GET", "PUT", "PATCH", "DELETE");
      const row = await groupRow(resourceId);
      if (!row) throw new ScimError(404, "Group not found.");
      if (method === "GET") return { status: 200, body: project(await renderGroup(row), req.query) };
      if (method === "DELETE") {
        await deleteGroup(resourceId);
        return { status: 204 };
      }
      const body = parseBody(req.body);
      if (method === "PUT") return { status: 200, body: await replaceGroup(resourceId, groupInput(body)) };
      patchSchema(body);
      const patched = applyPatch(await renderGroup(row), body);
      // Members only change when the operations touched them.
      const input = groupInput(patched);
      return { status: 200, body: await replaceGroup(resourceId, input) };
    }
    case "Me":
    case "Bulk":
      throw new ScimError(501, "Not supported.");
    default:
      throw new ScimError(404, "Not found.");
  }
}

// One SCIM request: authentication, the answer, and a line in the log of
// the last requests (shown in the administration).
export async function handleScim(req: ScimRequest): Promise<ScimResult> {
  let tokenId: string | null = null;
  let result: ScimResult;
  try {
    const token = await tokenFromHeader(req.authorization);
    if (!token) throw new ScimError(401, "A valid SCIM bearer token is required.");
    tokenId = token.id;
    // No provisioning while the instance moves (modules/instance/instance-read-only.ts):
    // the identity provider retries later.
    const refusal = req.method === "GET" ? null : (await readOnlyRefusal("/api/scim/v2"));
    if (refusal) throw new ScimError(423, refusal);
    result = await route(req);
  } catch (e) {
    const error =
      e instanceof ScimError
        ? e
        : (() => {
            console.error("SCIM request failed", e);
            return new ScimError(500, "Internal error.");
          })();
    result = { status: error.status, body: errorBody(error), ...(error.status === 401 && { headers: { "WWW-Authenticate": 'Bearer realm="scim"' } }) };
  }
  try {
    const detail = result.status >= 400 && z.util.isObject(result.body) ? String(result.body.detail || "") : "";
    await orm.insert(sr).values({
      at: Date.now(),
      method: req.method.toUpperCase().slice(0, 10),
      path: `/${req.path.join("/")}`.slice(0, 200),
      status: result.status,
      token_id: tokenId,
      detail: detail.slice(0, 300),
    });
    await orm.delete(sr).where(lte(sr.id, sql`(select max(${sr.id}) from ${sr}) - ${KEEP_REQUESTS}`));
  } catch (error) {
    console.error("SCIM request log failed", error);
  }
  return result;
}

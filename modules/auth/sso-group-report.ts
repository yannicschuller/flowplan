// The groups an OpenID Connect provider sent at a person's latest sign-in
// (#289): what Administration → Users shows so an administrator can see
// why someone is (not) an admin – which claim was read (OIDC_GROUPS_CLAIM),
// whether the token and userinfo had it at all (the usual misconfiguration:
// the provider's group mapper does not add it), the groups themselves and
// whether the admin group (OIDC_ADMIN_GROUP) was among them. Groups are
// compared exactly, as everywhere else: "/AdminGroup" (Keycloak's "Full
// group path") is not "AdminGroup". Admin-only data.
import { z } from "zod";
import { desc, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { ssoGroupReportsTable } from "./db-schema/sso-group-reports";
import { adminGroup } from "@/modules/instance/admin-ids";
import { requireAdmin } from "@/modules/workspaces/permissions";
import type { Identity } from "@/modules/shared/types";
import type { JsonValue } from "@/modules/shared/json-value";

const groupName = z.string();

export const MAX_REPORTED_GROUPS = 100;
export const MAX_GROUP_LENGTH = 200;

type Claims = { readonly [claim: string]: JsonValue | undefined };
function isClaimContainer(value: Claims[string]): value is Claims {
  return z.util.isObject(value) || Array.isArray(value);
}

export const groupsClaimName = () => process.env.OIDC_GROUPS_CLAIM || "groups";

// Whether the claim (a dot path, as extractGroups reads it) is in the
// provider's claims at all – an empty list counts as present.
export function groupsClaimMissing(claims: Claims): boolean {
  const value = groupsClaimName()
    .split(".")
    .reduce<JsonValue | undefined>((a, k) => (isClaimContainer(a) ? a[k] : undefined), claims);
  return value === undefined || value === null;
}

export type SsoGroupsSeen = { claim: string; missing: boolean | null };
export type SsoGroupReport = {
  userId: string;
  at: number;
  claim: string;
  // null: not known (a sign-in that waited to be connected to an account).
  claimMissing: boolean | null;
  groups: string[];
  // How many the provider sent (groups holds at most MAX_REPORTED_GROUPS).
  groupCount: number;
  adminGroup: string;
  hasAdminGroup: boolean;
};

// Written at the end of every OIDC sign-in, over the previous one.
export async function recordSsoGroups(userId: string, groups: string[], seen?: SsoGroupsSeen, now = Date.now()) {
  const admin = adminGroup();
  const kept = groups.slice(0, MAX_REPORTED_GROUPS).map((g) => g.slice(0, MAX_GROUP_LENGTH));
  const missing = seen ? seen.missing : groups.length ? false : null;
  const r = ssoGroupReportsTable;
  await orm
    .insert(r)
    .values({
      user_id: userId,
      at: now,
      claim: (seen?.claim || groupsClaimName()).slice(0, MAX_GROUP_LENGTH),
      claim_missing: missing === null ? null : missing ? 1 : 0,
      groups_json: JSON.stringify(kept),
      group_count: groups.length,
      admin_group: admin.slice(0, MAX_GROUP_LENGTH),
      has_admin: groups.includes(admin) ? 1 : 0,
    })
    .onConflictDoUpdate({
      target: r.user_id,
      set: {
        at: sql`excluded.at`,
        claim: sql`excluded.claim`,
        claim_missing: sql`excluded.claim_missing`,
        groups_json: sql`excluded.groups_json`,
        group_count: sql`excluded.group_count`,
        admin_group: sql`excluded.admin_group`,
        has_admin: sql`excluded.has_admin`,
      },
    });
}

type Row = { user_id: string; at: number; claim: string; claim_missing: number | null; groups_json: string; group_count: number; admin_group: string; has_admin: number };
const reportOf = (r: Row): SsoGroupReport => {
  let groups: string[] = [];
  try {
    const parsed = JSON.parse(r.groups_json);
    if (Array.isArray(parsed)) groups = parsed.filter((g): g is string => groupName.safeParse(g).success);
  } catch {}
  return {
    userId: r.user_id,
    at: Number(r.at),
    claim: r.claim,
    claimMissing: r.claim_missing === null || r.claim_missing === undefined ? null : Number(r.claim_missing) === 1,
    groups,
    groupCount: Number(r.group_count),
    adminGroup: r.admin_group,
    hasAdminGroup: Number(r.has_admin) === 1,
  };
};

// Every account's latest report, for the administration only.
export async function ssoGroupReports(user: Identity): Promise<SsoGroupReport[]> {
  requireAdmin(user);
  const r = ssoGroupReportsTable;
  const rows = await orm
    .select({ user_id: r.user_id, at: r.at, claim: r.claim, claim_missing: r.claim_missing, groups_json: r.groups_json, group_count: r.group_count, admin_group: r.admin_group, has_admin: r.has_admin })
    .from(r)
    .orderBy(desc(r.at));
  return rows.map(reportOf);
}

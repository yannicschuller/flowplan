// Sign-in with an LDAP directory and the hourly group sync (modules/auth/ldap.ts
// speaks the protocol).
//
// - The password form of the sign-in page: an address with an account
//   with e-mail and password signs in as before; every other name is
//   checked against the directory (LDAP bind) when LDAP_URL is set.
// - An LDAP account is a directory account like an SSO account: it is
//   found by its DN, else linked to an existing SSO/SCIM account with the
//   same e-mail address, else created (subject "ldap:<dn>"). An account
//   with e-mail and password of that address is never taken over.
// - Its groups (LDAP_GROUP_ATTRIBUTE, by default memberOf: the group's CN
//   and its full DN) feed the SSO group mappings (modules/auth/sso-mappings.ts) and
//   the admin group (OIDC_ADMIN_GROUP), at sign-in and every hour.
// - The two-factor policy of the instance applies as for passwords
//   (modules/auth/two-factor.ts): an authenticator app can be set up and is asked
//   for after the LDAP password.
// - Disabled or deleted in the directory: the hourly sync disables the
//   account (sessions end); enabled again there, the sync or the next
//   sign-in enables it again. Accounts disabled by an administrator stay
//   disabled; dormant ones (no sign-in for a while, modules/auth/dormant-accounts.ts)
//   are active again with the next sign-in.
import { tlsServername, unverifiedTls } from "@/modules/platform/tls-trust";
import { z } from "zod";
import { and, asc, count as countRows, eq, isNull, like, ne, notLike, sql, type AnyColumn } from "drizzle-orm";
import { audit, id, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { directoryStatusTable } from "@/modules/platform/db-schema/directory-status";
import { ldapAccountsTable } from "@/modules/platform/db-schema/ldap-accounts";
import { localAccountsTable } from "@/modules/platform/db-schema/local-accounts";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { usersTable } from "@/modules/platform/db-schema/users";
import { adminGroup } from "./auth";
import { HttpError } from "@/modules/platform/http-error";
import { addressKey } from "@/modules/platform/client-address";
import { beginAttempt, clearFailures, localLoginEnabled, loginKey, passwordLogin, slowDown } from "./local-auth";
import { reapplySsoUser } from "./sso-mappings";
import { setUserDisabled } from "./account-deletion";
import { wakeByProvider } from "./dormant-accounts";
import { translate, type Locale } from "@/modules/i18n/i18n";
import {
  LdapError,
  checkUserFilter,
  entryLocked,
  entryProfile,
  groupNames,
  ldapAuthenticate,
  ldapCheckPassword,
  ldapConfig,
  ldapConfigured,
  ldapReadEntries,
  ldapTest,
  type LdapEntry,
} from "./ldap";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";

const groupName = z.string();

type LdapAccount = { user_id: string; dn: string; username: string; groups_json: string; is_admin: number; locked: number; synced_at: number | null };

const l = ldapAccountsTable;
// The columns of LdapAccount.
const accountColumns = { user_id: l.user_id, dn: l.dn, username: l.username, groups_json: l.groups_json, is_admin: l.is_admin, locked: l.locked, synced_at: l.synced_at };
// lower(column) = lower(value): addresses and DNs in any case.
const same = (column: AnyColumn, value: string) => sql`lower(${column}) = lower(${value})`;
const localAccountWith = async (email: string) =>
  !!(await orm.select({ one: sql`1` }).from(localAccountsTable).where(same(localAccountsTable.email, email)).limit(1)).length;

export const isLdapAccount = async (userId: string) => !!(await orm.select({ one: sql`1` }).from(l).where(eq(l.user_id, userId)).limit(1)).length;
export async function ldapGroups(userId: string): Promise<string[]> {
  const [row] = await orm.select({ groups_json: l.groups_json }).from(l).where(eq(l.user_id, userId)).limit(1);
  try {
    const parsed = row ? JSON.parse(row.groups_json) : [];
    return Array.isArray(parsed) ? parsed.filter((g): g is string => groupName.safeParse(g).success) : [];
  } catch {
    return [];
  }
}

type DirectoryStatus = {
  "ldap.sync": LdapSyncResult;
  "ldap.test": Awaited<ReturnType<typeof ldapTest>> & { at: number };
};
async function status<K extends keyof DirectoryStatus>(key: K, value: DirectoryStatus[K]) {
  const d = directoryStatusTable;
  await orm
    .insert(d)
    .values({ key, value: JSON.stringify(value), updated_at: Date.now() })
    .onConflictDoUpdate({ target: d.key, set: { value: sql`excluded.value`, updated_at: sql`excluded.updated_at` } });
}
async function readStatus<K extends keyof DirectoryStatus>(key: K): Promise<DirectoryStatus[K] | null> {
  const d = directoryStatusTable;
  const [row] = await orm.select({ value: d.value }).from(d).where(eq(d.key, key)).limit(1);
  try {
    return row ? JSON.parse(row.value) : null;
  } catch {
    return null;
  }
}

// Stores what the directory says about one person (inside a transaction).
async function storeEntry(userId: string, entry: LdapEntry, groups: string[], now: number) {
  const profile = entryProfile(entry);
  const u = usersTable;
  await orm.update(u).set({ name: profile.name }).where(eq(u.id, userId));
  // A different address is confirmed by nobody yet: the old confirmation goes.
  if (profile.email)
    await orm
      .update(u)
      .set({ email_verified: sql`case when ${same(u.email, profile.email)} then ${u.email_verified} else 0 end`, email: profile.email })
      .where(eq(u.id, userId));
  await orm
    .update(l)
    .set({ dn: entry.dn, groups_json: JSON.stringify(groups), is_admin: groups.includes(adminGroup()) ? 1 : 0, synced_at: now })
    .where(eq(l.user_id, userId));
}

// The account for a directory entry: found by DN, linked by e-mail, or new.
async function linkAccount(entry: LdapEntry, signInName: string, groups: string[], t: (de: string, en: string) => string) {
  const now = Date.now();
  const profile = entryProfile(entry, signInName);
  let row: LdapAccount | undefined = (await orm.select(accountColumns).from(l).where(same(l.dn, entry.dn)).limit(1))[0];
  if (!row) {
    if (profile.email && await localAccountWith(profile.email))
      throw new HttpError(
        409,
        t(
          "Für diese E-Mail-Adresse gibt es ein Konto mit Passwort. Bitte melde dich mit der E-Mail-Adresse und dessen Passwort an.",
          "There is an account with a password for this e-mail address. Please sign in with the e-mail address and its password.",
        ),
      );
    const subject = `ldap:${entry.dn.toLowerCase()}`;
    const u = usersTable;
    let userId =
      (await orm.select({ id: u.id }).from(u).where(eq(u.subject, subject)).limit(1))[0]?.id ||
      (profile.email ? await directoryAccountByEmail(profile.email) : undefined);
    if (!userId) {
      userId = id();
      await orm.insert(u).values({ id: userId, subject, name: profile.name, email: profile.email });
    }
    await orm.delete(l).where(eq(l.user_id, userId));
    await orm.insert(l).values({ user_id: userId, dn: entry.dn, username: profile.username, created_at: now });
    row = (await orm.select(accountColumns).from(l).where(eq(l.user_id, userId)).limit(1))[0]!;
  }
  const [user] = await orm.select({ disabled: usersTable.disabled }).from(usersTable).where(eq(usersTable.id, row.user_id)).limit(1);
  if (user?.disabled) {
    // Disabled by the sync because the directory had locked the person:
    // the directory lets them in again, so Flowplan does too.
    // Dormant (modules/auth/dormant-accounts.ts): the directory vouches for the
    // person, the account is active again. Locked by an administrator: stays.
    if (!row.locked) {
      if (!(await wakeByProvider(row.user_id, "ldap"))) throw new HttpError(403, t("Dieses Konto ist deaktiviert.", "This account is disabled."));
    } else {
      await setUserDisabled(row.user_id, false);
      await audit("", "ldap.enable", row.user_id, entry.dn);
    }
  }
  await orm.update(l).set({ locked: 0, username: profile.username }).where(eq(l.user_id, row.user_id));
  await storeEntry(row.user_id, entry, groups, now);
  return row.user_id;
}
// The oldest SSO or directory account (no password, no LDAP link yet) with
// this confirmed address.
async function directoryAccountByEmail(email: string) {
  const u = usersTable, a = localAccountsTable;
  // Qualified: a bare column of a one-table select renders unqualified.
  const userId = sql`${u}.${sql.identifier("id")}`;
  const [row] = await orm
    .select({ id: u.id })
    .from(u)
    .where(
      and(
        same(u.email, email),
        ne(u.email, ""),
        eq(u.email_verified, 1),
        isNull(u.demo_until),
        notLike(u.subject, "deleted:%"),
        ne(u.subject, "local-development"),
        sql`not exists ${orm.select({ one: sql`1` }).from(a).where(eq(a.user_id, userId))}`,
        sql`not exists ${orm.select({ one: sql`1` }).from(l).where(eq(l.user_id, userId))}`,
      ),
    )
    .orderBy(asc(u.created_at))
    .limit(1);
  return row?.id;
}

export async function ldapPasswordLogin(identifier: string, password: string, address: string, locale: Locale) {
  const t = translate(locale);
  const config = ldapConfig();
  if (!config) throw new HttpError(403, t("Anmeldung mit Passwort ist ausgeschaltet.", "Password sign-in is turned off."));
  const name = identifier.trim();
  const key = await loginKey("ldap", name);
  const keys = [...addressKey("ip", address), key];
  const attempt = await beginAttempt(keys);
  if (!attempt) throw new HttpError(429, t("Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.", "Too many attempts. Please try again in 15 minutes."));
  const wrong = async () => {
    await attempt.failed();
    return new HttpError(401, t("E-Mail-Adresse oder Passwort stimmt nicht.", "E-mail address or password is wrong."));
  };
  let entry: LdapEntry;
  try {
    await slowDown(keys);
    if (!name || !password) throw (await wrong());
    checkUserFilter(config);
    try {
      entry = await ldapAuthenticate(name, password, config);
    } catch (e) {
      if (e instanceof LdapError && e.invalidCredentials) {
        // The name stays out of the log; the filter is what to look at.
        if (e.message.startsWith("Ambiguous user")) console.warn("LDAP sign-in refused: LDAP_USER_FILTER matches more than one entry for the name given");
        throw (await wrong());
      }
      // A wrong filter or a refused search account (#793): nothing the person
      // can fix, and the directory is reachable – the administration has to.
      if (e instanceof LdapError && e.problem) {
        console.error("LDAP sign-in failed: configuration error –", e.message);
        throw new HttpError(
          500,
          t(
            "Die Anmeldung über das Verzeichnis (LDAP) ist falsch eingerichtet – wende dich an die Administration.",
            "Sign-in through the directory (LDAP) is set up incorrectly – please contact your administrator.",
          ),
        );
      }
      console.error("LDAP sign-in failed", e instanceof Error ? e.message : e);
      throw new HttpError(503, t("Der Verzeichnisdienst (LDAP) ist gerade nicht erreichbar.", "The directory service (LDAP) cannot be reached right now."), { service: "ldap" });
    }
  } finally {
    await attempt.end();
  }
  if (entryLocked(entry)) throw new HttpError(403, t("Dieses Konto ist deaktiviert.", "This account is disabled."));
  const groups = groupNames(entry, config.groupAttribute);
  const userId = await transaction(async () => await linkAccount(entry, name, groups, t));
  await clearFailures(key);
  return { userId, groups };
}

// The password form: local accounts first, the directory for everyone else.
const directoryLogin = z.object({ email: z.string().trim().max(256), password: z.string().max(200) });
export async function directoryPasswordLogin(input: Parameters<typeof directoryLogin.parse>[0], address: string, locale: Locale) {
  if (!ldapConfigured()) return passwordLogin(input, address, locale);
  const { email, password } = directoryLogin.parse(input);
  if (localLoginEnabled() && await localAccountWith(email)) return passwordLogin(input, address, locale);
  return ldapPasswordLogin(email, password, address, locale);
}

// Confirms a change in the settings with the LDAP password.
export async function verifyLdapPassword(userId: string, password: string) {
  const [row] = await orm.select({ dn: l.dn }).from(l).where(eq(l.user_id, userId)).limit(1);
  if (!row || !password) return false;
  try {
    return await ldapCheckPassword(row.dn, password);
  } catch {
    return false;
  }
}

// ---- Sync ----

export type LdapSyncResult = { at: number; ok: boolean; accounts: number; updated: number; disabled: number; enabled: number; error?: string };

// Reads every LDAP account from the directory again: groups, name, address
// and whether it is still there and enabled. A run that would disable more
// than half of the accounts (at least five) stops instead – that is more
// likely a wrong configuration than a mass departure.
export async function syncLdapAccounts(now = Date.now()): Promise<LdapSyncResult> {
  const config = ldapConfig();
  if (!config) return { at: now, ok: false, accounts: 0, updated: 0, disabled: 0, enabled: 0, error: "LDAP is not configured" };
  const accounts = await orm
    .select({ ...accountColumns, disabled: usersTable.disabled })
    .from(l)
    .innerJoin(usersTable, eq(usersTable.id, l.user_id))
    .orderBy(asc(l.created_at));
  const result: LdapSyncResult = { at: now, ok: true, accounts: accounts.length, updated: 0, disabled: 0, enabled: 0 };
  try {
    const entries = accounts.length ? await ldapReadEntries(accounts.map((a) => a.dn), config) : new Map<string, LdapEntry | null>();
    const gone = accounts.filter((a) => {
      const entry = entries.get(a.dn);
      return (!entry || entryLocked(entry)) && !a.disabled;
    });
    if (gone.length >= 5 && gone.length * 2 > accounts.length)
      throw new LdapError(`Sync stopped: ${gone.length} of ${accounts.length} accounts would be disabled`);
    await transaction(async () => {
      for (const a of accounts) {
        const entry = entries.get(a.dn);
        if (!entry || entryLocked(entry)) {
          if (!a.disabled) {
            await setUserDisabled(a.user_id, true);
            await orm.update(l).set({ locked: 1 }).where(eq(l.user_id, a.user_id));
            await audit("", "ldap.disable", a.user_id, entry ? "locked" : "missing");
            result.disabled++;
          }
          continue;
        }
        if (a.disabled && a.locked) {
          await setUserDisabled(a.user_id, false);
          await orm.update(l).set({ locked: 0 }).where(eq(l.user_id, a.user_id));
          await audit("", "ldap.enable", a.user_id, a.dn);
          result.enabled++;
        }
        const groups = groupNames(entry, config.groupAttribute);
        if (JSON.stringify(groups) !== a.groups_json) result.updated++;
        await storeEntry(a.user_id, entry, groups, now);
        // Sessions of pure LDAP accounts carry the new groups (admin right).
        const u = usersTable, st = sessionsTable;
        if ((await orm.select({ one: sql`1` }).from(u).where(and(eq(u.id, a.user_id), like(u.subject, "ldap:%"))).limit(1)).length)
          await orm.update(st).set({ groups_json: JSON.stringify(groups) }).where(and(eq(st.user_id, a.user_id), eq(st.sso, 1)));
        await reapplySsoUser(a.user_id);
      }
    });
  } catch (e) {
    result.ok = false;
    result.error = e instanceof Error ? e.message : "LDAP error";
  }
  await status("ldap.sync", result);
  return result;
}

export async function testLdapConnection() {
  const result = { ...(await ldapTest()), at: Date.now() };
  await status("ldap.test", result);
  return result;
}

export async function ldapStatus() {
  const config = ldapConfig();
  return {
    configured: !!config,
    url: config?.url || "",
    baseDn: config?.baseDn || "",
    bindDn: config?.bindDn || "",
    userFilter: config?.userFilter || "",
    groupAttribute: config?.groupAttribute || "",
    startTls: !!config?.startTls,
    // Certificate checks (#286), also for the contacts sync (LDAP_URL alone).
    tlsServername: tlsServername("LDAP") || "",
    tlsUnverified: unverifiedTls().includes("LDAP"),
    accounts: Number((await orm.select({ n: countRows() }).from(l))[0]?.n || 0),
    lastSync: await readStatus("ldap.sync"),
    lastTest: await readStatus("ldap.test"),
  };
}
export type LdapStatus = Awaited<ReturnType<typeof ldapStatus>>;

const runtime: typeof globalThis & { flowplanLdapTimer?: ReturnType<typeof setInterval> } = globalThis;
export function startLdapSyncWorker() {
  if (runtime.flowplanLdapTimer || !ldapConfigured()) return;
  // A broken LDAP_USER_FILTER shows in the log at start (#793).
  checkUserFilter();
  // Cluster mode: the leader only (modules/platform/cluster/leader.ts).
  const tick = () => {
    leaderDuty("ldap-accounts", async () => {
      if (!(await workersPaused())) await syncLdapAccounts();
    }).catch((error) => console.error("LDAP sync failed", error instanceof Error ? error.message : error));
  };
  setTimeout(tick, 60_000).unref?.();
  runtime.flowplanLdapTimer = setInterval(tick, 3600_000);
  runtime.flowplanLdapTimer.unref?.();
}

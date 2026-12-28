// Changing someone else's display name (#975). The name is account-wide:
// it shows in every workspace the person belongs to.
//
// - Instance administrators change it in Administration → Benutzer.
// - Workspace owners change it in Settings → Arbeitsbereich → Mitglieder,
//   but only for a person who belongs to no workspace other than ones this
//   owner owns – else they would rename someone in a workspace that is not
//   theirs. The list shows the action disabled with the reason.
// - Names that come from somewhere else stay locked: accounts from SSO or
//   the auth proxy take the provider's name at every sign-in, LDAP accounts
//   at every directory sync, and accounts managed through SCIM at every
//   update from the directory – a change here would not last.
// - The same rules as for one's own name (modules/auth/local-auth.ts
//   updateLocalProfile): trimmed, 1–80 characters, no control characters.
// - The person gets a notification ("… hat deinen Namen von „A“ zu „B“
//   geändert") and can change it back at any time in their own settings
//   (only accounts with e-mail and password are renamed here, and those
//   always change their own name). The change is in the activity log with
//   both names.
import type { CommandRunner } from "@/modules/platform/command-runner";
import { z } from "zod";
import { and, count as countRows, eq, isNull, notLike, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { ldapAccountsTable } from "@/modules/platform/db-schema/ldap-accounts";
import { localAccountsTable } from "@/modules/platform/db-schema/local-accounts";
import { membersTable } from "@/modules/platform/db-schema/members";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { scimUsersTable } from "@/modules/auth/db-schema/scim-users";
import { usersTable } from "@/modules/platform/db-schema/users";
import { db } from "@/modules/platform/db-driver";
import { HttpError } from "@/modules/platform/http-error";
import { auditAsync } from "@/modules/platform/audit";
import { securityEvent } from "./security-events";
import { notificationFields } from "@/modules/platform/notification-fields";
import { translate, type Locale } from "@/modules/i18n/i18n";

const nameInput = z.string();
export const NAME_MAX = 80;
// Control characters (tabs, line breaks, escape …) and the Unicode line and
// paragraph separators: a name is one line of text.
const CONTROL = /[\p{Cc}\u2028\u2029]/u;
// Where the notification leads: the profile with the name field.
export const NAME_CHANGED_LINK = "#settings/account/profile";

// A display name as entered: trimmed and checked; the message in the
// person's language.
export function parseDisplayName(input: Parameters<typeof nameInput.safeParse>[0], locale: Locale): string {
  const t = translate(locale);
  const value = nameInput.safeParse(input).data?.trim() ?? "";
  if (!value) throw new HttpError(400, t("Bitte einen Namen angeben.", "Please enter a name.||person"));
  if (value.length > NAME_MAX) throw new HttpError(400, t(`Der Name darf höchstens ${NAME_MAX} Zeichen lang sein.`, `The name may be at most ${NAME_MAX} characters long.`));
  if (CONTROL.test(value)) throw new HttpError(400, t("Der Name darf keine Steuerzeichen oder Zeilenumbrüche enthalten.", "The name must not contain control characters or line breaks."));
  return value;
}
export const displayNameSchema = z.string().trim().min(1).max(NAME_MAX).refine((v) => !CONTROL.test(v));

// Where an account's name comes from when not from Flowplan itself.
export type NameSource = "scim" | "ldap" | "sso";
type ByUser = typeof scimUsersTable | typeof ldapAccountsTable | typeof localAccountsTable;
const hasRow = async (t: ByUser, userId: string) => !!(await orm.select({ one: sql`1` }).from(t).where(eq(t.user_id, userId)).limit(1)).length;
export async function nameManagedBy(userId: string): Promise<NameSource | null> {
  if (await hasRow(scimUsersTable, userId)) return "scim";
  if (await hasRow(ldapAccountsTable, userId)) return "ldap";
  if (!(await hasRow(localAccountsTable, userId))) return "sso";
  return null;
}
// The same for every account at once (Administration → Benutzer): only the
// accounts whose name is managed elsewhere.
export async function managedNames(): Promise<Record<string, NameSource>> {
  const u = usersTable;
  // Qualified: a bare column of a one-table select renders unqualified.
  const userId = sql`${u}.${sql.identifier("id")}`;
  const of = (t: ByUser) => orm.select({ one: sql`1` }).from(t).where(eq(t.user_id, userId));
  const rows = await orm
    .select({
      id: u.id,
      source: sql<NameSource>`case when exists ${of(scimUsersTable)} then 'scim' when exists ${of(ldapAccountsTable)} then 'ldap' else 'sso' end`,
    })
    .from(u)
    .where(
      and(
        isNull(u.demo_until),
        notLike(u.subject, "deleted:%"),
        or(sql`exists ${of(scimUsersTable)}`, sql`exists ${of(ldapAccountsTable)}`, sql`not exists ${of(localAccountsTable)}`),
      ),
    );
  return Object.fromEntries(rows.map((r) => [r.id, r.source]));
}
export function managedReason(source: NameSource, locale: Locale) {
  const t = translate(locale);
  return source === "scim"
    ? t("Der Name kommt aus der Benutzerverwaltung (SCIM) und lässt sich nur dort ändern.", "The name comes from the user directory (SCIM) and can only be changed there.")
    : source === "ldap"
      ? t("Der Name kommt aus dem LDAP-Verzeichnis und lässt sich nur dort ändern.", "The name comes from the LDAP directory and can only be changed there.")
      : t("Der Name kommt vom Anmeldeanbieter (SSO) und wird bei jeder Anmeldung übernommen – ändern lässt er sich nur dort.", "The name comes from the sign-in provider (SSO) and is taken over at every sign-in – it can only be changed there.");
}

// Why a workspace owner may not rename a member – null when they may.
export type OwnerRenameRefusal = "self" | NameSource | "other_workspace";
// For every member of a workspace at once (Settings → Arbeitsbereich →
// Mitglieder of an owner): the members the owner may not rename, with why.
export async function ownerRenameRefusals(ownerId: string, workspaceId: string): Promise<Record<string, OwnerRenameRefusal>> {
  const managed = await managedNames();
  const m = alias(membersTable, "m"), o = alias(membersTable, "o");
  const others = orm
    .select({ n: countRows() })
    .from(o)
    .where(and(eq(o.user_id, sql`${m}.${sql.identifier("user_id")}`), sql`not exists ${ownedBy(o, ownerId)}`));
  const members = await orm
    .select({ user_id: m.user_id, others: sql<number>`(${others})` })
    .from(m)
    .where(eq(m.workspace_id, workspaceId));
  const refusals: Record<string, OwnerRenameRefusal> = {};
  for (const m of members) {
    if (m.user_id === ownerId) refusals[m.user_id] = "self";
    else if (managed[m.user_id]) refusals[m.user_id] = managed[m.user_id];
    else if (Number(m.others) > 0) refusals[m.user_id] = "other_workspace";
  }
  return refusals;
}

// The workspace of membership `o` is owned by `ownerId`.
function ownedBy(o: ReturnType<typeof alias<typeof membersTable, string>>, ownerId: string) {
  const mine = alias(membersTable, "mine");
  return orm
    .select({ one: sql`1` })
    .from(mine)
    .where(and(eq(mine.workspace_id, o.workspace_id), eq(mine.user_id, ownerId), eq(mine.role, "owner")));
}

type Actor = { id: string; name: string };
export type RenameVia = { admin: true } | { workspaceId: string };

// "Namen ändern": checks who may, writes the name, the activity log and the
// person's notification. Returns the new name.
export async function renameMember(actor: Actor, userId: string, input: Parameters<CommandRunner>[1], via: RenameVia, locale: Locale) {
  const t = translate(locale);
  const name = parseDisplayName(z.util.isObject(input) || Array.isArray(input) ? input.name : undefined, locale);
  const previous = await db.tx(async () => {
    const u = usersTable;
    const [target] = await orm
      .select({ name: u.name })
      .from(u)
      .where(and(eq(u.id, userId), isNull(u.demo_until), notLike(u.subject, "deleted:%")))
      .limit(1);
    if (!target) throw new HttpError(404, t("Konto nicht gefunden.", "Account not found."));
    if (userId === actor.id) throw new HttpError(400, t("Deinen eigenen Namen änderst du in deinen Einstellungen unter Konto & Sicherheit.", "You change your own name in your settings under Account & security."));
    if ("workspaceId" in via) {
      const mb = membersTable;
      if (!(await orm.select({ one: sql`1` }).from(mb).where(and(eq(mb.workspace_id, via.workspaceId), eq(mb.user_id, userId))).limit(1)).length)
        throw new HttpError(404, t("Mitglied nicht gefunden.", "Member not found."));
      // Every workspace of the person must be one this owner owns.
      const o = alias(membersTable, "o");
      const [foreign] = await orm
        .select({ one: sql`1` })
        .from(o)
        .where(and(eq(o.user_id, userId), sql`not exists ${ownedBy(o, actor.id)}`))
        .limit(1);
      if (foreign)
        throw new HttpError(
          403,
          t(
            "Diese Person gehört auch zu Arbeitsbereichen, die dir nicht gehören. Ihr Name gilt überall – ändern können ihn nur sie selbst oder die Administration.",
            "This person also belongs to workspaces you do not own. Their name applies everywhere – only they or the administrators can change it.",
          ),
        );
    }
    const source = await nameManagedBy(userId);
    if (source) throw new HttpError(409, managedReason(source, locale));
    if (target.name === name) throw new HttpError(400, t("Das ist schon der Name dieser Person.", "That already is this person's name."));
    await orm.update(u).set({ name }).where(eq(u.id, userId));
    await auditAsync(actor.id, "admin" in via ? "admin.changeName" : "member.changeName", userId, `${target.name} → ${name}`.slice(0, 500));
    // In the inbox (and wherever the person gets security notices): who,
    // from what to what, and the way back.
    const [actor_id, subtype, severity, params, excerpt] = notificationFields({ actorId: actor.id, subtype: "name_changed", params: { actor: actor.name, old: target.name, name } });
    await orm.insert(notificationsTable).values({
      id: id(),
      user_id: userId,
      body: `${actor.name} hat deinen Namen von „${target.name}“ zu „${name}“ geändert. Du kannst ihn jederzeit in deinen Einstellungen ändern.`,
      kind: "security",
      link: NAME_CHANGED_LINK,
      actor_id,
      subtype,
      severity,
      params,
      excerpt,
    });
    return target.name;
  });
  // An administrator's change of an account is a security event as the
  // other changes of theirs are; an owner's stays in the activity log.
  if ("admin" in via) securityEvent("admin.user", { actorId: actor.id, detail: `name changed ${userId}` });
  return { name, previous };
}

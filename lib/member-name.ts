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
// - The same rules as for one's own name (lib/local-auth.ts
//   updateLocalProfile): trimmed, 1–80 characters, no control characters.
// - The person gets a notification ("… hat deinen Namen von „A“ zu „B“
//   geändert") and can change it back at any time in their own settings
//   (only accounts with e-mail and password are renamed here, and those
//   always change their own name). The change is in the activity log with
//   both names.
import { z } from "zod";
import { all, id, one, run } from "./db";
import { db } from "./db-driver";
import { HttpError } from "./auth";
import { auditAsync } from "./audit";
import { securityEvent } from "./security-events";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "./notification-fields";
import { translate, type Locale } from "./i18n";

export const NAME_MAX = 80;
// Control characters (tabs, line breaks, escape …) and the Unicode line and
// paragraph separators: a name is one line of text.
const CONTROL = /[\p{Cc}\u2028\u2029]/u;
// Where the notification leads: the profile with the name field.
export const NAME_CHANGED_LINK = "#settings/account/profile";

// A display name as entered: trimmed and checked; the message in the
// person's language.
export function parseDisplayName(input: unknown, locale: Locale): string {
  const t = translate(locale);
  const value = typeof input === "string" ? input.trim() : "";
  if (!value) throw new HttpError(400, t("Bitte einen Namen angeben.", "Please enter a name.||person"));
  if (value.length > NAME_MAX) throw new HttpError(400, t(`Der Name darf höchstens ${NAME_MAX} Zeichen lang sein.`, `The name may be at most ${NAME_MAX} characters long.`));
  if (CONTROL.test(value)) throw new HttpError(400, t("Der Name darf keine Steuerzeichen oder Zeilenumbrüche enthalten.", "The name must not contain control characters or line breaks."));
  return value;
}
export const displayNameSchema = z.string().trim().min(1).max(NAME_MAX).refine((v) => !CONTROL.test(v));

// Where an account's name comes from when not from Flowplan itself.
export type NameSource = "scim" | "ldap" | "sso";
export async function nameManagedBy(userId: string): Promise<NameSource | null> {
  if (await one("SELECT 1 FROM scim_users WHERE user_id=?", userId)) return "scim";
  if (await one("SELECT 1 FROM ldap_accounts WHERE user_id=?", userId)) return "ldap";
  if (!(await one("SELECT 1 FROM local_accounts WHERE user_id=?", userId))) return "sso";
  return null;
}
// The same for every account at once (Administration → Benutzer): only the
// accounts whose name is managed elsewhere.
export async function managedNames(): Promise<Record<string, NameSource>> {
  const rows = await all<{ id: string; source: NameSource }>(
    `SELECT u.id,CASE WHEN EXISTS(SELECT 1 FROM scim_users s WHERE s.user_id=u.id) THEN 'scim'
       WHEN EXISTS(SELECT 1 FROM ldap_accounts l WHERE l.user_id=u.id) THEN 'ldap' ELSE 'sso' END source
     FROM users u WHERE u.demo_until IS NULL AND u.subject NOT LIKE 'deleted:%'
       AND (EXISTS(SELECT 1 FROM scim_users s WHERE s.user_id=u.id) OR EXISTS(SELECT 1 FROM ldap_accounts l WHERE l.user_id=u.id)
         OR NOT EXISTS(SELECT 1 FROM local_accounts a WHERE a.user_id=u.id))`,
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
  const members = await all<{ user_id: string; others: number }>(
    `SELECT m.user_id,(SELECT count(*) FROM members o WHERE o.user_id=m.user_id
       AND NOT EXISTS(SELECT 1 FROM members mine WHERE mine.workspace_id=o.workspace_id AND mine.user_id=? AND mine.role='owner')) others
     FROM members m WHERE m.workspace_id=?`,
    ownerId,
    workspaceId,
  );
  const refusals: Record<string, OwnerRenameRefusal> = {};
  for (const m of members) {
    if (m.user_id === ownerId) refusals[m.user_id] = "self";
    else if (managed[m.user_id]) refusals[m.user_id] = managed[m.user_id];
    else if (Number(m.others) > 0) refusals[m.user_id] = "other_workspace";
  }
  return refusals;
}

type Actor = { id: string; name: string };
export type RenameVia = { admin: true } | { workspaceId: string };

// "Namen ändern": checks who may, writes the name, the activity log and the
// person's notification. Returns the new name.
export async function renameMember(actor: Actor, userId: string, input: unknown, via: RenameVia, locale: Locale) {
  const t = translate(locale);
  const name = parseDisplayName(input && typeof input === "object" ? (input as { name?: unknown }).name : undefined, locale);
  const previous = await db.tx(async () => {
    const target = await one<{ name: string }>("SELECT name FROM users WHERE id=? AND demo_until IS NULL AND subject NOT LIKE 'deleted:%'", userId);
    if (!target) throw new HttpError(404, t("Konto nicht gefunden.", "Account not found."));
    if (userId === actor.id) throw new HttpError(400, t("Deinen eigenen Namen änderst du in deinen Einstellungen unter Konto & Sicherheit.", "You change your own name in your settings under Account & security."));
    if ("workspaceId" in via) {
      if (!(await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=?", via.workspaceId, userId)))
        throw new HttpError(404, t("Mitglied nicht gefunden.", "Member not found."));
      // Every workspace of the person must be one this owner owns.
      const foreign = await one(
        "SELECT 1 FROM members o WHERE o.user_id=? AND NOT EXISTS(SELECT 1 FROM members mine WHERE mine.workspace_id=o.workspace_id AND mine.user_id=? AND mine.role='owner')",
        userId,
        actor.id,
      );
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
    await run("UPDATE users SET name=? WHERE id=?", name, userId);
    await auditAsync(actor.id, "admin" in via ? "admin.changeName" : "member.changeName", userId, `${target.name} → ${name}`.slice(0, 500));
    // In the inbox (and wherever the person gets security notices): who,
    // from what to what, and the way back.
    await run(
      `INSERT INTO notifications(id,user_id,body,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,'security',?,${NOTIFICATION_FIELD_VALUES})`,
      id(),
      userId,
      `${actor.name} hat deinen Namen von „${target.name}“ zu „${name}“ geändert. Du kannst ihn jederzeit in deinen Einstellungen ändern.`,
      NAME_CHANGED_LINK,
      ...notificationFields({ actorId: actor.id, subtype: "name_changed", params: { actor: actor.name, old: target.name, name } }),
    );
    return target.name;
  });
  // An administrator's change of an account is a security event as the
  // other changes of theirs are; an owner's stays in the activity log.
  if ("admin" in via) securityEvent("admin.user", { actorId: actor.id, detail: `name changed ${userId}` });
  return { name, previous };
}

// Deleting an account: by an admin once it was deactivated, or by the
// person themself (Settings → General → Your profile).
// tests/account-deletion.test.ts checks that no personal row is left.
// Workspaces only this person belonged to are removed, shared workspaces get
// another owner if needed, private spaces go with the person. What they
// contributed to shared workspaces stays, under "Deleted account"; personal
// data – name, e-mail, password, passkeys, sessions, settings – is removed.
import { storedDescendants } from "./subspaces";
import { z } from "zod";
import { all, audit, lockFor, one, run, inSavepoint, lockMembership } from "./db";
import { HttpError } from "./auth";
import { ADMINS_LOCK, localLoginEnabled } from "./local-auth";
import { ssoOnlyAccount } from "./identities";
import { keepSpaceTemplates, purgePages, purgeWorkspace } from "./workspace-lifecycle";
import type { Identity, Page } from "./types";
import { mapAsync } from "./each-async";
import { stopRunning } from "./time-tracking";
import { forgetAiPerson } from "./metrics";

type Plan = {
  name: string;
  removed: { id: string; name: string }[];
  handedOver: { id: string; name: string; to: string }[];
  // Shared only with deactivated accounts: those may be enabled again, so
  // the workspace stays (ownership passes to one of them when needed).
  kept: { id: string; name: string; disabled: number }[];
  privateSpaces: number;
};

// Personal data of the account, removed in any case.
const PERSONAL = [
  "sessions",
  // Whiteboard private mode and planning poker (lib/whiteboard-facilitation.ts).
  "whiteboard_private_parts",
  "whiteboard_private_clients",
  "whiteboard_estimate_votes",
  // AI settings with a sealed key, rules on what the AI may read.
  "ai_user_settings",
  "ai_saved_providers",
  "ai_user_policy",
  "ai_access_rules",
  // AI properties waiting to be computed on this person's behalf.
  "ai_cell_jobs",
  "api_tokens",
  // App passwords for WebDAV and what they left for a moment (#1663).
  "webdav_passwords",
  "webdav_scratch",
  "webdav_aside",
  "auth_tokens",
  // A pending deletion for an unconfirmed address (#436).
  "unconfirmed_deletions",
  "auth_challenges",
  // Uploads in flight (#493–#495, lib/staging-quota.ts).
  "staged_uploads",
  // Transcription minutes and running reservations (#817).
  "transcription_usage",
  "transcription_reservations",
  // New public links of the last day (#819).
  "public_share_events",
  "caldav_accesses",
  "carddav_accesses",
  "calendar_feeds",
  "favorites",
  "row_favorites",
  "today_favorites",
  "journal_unlocks",
  // Unlocked spaces of protected pages (#950).
  "space_unlocks",
  "passkeys",
  // Two-factor: the sealed app secret and the recovery codes.
  "user_totp",
  "recovery_codes",
  // Git export of spaces they own, with the sealed access token; the
  // working copies go after the command (lib/space-git-export.ts).
  "space_git_exports",
  "local_accounts",
  "mobile_devices",
  "sso_sources",
  // The groups of the latest SSO sign-in (#289, lib/sso-group-report.ts).
  "sso_group_reports",
  "push_subscriptions",
  // Chat apps with their sealed tokens, choices and Telegram link codes
  // (lib/messengers.ts); their queue goes with the connections.
  "messenger_targets",
  "messenger_settings",
  "telegram_links",
  "notifications",
  "notification_prefs",
  // Mentions in whiteboard comment pins already told (#455).
  "whiteboard_mention_notices",
  "user_shortcuts",
  // Own start page layouts (lib/home-layout.ts).
  "home_layouts",
  // The checklist "Erste Schritte" and which space was the sample
  // (lib/getting-started.ts, lib/sample-space.ts).
  "getting_started",
  "sample_spaces",
  "page_follows",
  "page_visits",
  // The quick search's own visit history (#243, lib/search-visits.ts).
  "search_visits",
  "page_view_prefs",
  // Own filters on views (#1347, lib/personal-filters-server.ts).
  "view_personal_filters",
  // The own task page per workspace (#208); the page itself stays a page.
  "personal_task_pages",
  // Where "Aufgabe hinzufügen" writes (#457); the database stays.
  "my_task_targets",
  "presence",
  // (editor_presence has no user_id: its rows go with the sessions.)
  "record_views",
  "task_reminders",
  "date_reminders",
  // "Erinnern …" of pages and records (#810, lib/page-reminders.ts).
  "page_reminders",
  "user_avatars",
  "saved_searches",
  // Own order of the collections in the sidebar (#86).
  "collection_order",
  "group_members",
  "comment_reactions",
  // Chat (#951): reactions, read state and notification levels, and the
  // memberships of private channels and direct conversations. The messages
  // stay in their conversations under "Gelöschtes Konto".
  "chat_reactions",
  "chat_reads",
  "chat_members",
  // Messages to send later and reminders (schema 171, lib/chat-extras.ts):
  // nothing goes out or reminds as a deleted account (also a shell), and
  // a call the person is still in (#952) is left.
  "chat_scheduled",
  "chat_reminders",
  // Being a channel admin (schema 185, lib/chat-settings.ts).
  "chat_admins",
  "call_members",
  // The apps' call tokens, answer tickets and rings (#955).
  "call_app_tokens",
  "call_answer_tickets",
  // Links for one file from an AI assistant (#1751).
  "mcp_upload_links",
  // Consents for connected apps (#1862); the connections go with api_tokens.
  "oauth_codes",
  "call_rings",
  // Rings of the call log (schema 190, lib/calls/history.ts).
  "call_history_rings",
  // Devices added beside the main one (schema 175): gone with call_members.
  "call_devices",
  // Scheduled meetings (#953): the invitations and answers; meetings the
  // person organised stay for the others, without an organiser.
  "sched_attendees",
  "sched_day_sent",
  // The chat status: custom status, do not disturb, quiet hours (#951).
  "user_status",
  // Directory links: SCIM provisioning and LDAP sign-in.
  "scim_users",
  "scim_user_aliases",
  "scim_group_members",
  "directory_group_members",
  "ldap_accounts",
  // SSO identities (#101): a shell left behind never signs in again.
  "user_identities",
  "oidc_pending_links",
  // What a real deletion removes by cascade has to go from a shell too:
  // calendar sync (sealed tokens; the worker would keep syncing), guest
  // access, encryption keys, devices and in-flight sign-ins, the person's
  // own settings, drafts and sticker library.
  "calendar_sync_mappings",
  "calendar_connections",
  "calendar_oauth_flows",
  "caldav_profile_links",
  "carddav_profile_links",
  "workspace_guests",
  "e2ee_space_keys",
  "e2ee_identities",
  // The mail client's encrypted vault (docs/specs/mail.md).
  "mail_vault",
  "mail_icons",
  "mail_fetch",
  "mail_share_keys",
  "mail_share_people",
  // Device calendars (lib/device-calendars.ts): the databases stay.
  "device_calendar_links",
  // Calendars by iCal link (#1924).
  "ical_subscriptions",
  // Tab sets (#1961).
  "tab_sets",
  "app_devices",
  "app_unlock_keys",
  // The Apple Watch (#1471): tokens, pins, action log, voice notes in flight.
  "watch_tokens",
  "watch_pins",
  "watch_action_log",
  "watch_audio",
  "idempotency_keys",
  "push_tests",
  "background_jobs",
  "print_snapshots",
  "widget_counter_days",
  "widget_focus",
  "weekly_digests",
  "sidebar_state",
  "form_drafts",
  "capture_targets",
  "default_spaces",
  "inbox_sort_rules",
  "inbox_sort_history",
  "instance_banner_seen",
  "notebook_stickers",
  "inline_reactions",
  // No foreign key, so not even a real deletion removed these: access to
  // single records and the cursor on a whiteboard.
  "row_grants",
  "whiteboard_presence",
  // Flashcards: learning state, log and own settings (docs/specs/flashcards.md §13.3).
  "card_states",
  "review_log",
  "study_prefs",
  "card_events",
];

// Disabling an account (Administration → Users, SCIM "active": false, the
// LDAP sync, a content report): it loses every session at once; API tokens
// stop working because they check the flag. Locked this way it stays locked
// until an administrator (or SCIM, the directory) enables it – unlike a
// dormant account (lib/dormant-accounts.ts), it never wakes up by a
// sign-in. Enabling clears the flag and its reason.
export async function setUserDisabled(userId: string, disabled: boolean) {
  await run("UPDATE users SET disabled=?,disabled_reason=? WHERE id=?", disabled ? 1 : 0, disabled ? "admin" : null, userId);
  if (disabled) {
    await run("DELETE FROM sessions WHERE user_id=?", userId);
    // Mail sign-ins the server kept to check for new mail (#1981).
    await run("DELETE FROM mail_fetch WHERE user_id=?", userId);
  }
  // Enabled again by an admin: the account is wanted, a pending deletion
  // ends and the days without use count from now (lib/inactive-accounts.ts).
  else await run("UPDATE users SET last_active_at=?,deletion_notice_at=NULL,deletion_reminder_at=NULL,deletion_due_at=NULL WHERE id=?", Date.now(), userId);
}

export async function deletionPlan(userId: string): Promise<Plan> {
  const user = await one<{ name: string }>("SELECT name FROM users WHERE id=?", userId);
  if (!user) throw new HttpError(404, "Benutzer nicht gefunden.");
  const removed: Plan["removed"] = [],
    handedOver: Plan["handedOver"] = [],
    kept: Plan["kept"] = [];
  for (const w of await all<{ id: string; name: string; role: string }>(
    "SELECT w.id,w.name,m.role FROM workspaces w JOIN members m ON m.workspace_id=w.id WHERE m.user_id=?",
    userId,
  )) {
    // Active members first, so the longest-standing active owner/editor
    // takes over; deactivated ones only count as members who come back.
    const others = await all<{ user_id: string; role: string; name: string; disabled: number }>(
      "SELECT m.user_id,m.role,u.name,u.disabled FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND m.user_id<>? ORDER BY u.disabled, CASE m.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, u.created_at",
      w.id,
      userId,
    );
    const active = others.filter((o) => !o.disabled);
    if (!others.length) removed.push({ id: w.id, name: w.name });
    else if (!active.length) kept.push({ id: w.id, name: w.name, disabled: others.length });
    else if (w.role === "owner" && !active.some((o) => o.role === "owner")) handedOver.push({ id: w.id, name: w.name, to: active[0].name });
  }
  const privateSpaces = Number((await one<{ n: number }>("SELECT count(*) n FROM spaces WHERE owner_id=? AND visibility='private' AND parent_id IS NULL", userId))?.n || 0);
  return { name: user.name, removed, handedOver, kept, privateSpaces };
}

// Inside the command's transaction.
export async function deleteAccount(admin: Identity, userId: string) {
  if (userId === admin.id) throw new HttpError(400, "Das eigene Konto lässt sich hier nicht löschen.");
  const target = await one<{ disabled: number; demo_until: number | null }>("SELECT disabled,demo_until FROM users WHERE id=?", userId);
  if (!target) throw new HttpError(404, "Benutzer nicht gefunden.");
  if (!target.disabled) throw new HttpError(409, "Bitte das Konto zuerst deaktivieren.");
  if (await lastAdmin(userId)) throw new HttpError(409, "Das letzte Admin-Konto lässt sich nicht löschen.");
  const plan = await deletionPlan(userId);
  await removeAccount(userId, plan.removed, {});
  await audit(admin.id, "admin.deleteUser", userId, plan.name);
  return plan;
}

// Deleted for inactivity (lib/inactive-accounts.ts): like an admin deletion,
// without an admin. Returns what happened, for the activity log.
export async function deleteInactiveAccount(userId: string) {
  const plan = await deletionPlan(userId);
  await removeAccount(userId, plan.removed, {});
  return plan;
}

// The last enabled administrator with e-mail and password.
export async function lastAdmin(userId: string) {
  // Checked before a deletion writes: one at a time (lib/local-auth.ts).
  await lockFor(ADMINS_LOCK);
  return (
    !!(await one("SELECT 1 FROM local_accounts WHERE user_id=? AND is_admin=1", userId)) &&
    !(await one("SELECT 1 FROM local_accounts a JOIN users u ON u.id=a.user_id WHERE a.is_admin=1 AND a.user_id<>? AND u.disabled=0", userId))
  );
}

// What deleting one's own account would do. A workspace is only removed
// when nobody else is a member at all; one shared with deactivated accounts
// only has no successor and stops the deletion (an admin deletion keeps it
// for them instead).
type OwnPlan = Omit<Plan, "handedOver"> & {
  handedOver: (Plan["handedOver"][number] & { toId: string; candidates: { id: string; name: string }[] })[];
  blocked: { id: string; name: string }[];
  // Typing the e-mail address (or the name without one); accounts with a
  // password confirm with the password instead.
  confirm: { kind: "password" | "text"; text: string };
  refusal?: string;
};
export async function ownDeletionPlan(user: Identity): Promise<OwnPlan> {
  const plan = await deletionPlan(user.id);
  const blocked: OwnPlan["blocked"] = plan.kept.map((w) => ({ id: w.id, name: w.name }));
  const handedOver = await mapAsync(plan.handedOver, async (w) => {
    const candidates = await all<{ id: string; name: string }>(
      "SELECT u.id,u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND m.user_id<>? AND u.disabled=0 ORDER BY CASE m.role WHEN 'editor' THEN 0 ELSE 1 END, u.created_at",
      w.id,
      user.id,
    );
    return { ...w, toId: candidates[0].id, to: candidates[0].name, candidates };
  });
  const row = await one<{ email: string; demo_until: number | null }>("SELECT email,demo_until FROM users WHERE id=?", user.id);
  const local = await confirmsWithPassword(user.id);
  const refusal =
    user.demo || row?.demo_until
      ? "Demo-Konten lassen sich nicht löschen – sie enden mit dem Abmelden von selbst."
      : (await lastAdmin(user.id))
        ? "Du bist das letzte Admin-Konto. Ernenne zuerst eine andere Person zum Admin."
        : blocked.length
          ? `„${blocked[0].name}“ hat außer dir nur deaktivierte Mitglieder und niemanden, der den Arbeitsbereich übernimmt. Bitte wende dich an die Admins.`
          : undefined;
  return {
    ...plan,
    handedOver,
    blocked,
    confirm: { kind: local ? "password" : "text", text: local ? "" : row?.email || plan.name },
    ...(refusal ? { refusal } : {}),
  };
}

// Only an account that still has a password (#101: it can be removed once
// SSO is connected) and may use it (OIDC_LINKED_SSO_ONLY).
export const confirmsWithPassword = async (userId: string) =>
  localLoginEnabled() && !!(await one("SELECT 1 FROM local_accounts WHERE user_id=? AND password_hash<>''", userId)) && !(await ssoOnlyAccount(userId));

// The person deletes their own account (command "account.delete"). The
// confirmation is the account's e-mail address (or name without one); the
// sign-in route checks the password first and passes the address on.
// passwordChecked: set only by the sign-in route after checking the
// password; accounts with a password cannot be deleted through a command.
export async function deleteOwnAccount(user: Identity, input: unknown, passwordChecked = false) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  if (!passwordChecked && !user.demo && await confirmsWithPassword(user.id))
    throw new HttpError(403, "Bitte bestätige mit deinem Passwort.");
  const { confirm, successors = {} } = z
    .object({ confirm: z.string().max(300), successors: z.record(z.string(), z.string()).optional() })
    .parse(input);
  const plan = await ownDeletionPlan(user);
  if (plan.refusal) throw new HttpError(409, plan.refusal);
  const expected = (await one<{ email: string }>("SELECT email FROM users WHERE id=?", user.id))?.email || plan.name;
  if (confirm.trim().toLowerCase() !== expected.trim().toLowerCase())
    throw new HttpError(400, "Die Bestätigung stimmt nicht mit deinem Konto überein.");
  const chosen: Record<string, string> = {};
  for (const w of plan.handedOver) {
    const pick = successors[w.id] ?? w.toId;
    if (!w.candidates.some((c) => c.id === pick)) throw new HttpError(400, `Für „${w.name}“ bitte ein Mitglied als neuen Eigentümer wählen.`);
    chosen[w.id] = pick;
  }
  await removeAccount(user.id, plan.removed, chosen);
  await audit(user.id, "account.delete", user.id, plan.name);
  return { ok: true, removed: plan.removed, handedOver: plan.handedOver.map((w) => ({ id: w.id, name: w.name, to: w.candidates.find((c) => c.id === chosen[w.id])!.name })) };
}

// Removes the account; successors name the new owner per workspace, the
// others get the longest-standing active editor (or member) – a workspace
// kept for deactivated accounts only passes to one of them.
async function removeAccount(userId: string, removed: { id: string }[], successors: Record<string, string>) {
  for (const w of removed) await purgeWorkspace(w.id);
  // Booking pages (#1655): upcoming appointments are cancelled, their
  // visitors told.
  await (await import("./appointments/lifecycle")).endAppointments({ userId });
  for (const w of await all<{ id: string }>("SELECT workspace_id id FROM members WHERE user_id=? AND role='owner' ORDER BY workspace_id", userId)) {
    // Not counted while another owner leaves or is demoted at the same time.
    await lockMembership(w.id);
    if (await one("SELECT 1 FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND m.user_id<>? AND m.role='owner' AND u.disabled=0", w.id, userId)) continue;
    const next =
      successors[w.id] ||
      (await one<{ user_id: string }>(
        "SELECT m.user_id FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND m.user_id<>? ORDER BY u.disabled, CASE m.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, u.created_at LIMIT 1",
        w.id,
        userId,
      ))?.user_id;
    if (next) await run("UPDATE members SET role='owner' WHERE workspace_id=? AND user_id=?", w.id, next);
  }
  // Private spaces: nobody else can see them, so they go too – with their
  // sub-spaces (#818), the deepest first. A sub-space with access of its
  // own sits in a space of others: it stays, without an owner.
  for (const top of await all<{ id: string; workspace_id: string }>("SELECT id,workspace_id FROM spaces WHERE owner_id=? AND visibility='private' AND parent_id IS NULL", userId)) {
    for (const space of [...(await storedDescendants(top.id)).reverse(), top]) {
      await purgePages(space.workspace_id, await all<Page>("SELECT * FROM pages WHERE space_id=?", space.id));
      await run("DELETE FROM grants WHERE resource_id=?", space.id);
      await keepSpaceTemplates(space.id);
      await run("DELETE FROM spaces WHERE id=?", space.id);
    }
  }
  // The watch's waiting voice notes are files too (#1471).
  await (await import("./watch-audio")).removeWatchAudioOf(userId);
  for (const table of PERSONAL)
    try {
      await inSavepoint(async () => await run(`DELETE FROM ${table} WHERE user_id=?`, userId));
    } catch {}
  // Their stays in calls (attendance, the call log – schema 190).
  await run("DELETE FROM call_attendance WHERE person_id=?", userId);
  // Own collections (#86), shared ones too: they are queries of this person.
  await run("DELETE FROM collections WHERE owner_id=?", userId);
  // Mailboxes this person shared (lib/mail-shares.ts): the sharing ends.
  await run("DELETE FROM mail_shares WHERE owner_id=?", userId);
  // Their drafts of Flowlets (lib/flowlet-drafts.ts); published versions stay.
  await (await import("./flowlet-drafts")).deleteDraftsOf(userId);
  await run("DELETE FROM grants WHERE user_id=?", userId);
  // Open requests for someone (#528): nobody asks any more.
  await run("DELETE FROM access_requests WHERE requested_by=?", userId);
  // Emergency access (#281): of and for this account – also when the
  // account stays as an empty shell below.
  await run("DELETE FROM emergency_contacts WHERE holder_id=? OR contact_id=?", userId, userId);
  // The inactivity message (#282) and the use per workspace behind it.
  await run("DELETE FROM deadman_switches WHERE user_id=?", userId);
  await run("DELETE FROM workspace_activity WHERE user_id=?", userId);
  // AI counts per person (lib/metrics.ts): added to the rows without one.
  await forgetAiPerson(userId);
  await run("DELETE FROM members WHERE user_id=?", userId);
  await run("UPDATE spaces SET owner_id=NULL WHERE owner_id=?", userId);
  // Who made records done (schema 96): nobody any more.
  await run("UPDATE row_status_log SET user_id=NULL WHERE user_id=?", userId);
  // The records' activity keeps the changes, without the person (#1091).
  await run("UPDATE row_activity SET user_id=NULL WHERE user_id=?", userId);
  // So do their calls, meetings, notes and attached mails (#1440).
  await run("UPDATE record_entries SET user_id=NULL WHERE user_id=?", userId);
  // Share links keep working for those who have them; who created one is
  // no reason to keep the account as a shell.
  await run("UPDATE share_links SET created_by=NULL WHERE created_by=?", userId);
  await run("UPDATE record_shares SET created_by=NULL WHERE created_by=?", userId);
  // Links to collect files (#1661) worked with this person's right and
  // storage: they go. Who sent the files that arrived stays with the files.
  await run("DELETE FROM collect_links WHERE created_by=?", userId);
  // An office editor still open somewhere (#1664) reaches nothing any more.
  await run("DELETE FROM office_tokens WHERE user_id=?", userId);
  await run("UPDATE invite_links SET created_by=NULL WHERE created_by=?", userId);
  // Pinned chat messages stay pinned, without who pinned them (#951).
  await run("UPDATE chat_messages SET pinned_by=NULL WHERE pinned_by=?", userId);
  // Tracked time stays with the records (reports, billing); a timer still
  // running stops now (after the devices went: no push to them).
  await stopRunning(userId);
  try {
    await inSavepoint(async () => await run("DELETE FROM oidc_flows WHERE link_user_id=?", userId));
  } catch {}
  try {
    await inSavepoint(async () => await run("DELETE FROM users WHERE id=?", userId));
  } catch {
    // Still named as author somewhere: the account stays as an empty shell.
    await run(
      "UPDATE users SET name='Gelöschtes Konto',email='',subject=?,disabled=1,disabled_reason='admin',locale=NULL,language=NULL,limits=NULL WHERE id=?",
      `deleted:${userId}`,
      userId,
    );
  }
}

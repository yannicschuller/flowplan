// Merging two accounts of the same person (#101, Administration → Users →
// "Merge accounts"): everything of the source account moves to the target,
// the source's sign-in identities too, and the source account is deleted.
// One transaction (the command's), an entry in the activity log and a
// security event.
//
// Every column that refers to an account is listed in USER_REFERENCES with
// what happens to it; tests/account-merge.test.ts reads the live schema and
// fails for a table that refers to users and is missing here.
//
// - move: the rows now belong to the target. Where the target already has
//   the same row (favourites, sidebar state, preferences …), the target's
//   one stays and the source's is dropped.
// - role: memberships and shares – the higher role of the two stays;
//   guest only if the person was a guest on every side.
// - drop: belongs to the source's sign-ins and goes with it: sessions
//   (signed out everywhere), API tokens (revoked – scripts get a new token
//   from the target account, so no token silently changes whose data it
//   reads), links and challenges in flight, device registrations.
// - custom: one row per account (password, LDAP, SCIM, authenticator app,
//   encryption keys, AI key): the source's moves only when the target has
//   none, re-sealed for the target where it is sealed to the account.
// - none: not an account (a Git author's name).
// User ids inside content – person properties of records, mentions in
// comments and documents, filters of views – are replaced as well.
import { forgetAiPerson } from "@/modules/platform/metrics";
import { and, eq, inArray, like as likeOp, sql as dsql } from "drizzle-orm";
import { all, audit, foreignKeyColumns, one, run, tableColumns, tableNames, updateIgnoringConflicts, inSavepoint, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { aiUserSettingsTable } from "@/modules/platform/db-schema/ai-user-settings";
import { e2eeIdentitiesTable } from "@/modules/auth/db-schema/e2ee-identities";
import { e2eeSpaceKeysTable } from "@/modules/auth/db-schema/e2ee-space-keys";
import { localAccountsTable } from "@/modules/platform/db-schema/local-accounts";
import { membersTable } from "@/modules/platform/db-schema/members";
import { recoveryCodesTable } from "@/modules/auth/db-schema/recovery-codes";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { userTotpTable } from "@/modules/auth/db-schema/user-totp";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { HttpError } from "@/modules/platform/http-error";
import { lockKeyHolders } from "./e2ee-server";
import { securityEvent } from "./security-events";
import { openSecret, sealSecret } from "@/modules/platform/secret-box";
import { userAiKeyAad } from "@/modules/platform/sealed-values";
import { authHooks, type AuthHooks } from "./auth-hooks";
import type { Identity, Role, Row } from "@/modules/shared/types";
import { mapAsync } from "@/modules/shared/each-async";

export type MergeStrategy = "move" | "role" | "drop" | "custom" | "none";

const userReferences = {
  // Memberships and shares: the higher role stays.
  "members.user_id": "role",
  "workspace_guests.user_id": "role",
  "grants.user_id": "role",
  "row_grants.user_id": "role",
  // One per account.
  "local_accounts.user_id": "custom",
  "ldap_accounts.user_id": "custom",
  "scim_users.user_id": "custom",
  // AI counts per person (modules/platform/metrics.ts forgetAiPerson): kept without a person.
  "metrics_ai_usage.user_id": "custom",
  // AI quota usage (modules/platform/quota-forget.ts forgetQuotaPerson, from forgetAiPerson):
  // kept in the instance's totals without a person.
  "ai_quota_usage.user_id": "custom",
  // The continuation after the quota (schema 122): forgotten with the person.
  "ai_quota_after_usage.user_id": "custom",
  // Transcription minutes per month (#817, modules/transcription/transcription-quota.ts): the
  // source's are added to the target's, so a merge frees no minutes.
  "transcription_usage.user_id": "custom",
  "user_totp.user_id": "custom",
  "recovery_codes.user_id": "custom",
  "e2ee_identities.user_id": "custom",
  "e2ee_space_keys.user_id": "custom",
  "ai_user_settings.user_id": "custom",
  // Sign-ins of the source: gone with it.
  "sessions.user_id": "drop",
  // The groups of the source's latest SSO sign-in (#289): the target's own
  // sign-ins tell its groups.
  "sso_group_reports.user_id": "drop",
  "api_tokens.user_id": "drop",
  "auth_tokens.user_id": "drop",
  // A pending deletion for an unconfirmed address (#436): it was about the
  // source account; who marked it moves.
  "unconfirmed_deletions.user_id": "drop",
  "unconfirmed_deletions.marked_by": "move",
  "auth_challenges.user_id": "drop",
  // Uploads in flight (#493–#495, modules/files/staging-quota.ts): their staging
  // names the source and is swept.
  "staged_uploads.user_id": "drop",
  // Reservations of running transcriptions (#817): settled or released
  // against the source, which is gone.
  "transcription_reservations.user_id": "drop",
  // New public links of the last day (#819, modules/publishing/public-sharing.ts): they
  // keep counting for the target, so a merge frees no daily limit.
  "public_share_events.user_id": "move",
  // Results from transcripts (#1317): who added an item or remembered a
  // target, and the suggestions prepared for a person.
  "ai_results.created_by": "move",
  "ai_result_mappings.updated_by": "move",
  "ai_result_sets.user_id": "move",
  "idempotency_keys.user_id": "drop",
  "mobile_devices.user_id": "drop",
  // Device keys of the apps (modules/auth/app-devices.ts): registered again at the next sign-in.
  "app_devices.user_id": "drop",
  // Unlocking with biometrics in the app (modules/auth/app-unlock.ts): bound to a
  // session, which the merge ends anyway.
  "app_unlock_keys.user_id": "drop",
  // The Apple Watch (#1471, modules/mobile/watch-tokens.ts): its token is bound to a
  // session of the source (gone with it), its pins name the source's
  // choices, the action log and audio are short-lived.
  "watch_tokens.user_id": "drop",
  // Displays (#1473): who paired one, and whose rights its content has.
  "displays.created_by": "move",
  "display_items.shared_by": "move",
  // A running presentation is bound to a session of the source (#1479).
  "display_presentations.user_id": "drop",
  // A meeting sent to a display goes on (#1518).
  "display_sends.sent_by": "move",
  "watch_pins.user_id": "drop",
  "watch_action_log.user_id": "drop",
  "watch_audio.user_id": "drop",
  // Emergency access (#281): designations of and for the source end; the
  // target names its own trusted contacts again.
  "emergency_contacts.holder_id": "drop",
  "emergency_contacts.contact_id": "drop",
  // The inactivity message (#282) of the source ends with it (the target
  // sets up its own, with its own recipients), its use per workspace too.
  "deadman_switches.user_id": "drop",
  "workspace_activity.user_id": "drop",
  // Progress of the source's background jobs, its widget history and focus timer.
  "background_jobs.user_id": "drop",
  // A print view lives 15 minutes (modules/import-export/print-snapshots.ts).
  "print_snapshots.user_id": "drop",
  "widget_counter_days.user_id": "drop",
  "widget_focus.user_id": "drop",
  "push_subscriptions.user_id": "drop",
  "push_tests.user_id": "drop",
  "presence.user_id": "drop",
  "whiteboard_presence.user_id": "drop",
  // Who is in a call right now (#952): the source's tab leaves it.
  "call_members.user_id": "drop",
  // The apps' call tokens, answer tickets and rings (#955): short-lived.
  "call_app_tokens.user_id": "drop",
  "call_answer_tickets.user_id": "drop",
  // Links for one file (#1751): ten minutes, and they go with their API token.
  "mcp_upload_links.user_id": "drop",
  "call_rings.user_id": "drop",
  "call_devices.user_id": "drop",
  // The media server's features (#954): answers to recording requests and
  // a webinar's questions and votes live as long as their call.
  "call_consents.user_id": "drop",
  "call_questions.user_id": "drop",
  "call_question_votes.user_id": "drop",
  // The chat status (#951, modules/chat/chat-presence.ts): the target keeps its own.
  "user_status.user_id": "drop",
  "calendar_oauth_flows.user_id": "drop",
  "telegram_links.user_id": "drop",
  "carddav_profile_links.user_id": "drop",
  "oidc_flows.link_user_id": "drop",
  "oidc_pending_links.user_id": "drop",
  // Not an account.
  "git_links.author": "none",
  "file_credits.author": "none", // the photographer's name (#831)
  "comments.removed_by": "none", // the remover's name as shown (#1090)
  // Everything else moves.
  "user_identities.user_id": "move",
  "passkeys.user_id": "move",
  "pages.owner_id": "move",
  "pages.created_by": "move",
  // Who archived a page and who confirmed its review (#806).
  "pages.archived_by": "move",
  "pages.verified_by": "move",
  "spaces.owner_id": "move",
  "workspaces.created_by": "move",
  // Who last switched building blocks off for a workspace (#836,
  // modules/feature-modules/workspace-modules.ts): members see the target's name then.
  "workspaces.modules_off_by": "move",
  "pdf_templates.created_by": "move", // PDF templates (#1206)
  "ui_themes.user_id": "move", // a person's own themes (docs/specs/themes.md)
  "ui_themes.created_by": "move",
  "pdf_templates.updated_by": "move",
  "mail_queue.acked_by": "move", // who marked a given-up e-mail as resolved (#1208)
  // Who started a running call (#952).
  "calls.started_by": "move",
  // Who asked for a call's recording (its storage counted for them).
  "call_recordings.requested_by": "move",
  // Who created a call's guest link (#974).
  "call_guest_links.created_by": "move",
  // The call features (calls package): who started a call in the log, who
  // was rung, who shared a page in a call and who asked a poll.
  "call_history.started_by": "move",
  "call_history_rings.user_id": "move",
  "call_page_shares.by_id": "move",
  "call_polls.created_by": "move",
  // Who created an invitation link (#320).
  "invite_links.created_by": "move",
  "group_members.user_id": "move",
  "scim_group_members.user_id": "move",
  // Directory groups of LDAP/SSO given by hand (schema 123, modules/auth/directory-groups.ts).
  "directory_group_members.user_id": "move",
  // Who added a directory group member by hand (schema 123).
  "directory_group_members.added_by": "move",
  "scim_group_members.added_by": "move",
  "sso_sources.user_id": "move",
  "comments.author_id": "move",
  "comment_reactions.user_id": "move",
  "inline_threads.author_id": "move",
  "inline_messages.author_id": "move",
  "inline_reactions.user_id": "move",
  "ticket_messages.author_id": "move",
  "doc_tasks.assignee": "move",
  "doc_tasks.updated_by": "move",
  // The own task page per workspace (#208): the target's stays when it has one.
  "personal_task_pages.user_id": "move",
  // Where "Aufgabe hinzufügen" writes (#457): the target's choice stays when it has one.
  "my_task_targets.user_id": "move",
  // The properties My tasks shows per database (#820): the target's choice stays when it has one.
  "my_task_properties.user_id": "move",
  "task_done_log.user_id": "move",
  "rows.created_by": "move",
  "rows.updated_by": "move",
  "row_snapshots.created_by": "move",
  "row_templates.created_by": "move",
  "row_trash.deleted_by": "move",
  "row_status_log.user_id": "move",
  // Who changed a record (#1091, modules/databases/row-activity.ts).
  "row_activity.user_id": "move",
  // Who noted a call, meeting or note, or attached a mail (CRM, modules/databases/record-entries.ts).
  "record_entries.user_id": "move",
  // Who sent a reply to a requester (#1093, modules/capture/requester-mail.ts).
  "requester_mails.user_id": "move",
  "row_favorites.user_id": "move",
  "favorites.user_id": "move",
  "today_favorites.user_id": "move",
  "collections.owner_id": "move",
  "collection_order.user_id": "move",
  "saved_searches.user_id": "move",
  "sidebar_state.user_id": "move",
  "home_layouts.user_id": "move",
  // "Erste Schritte" and the "Beispielbereich" (modules/onboarding/getting-started.ts,
  // modules/workspaces/sample-space.ts): where the target has its own, the target's stays.
  "getting_started.user_id": "move",
  // Flashcards: the log and own settings move; a learning state of the
  // target stays. States of a workspace go with the source's membership
  // (foreign key on members) – the log keeps every rating.
  "card_states.user_id": "move",
  "review_log.user_id": "move",
  "study_prefs.user_id": "move",
  // Manual changes of cards (#811): the log of the person, like review_log.
  "card_events.user_id": "move",
  "sample_spaces.user_id": "move",
  "home_defaults.updated_by": "move",
  "journal_unlocks.user_id": "move",
  // Who set a journal's PIN: they may unlock it with their passkey.
  "journal_settings.lock_set_by": "move",
  // Protected pages (#950): an unlock belongs to a session (dropped with
  // the sessions); who set a space's protection password moves.
  "space_unlocks.user_id": "drop",
  "space_protection.set_by": "move",
  // Chat (#951, modules/chat/chat.ts): messages, reactions, read state, memberships
  // of private channels and direct conversations move (a row the target
  // already has stays its own); direct conversations get the key of their
  // members again afterwards (rekeyDirectConversations).
  "chat_channels.created_by": "move",
  "chat_members.user_id": "move",
  "chat_members.added_by": "move",
  "chat_messages.author_id": "move",
  "chat_reactions.user_id": "move",
  "chat_reads.user_id": "move",
  "chat_links.created_by": "move",
  // The chat's extras (schema 171, modules/chat/chat-extras.ts): who pinned a
  // message, messages to send later (they go out as the target, with its
  // rights of then) and "Später erinnern" reminders move too.
  "chat_messages.pinned_by": "move",
  "chat_scheduled.user_id": "move",
  "chat_reminders.user_id": "move",
  // A channel's settings (schema 185, modules/chat/chat-settings.ts): channel admins
  // move (a row the target already has stays its own).
  "chat_admins.user_id": "move",
  "chat_admins.added_by": "move",
  // Incoming webhooks (schema 207, modules/chat/chat-webhooks.ts): who made one.
  "chat_webhooks.created_by": "move",
  // Video clips (schema 187, modules/calls/clips.ts): who recorded one moves with its file.
  "video_clips.created_by": "move",
  // Scheduled meetings (#953, modules/scheduling/): the meetings the source
  // organises, its invitations with their answers (an invitation the
  // target has to the same meeting stays its own) and the action items it
  // took over move; its place in a running call's waiting room has no
  // account (sched_guests).
  "sched_meetings.organizer_id": "move",
  "sched_attendees.user_id": "move",
  "sched_actions.created_by": "move",
  // Booking pages (#1655): one per workspace, so the types join the
  // target's (modules/appointments/lifecycle.ts); the bookings move.
  "appt_pages.user_id": "custom",
  "appt_bookings.host_id": "move",
  // Team pages (#1656): the membership with what either account had.
  "appt_members.user_id": "custom",
  "appt_hosts.user_id": "move",
  "appt_booking_hosts.user_id": "move",
  // Meeting rooms (#1472, modules/rooms/): who booked one.
  "room_bookings.organizer_id": "move",
  "notifications.user_id": "move",
  // Who caused a notification: the merged account from now on.
  "notifications.actor_id": "move",
  "notification_prefs.user_id": "move",
  // Mentions in whiteboard comment pins already told (#455): the target
  // is not told again.
  "whiteboard_mention_notices.user_id": "move",
  "weekly_digests.user_id": "move",
  "messenger_settings.user_id": "move",
  "messenger_targets.user_id": "move",
  "page_follows.user_id": "move",
  "page_visits.user_id": "move",
  "search_visits.user_id": "move",
  "page_edits.user_id": "move",
  "page_view_prefs.user_id": "move",
  // Personal filters on views (#1347): where both have them, the target's stay.
  "view_personal_filters.user_id": "move",
  // The mail client's encrypted vault (docs/specs/mail.md): moves along
  // unless the target has one of its own (then the target's stays). It is
  // not bound to the account, so its passphrase still opens it.
  "mail_vault.user_id": "move",
  // Shared mailboxes (modules/mail/mail-shares.ts): ownership, access and the sealed
  // keys move along (a sealed key is not bound to the account id); where
  // both had one, the target's stays.
  "mail_shares.owner_id": "move",
  "mail_share_people.user_id": "move",
  "mail_share_keys.user_id": "move",
  // Serial mail sent (#1441, modules/mail/serial-mail.ts): the history of a record.
  "serial_mail_sends.user_id": "move",
  // Device calendars (modules/calendar/device-calendars.ts): the links move along; where
  // both synced the same calendar of the same device, the target's stays.
  "device_calendar_links.user_id": "move",
  "page_ink.updated_by": "move",
  "page_ink_versions.created_by": "move",
  "notebook_recordings.created_by": "move",
  "meetings.created_by": "move",
  "meetings.consent_by": "move",
  "meeting_reminders.user_id": "move",
  "notebook_sheet_trash.deleted_by": "move",
  "notebook_stickers.user_id": "move",
  "notebook_templates.created_by": "move",
  // Faces uploaded for a workspace's look (modules/appearance/workspace-fonts.ts).
  "workspace_fonts.created_by": "move",
  // Who last changed a branding (#1127, modules/publishing/branding.ts).
  "brandings.updated_by": "move",
  "page_tags.created_by": "move",
  "page_property_defs.created_by": "move",
  "document_authors.user_id": "move",
  "snapshots.created_by": "move",
  "files.created_by": "move",
  "files.deleted_by": "move",
  "file_links.created_by": "move",
  "file_ink.updated_by": "move",
  "file_ink_versions.created_by": "move",
  "file_versions.created_by": "move",
  "file_version_ink.created_by": "move",
  "templates.created_by": "move",
  "whiteboard_templates.created_by": "move",
  "whiteboard_private.started_by": "move",
  "whiteboard_private_parts.user_id": "move",
  "whiteboard_private_clients.user_id": "move",
  "whiteboard_estimate_votes.user_id": "move",
  "rack_device_templates.created_by": "move",
  "meeting_notes.created_by": "move",
  "bibliography.created_by": "move",
  "record_views.user_id": "move",
  "form_drafts.user_id": "move",
  "task_reminders.user_id": "move",
  "date_reminders.user_id": "move",
  "page_reminders.user_id": "move",
  "time_entries.user_id": "move",
  "time_entries.billed_by": "move",
  "time_entries.added_by": "move",
  "user_avatars.user_id": "move",
  "user_shortcuts.user_id": "move",
  "capture_targets.user_id": "move",
  // "Eingang sortieren" (#940, modules/capture/inbox-sort.ts): rules and history.
  "inbox_sort_rules.user_id": "move",
  "inbox_sort_history.user_id": "move",
  "instance_banner_seen.user_id": "move",
  "instance_banners.created_by": "move",
  "invites.created_by": "move",
  "share_links.created_by": "move",
  "record_shares.created_by": "move",
  // Links to collect files (#1661): the target's right and storage from now on.
  "collect_links.created_by": "move",
  // Open office editors (#1664): opened again as the account that stays.
  "office_tokens.user_id": "drop",
  // Unsaved changes of an open office file (modules/office/office-live.ts).
  "office_updates.user_id": "move",
  "office_rooms.state_by": "move",
  // WebDAV (#1663): app passwords as API tokens; the rest lives for minutes.
  "webdav_passwords.user_id": "drop",
  "webdav_scratch.user_id": "drop",
  "webdav_aside.user_id": "drop",
  "publications.published_by": "move",
  "webhooks.created_by": "move",
  "calendar_connections.user_id": "move",
  "calendar_sync_mappings.user_id": "move",
  "calendar_feeds.user_id": "move",
  "caldav_accesses.user_id": "move",
  "caldav_profile_links.user_id": "move",
  "carddav_accesses.user_id": "move",
  "contact_ldap_sources.created_by": "move",
  "space_git_exports.user_id": "move",
  "issue_connections.created_by": "move",
  "issue_sync_maps.created_by": "move",
  "inbound_addresses.created_by": "move",
  "custom_domains.created_by": "move",
  "plugins.created_by": "move",
  // Flowlets (#1318): who uploaded a version, who approved its grants.
  "plugin_versions.created_by": "move",
  "plugin_versions.draft_by": "move",
  "plugin_consents.approved_by": "move",
  "flowlet_snapshots.taken_by": "move",
  "e2ee_snapshots.created_by": "move",
  "e2ee_updates.created_by": "move",
  "e2ee_space_keys.sealed_by": "move",
  "ai_access_rules.user_id": "move",
  "ai_user_policy.user_id": "move",
  "ai_cell_jobs.user_id": "move",
  "ai_cell_meta.computed_by": "move",
  "ai_blocks.created_by": "move",
  "scim_tokens.created_by": "move",
  "security_blocks.created_by": "move",
  "audit.actor_id": "move",
  "security_events.actor_id": "move",
  "security_incidents.actor_id": "move",
  "security_incidents.resolved_by": "move",
  // Reports of public content (modules/publishing/content-reports.ts): who made it public, who decided.
  "content_reports.published_by": "move",
  "content_reports.decided_by": "move",
  // Requests for someone (#528, modules/workspaces/share-requests.ts): the merged account asks.
  "access_requests.requested_by": "move",
  // Workflows (#168): who runs, paused, edited, activated, decided.
  "workflows.runner_id": "move",
  "workflows.paused_by": "move",
  "workflow_drafts.updated_by": "move",
  "workflow_versions.activated_by": "move",
  "workflow_events.actor_id": "move",
  "workflow_approvals.decided_by": "move",
  "workflow_credentials.created_by": "move",
  // The instance that claimed a step, not a person.
  "workflow_steps.claimed_by": "none",
} satisfies Record<`${string}.${string}`, MergeStrategy>;
export const USER_REFERENCES: typeof userReferences & Record<string, MergeStrategy> = userReferences;

// Text columns that may hold account ids inside JSON or text (person
// properties, mentions, view filters, layouts).
const CONTENT_COLUMNS = [
  "rows.cells",
  "row_templates.cells",
  "form_drafts.cells",
  "comments.body",
  "comments.rich_body",
  "inline_messages.body",
  "inline_messages.rich_body",
  "databases.fields",
  "databases.views",
  "databases.settings",
  "record_views.config",
  "home_layouts.layout",
  "home_defaults.layout",
  "page_property_values.value",
  // Mentions in chat messages (<@account>) and the list of who a message
  // mentions (#951).
  "chat_messages.text",
  "chat_messages.mentions",
];

// Columns of the live schema that refer to accounts: a foreign key to
// users, or a name that means an account (…user_id, …_by, owner, author,
// actor, assignee).
const USER_COLUMN = /(^|_)user_id$|_by$|^(owner_id|author_id|author|actor_id|assignee)$/;
export async function userReferenceColumns() {
  const out: { table: string; column: string }[] = [];
  for (const name of await tableNames()) {
    if (name === "users" || name === "search_index" || /_fts(_|$)/.test(name)) continue;
    const fks = new Set(await foreignKeyColumns(name, "users"));
    for (const column of await tableColumns(name)) if (fks.has(column) || USER_COLUMN.test(column)) out.push({ table: name, column });
  }
  return out;
}
const columnsOf = async (table: string) => new Set(await tableColumns(table));
const split = (key: string) => key.split(".");
const count = async (sql: string, ...params: string[]) => Number((await one<{ n: number }>(sql, ...params))?.n || 0);
const like = (id: string) => `%${id}%`;

async function person(id: string) {
  const u = usersTable;
  const [row] = await orm
    .select({ id: u.id, name: u.name, email: u.email, disabled: u.disabled, demo_until: u.demo_until, subject: u.subject })
    .from(u)
    .where(eq(u.id, id))
    .limit(1);
  if (!row || row.subject.startsWith("deleted:")) throw new HttpError(404, "Benutzer nicht gefunden.");
  if (row.demo_until) throw new HttpError(400, "Demo-Konten lassen sich nicht zusammenführen.");
  return row;
}
async function check(admin: Identity, sourceId: string, targetId: string) {
  if (sourceId === targetId) throw new HttpError(400, "Bitte zwei verschiedene Konten wählen.");
  if (sourceId === admin.id) throw new HttpError(400, "Das eigene Konto kann nur das Zielkonto sein.");
  return { source: await person(sourceId), target: await person(targetId) };
}

// What a merge would do, without changing anything (the preview of the
// administration, and the dry run of the tests).
export async function mergePreview(admin: Identity, sourceId: string, targetId: string) {
  const { source, target } = await check(admin, sourceId, targetId);
  const tables: { table: string; column: string; strategy: MergeStrategy; rows: number }[] = [];
  for (const [key, strategy] of Object.entries(USER_REFERENCES)) {
    if (strategy === "none") continue;
    const [table, column] = split(key);
    if (!(await columnsOf(table)).has(column)) continue;
    const rows = await count(`SELECT COUNT(*) n FROM "${table}" WHERE "${column}"=?`, sourceId);
    if (rows) tables.push({ table, column, strategy, rows });
  }
  const content = (await mapAsync(CONTENT_COLUMNS, async (key) => {
    const [table, column] = split(key);
    return { table, column, rows: (await columnsOf(table)).has(column) ? (await count(`SELECT COUNT(*) n FROM "${table}" WHERE "${column}" LIKE ?`, like(sourceId))) : 0 };
  })).filter((c) => c.rows);
  const documents =
    (await count("SELECT COUNT(*) n FROM documents WHERE html LIKE ?", like(sourceId))) + (await count("SELECT COUNT(*) n FROM row_documents WHERE html LIKE ?", like(sourceId)));
  const n = async (sql: string, id = sourceId) => await count(sql, id);
  // What the person will notice.
  const notes: string[] = [];
  const both = async (table: string) => (await n(`SELECT COUNT(*) n FROM ${table} WHERE user_id=?`)) > 0 && (await n(`SELECT COUNT(*) n FROM ${table} WHERE user_id=?`, targetId)) > 0;
  if (await both("local_accounts")) notes.push("password");
  if (await n("SELECT COUNT(*) n FROM user_totp WHERE user_id=? AND enabled=1")) notes.push((await n("SELECT COUNT(*) n FROM user_totp WHERE user_id=? AND enabled=1", targetId)) ? "totp-dropped" : "totp-moved");
  if (await both("e2ee_identities")) notes.push("e2ee");
  if (await n("SELECT COUNT(*) n FROM api_tokens WHERE user_id=?")) notes.push("tokens");
  return {
    source: { id: source.id, name: source.name, email: source.email },
    target: { id: target.id, name: target.name, email: target.email },
    summary: {
      ownedPages: await count("SELECT COUNT(*) n FROM pages WHERE owner_id=? OR created_by=?", sourceId, sourceId),
      ownedSpaces: await n("SELECT COUNT(*) n FROM spaces WHERE owner_id=?"),
      workspaces: await n("SELECT COUNT(*) n FROM members WHERE user_id=?"),
      groups: await n("SELECT COUNT(*) n FROM group_members WHERE user_id=?"),
      comments: (await n("SELECT COUNT(*) n FROM comments WHERE author_id=?")) + (await n("SELECT COUNT(*) n FROM inline_messages WHERE author_id=?")),
      favorites: (await n("SELECT COUNT(*) n FROM favorites WHERE user_id=?")) + (await n("SELECT COUNT(*) n FROM row_favorites WHERE user_id=?")) + (await n("SELECT COUNT(*) n FROM today_favorites WHERE user_id=?")),
      notifications: await n("SELECT COUNT(*) n FROM notifications WHERE user_id=?"),
      identities: await n("SELECT COUNT(*) n FROM user_identities WHERE user_id=?"),
      passkeys: await n("SELECT COUNT(*) n FROM passkeys WHERE user_id=?"),
      sessions: await n("SELECT COUNT(*) n FROM sessions WHERE user_id=?"),
      apiTokens: await n("SELECT COUNT(*) n FROM api_tokens WHERE user_id=?"),
      records: content.find((c) => c.table === "rows")?.rows || 0,
      documents,
    },
    tables,
    content,
    notes,
  };
}
export type MergePreview = Awaited<ReturnType<typeof mergePreview>>;

const RANK: Record<Role | "commenter", number> & Record<string, number | undefined> = { viewer: 1, commenter: 1.5, editor: 2, owner: 3 };
const higher = (a: string, b: string) => ((RANK[a] || 0) >= (RANK[b] || 0) ? a : b);

// Moves the rows of one column; rows the target already has stay its own.
async function move(table: string, column: string, from: string, to: string) {
  await updateIgnoringConflicts(table, `"${column}"=?`, `"${column}"=?`, [to], [from]);
  await run(`DELETE FROM "${table}" WHERE "${column}"=?`, from);
}

async function mergeMemberships(from: string, to: string) {
  const g = workspaceGuestsTable,
    m = membersTable;
  const guestOf = async (user: string) => new Set((await orm.select({ workspace_id: g.workspace_id }).from(g).where(eq(g.user_id, user))).map((r) => r.workspace_id));
  const memberOf = async (user: string) =>
    new Map((await orm.select({ workspace_id: m.workspace_id, role: m.role }).from(m).where(eq(m.user_id, user))).map((r) => [r.workspace_id, r.role]));
  const [fromGuest, toGuest, fromMember, toMember] = [await guestOf(from), await guestOf(to), await memberOf(from), await memberOf(to)];
  for (const [ws, role] of fromMember) {
    const mine = toMember.get(ws);
    if (mine) await orm.update(m).set({ role: higher(role, mine) }).where(and(eq(m.workspace_id, ws), eq(m.user_id, to)));
    else await orm.insert(m).values({ workspace_id: ws, user_id: to, role });
  }
  await orm.delete(m).where(eq(m.user_id, from));
  // A guest only where the person was a guest on every side they were in.
  for (const ws of new Set([...fromMember.keys(), ...fromGuest])) {
    const guest = (!fromMember.has(ws) || fromGuest.has(ws)) && (!toMember.has(ws) || toGuest.has(ws));
    await orm.delete(g).where(and(eq(g.workspace_id, ws), inArray(g.user_id, [from, to])));
    if (guest) await orm.insert(g).values({ workspace_id: ws, user_id: to }).onConflictDoNothing();
  }
  await orm.delete(g).where(eq(g.user_id, from));
  // Kept raw: the same statements over two tables named in a list.
  for (const table of ["grants", "row_grants"]) {
    const key = table === "grants" ? "resource_id" : "row_id";
    for (const g of await all<{ res: string; group_id: string; role: string }>(`SELECT ${key} res,group_id,role FROM ${table} WHERE user_id=?`, from)) {
      const mine = await one<{ role: string }>(`SELECT role FROM ${table} WHERE ${key}=? AND user_id=? AND group_id=?`, g.res, to, g.group_id);
      if (mine) await run(`UPDATE ${table} SET role=? WHERE ${key}=? AND user_id=? AND group_id=?`, higher(g.role, mine.role), g.res, to, g.group_id);
      else await run(`UPDATE ${table} SET user_id=? WHERE ${key}=? AND user_id=? AND group_id=?`, to, g.res, from, g.group_id);
    }
    await run(`DELETE FROM ${table} WHERE user_id=?`, from);
  }
}

// End-to-end encryption: a space key is sealed for one account (its id is
// in the key's context, modules/auth/e2ee.ts spaceKeyContext), so the source's
// keys open for nobody else and go with it; the target is shared the space
// again by another holder. A space only the source holds the current key of
// could never be opened again: the merge is refused. Merges and member
// removals take turns (lockKeyHolders), so two of them cannot each count the
// other's account as the remaining holder.
async function refuseLastKeyHolder(from: string) {
  await lockKeyHolders();
  // Kept raw: a correlated NOT EXISTS over the same table.
  const lost = await one<{ name: string }>(
    "SELECT s.name FROM spaces s JOIN e2ee_space_keys k ON k.space_id=s.id AND k.key_version=s.key_version AND k.user_id=? WHERE s.encrypted=1 AND NOT EXISTS(SELECT 1 FROM e2ee_space_keys o WHERE o.space_id=s.id AND o.key_version=s.key_version AND o.user_id<>?) LIMIT 1",
    from,
    from,
  );
  if (lost)
    throw new HttpError(
      409,
      `Nur das zusammenzuführende Konto hat den Schlüssel des verschlüsselten Bereichs „${lost.name}“. Gib den Bereich zuerst dem Zielkonto frei, sonst ließe er sich nie mehr öffnen.`,
    );
}

// One row per account: the source's moves only into an empty place.
async function mergeSingles(from: string, to: string) {
  // Kept raw: the table is a parameter (a list of names below too).
  const has = async (table: string, user: string, extra = "") => !!(await one(`SELECT 1 FROM ${table} WHERE user_id=?${extra}`, user));
  const la = localAccountsTable;
  // Password (and admin flag) of an account with e-mail and password.
  if (await has("local_accounts", from)) {
    if (!(await has("local_accounts", to))) await orm.update(la).set({ user_id: to }).where(eq(la.user_id, from));
    else {
      if ((await orm.select({ one: dsql`1` }).from(la).where(and(eq(la.user_id, from), eq(la.is_admin, 1))).limit(1)).length)
        await orm.update(la).set({ is_admin: 1 }).where(eq(la.user_id, to));
      // The target without a password takes the source's.
      await orm
        .update(la)
        .set({ password_hash: dsql`(SELECT ${la.password_hash} FROM ${la} WHERE ${la.user_id} = ${from})` })
        .where(and(eq(la.user_id, to), eq(la.password_hash, "")));
      await orm.delete(la).where(eq(la.user_id, from));
    }
  }
  for (const table of ["ldap_accounts", "scim_users"]) {
    if (!(await has(table, to))) await run(`UPDATE ${table} SET user_id=? WHERE user_id=?`, to, from);
    await run(`DELETE FROM ${table} WHERE user_id=?`, from);
  }
  // The authenticator app is sealed to its account: re-sealed for the target
  // when it has none. Recovery codes are hashed with the account and cannot
  // move – a new set is made in the settings.
  const tt = userTotpTable,
    ei = e2eeIdentitiesTable,
    ai_ = aiUserSettingsTable;
  const [totp] = await orm.select({ secret: tt.secret, enabled: tt.enabled }).from(tt).where(eq(tt.user_id, from)).limit(1);
  if (totp?.enabled && !(await has("user_totp", to))) {
    try {
      const secret = openSecret(totp.secret, `totp:${from}`);
      await inSavepoint(async () => await orm.update(tt).set({ user_id: to, secret: sealSecret(secret, `totp:${to}`) }).where(eq(tt.user_id, from)));
    } catch {}
  }
  await orm.delete(tt).where(eq(tt.user_id, from));
  await orm.delete(recoveryCodesTable).where(eq(recoveryCodesTable.user_id, from));
  // End-to-end encryption: the source's keys only when the target has none.
  if (!(await has("e2ee_identities", to))) {
    await orm.update(ei).set({ user_id: to }).where(eq(ei.user_id, from));
    await move("e2ee_space_keys", "user_id", from, to);
  }
  await orm.delete(ei).where(eq(ei.user_id, from));
  await orm.delete(e2eeSpaceKeysTable).where(eq(e2eeSpaceKeysTable.user_id, from));
  // Own AI provider key, sealed to the account.
  const [ai] = await orm.select({ key_cipher: ai_.key_cipher }).from(ai_).where(eq(ai_.user_id, from)).limit(1);
  if (ai && !(await has("ai_user_settings", to))) {
    let cipher: string | null = null;
    try {
      cipher = ai.key_cipher ? sealSecret(openSecret(ai.key_cipher, userAiKeyAad(from)), userAiKeyAad(to)) : null;
    } catch {}
    await orm
      .update(ai_)
      .set({ user_id: to, key_cipher: cipher, ...(cipher === null && { key_hint: "" }) })
      .where(eq(ai_.user_id, from));
  }
  await orm.delete(ai_).where(eq(ai_.user_id, from));
  // Transcription minutes (#817): summed per month into the target.
  // Kept raw: an INSERT … SELECT upsert that sums into existing rows.
  await run(
    "INSERT INTO transcription_usage(user_id,month,seconds,requests) SELECT ?,month,seconds,requests FROM transcription_usage WHERE user_id=? ON CONFLICT(user_id,month) DO UPDATE SET seconds=transcription_usage.seconds+excluded.seconds,requests=transcription_usage.requests+excluded.requests",
    to,
    from,
  );
  await run("DELETE FROM transcription_usage WHERE user_id=?", from); // with the raw upsert above
}

// Account ids inside content: person properties, view filters, comments.
async function mergeContent(from: string, to: string, hooks: AuthHooks) {
  // Kept raw: the columns come from a list of table names.
  for (const key of CONTENT_COLUMNS) {
    const [table, column] = split(key);
    if (!(await columnsOf(table)).has(column)) continue;
    await run(`UPDATE "${table}" SET "${column}"=REPLACE("${column}",?,?) WHERE "${column}" LIKE ?`, from, to, like(from));
  }
  // A record with both accounts in one person property names the target once.
  for (const row of await orm.select({ id: rowsTable.id, cells: rowsTable.cells }).from(rowsTable).where(likeOp(rowsTable.cells, like(to)))) {
    try {
      const cells: Row["cells"] = JSON.parse(row.cells);
      let changed = false;
      for (const [k, v] of Object.entries(cells))
        if (Array.isArray(v) && v.filter((x) => x === to).length > 1) {
          cells[k] = [...new Set(v)];
          changed = true;
        }
      if (changed) await orm.update(rowsTable).set({ cells: JSON.stringify(cells) }).where(eq(rowsTable.id, row.id));
    } catch {}
  }
  // Mentions and assigned tasks in documents (versions keep what they had).
  const publish: (() => void)[] = [];
  const swap = (value: string) => (value === from ? to : value);
  const docs = [
    ...await all<{ page_id: string; row_id: string | null }>("SELECT page_id,NULL row_id FROM documents WHERE html LIKE ?", like(from)),
    ...await all<{ page_id: string; row_id: string | null }>("SELECT r.page_id,d.row_id FROM row_documents d JOIN rows r ON r.id=d.row_id WHERE d.html LIKE ?", like(from)),
  ];
  for (const d of docs) {
    try {
      const result = await hooks.rewriteMergedDocument(d.page_id, d.row_id, to, swap);
      if (result) publish.push(result.publish);
    } catch {}
  }
  return publish;
}

// Inside the command's transaction. Returns what moved and what to send to
// open editors after the commit.
export async function mergeAccounts(admin: Identity, sourceId: string, targetId: string) {
  // Asked first: without the features' steps nothing is merged (auth-hooks.ts).
  const hooks = authHooks();
  const preview = await mergePreview(admin, sourceId, targetId);
  const from = sourceId,
    to = targetId;
  await refuseLastKeyHolder(from);
  await mergeMemberships(from, to);
  await mergeSingles(from, to);
  await hooks.mergeAppointments(from, to);
  const publish = await mergeContent(from, to, hooks);
  // The source's waiting watch voice notes are files (#1471): they go with their rows.
  await hooks.removeWatchAudio(from);
  for (const [key, strategy] of Object.entries(USER_REFERENCES)) {
    const [table, column] = split(key);
    if (!(await columnsOf(table)).has(column)) continue;
    if (strategy === "move") await move(table, column, from, to);
    else if (strategy === "drop") await run(`DELETE FROM "${table}" WHERE "${column}"=?`, from);
  }
  // Direct conversations of the merged account (#951).
  await hooks.rekeyMergedConversations(to);
  // The target is the one that stays: active if either was in use.
  // Kept raw: the dialect's greatest().
  await run(`UPDATE users SET last_login_at=${sql.greatest("COALESCE(last_login_at,0)", "COALESCE((SELECT last_login_at FROM users WHERE id=?),0)")} WHERE id=?`, from, to);
  // AI counts of the merged account (modules/platform/metrics.ts): kept without a person.
  await forgetAiPerson(from);
  // A reference this list does not know makes the delete fail and the whole
  // merge roll back – nothing is lost half-way.
  await orm.delete(usersTable).where(eq(usersTable.id, from));
  await audit(admin.id, "admin.mergeUsers", to, `${preview.source.email || preview.source.name} → ${preview.target.email || preview.target.name}`);
  securityEvent("admin.merge", { actorId: admin.id, detail: `${from} → ${to}` });
  return { preview, publish };
}

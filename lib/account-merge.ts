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
import { forgetAiPerson } from "./metrics";
import { all, audit, foreignKeyColumns, one, run, tableColumns, tableNames, updateIgnoringConflicts, inSavepoint, sql } from "./db";
import { HttpError } from "./auth";
import { securityEvent } from "./security-events";
import { openSecret, sealSecret } from "./secret-box";
import { mergeAiProviders } from "./ai/saved-providers";
import { rewriteDocument, rewriteReferences } from "./document-rewrite";
import type { Identity } from "./types";
import { mapAsync } from "./each-async";
import { rekeyDirectConversations } from "./chat";

export type MergeStrategy = "move" | "role" | "drop" | "custom" | "none";

export const USER_REFERENCES: Record<string, MergeStrategy> = {
  // Memberships and shares: the higher role stays.
  "members.user_id": "role",
  "workspace_guests.user_id": "role",
  "grants.user_id": "role",
  "row_grants.user_id": "role",
  // One per account.
  "local_accounts.user_id": "custom",
  "ldap_accounts.user_id": "custom",
  "scim_users.user_id": "custom",
  // Earlier SCIM ids of accounts merged into the source: they go on leading
  // to the account that stays (mergeSingles adds the source's own).
  "scim_user_aliases.user_id": "move",
  // AI counts per person (lib/metrics.ts forgetAiPerson): kept without a person.
  "metrics_ai_usage.user_id": "custom",
  // AI quota usage (lib/ai/quota.ts forgetQuotaPerson, from forgetAiPerson):
  // kept in the instance's totals without a person.
  "ai_quota_usage.user_id": "custom",
  // The continuation after the quota (schema 122): forgotten with the person.
  "ai_quota_after_usage.user_id": "custom",
  // Transcription minutes per month (#817, lib/transcription-quota.ts): the
  // source's are added to the target's, so a merge frees no minutes.
  "transcription_usage.user_id": "custom",
  "user_totp.user_id": "custom",
  "recovery_codes.user_id": "custom",
  "e2ee_identities.user_id": "custom",
  "e2ee_space_keys.user_id": "custom",
  "ai_user_settings.user_id": "custom",
  // Saved AI providers (#1912): sealed to the account, re-sealed for the target.
  "ai_saved_providers.user_id": "custom",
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
  // Uploads in flight (#493–#495, lib/staging-quota.ts): their staging
  // names the source and is swept.
  "staged_uploads.user_id": "drop",
  // Reservations of running transcriptions (#817): settled or released
  // against the source, which is gone.
  "transcription_reservations.user_id": "drop",
  // New public links of the last day (#819, lib/public-sharing.ts): they
  // keep counting for the target, so a merge frees no daily limit.
  "public_share_events.user_id": "move",
  // Results from transcripts (#1317): who added an item or remembered a
  // target, and the suggestions prepared for a person.
  "ai_results.created_by": "move",
  "ai_result_mappings.updated_by": "move",
  "ai_result_sets.user_id": "move",
  "idempotency_keys.user_id": "drop",
  "mobile_devices.user_id": "drop",
  // Device keys of the apps (lib/app-devices.ts): registered again at the next sign-in.
  "app_devices.user_id": "drop",
  // Unlocking with biometrics in the app (lib/app-unlock.ts): bound to a
  // session, which the merge ends anyway.
  "app_unlock_keys.user_id": "drop",
  // The Apple Watch (#1471, lib/watch-tokens.ts): its token is bound to a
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
  // A print view lives 15 minutes (lib/print-snapshots.ts).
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
  // Consents an app has not picked up yet (#1862): two minutes. The
  // connections themselves go with the source's API tokens.
  "oauth_codes.user_id": "drop",
  "call_rings.user_id": "drop",
  "call_devices.user_id": "drop",
  // The media server's features (#954): answers to recording requests and
  // a webinar's questions and votes live as long as their call.
  "call_consents.user_id": "drop",
  "call_questions.user_id": "drop",
  "call_question_votes.user_id": "drop",
  // The chat status (#951, lib/chat-presence.ts): the target keeps its own.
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
  // lib/workspace-modules.ts): members see the target's name then.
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
  // Directory groups of LDAP/SSO given by hand (schema 123, lib/directory-groups.ts).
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
  // Who changed a record (#1091, lib/row-activity.ts).
  "row_activity.user_id": "move",
  // Who noted a call, meeting or note, or attached a mail (CRM, lib/record-entries.ts).
  "record_entries.user_id": "move",
  // Who sent a reply to a requester (#1093, lib/requester-mail.ts).
  "requester_mails.user_id": "move",
  "row_favorites.user_id": "move",
  "favorites.user_id": "move",
  "today_favorites.user_id": "move",
  "collections.owner_id": "move",
  "collection_order.user_id": "move",
  "saved_searches.user_id": "move",
  "sidebar_state.user_id": "move",
  "home_layouts.user_id": "move",
  // "Erste Schritte" and the "Beispielbereich" (lib/getting-started.ts,
  // lib/sample-space.ts): where the target has its own, the target's stays.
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
  // Chat (#951, lib/chat.ts): messages, reactions, read state, memberships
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
  // The chat's extras (schema 171, lib/chat-extras.ts): who pinned a
  // message, messages to send later (they go out as the target, with its
  // rights of then) and "Später erinnern" reminders move too.
  "chat_messages.pinned_by": "move",
  "chat_scheduled.user_id": "move",
  "chat_reminders.user_id": "move",
  // A channel's settings (schema 185, lib/chat-settings.ts): channel admins
  // move (a row the target already has stays its own).
  "chat_admins.user_id": "move",
  "chat_admins.added_by": "move",
  // Incoming webhooks (schema 207, lib/chat-webhooks.ts): who made one.
  "chat_webhooks.created_by": "move",
  // Video clips (schema 187, lib/clips.ts): who recorded one moves with its file.
  "video_clips.created_by": "move",
  // Scheduled meetings (#953, lib/scheduling/): the meetings the source
  // organises, its invitations with their answers (an invitation the
  // target has to the same meeting stays its own) and the action items it
  // took over move; its place in a running call's waiting room has no
  // account (sched_guests).
  "sched_meetings.organizer_id": "move",
  "sched_attendees.user_id": "move",
  "sched_actions.created_by": "move",
  // Reminded of an all-day meeting (#1994): nobody is reminded twice.
  "sched_day_sent.user_id": "move",
  // Booking pages (#1655): one per workspace, so the types join the
  // target's (lib/appointments/lifecycle.ts); the bookings move.
  "appt_pages.user_id": "custom",
  "appt_bookings.host_id": "move",
  // Team pages (#1656): the membership with what either account had.
  "appt_members.user_id": "custom",
  "appt_hosts.user_id": "move",
  "appt_booking_hosts.user_id": "move",
  // Meeting rooms (#1472, lib/rooms/): who booked one.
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
  // Website icons beside mail (#1903): keyed to the source, fetched again.
  "mail_icons.user_id": "drop",
  // Mail fetched by the server (#1981): the sign-in is sealed for the source
  // and was handed over by it, so it ends; switched on again by the target.
  "mail_fetch.user_id": "drop",
  // Shared mailboxes (lib/mail-shares.ts): ownership, access and the sealed
  // keys move along (a sealed key is not bound to the account id); where
  // both had one, the target's stays.
  "mail_shares.owner_id": "move",
  "mail_share_people.user_id": "move",
  "mail_share_keys.user_id": "move",
  // Serial mail sent (#1441, lib/serial-mail.ts): the history of a record.
  "serial_mail_sends.user_id": "move",
  // Device calendars (lib/device-calendars.ts): the links move along; where
  // both synced the same calendar of the same device, the target's stays.
  "device_calendar_links.user_id": "move",
  // Calendars by iCal link (#1924, lib/ical-calendars.ts).
  "ical_subscriptions.user_id": "move",
  // Tab sets (#1961, lib/tab-sets-server.ts).
  "tab_sets.user_id": "move",
  "page_ink.updated_by": "move",
  "page_ink_versions.created_by": "move",
  "notebook_recordings.created_by": "move",
  "meetings.created_by": "move",
  "meetings.consent_by": "move",
  "meeting_reminders.user_id": "move",
  "notebook_sheet_trash.deleted_by": "move",
  "notebook_stickers.user_id": "move",
  "notebook_templates.created_by": "move",
  // Faces uploaded for a workspace's look (lib/workspace-fonts.ts).
  "workspace_fonts.created_by": "move",
  // Who last changed a branding (#1127, lib/branding.ts).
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
  "default_spaces.user_id": "move",
  // "Eingang sortieren" (#940, lib/inbox-sort.ts): rules and history.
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
  // Unsaved changes of an open office file (lib/office-live.ts).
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
  // Reports of public content (lib/content-reports.ts): who made it public, who decided.
  "content_reports.published_by": "move",
  "content_reports.decided_by": "move",
  // Requests for someone (#528, lib/share-requests.ts): the merged account asks.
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
};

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
const split = (key: string) => key.split(".") as [string, string];
const count = async (sql: string, ...params: string[]) => Number((await one<{ n: number }>(sql, ...params))?.n || 0);
const like = (id: string) => `%${id}%`;

type Person = { id: string; name: string; email: string; disabled: number; demo_until: number | null; subject: string };
async function person(id: string) {
  const row = await one<Person>("SELECT id,name,email,disabled,demo_until,subject FROM users WHERE id=?", id);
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

const RANK: Record<string, number> = { viewer: 1, commenter: 1.5, editor: 2, owner: 3 };
const higher = (a: string, b: string) => ((RANK[a] || 0) >= (RANK[b] || 0) ? a : b);

// Moves the rows of one column; rows the target already has stay its own.
async function move(table: string, column: string, from: string, to: string) {
  await updateIgnoringConflicts(table, `"${column}"=?`, `"${column}"=?`, [to], [from]);
  await run(`DELETE FROM "${table}" WHERE "${column}"=?`, from);
}

async function mergeMemberships(from: string, to: string) {
  const guestOf = async (user: string) => new Set((await all<{ workspace_id: string }>("SELECT workspace_id FROM workspace_guests WHERE user_id=?", user)).map((g) => g.workspace_id));
  const memberOf = async (user: string) => new Map((await all<{ workspace_id: string; role: string }>("SELECT workspace_id,role FROM members WHERE user_id=?", user)).map((m) => [m.workspace_id, m.role]));
  const [fromGuest, toGuest, fromMember, toMember] = [await guestOf(from), await guestOf(to), await memberOf(from), await memberOf(to)];
  for (const [ws, role] of fromMember) {
    const mine = toMember.get(ws);
    if (mine) await run("UPDATE members SET role=? WHERE workspace_id=? AND user_id=?", higher(role, mine), ws, to);
    else await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", ws, to, role);
  }
  await run("DELETE FROM members WHERE user_id=?", from);
  // A guest only where the person was a guest on every side they were in.
  for (const ws of new Set([...fromMember.keys(), ...fromGuest])) {
    const guest = (!fromMember.has(ws) || fromGuest.has(ws)) && (!toMember.has(ws) || toGuest.has(ws));
    await run("DELETE FROM workspace_guests WHERE workspace_id=? AND user_id IN (?,?)", ws, from, to);
    if (guest) await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?) ON CONFLICT DO NOTHING", ws, to);
  }
  await run("DELETE FROM workspace_guests WHERE user_id=?", from);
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

// One row per account: the source's moves only into an empty place.
async function mergeSingles(from: string, to: string) {
  const has = async (table: string, user: string, extra = "") => !!(await one(`SELECT 1 FROM ${table} WHERE user_id=?${extra}`, user));
  // Password (and admin flag) of an account with e-mail and password.
  if (await has("local_accounts", from)) {
    if (!(await has("local_accounts", to))) await run("UPDATE local_accounts SET user_id=? WHERE user_id=?", to, from);
    else {
      if (await one("SELECT 1 FROM local_accounts WHERE user_id=? AND is_admin=1", from)) await run("UPDATE local_accounts SET is_admin=1 WHERE user_id=?", to);
      // The target without a password takes the source's.
      await run(
        "UPDATE local_accounts SET password_hash=(SELECT password_hash FROM local_accounts WHERE user_id=?) WHERE user_id=? AND password_hash=''",
        from,
        to,
      );
      await run("DELETE FROM local_accounts WHERE user_id=?", from);
    }
  }
  // Both have a SCIM id: the target keeps its own, the source's stays known
  // as an alias (lib/scim.ts GET /Users/{id}), so a service that noted it
  // finds the merged account instead of a deleted one.
  if (await has("scim_users", to))
    await run("INSERT INTO scim_user_aliases(scim_id,user_id,created_at) SELECT id,?,? FROM scim_users WHERE user_id=? ON CONFLICT DO NOTHING", to, Date.now(), from);
  for (const table of ["ldap_accounts", "scim_users"]) {
    if (!(await has(table, to))) await run(`UPDATE ${table} SET user_id=? WHERE user_id=?`, to, from);
    await run(`DELETE FROM ${table} WHERE user_id=?`, from);
  }
  // The authenticator app is sealed to its account: re-sealed for the target
  // when it has none. Recovery codes are hashed with the account and cannot
  // move – a new set is made in the settings.
  const totp = await one<{ secret: string; enabled: number }>("SELECT secret,enabled FROM user_totp WHERE user_id=?", from);
  if (totp?.enabled && !(await has("user_totp", to))) {
    try {
      const secret = openSecret(totp.secret, `totp:${from}`);
      await inSavepoint(async () => await run("UPDATE user_totp SET user_id=?,secret=? WHERE user_id=?", to, sealSecret(secret, `totp:${to}`), from));
    } catch {}
  }
  await run("DELETE FROM user_totp WHERE user_id=?", from);
  await run("DELETE FROM recovery_codes WHERE user_id=?", from);
  // End-to-end encryption: the source's keys only when the target has none.
  if (!(await has("e2ee_identities", to))) {
    await run("UPDATE e2ee_identities SET user_id=? WHERE user_id=?", to, from);
    await move("e2ee_space_keys", "user_id", from, to);
  }
  await run("DELETE FROM e2ee_identities WHERE user_id=?", from);
  await run("DELETE FROM e2ee_space_keys WHERE user_id=?", from);
  // Own AI providers, their keys sealed to the account.
  await mergeAiProviders(from, to);
  // Transcription minutes (#817): summed per month into the target.
  await run(
    "INSERT INTO transcription_usage(user_id,month,seconds,requests) SELECT ?,month,seconds,requests FROM transcription_usage WHERE user_id=? ON CONFLICT(user_id,month) DO UPDATE SET seconds=transcription_usage.seconds+excluded.seconds,requests=transcription_usage.requests+excluded.requests",
    to,
    from,
  );
  await run("DELETE FROM transcription_usage WHERE user_id=?", from);
}

// Account ids inside content: person properties, view filters, comments.
async function mergeContent(from: string, to: string) {
  for (const key of CONTENT_COLUMNS) {
    const [table, column] = split(key);
    if (!(await columnsOf(table)).has(column)) continue;
    await run(`UPDATE "${table}" SET "${column}"=REPLACE("${column}",?,?) WHERE "${column}" LIKE ?`, from, to, like(from));
  }
  // A record with both accounts in one person property names the target once.
  for (const row of await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE cells LIKE ?", like(to))) {
    try {
      const cells = JSON.parse(row.cells) as Record<string, unknown>;
      let changed = false;
      for (const [k, v] of Object.entries(cells))
        if (Array.isArray(v) && v.filter((x) => x === to).length > 1) {
          cells[k] = [...new Set(v)];
          changed = true;
        }
      if (changed) await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify(cells), row.id);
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
      const result = await rewriteDocument(d.page_id, d.row_id, to, (doc) => rewriteReferences(doc, swap));
      if (result) publish.push(result.publish);
    } catch {}
  }
  return publish;
}

// Inside the command's transaction. Returns what moved and what to send to
// open editors after the commit.
export async function mergeAccounts(admin: Identity, sourceId: string, targetId: string) {
  const preview = await mergePreview(admin, sourceId, targetId);
  const from = sourceId,
    to = targetId;
  await mergeMemberships(from, to);
  await mergeSingles(from, to);
  await (await import("./appointments/lifecycle")).mergeAppointments(from, to);
  const publish = await mergeContent(from, to);
  // The source's waiting watch voice notes are files (#1471): they go with their rows.
  await (await import("./watch-audio")).removeWatchAudioOf(from);
  for (const [key, strategy] of Object.entries(USER_REFERENCES)) {
    const [table, column] = split(key);
    if (!(await columnsOf(table)).has(column)) continue;
    if (strategy === "move") await move(table, column, from, to);
    else if (strategy === "drop") await run(`DELETE FROM "${table}" WHERE "${column}"=?`, from);
  }
  // Direct conversations of the merged account (#951).
  await rekeyDirectConversations(to);
  // The target is the one that stays: active if either was in use.
  await run(`UPDATE users SET last_login_at=${sql.greatest("COALESCE(last_login_at,0)", "COALESCE((SELECT last_login_at FROM users WHERE id=?),0)")} WHERE id=?`, from, to);
  // AI counts of the merged account (lib/metrics.ts): kept without a person.
  await forgetAiPerson(from);
  // A reference this list does not know makes the delete fail and the whole
  // merge roll back – nothing is lost half-way.
  await run("DELETE FROM users WHERE id=?", from);
  await audit(admin.id, "admin.mergeUsers", to, `${preview.source.email || preview.source.name} → ${preview.target.email || preview.target.name}`);
  securityEvent("admin.merge", { actorId: admin.id, detail: `${from} → ${to}` });
  return { preview, publish };
}

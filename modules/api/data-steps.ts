// One-time data steps of the migrations, on both databases (#127, phase 2).
// The schema itself changes in modules/platform/db.ts migrate() (SQLite) and from the
// translated schema (PostgreSQL, modules/platform/db-driver/pg-schema.ts); what has to
// be done to the *data* – values escaped, secrets sealed, rows moved – is
// written here once, against the asynchronous helpers of modules/platform/db.ts, and
// runs when the database is first used (dbContext.hooks.open, before any
// other statement). Each step runs in a transaction of its own and is
// remembered in data_migrations; a step that fails stays unmarked and is
// tried again at the next start. New data steps go here, never into
// migrate(): they must run on both databases.
import { randomUUID } from "node:crypto";
import { all, lockFor, one, run, sql, tableColumns, transaction, untimed, updateIgnoringConflicts } from "@/modules/platform/db";
import { database } from "@/modules/platform/db-driver";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { dataMigrationsTable } from "@/modules/platform/db-schema/data-migrations";
import { emojiPresentation } from "@/modules/document-model/emoji-presentation";
import { escapeFormattedCells, FORMATTED_TEXT_MIGRATION } from "@/modules/platform/formatted-text";
import { CALM_START_HIDDEN, hiddenModulesOf } from "@/modules/instance/feature-modules";
import { isFormattedText } from "@/modules/shared/inline-markdown";
import { isSealed, sealGit, sealWebhookSecret, sealWebhookUrl, SEALED_SECRETS_MIGRATION, type StoredGit } from "@/modules/platform/sealed-values";
import type { Field, Row } from "@/modules/shared/types";
import { RETENTION_DAYS } from "@/modules/document-model/search-visits";
import { drainTextLinks, markAllTextLinks } from "@/modules/document-model/text-links";
import { registerDataSteps } from "@/modules/platform/data-steps-registry";
import { packVersion, versionHtml } from "@/modules/document-model/version-payload";
// Loads the workflow node implementations, which register themselves with
// modules/workflows/node-registry.ts for the engine and the inline
// walker. Every entry point loads this file before the database is
// opened (see the foot of this file) and no workflow step runs before
// the database is opened, so the inline part a record change runs in
// the serving process finds them registered as it did through the
// engine's and the inline walker's own import of ./nodes.
import "@/modules/workflows/nodes/index";
// The steps modules/workspaces reads from notebooks, workflows and documents
// (a new notebook or workflow page, copying a page tree, emptying a
// sub-space): registered here for every entry point, as above.
import "./space-content-steps";
// The journal steps register from the import-export module (modules/import-export/nodes/journal.ts).
import "@/modules/import-export/nodes/journal";
// The PDF export of the step "PDF erzeugen" (modules/workflows/pdf-port.ts).
import "@/modules/import-export/workflow-pdf";
// The chat part of the workspace archive export registers from the chat module (modules/import-export/archive-chat.ts).
import "@/modules/chat/chat-archive";
// The chat's conversations as the context of a call, what calls ask of the chat and where their recordings go (modules/chat/chat-registrations.ts).
import "@/modules/chat/chat-registrations";
// What calls ask of the displays, and what the meeting rooms ask of the calls
// (modules/calls/call-extras-registry.ts, modules/rooms/meeting-calls.ts).
import "@/modules/displays/call-registration";
import "@/modules/calls/room-calls";
// The booking of a meeting and whose bookings start a workflow (modules/calls/meeting-bookings.ts, modules/workflows/booking-triggers.ts).
import "@/modules/appointments/registrations";
// The calendar statuses of the chat's presence register from scheduling (modules/chat/presence.ts).
import "@/modules/scheduling/calendar-status";
// The command runner the task actions of the database rules write
// through (modules/workflows/command-runner.ts): every entry point
// loads this file before the database is opened, and the automation
// worker instrumentation starts from here runs scheduled and overdue
// rules without an api route ever loading api.ts.
import { command } from "./api";
import { registerCommandRunner } from "@/modules/workflows/command-runner";
// The steps of the features that auth asks for (modules/auth/auth-hooks.ts): account
// deletion and merge, encrypted updates, the emergency access and the demo find
// them registered in every entry point that opens the database.
import "./auth-hooks";
import { dropCells } from "@/modules/databases/removed-field-values";
import { TOOLBAR_OF_BEFORE } from "@/modules/shared/toolbar-pref";

registerCommandRunner(command);
// The notification hooks (modules/notifications/notification-hooks.ts): the channels
// ask the chat, the app widgets and the record access through them.
import "./notification-hooks";

// What a record's write paths hand to the features above databases
// (modules/databases/record-hooks.ts): registered here for the same
// reason, before the database is opened.
import "./record-hooks-register";
import { z } from "zod";
import { isCellText } from "@/modules/database-model/empty-value";

type Cells = Row["cells"];
export type DataStep = { name: string; run: () => Promise<void> };

export const SAVED_SEARCHES_STEP = "saved-searches-85";
export const IDENTITIES_STEP = "identities-88";
export const REACTION_EMOJI_STEP = "reaction-emoji-fe0f";
export const ISSUE_PROVIDERS_STEP = "issue-providers-95";
export const GRANT_KINDS_STEP = "grant-kinds-100";
export const SYNCED_JOURNAL_STEP = "synced-journal-parent";
export const SEARCH_VISITS_STEP = "search-visits-243";
export const SETTINGS_LEVEL_STEP = "settings-level-294";
export const AI_DETAIL_STEP = "metrics-ai-usage";
export const WORKFLOW_DYNAMIC_MAIL_STEP = "workflow-dynamic-mail-099";
export const CARD_STATES_NEW_STEP = "card-states-new-105";
export const FEATURE_MODULES_STEP = "feature-modules-378";
export const TEXT_LINKS_STEP = "text-links-107";
export const INCIDENT_NOTICE_STEP = "incident-notice-wording-535";
export const MODEL_CHOICE_STEP = "model-choice-538";
export const DISABLED_REASON_STEP = "disabled-reason-144";
export const FORM_FINGERPRINT_STEP = "form-fingerprints-848";
export const OPTION_COLORS_STEP = "option-colors-163";
export const TAG_COLORS_STEP = "tag-colors-166";
export const CALL_GUEST_LINKS_STEP = "call-guest-links-184";
export const APPOINTMENT_TEAMS_STEP = "appointment-teams-216";
export const TASK_DUE_KIND_STEP = "task-due-kind-197";
// #1072 (modules/whiteboards/whiteboard-backlinks.ts): every existing board is marked, so
// the first lookup of "Auf Whiteboards" reads its cards into the index.
async function markAllBoardCards() {
  await run("INSERT INTO whiteboard_card_dirty(board_id) SELECT page_id FROM whiteboards WHERE true ON CONFLICT DO NOTHING");
}

// #1051: "apple\\_red" in formatted text cells becomes "apple_red".
export const INTRAWORD_UNDERSCORE_STEP = "intraword-underscore-1051";
// #1072: the cards of every existing board into whiteboard_cards.
export const WHITEBOARD_CARDS_STEP = "whiteboard-cards-199";

// #1105: sorts by a select or multi-select from before keep the names'
// alphabetical order (new sorts follow the options' order).
export const SORT_BY_NAME_STEP = "sort-by-name-204";

// The values of properties that no longer exist: removed before their
// values left the records with them (modules/databases/removed-field-values.ts), they
// were cells of no property that no read rule hid. Dropped from records,
// record templates, records in the trash and form drafts; database
// versions keep theirs (owners restore them). No schema change.
export const REMOVED_PROPERTY_VALUES_STEP = "removed-property-values";
async function dropRemovedPropertyValues() {
  // Two-way relations need not follow: a removed relation property has no
  // other side any more.
  await run("UPDATE relation_sync_control SET syncing=1 WHERE id=1");
  for (const db of await all<{ page_id: string; fields: string }>("SELECT page_id,fields FROM databases")) {
    let fields: Field[];
    try {
      fields = JSON.parse(db.fields);
    } catch {
      continue;
    }
    if (!Array.isArray(fields)) continue;
    const known = new Set(fields.map((f) => f?.id).filter((id): id is string => typeof id === "string"));
    if (!known.size) continue;
    await dropCells(db.page_id, (key) => !known.has(key));
  }
  await run("UPDATE relation_sync_control SET syncing=0 WHERE id=1");
}

// SCIM (modules/auth/scim.ts) links an existing account by e-mail only when
// users.email_verified=1, as invitations and LDAP do. The setup account
// gets it at sign-up now (modules/auth/local-auth.ts register); administrators with
// e-mail and password from before – the setup account, created without a
// confirmation mail – had it only in local_accounts. Administrators set the
// instance up or were made admins by one, so their address counts as
// confirmed; self-registered accounts stay as they are.
export const ADMIN_EMAIL_VERIFIED_STEP = "admin-email-verified-206";
async function confirmAdminAddresses() {
  await run(
    "UPDATE users SET email_verified=1 WHERE email_verified=0 AND id IN (SELECT a.user_id FROM local_accounts a WHERE a.is_admin=1 AND a.email_verified=1 AND lower(a.email)=lower(users.email))",
  );
}

// #1251: PostgreSQL's search index keeps its text folded (modules/platform/search-
// store.ts foldText), and the folding took every combining mark – the
// vowel signs and virama of Hindi too, so "काम" found "कम". Now only the
// accents of Latin, Greek and Cyrillic letters go: the entries with
// characters of other scripts (beyond Cyrillic, not the emoji) are folded
// again, those whose folded text changes are written. SQLite's FTS5 index
// folds by itself and keeps those marks; nothing to do there.
export const SEARCH_FOLD_STEP = "search-fold-indic";
const OTHER_SCRIPTS = "[\\u0590-\\u1CFF\\u2C00-\\uFFFF\\U00010000-\\U0001EFFF]";
async function refoldSearchIndex() {
  if (sql.name === "sqlite") return;
  const { foldText } = await import("@/modules/platform/search-store");
  let after = 0;
  for (;;) {
    const batch = await all<{ id: number; title: string; body: string; title_folded: string; body_folded: string }>(
      "SELECT id,title,body,title_folded,body_folded FROM search_index WHERE id>? AND (title ~ ? OR body ~ ?) ORDER BY id LIMIT 200",
      after,
      OTHER_SCRIPTS,
      OTHER_SCRIPTS,
    );
    if (!batch.length) return;
    for (const entry of batch) {
      const title = foldText(entry.title),
        body = foldText(entry.body);
      if (title !== entry.title_folded || body !== entry.body_folded) await run("UPDATE search_index SET title_folded=?,body_folded=? WHERE id=?", title, body, entry.id);
    }
    after = Number(batch[batch.length - 1].id);
  }
}

// The fixed formatting toolbar is hidden for new accounts
// (modules/shared/toolbar-pref.ts): every account from before that never chose keeps
// what it saw – shown, unless its theme hides it.
export const TOOLBAR_DEFAULT_STEP = "formatting-toolbar-default-017";

// The calm start for new accounts (CALM_START_HIDDEN, modules/instance/feature-modules.ts):
// the instance's default for "Funktionen" starts with it. In one transaction
// with what keeps everyone from before as they are:
//   - an administrator's own default (at least one feature hidden) stays, and
//     with it the accounts that follow it;
//   - otherwise every account without a choice of its own gets "[]" –
//     everything shown, as until now – and only then the default changes.
// "Nothing hidden" stored before counts as no choice: saving any other
// instance setting wrote it as well. On a new database there is no account
// yet when this runs. If it fails, nothing is hidden for anyone.
export const CALM_START_STEP = "calm-start";
async function calmStartForNewAccounts() {
  const stored = await one<{ value: string }>("SELECT value FROM instance_settings WHERE key='modulesDefault'");
  if (hiddenModulesOf(stored?.value).length) return;
  await run("UPDATE users SET modules='[]' WHERE modules IS NULL");
  await run(
    "INSERT INTO instance_settings(key,value) VALUES('modulesDefault',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    JSON.stringify(CALM_START_HIDDEN),
  );
}

// In the order the schema versions introduced them. A function: the
// modules of the steps import modules/platform/db.ts, which may still be loading.
export const dataSteps = (): DataStep[] => [
  { name: SAVED_SEARCHES_STEP, run: savedSearchesToCollections },
  { name: IDENTITIES_STEP, run: identitiesFromSubjects },
  { name: FORMATTED_TEXT_MIGRATION, run: escapeFormattedText },
  { name: SEALED_SECRETS_MIGRATION, run: sealSecrets },
  { name: REACTION_EMOJI_STEP, run: reactionEmojiPresentation },
  { name: ISSUE_PROVIDERS_STEP, run: issueProvidersCheck },
  { name: GRANT_KINDS_STEP, run: grantKinds },
  { name: SYNCED_JOURNAL_STEP, run: syncedBlocksIntoJournals },
  { name: SEARCH_VISITS_STEP, run: searchVisitsFromPageVisits },
  { name: SETTINGS_LEVEL_STEP, run: settingsLevelForExistingAccounts },
  { name: AI_DETAIL_STEP, run: aiDetailFromTotals },
  { name: WORKFLOW_DYNAMIC_MAIL_STEP, run: keepDynamicMailForExistingWorkflows },
  { name: CARD_STATES_NEW_STEP, run: cardStatesNewCheck },
  { name: APPOINTMENT_TEAMS_STEP, run: appointmentTeams },
  { name: FEATURE_MODULES_STEP, run: modulesForExistingAccounts },
  { name: TEXT_LINKS_STEP, run: textLinksOfAllSources },
  { name: INCIDENT_NOTICE_STEP, run: incidentNoticeWording },
  { name: MODEL_CHOICE_STEP, run: modelChoiceForAllModels },
  { name: DISABLED_REASON_STEP, run: disabledBeforeCountsAsLocked },
  { name: FORM_FINGERPRINT_STEP, run: clearPlainFormFingerprints },
  { name: OPTION_COLORS_STEP, run: storeOptionColors },
  { name: TAG_COLORS_STEP, run: tagColorsFromNames },
  { name: CALL_GUEST_LINKS_STEP, run: guestsWithoutMeeting },
  { name: TASK_DUE_KIND_STEP, run: taskDueKind },
  { name: INTRAWORD_UNDERSCORE_STEP, run: intrawordUnderscores },
  { name: WHITEBOARD_CARDS_STEP, run: markAllBoardCards },
  { name: SORT_BY_NAME_STEP, run: sortsByNameForExistingViews },
  { name: ADMIN_EMAIL_VERIFIED_STEP, run: confirmAdminAddresses },
  { name: REMOVED_PROPERTY_VALUES_STEP, run: dropRemovedPropertyValues },
  { name: SEARCH_FOLD_STEP, run: refoldSearchIndex },
  { name: TOOLBAR_DEFAULT_STEP, run: toolbarForExistingAccounts },
  { name: CALM_START_STEP, run: calmStartForNewAccounts },
];

// #1051: editing a formatted text cell stored every underscore escaped, also
// inside a word ("apple\\_red"), so the API and MCP read IDs and slugs back
// with backslashes. Such an underscore never starts or ends emphasis, so
// dropping its backslash shows the same text; values with code (`…`), where
// a backslash is literal, stay as they are. Records and record templates.
export function unescapeIntrawordUnderscores(value: string): string {
  if (value.includes("`")) return value;
  return value.replace(/(?<=[\p{L}\p{N}])\\_(?=[\p{L}\p{N}])/gu, "_");
}
async function intrawordUnderscores() {
  for (const db of await all<{ page_id: string; fields: string }>("SELECT page_id,fields FROM databases")) {
    let fields: Field[];
    try {
      fields = JSON.parse(db.fields);
    } catch {
      continue;
    }
    if (!Array.isArray(fields)) continue;
    const ids = fields.filter((f) => isFormattedText(f, fields)).map((f) => f.id);
    if (!ids.length) continue;
    for (const table of ["rows", "row_templates"] as const)
      for (const row of await all<{ id: string; cells: string }>(`SELECT id,cells FROM ${table} WHERE page_id=?`, db.page_id)) {
        if (!row.cells.includes("\\\\_")) continue;
        let cells: Cells;
        try {
          cells = JSON.parse(row.cells);
        } catch {
          continue;
        }
        let changed = false;
        for (const id of ids) {
          const v = cells[id];
          if (!isCellText(v) || !v.includes("\\_")) continue;
          const next = unescapeIntrawordUnderscores(v);
          if (next !== v) {
            cells[id] = next;
            changed = true;
          }
        }
        if (changed) await run(`UPDATE ${table} SET cells=? WHERE id=?`, JSON.stringify(cells), row.id);
      }
  }
}

// Schema 204 (#1105, modules/database-model/sort-by.ts): a sort by a select or multi-select
// now follows the options' order unless it says `by: "name"`. Every sort
// from before gets `by: "name"`, so existing views keep their order: the
// views of databases (the version goes up, so devices with an older copy
// load them again) and those of linked databases in page and record
// documents (their own views, sorted by the source's properties).
async function sortsByNameForExistingViews() {
  const { keepNameOrder } = await import("@/modules/database-model/sort-by");
  const migrationFields = z.array(z.object({ id: z.string(), type: z.string() }));
  const migrationViews = z.array(z.looseObject({
    sorts: z.array(z.looseObject({ field: z.string(), by: z.string().optional() })).optional(),
  }));
  const fieldsOf = new Map<string, z.infer<typeof migrationFields>>();
  const parse = <T>(schema: z.ZodType<T>, text: string | null | undefined): T | null => {
    try {
      return schema.parse(JSON.parse(text || "null"));
    } catch {
      return null;
    }
  };
  let after = "";
  for (;;) {
    const batch = await all<{ page_id: string; fields: string; views: string }>(
      "SELECT page_id,fields,views FROM databases WHERE page_id>? ORDER BY page_id LIMIT 500",
      after,
    );
    if (!batch.length) break;
    for (const d of batch) {
      const fields = parse(migrationFields, d.fields),
        views = parse(migrationViews, d.views);
      if (!Array.isArray(fields)) continue;
      fieldsOf.set(d.page_id, fields);
      if (!Array.isArray(views)) continue;
      const next = keepNameOrder(views, fields);
      if (next) await run("UPDATE databases SET views=?,version=version+1 WHERE page_id=?", JSON.stringify(next), d.page_id);
    }
    after = batch[batch.length - 1].page_id;
  }
  // Linked databases (modules/databases/linked-databases.ts): the node's `views`
  // attribute, with the source database's properties.
  const { rewriteDocument } = await import("@/modules/document-model/document-rewrite");
  const { Transform } = await import("@tiptap/pm/transform");
  const change = (doc: import("@tiptap/pm/model").Node) => {
    const edits: { pos: number; attrs: import("@tiptap/pm/model").Attrs }[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name !== "linkedDatabase") return true;
      const fields = fieldsOf.get(String(node.attrs.source || ""));
      const views = parse(migrationViews, String(node.attrs.views || "[]"));
      const next = fields && Array.isArray(views) ? keepNameOrder(views, fields) : null;
      if (next) edits.push({ pos, attrs: { ...node.attrs, views: JSON.stringify(next) } });
      return false;
    });
    if (!edits.length) return null;
    const tr = new Transform(doc);
    for (const e of edits) tr.setNodeMarkup(e.pos, undefined, e.attrs);
    return tr.doc;
  };
  for (const d of await all<{ page_id: string }>("SELECT page_id FROM documents WHERE html LIKE '%data-linked-views=%'")) {
    const done = await rewriteDocument(d.page_id, null, "", change, { touch: false }).catch((cause: unknown) => {
      console.warn("Linked views migration: a document was skipped", cause);
      return null;
    });
    done?.publish();
  }
  for (const d of await all<{ row_id: string; page_id: string }>(
    "SELECT rd.row_id,r.page_id FROM row_documents rd JOIN rows r ON r.id=rd.row_id WHERE rd.html LIKE '%data-linked-views=%'",
  )) {
    const done = await rewriteDocument(d.page_id, d.row_id, "", change, { touch: false }).catch((cause: unknown) => {
      console.warn("Linked views migration: a record document was skipped", cause);
      return null;
    });
    done?.publish();
  }
}

// Schema 163 (#868): options of selects and multi-selects get their colour
// when they are created; the options from before get one now – the colour
// the timeline's "Farbe nach" gave them (that of their place in the list),
// the fixed words the colour tables gave them (Done green, In progress
// blue, High red, Medium yellow …), so neither the timeline nor the tables
// change much. Tag-backed properties and options with a colour stay as
// they are. The version goes up, so devices with an older copy load the
// properties again before they change them.
async function storeOptionColors() {
  const { fillOptionColors } = await import("@/modules/database-model/option-colors");
  let after = "";
  for (;;) {
    const batch = await all<{ page_id: string; fields: string }>("SELECT page_id,fields FROM databases WHERE page_id>? ORDER BY page_id LIMIT 500", after);
    if (!batch.length) return;
    for (const d of batch) {
      let fields: unknown;
      try {
        fields = JSON.parse(d.fields);
      } catch {
        continue;
      }
      if (!Array.isArray(fields) || !fillOptionColors(fields)) continue;
      await run("UPDATE databases SET fields=?,version=version+1 WHERE page_id=?", JSON.stringify(fields), d.page_id);
    }
    after = batch[batch.length - 1].page_id;
  }
}

// Schema 166 (#948, modules/document-model/tag-look.ts): every tag from before starts with
// an automatic colour. Tags someone changed in the tag settings (an audit
// entry "tag.save": a new colour or name) keep theirs as chosen; the
// others named like a colour ("Blau", "red", "vert" …) get that colour
// once. A chosen colour is never replaced.
async function tagColorsFromNames() {
  if (!(await tableColumns("page_tags")).includes("color_auto")) return;
  const { tagColorForName } = await import("@/modules/document-model/tag-look");
  await run("UPDATE page_tags SET color_auto=0 WHERE color_auto=1 AND id IN (SELECT resource_id FROM audit WHERE action='tag.save' AND resource_id IS NOT NULL)");
  const tags = await all<{ id: string; name: string; color: string }>("SELECT id,name,color FROM page_tags WHERE color_auto=1");
  for (const tag of tags) {
    const color = tagColorForName(tag.name);
    if (color && color !== tag.color) await run("UPDATE page_tags SET color=? WHERE id=? AND color_auto=1", color, tag.id);
  }
}

// #848: answers stored before it carry a plain hash of form and address
// (or account) as their fingerprint. Only "one answer per person" surveys
// still need it (the handler compares it, computed in memory); everywhere
// else it served the hourly limit only and is cleared.
async function clearPlainFormFingerprints() {
  const forms = await all<{ token: string | null; config: string | null }>("SELECT token,config FROM forms");
  const keep = forms
    .filter((f): f is typeof f & { token: string } => {
      try {
        const survey = JSON.parse(f.config || "{}")?.survey;
        return !!f.token && !!survey?.enabled && !!survey?.onePerPerson;
      } catch {
        return false;
      }
    })
    .map((f) => f.token);
  if (!keep.length) await run("UPDATE form_submissions SET fingerprint='' WHERE fingerprint<>''");
  else await run(`UPDATE form_submissions SET fingerprint='' WHERE fingerprint<>'' AND form_token NOT IN (${keep.map(() => "?").join(",")})`, ...keep);
}

// Schema 144 (modules/auth/dormant-accounts.ts): every account disabled before the
// reason was stored counts as locked by an administrator – none of them can
// wake itself up with a sign-in; an administrator enables them as before.
async function disabledBeforeCountsAsLocked() {
  if (!(await tableColumns("users")).includes("disabled_reason")) return;
  await run("UPDATE users SET disabled_reason='admin' WHERE disabled=1 AND disabled_reason IS NULL");
}

// Incident notifications stored before #532 named "Administration →
// Sicherheit" and led to #admin/threats/…: they name the place in the
// settings now, as new ones do (modules/auth/security-detect.ts report).
async function incidentNoticeWording() {
  await run(
    "UPDATE notifications SET body=replace(body,?,?) WHERE kind='incident' AND body LIKE ?",
    "Details unter Administration → Sicherheit.",
    "Details unter Einstellungen → Instanz → Sicherheit.",
    "%Details unter Administration → Sicherheit.",
  );
  await run("UPDATE notifications SET link=replace(link,'#admin/threats/','#settings/instance/threats/') WHERE kind='incident' AND link LIKE '#admin/threats/%'");
}

// Schema 138 (#538): a plan's aiModels "all" was stored as the instance's
// most capable model (modules/admin-console/limits-file.ts allModel) – now it means "up to
// that model, your choice". Rules of directory groups (the plans) for the
// instance's provider whose model is that one get the mark; rules of
// workspace groups, roles and people stay as they are (set by hand).
async function modelChoiceForAllModels() {
  if (!(await tableColumns("ai_model_rules")).includes("choice")) return;
  const { instanceAiSettings } = await import("@/modules/ai/settings");
  const { allModel } = await import("@/modules/ai/model-policy");
  const { instanceModelOptions } = await import("@/modules/ai/quota");
  const ai = await instanceAiSettings();
  const provider = ai.provider;
  if (!provider?.model.trim()) return;
  const top = allModel(await instanceModelOptions(provider.kind), ai.prices);
  if (!top) return;
  await run("UPDATE ai_model_rules SET choice=1 WHERE scope='group' AND target LIKE 'dir:%' AND kind=? AND model=? AND choice=0", provider.kind, top);
}

// Schema 108 (#383): the links of every page and record read once
// (modules/document-model/text-links.ts); afterwards the triggers mark what changes.
async function textLinksOfAllSources() {
  await markAllTextLinks();
  await drainTextLinks();
}

// The AI tokens counted per day and feature before the detailed AI
// statistics (modules/platform/metrics.ts metrics_ai_usage): copied with an unknown
// model, workspace and person, so the history goes on (once; a new
// database has nothing to copy).
async function aiDetailFromTotals() {
  await run(
    "INSERT INTO metrics_ai_usage(day,model,source,workspace_id,user_id,feature,requests,tokens_in,tokens_out) SELECT day,'','','','',feature,requests,tokens_in,tokens_out FROM metrics_ai WHERE true ON CONFLICT DO NOTHING",
  );
}

// Runs the steps not done yet (`only`: just these). Several instances on
// one PostgreSQL database take turns (advisory lock) and skip what another
// has done meanwhile.
// Steps that failed in this process (readiness, modules/platform/cluster/health.ts: an
// instance with one is not ready and tries it again now and then).
const failedSteps: typeof globalThis & { flowplanFailedDataSteps?: Map<string, string> } = globalThis;
export const failedDataSteps = () => (failedSteps.flowplanFailedDataSteps ??= new Map());
// Whether a step is recorded as done. The steps themselves stay raw SQL
// (bulk data steps); only this bookkeeping uses the query builder.
const stepDone = async (name: string) =>
  (await orm.select({ name: dataMigrationsTable.name }).from(dataMigrationsTable).where(eq(dataMigrationsTable.name, name)).limit(1)).length > 0;
export async function runDataSteps(only?: string[]) {
  for (const step of dataSteps()) {
    if (only && !only.includes(step.name)) continue;
    failedDataSteps().delete(step.name);
    if (await stepDone(step.name)) continue;
    try {
      await transaction(async () => {
        // A long step on another instance is waited for, not timed out.
        await untimed();
        await lockFor(`data-step:${step.name}`);
        if (await stepDone(step.name)) return;
        await step.run();
        await orm.insert(dataMigrationsTable).values({ name: step.name, at: Date.now() }).onConflictDoNothing();
      });
    } catch (error) {
      console.error(`Datenschritt ${step.name} fehlgeschlagen`, error);
      const message = (z.util.isObject(error) || Array.isArray(error) || error instanceof Function) && "message" in error ? error.message : undefined;
      failedDataSteps().set(step.name, String(message || error).slice(0, 200));
    }
  }
}

// Schema 85 – saved searches (before #86) become collections, keeping their
// id and order; the rows leave saved_searches.
async function savedSearchesToCollections() {
  if (!(await tableColumns("saved_searches")).length) return;
  const saved = await all<{ id: string; user_id: string; workspace_id: string; name: string; query: string; kind: string; created_at: string; space_name: string | null }>(
    "SELECT s.id,s.user_id,s.workspace_id,s.name,s.query,s.kind,s.created_at,sp.name space_name FROM saved_searches s LEFT JOIN spaces sp ON sp.id=s.space_id AND sp.deleted_at IS NULL ORDER BY s.created_at,s.id",
  );
  const kinds = Object.fromEntries([["document", "document"], ["database", "database"], ["whiteboard", "whiteboard"], ["row", "record"]]);
  const positions = new Map<string, number>();
  for (const s of saved) {
    const at = Date.parse(`${s.created_at.replace(" ", "T")}Z`) || Date.now();
    let query = s.query;
    if (kinds[s.kind]) query += ` type:${kinds[s.kind]}`;
    if (s.space_name) query += ` in:"${s.space_name.replace(/"/g, "")}"`;
    await run(
      "INSERT INTO collections(id,workspace_id,owner_id,name,icon,query,shared,created_at,updated_at) VALUES(?,?,?,?,'',?,0,?,?) ON CONFLICT DO NOTHING",
      s.id,
      s.workspace_id,
      s.user_id,
      s.name,
      query,
      at,
      at,
    );
    const key = `${s.user_id}:${s.workspace_id}`;
    const position = (positions.get(key) ?? 0) + 1;
    positions.set(key, position);
    await run("INSERT INTO collection_order(user_id,collection_id,position) VALUES(?,?,?) ON CONFLICT DO NOTHING", s.user_id, s.id, position);
    await run("DELETE FROM saved_searches WHERE id=?", s.id);
  }
}

// Schema 88 – the OpenID Connect identity of every SSO account from before,
// copied from its subject ("<issuer>|<subject>": the issuer is a URL without
// "|", the subject may contain one, so the first "|" separates them). Only
// for a database that got user_identities with schema 88: modules/platform/db.ts marks
// the step done where the table existed before (a disconnected identity
// must not come back).
async function identitiesFromSubjects() {
  const now = Date.now();
  for (const u of await all<{ id: string; subject: string; email: string; last_login_at: number | null }>(
    `SELECT id,subject,email,last_login_at FROM users WHERE ${sql.instr("subject", "'|'")}>1 AND subject NOT LIKE 'local:%' AND subject NOT LIKE 'ldap:%' AND subject NOT LIKE 'scim:%' AND subject NOT LIKE 'deleted:%'`,
  )) {
    const cut = u.subject.indexOf("|");
    await run(
      "INSERT INTO user_identities(id,user_id,provider,issuer,subject,email,created_at,last_used_at) VALUES(?,?,'oidc',?,?,?,?,?) ON CONFLICT DO NOTHING",
      randomUUID(),
      u.id,
      u.subject.slice(0, cut),
      u.subject.slice(cut + 1),
      u.email || "",
      now,
      u.last_login_at ?? null,
    );
  }
}

// Schema 90 – formatted text properties (#126): the existing values of
// text properties (not titles) are escaped once so they show as before
// ("*stars*" keeps its stars): records, record templates, records in the
// trash, database versions and saved database templates.
async function escapeFormattedText() {
  // Relation sync, AI properties and embeddings need not see this: the
  // text people read stays the same.
  await run("UPDATE relation_sync_control SET syncing=1 WHERE id=1");
  const touched: string[] = [];
  const queued = new Set(
    (await all<{ row_id: string }>("SELECT row_id FROM ai_auto_dirty UNION SELECT row_id FROM ai_embed_dirty")).map((r) => r.row_id),
  );
  for (const db of await all<{ page_id: string; fields: string }>("SELECT page_id,fields FROM databases")) {
    let fields: Field[];
    try {
      fields = JSON.parse(db.fields);
    } catch {
      continue;
    }
    if (!Array.isArray(fields) || !fields.some((f) => isFormattedText(f, fields))) continue;
    for (const table of ["rows", "row_templates"] as const)
      for (const row of await all<{ id: string; cells: string }>(`SELECT id,cells FROM ${table} WHERE page_id=?`, db.page_id)) {
        const next = escapeFormattedCells(JSON.parse(row.cells), fields);
        if (!next.changed) continue;
        await run(`UPDATE ${table} SET cells=? WHERE id=?`, JSON.stringify(next.cells), row.id);
        if (table === "rows") touched.push(row.id);
      }
    for (const entry of await all<{ id: string; payload: string }>("SELECT id,payload FROM row_trash WHERE page_id=?", db.page_id)) {
      const payload: { row?: { cells?: Cells | string } } = JSON.parse(entry.payload);
      const raw = payload.row?.cells;
      const encoded = isCellText(raw);
      const cells: Cells | undefined = encoded ? JSON.parse(raw) : raw;
      if (!z.util.isObject(cells) && !Array.isArray(cells)) continue;
      const next = escapeFormattedCells(cells, fields);
      if (!next.changed) continue;
      payload.row!.cells = encoded ? JSON.stringify(next.cells) : next.cells;
      await run("UPDATE row_trash SET payload=? WHERE id=?", JSON.stringify(payload), entry.id);
    }
  }
  // Database versions and saved database templates carry their own
  // properties next to their records.
  const escapeSnapshot = (json: string) => {
    const data: { database?: { fields?: Field[] }; rows?: { cells?: Cells }[]; rowTemplates?: { cells?: Cells }[] } = JSON.parse(json);
    const fields = data.database?.fields;
    if (!Array.isArray(fields)) return null;
    let changed = false;
    for (const list of [data.rows, data.rowTemplates])
      for (const item of Array.isArray(list) ? list : []) {
        if (!z.util.isObject(item?.cells) && !Array.isArray(item?.cells)) continue;
        const next = escapeFormattedCells(item.cells, fields);
        if (next.changed) {
          item.cells = next.cells;
          changed = true;
        }
      }
    return changed ? JSON.stringify(data) : null;
  };
  // Compressed or not (schema 195, modules/document-model/version-payload.ts).
  for (const snap of await all<{ id: string; html: string | null; html_gzip: Uint8Array | null }>(
    "SELECT s.id,s.html,s.html_gzip FROM snapshots s JOIN pages p ON p.id=s.page_id WHERE p.kind='database' AND (s.html LIKE '{%' OR s.html_gzip IS NOT NULL)",
  )) {
    let next: string | null = null;
    try {
      next = escapeSnapshot(versionHtml(snap));
    } catch {}
    if (!next) continue;
    if (snap.html_gzip) {
      const packed = await packVersion(next);
      await run("UPDATE snapshots SET html=NULL,html_gzip=?,html_bytes=? WHERE id=?", packed.html_gzip, packed.html_bytes, snap.id);
    } else await run("UPDATE snapshots SET html=? WHERE id=?", next, snap.id);
  }
  for (const template of await all<{ id: string; payload: string }>("SELECT id,payload FROM templates WHERE kind='database'")) {
    let next: string | null = null;
    try {
      next = escapeSnapshot(template.payload);
    } catch {}
    if (next) await run("UPDATE templates SET payload=? WHERE id=?", next, template.id);
  }
  // Leave out what the triggers queued for AI properties and embeddings
  // of the escaped records (search and offline copies do follow).
  for (const rowId of touched.filter((r) => !queued.has(r))) {
    await run("DELETE FROM ai_auto_dirty WHERE row_id=?", rowId);
    await run("DELETE FROM ai_embed_dirty WHERE row_id=?", rowId);
  }
  await run("UPDATE relation_sync_control SET syncing=0 WHERE id=1");
}

// Schema 92 – integration secrets at rest (modules/platform/sealed-values.ts): webhook
// signing secrets and addresses and the Git connections of databases are
// sealed once. A value that cannot be sealed now (no key can be written)
// stays readable; the step fails and is tried at the next start.
async function sealSecrets() {
  for (const hook of await all<{ id: string; url: string; secret: string }>("SELECT id,url,secret FROM webhooks"))
    if (!isSealed(hook.url) || !isSealed(hook.secret))
      await run(
        "UPDATE webhooks SET url=?,secret=? WHERE id=?",
        isSealed(hook.url) ? hook.url : sealWebhookUrl(hook.id, hook.url),
        isSealed(hook.secret) ? hook.secret : sealWebhookSecret(hook.id, hook.secret),
        hook.id,
      );
  for (const row of await all<{ page_id: string; settings: string }>(`SELECT page_id,settings FROM databases WHERE settings LIKE '%"git"%'`)) {
    let settings: { git?: StoredGit };
    try {
      settings = JSON.parse(row.settings || "{}");
    } catch {
      continue;
    }
    const git = settings.git;
    if (!git || git.sealed || !git.token || !git.secret) continue;
    await run("UPDATE databases SET settings=? WHERE page_id=?", JSON.stringify({ ...settings, git: sealGit(row.page_id, git) }), row.page_id);
  }
}

// Comment reactions picked from emojibase-data 17 may end in a redundant
// U+FE0F (👍️); version 18 offers 👍, so they move to that form (see
// emoji-presentation.ts). A duplicate of the same person is dropped.
async function reactionEmojiPresentation() {
  for (const r of await all<{ message_id: string; user_id: string; emoji: string }>(
    "SELECT message_id,user_id,emoji FROM inline_reactions WHERE emoji LIKE ?",
    `%${String.fromCodePoint(0xfe0f)}`,
  )) {
    const emoji = emojiPresentation(r.emoji);
    if (emoji === r.emoji) continue;
    const key = [r.message_id, r.user_id, r.emoji];
    await updateIgnoringConflicts("inline_reactions", "emoji=?", "message_id=? AND user_id=? AND emoji=?", [emoji], key);
    await run("DELETE FROM inline_reactions WHERE message_id=? AND user_id=? AND emoji=?", ...key);
  }
}

// Schema 95 – Forgejo/Gitea in the issue sync (#162): issue_connections
// allows provider 'forgejo'. SQLite copies the table in migrate()
// (migrateIssueProviders); the translated PostgreSQL schema only adds what
// is missing, so an existing table gets the wider CHECK here (a new one has
// it already: replacing it changes nothing).
async function issueProvidersCheck() {
  if (database().backend !== "postgres") return;
  const checks = await all<{ name: string }>(
    "SELECT conname AS name FROM pg_constraint WHERE conrelid=to_regclass('issue_connections') AND contype='c' AND strpos(pg_get_constraintdef(oid),'provider')>0",
  );
  for (const c of checks) await run(`ALTER TABLE issue_connections DROP CONSTRAINT "${c.name.replace(/"/g, '""')}"`);
  await run("ALTER TABLE issue_connections ADD CONSTRAINT issue_connections_provider_check CHECK(provider IN ('github','gitlab','forgejo'))");
}

// Schema 184 – a guest link for a running call (#974): a guest of such a
// link has no meeting. SQLite copies sched_guests in migrate()
// (migrateCallGuestLinks); an existing PostgreSQL table drops the NOT NULL
// here (a new one is created without it).
async function guestsWithoutMeeting() {
  if (database().backend !== "postgres") return;
  await run("ALTER TABLE sched_guests ALTER COLUMN meeting_id DROP NOT NULL");
}

// Schema 216 – team booking pages (#1656): a team's booking outlives its
// host (host_id without NOT NULL), and is entered in several calendars
// (appt_events without the UNIQUE on booking_id; the index over booking and
// account comes with the translated schema). SQLite copies the tables in
// migrate() (migrateAppointmentTeams).
async function appointmentTeams() {
  if (database().backend !== "postgres") return;
  await run("ALTER TABLE appt_bookings ALTER COLUMN host_id DROP NOT NULL");
  for (const c of await all<{ name: string }>("SELECT conname AS name FROM pg_constraint WHERE conrelid=to_regclass('appt_events') AND contype='u'"))
    await run(`ALTER TABLE appt_events DROP CONSTRAINT "${c.name.replace(/"/g, '""')}"`);
}

// Schema 197 – "Heute fällig" as its own notification kind "task_due"
// (#1040, modules/platform/notification-kinds.ts), only in the inbox by default; it was
// a "reminder" before, on for every channel. Nobody's channels change:
// - whoever set channels for "reminder" (a row in notification_prefs) gets
//   them for "task_due" too – chat apps never set (NULL) as "reminder"'s
//   default was then; a "task_due" row already there stays;
// - whoever never set any gets the new default (no row needed);
// - the instance's defaults (notification_defaults): a "reminder" default
//   that differs from the one in code was changed by hand and is carried
//   over, else "task_due" gets the new default.
// The notices sent once per record (task_reminders.row_id in the primary
// key): SQLite copies the table in migrate() (migrateTaskRemindersRow); an
// existing PostgreSQL table gets the column from the translated schema and
// the wider key here.
async function taskDueKind() {
  const { notificationDefaults } = await import("@/modules/platform/notification-kinds");
  const reminder = notificationDefaults.reminder;
  const fresh = notificationDefaults.task_due;
  const stored = await one<{ inbox: number; push: number; email: number; messenger: number }>(
    "SELECT inbox,push,email,messenger FROM notification_defaults WHERE kind='reminder'",
  );
  const changed = !!stored && (["inbox", "push", "email", "messenger"] as const).some((c) => !!stored[c] !== reminder[c]);
  const on = changed ? { inbox: !!stored.inbox, push: !!stored.push, email: !!stored.email, messenger: !!stored.messenger } : fresh;
  await run(
    "INSERT INTO notification_defaults(kind,inbox,push,email,messenger) VALUES('task_due',?,?,?,?) ON CONFLICT(kind) DO UPDATE SET inbox=excluded.inbox,push=excluded.push,email=excluded.email,messenger=excluded.messenger",
    on.inbox ? 1 : 0,
    on.push ? 1 : 0,
    on.email ? 1 : 0,
    on.messenger ? 1 : 0,
  );
  await run(
    `INSERT INTO notification_prefs(user_id,kind,inbox,push,email,messenger)
     SELECT user_id,'task_due',inbox,push,email,COALESCE(messenger,?) FROM notification_prefs WHERE kind='reminder'
     ON CONFLICT DO NOTHING`,
    (stored ? !!stored.messenger : reminder.messenger) ? 1 : 0,
  );
  if (database().backend !== "postgres") return;
  const keys = await all<{ name: string; def: string }>(
    "SELECT conname AS name,pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid=to_regclass('task_reminders') AND contype='p'",
  );
  if (keys.some((k) => k.def.includes("row_id"))) return;
  for (const k of keys) await run(`ALTER TABLE task_reminders DROP CONSTRAINT "${k.name.replace(/"/g, '""')}"`);
  await run("ALTER TABLE task_reminders ADD PRIMARY KEY(user_id,page_id,row_id,text,due)");
}

// Schema 105 – suspended new cards (#341): card_states allows state 0.
// SQLite copies the table in migrate() (migrateSuspendedNewCards); an
// existing PostgreSQL table gets the wider CHECK here (a new one has it).
async function cardStatesNewCheck() {
  if (database().backend !== "postgres") return;
  const checks = await all<{ name: string }>(
    "SELECT conname AS name FROM pg_constraint WHERE conrelid=to_regclass('card_states') AND contype='c' AND strpos(pg_get_constraintdef(oid),'state')>0",
  );
  for (const c of checks) await run(`ALTER TABLE card_states DROP CONSTRAINT "${c.name.replace(/"/g, '""')}"`);
  await run("ALTER TABLE card_states ADD CONSTRAINT card_states_state_check CHECK(state IN (0,1,2,3))");
}

// Schema 100 – every grant names the kind and workspace of its resource
// (modules/workspaces/permissions.ts reads only grants bound to the page or space asked
// about). An id that is only a page's or only a space's takes that one.
// An id that is both (an encrypted space created with a page's id before
// space.create refused that) cannot say which object a grant was meant
// for, and the page is the side that must not be opened: such a grant goes
// to the space – except a group grant whose group belongs to the page's
// workspace, which only the page's own sharing can have written (the
// encrypted space's path writes grants for people, never for groups, and
// grant.set is refused on an encrypted space). A person losing a page grant
// this way gets it back by sharing the page again. Grants of resources that
// no longer exist keep NULL and count for nothing.
async function grantKinds() {
  const page = "EXISTS(SELECT 1 FROM pages p WHERE p.id=grants.resource_id)";
  const space = "EXISTS(SELECT 1 FROM spaces s WHERE s.id=grants.resource_id)";
  const fill = (kind: "page" | "space") =>
    `resource_kind='${kind}',workspace_id=(SELECT workspace_id FROM ${kind === "page" ? "pages" : "spaces"} WHERE id=grants.resource_id)`;
  await run(`UPDATE grants SET ${fill("page")} WHERE resource_kind IS NULL AND ${page} AND NOT ${space}`);
  await run(`UPDATE grants SET ${fill("space")} WHERE resource_kind IS NULL AND ${space} AND NOT ${page}`);
  await run(
    `UPDATE grants SET ${fill("page")} WHERE resource_kind IS NULL AND ${page} AND ${space}
     AND COALESCE(group_id,'')!='' AND EXISTS(SELECT 1 FROM groups g JOIN pages p ON p.workspace_id=g.workspace_id WHERE g.id=grants.group_id AND p.id=grants.resource_id)`,
  );
  const ambiguous = (await one<{ n: number }>(`SELECT COUNT(*) AS n FROM grants WHERE resource_kind IS NULL AND ${page} AND ${space}`))!.n;
  await run(`UPDATE grants SET ${fill("space")} WHERE resource_kind IS NULL AND ${page} AND ${space}`);
  // Only the number: which pages or people is nobody's business in the log.
  if (Number(ambiguous)) console.warn(`Freigaben: ${ambiguous} Freigabe(n) auf einer Kennung, die Seite und Bereich zugleich ist, gelten nur noch für den Bereich.`);
}

// Synced blocks made on a journal day were created at the root of the
// space, outside the journal and so outside its PIN (modules/api/api.ts
// synced.create now puts them under the journal). Each such block – a
// synced page without a parent – moves under the journal of the earliest
// day in its space that shows it. Blocks no journal day shows stay where
// they are.
async function syncedBlocksIntoJournals() {
  const orphans = new Map(
    (await all<{ id: string; space_id: string }>("SELECT id,space_id FROM pages WHERE synced=1 AND parent_id IS NULL")).map((p) => [p.id, p.space_id]),
  );
  if (!orphans.size) return;
  const days = await all<{ parent_id: string; space_id: string; html: string }>(
    `SELECT p.parent_id,p.space_id,d.html FROM pages p JOIN documents d ON d.page_id=p.id JOIN pages j ON j.id=p.parent_id
     WHERE p.journal_date IS NOT NULL AND j.kind='journal' AND d.html LIKE '%data-synced-block=%'
     ORDER BY p.created_at,p.id`,
  );
  for (const day of days)
    for (const [, block] of day.html.matchAll(/data-synced-block="([0-9a-f-]{36})"/g)) {
      if (orphans.get(block) !== day.space_id) continue;
      await run("UPDATE pages SET parent_id=? WHERE id=? AND parent_id IS NULL", day.parent_id, block);
      orphans.delete(block);
    }
}

// #243: the quick search's visit history starts with each person's last
// visit of a page (page_visits, one time per page) within the retention
// period, so frecency and "recently visited" are not empty after the update.
async function searchVisitsFromPageVisits() {
  await run(
    `INSERT INTO search_visits(user_id,page_id,row_id,visits,last_at)
     SELECT user_id,page_id,'',CAST(seen_at/60000 AS TEXT),seen_at FROM page_visits WHERE seen_at>?
     ON CONFLICT DO NOTHING`,
    Date.now() - RETENTION_DAYS * 86_400_000,
  );
}

// #294 – settings levels (modules/settings-kit/settings-level.ts): every account from before
// keeps seeing all its settings ("expert"); accounts created afterwards
// follow the instance's default ("normal"). On a new database there is no
// account yet when this runs.
async function settingsLevelForExistingAccounts() {
  await run("UPDATE users SET settings_level='expert' WHERE settings_level IS NULL");
}

// #378 – switched-off features (modules/instance/feature-modules.ts): every account from
// before keeps all of them, whatever default an administrator chooses later;
// accounts created afterwards follow the instance's default. On a new
// database there is no account yet when this runs.
async function modulesForExistingAccounts() {
  await run("UPDATE users SET modules='[]' WHERE modules IS NULL");
}

// 0.17.0 – the formatting toolbar: accounts from before keep it as it was.
// On a new database there is no account yet when this runs.
async function toolbarForExistingAccounts() {
  await run("UPDATE users SET formatting_toolbar=? WHERE formatting_toolbar IS NULL", TOOLBAR_OF_BEFORE);
}

// 0.10.0 – e-mail from workflows to outside addresses that come from a
// placeholder or a property (not written in the node) needs the switch
// `externalMailDynamic`, off by default (modules/platform/limits.ts). An
// instance whose activated workflows already send such mail keeps it: the
// switch is stored as on, and the administration says why and which
// workflows (instance setting `workflowMailMigration`). Unless the
// environment or an administrator decided already; new instances have no
// workflows and keep the default.
async function keepDynamicMailForExistingWorkflows() {
  if ((process.env.FLOWPLAN_WORKFLOW_EXTERNAL_MAIL_DYNAMIC || "").trim()) return;
  if (!(await tableColumns("workflow_versions")).length) return;
  const { storedWorkflowLimits } = await import("@/modules/platform/limits");
  const { mailsDynamically } = await import("@/modules/workflows/provenance");
  const stored = await storedWorkflowLimits();
  const decided = "externalMailDynamic" in stored ? stored.externalMailDynamic : undefined;
  if (decided !== undefined && decided !== null) return;
  const versions = await all<{ page_id: string; graph: string }>(
    "SELECT w.page_id,v.graph FROM workflows w JOIN workflow_versions v ON v.id=w.active_version_id JOIN pages p ON p.id=w.page_id WHERE w.status<>'draft' AND p.deleted_at IS NULL ORDER BY w.page_id",
  );
  const workflows = versions
    .filter((v) => {
      try {
        return mailsDynamically(JSON.parse(v.graph));
      } catch {
        return false;
      }
    })
    .map((v) => v.page_id);
  if (!workflows.length) return;
  await run(
    "INSERT INTO instance_settings(key,value) VALUES('workflowLimits',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    JSON.stringify({ ...stored, externalMailDynamic: true }),
  );
  await run(
    "INSERT INTO instance_settings(key,value) VALUES('workflowMailMigration',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    JSON.stringify({ at: Date.now(), workflows: workflows.slice(0, 200) }),
  );
}

// The database's opening (modules/platform/db.ts) and the cluster's restore and
// readiness run the steps through this registration, so platform need not
// import the features the steps read: every entry point loads this file
// before the database is opened (docs/architecture/modules.md, "Data steps").
registerDataSteps({ runDataSteps, failedDataSteps });

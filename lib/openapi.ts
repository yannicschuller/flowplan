// The OpenAPI 3.1 description of Flowplan's public HTTP API: what scripts,
// n8n, Home Assistant and the generated SDKs (sdk/) call with a personal API
// token. Built from the code where it exists as zod schemas (database
// properties and views, command actions, export options); the rest is
// described by hand from the route handlers in app/api. Served at
// /api/openapi.json, readable at /api/docs; tests/openapi.test.ts keeps the
// routes, the command actions and the SDKs in step with it.
import { rollupAggregates } from "./rollups";
import { UNDO_ACTIONS, UNDO_STEPS_MAX } from "./bulk-limits";
import { COLLECT_DEFAULT_DAYS, COLLECT_EMAIL_DAYS, COLLECT_LIMITS, COLLECT_STATES, collectOptions } from "./collect-config";
import { APPOINTMENT_LIMITS, PLACE_KINDS, QUESTION_KINDS, WEEKDAYS } from "./appointments/shared";
import { WORKSPACE_PLACES } from "./workspace-navigation";
import { workspaceSetupSchema } from "./workspace-setup";
import { LOOK_CHOICES, personalLookPatchSchema, personalLookSchema, workspaceThemeSchema } from "./workspace-theme";
import { autoLinkRulesSchema } from "./auto-link";
import { textMenuPrefSchema } from "./text-menu-pref";
import { printOptionsSchema, printPresetSchema, printPresetsSchema } from "./print-options";
import { pageIconPrefSchema } from "./page-icon-pref";
import { externalLinkIconSchema } from "./external-link-icon-pref";
import { weekNumbersSchema } from "./week-numbers-pref";
import { VOCABULARY_LIMITS, VOCABULARY_STYLES, vocabularyMarksSchema } from "./vocabulary";
import { discoveryPanelsSchema } from "./discovery-panels";
import { discoveryListsSchema } from "./discovery-lists";
import { discoveryFoldSchema, discoveryFoldsSchema } from "./discovery-folds";
import { quoteShortcutSchema } from "./quote-shortcut-pref";
import { googleEmbedsAutoSchema } from "./google-embeds-pref";
import { nextcloudEmbedsAutoSchema } from "./nextcloud-embeds-pref";
import { formattingToolbarSchema } from "./toolbar-pref";
import { filterSchema } from "./database-filters";
import { TOOLBAR_BLOCKS, TOOLBAR_BUTTONS, TOOLBAR_DIVIDER, TOOLBAR_ORDER_MAX, toolbarLayoutSchema } from "./toolbar-layout";
import { motionPrefSchema } from "./motion-pref";
import { cornersSchema } from "./corners-pref";
import { installHintStepSchema } from "./install-hint";
import { fullWidthPagesSchema } from "./page-width-pref";
import { commentMarginSchema } from "./comment-margin-pref";
import { pageCommentsSchema, subpageListSchema } from "./page-layout-prefs";
import { strikeDoneTasksSchema } from "./done-strike-pref";
import { sidebarTabLayoutSchema, sidebarTabsSchema } from "./sidebar-tabs-pref";
import { postponeOptionsSchema } from "./postpone-options";
import { unassignedTasksSchema } from "./unassigned-tasks-pref";
import { foldedGroupsSchema } from "./my-tasks-folded";
import { feedViewFoldsSchema } from "./feed-folds";
import { MY_TASK_PROPERTIES_MAX, taskPropertiesSchema } from "./my-task-properties";
import { whiteboardCanvasSchema } from "./whiteboard-canvas-pref";
import { pageOpenSchema } from "./page-open-pref";
import { workspaceOrderInput } from "./workspace-order";
import { pageModeSchema, spacePageModeSchema } from "./page-mode";
import { PERSONAL_FONTS, personalFontSchema } from "./personal-font";
import { textSizeSchema } from "./text-size-pref";
import { SIDEBAR_TOOL_IDS, hiddenSidebarToolsSchema } from "./sidebar-tools-pref";
import { notificationSoundSchema } from "./notification-sound";
import { taskDoneSoundSchema } from "./task-done-sound";
import { clockPrefSchema } from "./clock-pref";
import { startScreenSchema } from "./start-screen";
import { updateNotesLevelSchema } from "./update-notes-pref";
import { settingsLevelSchema } from "./settings-level";
import { FEATURE_MODULES } from "./feature-modules";
import { MEETING_LANGUAGES } from "./meeting-core";
import { hiddenModulesSchema } from "./feature-modules-schema";
import { releaseNoteItemSchema } from "./release-notes";
import { MAX_HOME_WIDGETS, MAX_LAYOUT_BYTES, saveSchema } from "./home-layout-schema";
import { MAX_TILES, tileSizes, tileTypes } from "./dashboard-schema";
import { PAPER_COLORS, PAPER_ORIENTATIONS, PAPER_SIZES, PAPER_TEMPLATES } from "./notebook-paper";
import { z } from "zod";
import { field, view } from "./database-schema";
import { optionRenamesSchema } from "./option-renames";
import { coverSchema, iconSizeSchema, pageIconSchema } from "./page-appearance";
import { buildInfo } from "./build-info";
import { disclosedVersion } from "./instance-disclosure";
import { repeatSchema } from "./recurrence";
import { settingsSchema } from "./database-settings-schema";
import { studyPrefsInput, studySettingsSchema } from "./study-schema";
import { chatFormats, hookConfigSchema, noticeEvents, templatesSchema } from "./notification-templates";
import { ALL_SHORTCUTS, DIGIT_ACTIONS, MAX_COMBOS, type AnyShortcut } from "./keymap";
import { toRecordsInput } from "./whiteboard-ai";
import { tasksToDatabaseInput } from "./tasks-to-database-schema";
import { workflowEdgeSchema, workflowNodeSchema, workflowSettingsSchema } from "./workflows/graph";
import { actionSchemas, dataRequestSchema, MAX_ITEMS, MAX_WIDGET_BYTES, MAX_WIDGETS, widgetActions, widgetConfigs, widgetKinds } from "./mobile-widget-schema";

type Json = Record<string, unknown>;
const uuid = z.uuid();
const str = z.string().min(1).max(500);
// A PDF template (#1206, lib/pdf-templates.ts).
const pdfTemplateResult = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  databaseId: z.uuid().nullable(),
  name: z.string(),
  source: z.string().describe("Empty in pdfTemplate.list without `full`"),
  logo: z.string(),
  isDefault: z.boolean(),
  version: z.number().int(),
  updatedAt: z.number().int(),
  canEdit: z.boolean(),
});

// ---- Zod → JSON Schema ----

// Zod's own converter; the schema URL, the long UUID pattern (the format
// says enough) and the implied safe-integer bounds are dropped so the
// document stays readable.
export function jsonSchema(schema: z.ZodType): Json {
  const out = z.toJSONSchema(schema, { unrepresentable: "any", io: "input" }) as Json;
  delete out.$schema;
  const tidy = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(tidy);
    if (!node || typeof node !== "object") return;
    const o = node as Json;
    if (o.format === "uuid") delete o.pattern;
    // z.int() writes the safe-integer range as bounds; JSON integers mean that anyway.
    if (o.maximum === Number.MAX_SAFE_INTEGER) delete o.maximum;
    if (o.minimum === Number.MIN_SAFE_INTEGER) delete o.minimum;
    for (const value of Object.values(o)) tidy(value);
  };
  tidy(out);
  return out;
}
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
// Where "Add a task" in My tasks writes (#457, lib/my-task-target.ts).
const taskTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("page") }),
  z.object({
    kind: z.literal("database"),
    id: z.uuid(),
    title: z.string().describe("Empty when you can no longer open it"),
    icon: z.string(),
    problem: z.enum(["missing", "readonly", "untracked"]).nullable().describe("Why tasks go to your own page instead: deleted, read-only for you, no status or done checkbox"),
  }),
  // #803: today's day of a journal.
  z.object({
    kind: z.literal("journal"),
    id: z.uuid(),
    title: z.string().describe("Empty when you can no longer open it or it is end-to-end encrypted"),
    icon: z.string(),
    problem: z
      .enum(["missing", "readonly", "locked", "encrypted"])
      .nullable()
      .describe("Why tasks go to your own page instead: in the trash or deleted, read-only for you, behind a PIN not entered in this session, in an end-to-end encrypted space"),
  }),
]);

// ---- Command actions (POST /api/command) ----

// Actions a write token may send. The names come from lib/api.ts command();
// tests/openapi.test.ts fails when the switch there and this list differ.
// Administration (admin.*), tokens (token.*), AI (ai.*), the emergency
// access (emergency.*, lib/emergency-access.ts) and the inactivity message
// (deadman.*, lib/dead-man-switch.ts) and protected pages (protection.*,
// lib/protected-pages.ts) are refused for API tokens and
// therefore not listed.
export const commandActionNames = [
  "workspace.create", "workspace.update", "workspace.delete", "workspace.leave", "workspace.import",
  "workspace.look", "workspace.theme", "workspace.linkRules", "workspace.printPresets", "pdfTemplate.list", "pdfTemplate.get", "pdfTemplate.save", "pdfTemplate.delete", "workspace.font.rename", "workspace.font.delete", "workspace.branding", "workspace.branding.remove", "workspace.modules", "workspace.discoveryPanels", "workspace.uiTheme", "theme.list", "theme.save", "theme.delete", "theme.choose",
  "profile.onboarded", "gettingStarted.start", "gettingStarted.mark", "gettingStarted.hide", "sample.create", "sample.remove", "profile.language", "profile.plainLook", "profile.personalLook", "profile.font", "profile.textSize", "profile.sidebarTools", "profile.textMenu", "profile.print", "profile.pageIcon", "profile.externalLinkIcon", "profile.vocabularyMarks", "profile.discoveryPanels", "profile.discoveryFold", "profile.discoveryLists", "profile.quoteShortcut", "profile.formattingToolbar", "profile.toolbarLayout", "profile.toolbarLayoutState", "profile.motion", "profile.corners", "profile.installHint", "profile.fullWidthPages", "profile.commentMargin", "profile.subpageList", "profile.pageComments", "profile.strikeDoneTasks", "profile.whiteboardCanvas", "profile.pageOpen", "profile.sidebarTabs", "profile.sidebarTabLayout", "profile.workspaceOrder", "profile.pageMode", "profile.notificationSound", "profile.taskDoneSound", "profile.startScreen", "profile.defaultSpace", "profile.updateNotes", "profile.settingsLevel", "profile.modules", "features.counts", "profile.htmlScripts", "profile.htmlScriptsClear", "releaseNotes.list", "notification.reset", "notification.email", "notification.weekly", "shortcuts.save", "profile.clock", "profile.weekNumbers", "profile.postponeOptions", "profile.googleEmbedsAuto", "profile.nextcloudEmbedsAuto",
  "home.save", "home.reset", "home.note", "home.config", "home.default",
  "tabSet.create", "tabSet.update", "tabSet.delete",
  "account.deletePlan", "account.delete", "account.keepLink",
  "space.create", "space.update", "space.delete", "space.restore", "space.purge", "space.duplicate", "space.gitExport", "space.reorder", "space.reorderChildren", "space.overview", "space.move", "space.moveCheck",
  "page.create", "page.update", "page.delete", "page.trashCheck", "page.restore", "page.purge", "page.archive", "page.unarchive", "trash.empty", "file.delete", "files.deleteUnused", "file.restore", "file.purge", "file.rename", "folder.sameNames", "folder.checkTree", "folder.createTree", "file.move", "file.moveCheck", "file.copy",
  // Links to collect files (#1661, lib/collect-links.ts).
  "collect.create", "collect.update", "collect.renew", "collect.delete", "media.use", "media.toRecord", "media.toPage", "files.merge", "page.duplicate", "page.move", "page.moveCheck", "page.movePlaces", "page.import",
  "pages.bulk", "page.follow", "page.collapseProperties", "database.collapseRecordProperties", "database.collapseRelated", "database.feedFolds", "database.lastView", "view.personalFilters", "sidebar.state", "page.snapshot", "page.publish", "page.share", "page.shareUpdate", "share.request", "share.request.withdraw", "share.request.decide", "page.fromShare",
  "page.toRecord", "pages.toRecordsPlan", "pages.toRecords", "record.toPage", "page.owner", "page.review", "page.aliases",
  "page.properties", "pages.tag", "tag.save", "tag.delete", "tag.merge", "tag.reorder", "tag.scope", "tag.usage", "tag.mergeMany", "tag.deleteMany", "tag.scopeMany", "property.save", "property.target", "property.delete", "property.reorder", "property.scope", "meta.usage", "favorite", "favorite.today", "favorite.row", "task.update", "task.delete", "task.restore", "task.move", "task.move.undo", "task.moveTargets", "tasks.batch", "tasks.batch.undo", "tasks.assignable", "task.add", "task.target", "tasks.unassigned", "tasks.folded", "tasks.properties", "tasks.seen", "synced.create", "table.toDatabase", "page.tasksToDatabase", "page.tasksToDatabase.undo", "mention.link",
  "journal.settings", "journal.lock", "journal.unlock", "journal.relock", "journal.entry", "journal.roll", "journal.link", "journal.removeEmpty", "journal.summary", "journal.aiSummary", "journal.completedMine", "block.ids",
  "linked.command", "document.sync", "document.rescue", "document.markdown", "document.markdown.apply",
  "snapshot.restoreBlock", "snapshot.restore",
  "database.update", "database.flowlet", "database.settings", "database.recordLayout",
  "row.create", "row.update", "row.button", "row.delete", "row.move", "row.schedule", "row.access", "row.appearance",
  "row.recurrence", "row.repeat", "row.detachOccurrence", "row.document.sync", "row.document.rescue", "row.snapshot", "row.snapshot.restore",
  "row.template.save", "row.template.default", "row.template.delete", "row.template.apply", "row.trash.restore", "row.trash.purge", "undo.batch",
  "rows.import", "rows.import.match", "rows.import.relations", "rows.bulk", "rows.linkCheck", "rows.transfer", "timeline.cascade", "timeline.link", "timeline.unlink", "timeline.restore",
  "citation.import", "citation.remove", "whiteboard.sync", "whiteboard.toRecords", "dashboard.save", "dashboard.flowlet",
  "notebook.paper", "notebook.sheet.add", "notebook.sheet.duplicate", "notebook.sheet.delete", "notebook.sheet.move", "notebook.sheet.paper", "notebook.import", "notebook.attach", "notebook.detach",
  "notebook.pictures", "notebook.stickers", "notebook.sticker.save", "notebook.sticker.rename", "notebook.sticker.delete", "notebook.sticker.insert", "notebook.templates", "notebook.template.update", "notebook.template.delete",
  "notebook.sheet.meta", "notebook.sheet.links", "notebook.sheet.tapes", "notebook.outline", "notebook.outline.add", "notebook.sheets.duplicate", "notebook.sheets.delete",
  "notebook.trash.restore", "notebook.sheets.transfer", "search.save", "search.delete",
  "collection.create", "collection.update", "collection.delete", "collection.restore", "collection.duplicate", "collection.reorder",
  "thread.create", "thread.reply", "thread.resolve", "thread.color", "thread.reanchor", "thread.edit", "thread.deleteMessage", "thread.react",
  "comment.create", "comment.resolve", "comment.edit", "comment.delete", "comment.remove", "comment.react", "reminder.set", "pageReminder.set", "pageReminder.delete", "pageReminder.list",
  "notification.prefs", "notification.read", "notification.mark", "notification.delete", "notification.bulk",
  "share.create", "share.revoke", "share.protect", "share.role", "publication.protect", "publication.copy", "publication.theme", "space.publication", "space.publish",
  "record.shares", "record.share.create", "record.share.revoke", "record.share.protect", "record.share.fields", "record.publish", "record.publication.protect",
  "domain.add", "domain.remove", "plugin.update", "plugin.delete", "flowlet.activate", "flowlet.version.delete", "flowlet.approve",
  "form.update", "form.submit", "survey.save",
  "sprint.setup", "sprint.create", "sprint.update", "sprint.start", "sprint.complete", "sprint.delete", "sprint.points",
  // Flashcards (docs/specs/flashcards.md, lib/study.ts).
  "study.settings", "study.queue", "study.review", "study.reviews", "study.undo", "study.prefs", "study.reminder", "study.history", "study.params", "study.optimize", "study.cards", "study.card", "study.card.undo", "study.info", "study.custom", "study.occlusion.create", "study.due", "study.stats",
  "recordView.save", "recordView.delete", "git.setup", "git.disable", "git.token",
  "time.start", "time.stop", "time.add", "time.delete", "time.undoStart", "ticket.reply", "ticket.numbers", "ticket.next",
  "chat.channel.create", "chat.channel.update", "chat.channel.delete", "chat.channel.members", "chat.channel.leave", "chat.channel.join", "chat.channel.admins", "chat.dm.open", "chat.send", "chat.edit", "chat.delete", "chat.react", "chat.read", "chat.notify", "chat.toTask", "chat.toPage", "chat.retention", "chat.pin", "chat.schedule", "chat.schedule.cancel", "chat.remind", "chat.receipts", "chat.status", "chat.dnd", "chat.quiet", "chat.typing", "chat.showTyping",
  "chat.webhook.create", "chat.webhook.regenerate", "chat.webhook.revoke",
  "scheduling.create", "scheduling.update", "scheduling.cancel", "scheduling.respond", "scheduling.vote", "scheduling.decide", "scheduling.minutes", "scheduling.actions", "scheduling.guestLink", "scheduling.guest", "scheduling.freebusy",
  // Booking pages (#1655, lib/appointments/manage.ts).
  "appointments.page", "appointments.create", "appointments.update", "appointments.delete", "appointments.calendars", "appointments.calendarAnswer",
  "appointments.link", "appointments.linkDelete", "appointments.noShow",
  // Team booking pages (#1656, lib/appointments/team.ts).
  "appointments.team", "appointments.teamDelete", "appointments.teamMember", "appointments.teamAnswer", "appointments.host",
  // #1657
  "appointments.cancel",
  "member.invite", "invite.cancel", "invite.resend", "inviteLink.create", "inviteLink.revoke", "member.role", "member.guest", "member.changeName",
  "sso.mapping.add", "sso.mapping.delete", "grant.set", "group.create", "group.member", "group.rename", "group.delete", "group.usage", "group.rights", "space.access",
  "template.save", "template.update", "template.delete", "template.restore", "template.purge", "template.apply", "template.copy", "template.dependencies", "template.properties", "template.draft", "template.draft.discard", "template.content",
  "capture.record", "capture.target", "inbox.apply", "inbox.rules", "bookmarks.import",
  "calendar.feed", "calendar.feed.revoke", "calendar.caldav", "calendar.caldav.revoke",
  "webhook.delete", "inbound.save", "inbound.rotate", "inbound.review", "inbound.delete",
  "issueSync.connect", "issueSync.disconnect", "issueSync.map", "issueSync.unmap",
  "calendarSync.map", "calendarSync.unmap", "calendarSync.disconnect", "icalCalendar.add", "icalCalendar.update", "icalCalendar.remove", "meeting.note",
  "e2ee.identity.setup", "e2ee.identity.update", "e2ee.identity.reset", "e2ee.member.add", "e2ee.member.remove", "e2ee.rotate",
  "e2ee.append", "e2ee.compact", "e2ee.title", "e2ee.file.meta", "e2ee.file.move",
  // Workflows (#168, lib/workflows/commands.ts).
  "workflow.sync", "workflow.draft", "workflow.validate", "workflow.activate", "workflow.pause", "workflow.test", "workflow.run", "workflow.run.cancel", "workflow.restore", "workflow.fromRule",
  "workflow.run.retry", "workflow.approve", "workflow.hook", "workflow.credential.set", "workflow.credential.remove", "workflow.import",
] as const;
// Prefixes command() refuses for every API token.
export const tokenRefusedActionPrefixes = ["admin.", "token.", "ai.", "emergency.", "deadman.", "protection.", "webdav."] as const;

// A choice per tag or property (by id, or `tag:<name>` for templates), or
// one word for all: auto (the same-named one there, else a copy), copy, remove.
const metaChoiceInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("map"), to: z.string() }),
  z.object({ action: z.literal("copy") }),
  z.object({ action: z.literal("remove") }),
]);
const metaPlanInput = z.union([
  z.enum(["auto", "copy", "remove"]),
  z.object({
    tags: z.record(z.string(), metaChoiceInput).optional(),
    properties: z.record(z.string(), metaChoiceInput).optional(),
    default: z.enum(["auto", "copy", "remove"]).optional(),
  }),
]);
// An appointment type's settings (#1655, lib/appointments/config.ts), in the
// command next to its name.
const appointmentRanges = z.array(z.tuple([z.string(), z.string()])).max(APPOINTMENT_LIMITS.ranges);
const appointmentConfig = {
  description: z.string().max(APPOINTMENT_LIMITS.description).optional(),
  color: z.string().optional(),
  duration: z.number().int().min(5).max(720).optional(),
  timeZone: z.string().max(100).optional(),
  weekly: z.partialRecord(z.enum(WEEKDAYS), appointmentRanges).optional(),
  exceptions: z.array(z.object({ date: z.string(), ranges: appointmentRanges })).max(APPOINTMENT_LIMITS.exceptions).optional(),
  holidays: z.object({ country: z.string().max(2), region: z.string().max(10).nullable().optional(), open: z.array(z.string()).max(200).optional() }).nullable().optional(),
  bufferBefore: z.number().int().min(0).max(240).optional(),
  bufferAfter: z.number().int().min(0).max(240).optional(),
  notice: z.number().int().min(0).max(86_400).optional(),
  horizon: z.number().int().min(1).max(365).optional(),
  perDay: z.number().int().min(0).max(100).optional(),
  place: z.object({ kind: z.enum(PLACE_KINDS), value: z.string().max(500).optional() }).optional(),
  roomId: uuid.nullable().optional(),
  questions: z.array(z.object({ id: z.string(), label: z.string(), kind: z.enum(QUESTION_KINDS), required: z.boolean().optional(), options: z.array(z.string()).max(APPOINTMENT_LIMITS.options).optional() })).max(APPOINTMENT_LIMITS.questions).optional(),
  confirm: z.boolean().optional(),
  reminders: z.array(z.number().int().min(5).max(43_200)).max(APPOINTMENT_LIMITS.reminders).optional(),
  after: z.object({ kind: z.enum(["none", "text", "redirect"]), text: z.string().max(APPOINTMENT_LIMITS.ownText).optional(), url: z.string().max(2000).optional() }).optional(),
  thanksMail: z.object({ on: z.boolean(), text: z.string().max(APPOINTMENT_LIMITS.ownText).optional(), minutes: z.number().int().min(0).max(20_160).optional() }).optional(),
  noShowMail: z.object({ on: z.boolean(), text: z.string().max(APPOINTMENT_LIMITS.ownText).optional() }).optional(),
  contact: z.object({ pageId: uuid }).nullable().optional(),
};
const bookingWebsites = z.array(z.string().max(300)).max(APPOINTMENT_LIMITS.websites);
const calendarChoice = z.object({ connection: uuid, calendar: z.string().min(1).max(2000) });
// On the page, only by a one-time link, or off.
const typeOpen = z.union([z.boolean(), z.literal("link")]);
const appointmentType = z.object({ id: uuid, slug: z.string(), name: z.string(), enabled: typeOpen, config: z.object({}).passthrough() });
// A team's type (#1656): together or in turn, and with whom.
// Links to collect files (#1661, lib/collect-links.ts).
const collectLinkOptions = collectOptions.extend({
  files: collectOptions.shape.files.describe("All files through the link"),
  mb: collectOptions.shape.mb.describe("All of them together, in MB"),
  visitFiles: collectOptions.shape.visitFiles.describe("Files per visit"),
  visitMb: collectOptions.shape.visitMb.describe("MB per visit"),
  fileMb: collectOptions.shape.fileMb.describe("The largest file in MB; null: what you may upload yourself"),
  types: collectOptions.shape.types.describe("Kinds of files, checked by their content; empty: everything you may upload yourself"),
  name: collectOptions.shape.name.describe("Whether the visitor's name is asked for"),
  email: collectOptions.shape.email.describe(`Whether an e-mail address is asked for; it is deleted ${COLLECT_EMAIL_DAYS} days after the last file`),
  subfolders: collectOptions.shape.subfolders.describe("A subfolder per person"),
  followers: collectOptions.shape.followers.describe("The folder's followers are notified too, not only you"),
});
const collectLink = z.object({
  id: uuid,
  url: z.string().describe("The public address"),
  title: z.string(),
  intro: z.string(),
  state: z.enum(COLLECT_STATES).describe("`open` takes files; `folder`: the folder is locked, archived or encrypted; `off`: public links are switched off; `creator`: whoever made it may no longer share the folder"),
  password: z.boolean(),
  expiresAt: z.number().int().nullable(),
  options: collectLinkOptions,
  files: z.number().int().describe("Arrived so far"),
  bytes: z.number().int(),
  visits: z.number().int().describe("Visits that sent something"),
  createdAt: z.number().int(),
  createdBy: z.object({ id: uuid, name: z.string() }).nullable(),
});
const teamHosts = z.array(z.object({ id: uuid, priority: z.number().int().min(0).max(2).optional() })).max(APPOINTMENT_LIMITS.people);
const teamType = appointmentType.extend({ together: z.boolean().optional(), hosts: teamHosts.optional(), open: z.boolean().optional() });
type ActionDoc = { action: string; summary: string; description?: string; input: z.ZodObject; result?: z.ZodType };
const movePeople = z.object({ total: z.number().int(), names: z.array(z.string()) });
const okResult = z.object({ ok: z.literal(true) });
// Several tags at once (#1874, lib/tag-bulk-server.ts).
const tagUses = { pages: z.number().int(), records: z.number().int(), elsewhere: z.number().int(), below: z.number().int() };
const tagResults = z.object({
  ok: z.literal(true),
  changed: z.number().int(),
  results: z.array(z.object({ tagId: uuid, name: z.string().optional(), result: z.enum(["merged", "deleted", "changed", "in_use", "refused"]), error: z.string().optional(), ...z.object(tagUses).partial().shape })),
});
const idResult = z.object({ id: uuid });
const cells = z
  .record(z.string(), z.unknown())
  .describe(
    "Property values by property ID (the first property is the title). Text properties other than the title hold inline Markdown (#126): **bold**, _italic_ (or *italic*), ~~strike~~, `code`, [label](https://…) links (http, https and mailto only) and \\n for a line break – no headings, lists or other blocks. A backslash keeps * _ ~ ` [ ] \\ literal, so plain text is sent escaped. Records are read the same way; the title is plain text.",
  );
// What the values of a relation column found (#1268, lib/import-relations.ts).
// Notes nested in a ticket import (#1285, lib/record-import.ts).
const importNote = z
  .object({
    text: z.string().max(5000).describe("The note in Markdown (paragraphs, lists, quotes, code, bold, italic, strikethrough, links; headings become bold lines)"),
    createdAt: z.string().max(40).nullable().optional().describe("Its original time (ISO 8601); notes are added in this order, notes without one last"),
    authorName: z.string().max(100).nullable().optional().describe("The original author's name, shown as \"Name (imported)\""),
    internal: z.boolean().optional().describe("Only for the team: marked \"Internal\", never shown to the workspace's guests"),
    system: z.boolean().optional().describe("A system line of the other tool (\"Person A closed this request\"), shown muted like the record's activity"),
    externalId: z.union([z.string().max(200), z.number().int()]).nullable().optional().describe("The note's id in the other tool: a note whose id the record already has is skipped"),
  })
  .describe("Since 0.16.0 (#1285): one note of a record's history, added as an imported comment");
const importNotesAnswer = z
  .object({ created: z.number().int(), skipped: z.number().int().describe("Notes whose `externalId` the record already had") })
  .describe("Since 0.16.0 (#1285): what became of the notes");
const relationMatchAnswer = z.object({
  matched: z.number().int(),
  missing: z.number().int(),
  ambiguous: z.number().int(),
  missingValues: z.array(z.string()),
  ambiguousValues: z.array(z.string()),
});
// One's own chat status (lib/chat-presence.ts ownStatus).
const chatOwnStatus = z.object({
  emoji: z.string().nullable(),
  text: z.string().nullable(),
  expiresAt: z.number().int().nullable(),
  dndUntil: z.number().int().nullable(),
  quiet: z.object({ from: z.number().int(), to: z.number().int(), timeZone: z.string() }).nullable(),
  silenced: z.boolean(),
});
// Actions with their own schema: the ones integrations use. Everything else
// is accepted as `{ action, ... }` (CommandOther) and checked by the server.
export const commandActions: ActionDoc[] = [
  {
    action: "inbox.apply",
    summary: "Sort an item of your capture inbox into its destination",
    description:
      "\"Eingang sortieren\" (#940): only for your own capture inbox (the database set with `capture.target`) while you may edit it. `target` is `page:<id>` – another database (the record moves there, keeping its content, comments, files and versions, as `rows.transfer` with `mode: \"move\"`) or a page (the record becomes a sub-page, as `record.toPage`) – or `space:<id>` (a page at the space's top level). Refused for destinations you may not write to, end-to-end encrypted spaces and locked pages, and with 409 when `version` (the record's version you saw) is older. `title` and `content` (Markdown) apply a new title and text first; the old text is kept as a version of the record and blocks that hold files stay below the new text. The destination and the item's keywords are remembered for later suggestions (at most 500 per person and workspace). The result names what was created for undo: `kind` \"database\" (`pageId` the database, `rowId`) or \"page\" (`pageId` the new page). GET /api/capture/sort lists the items with suggestions.",
    input: z.object({
      action: z.literal("inbox.apply"),
      pageId: uuid.describe("Your capture inbox"),
      rowId: uuid,
      target: z.string().regex(/^(space|page):[0-9a-f-]{36}$/i),
      version: z.number().int().optional(),
      title: z.string().max(300).optional(),
      content: z.string().max(20_000).optional(),
    }),
    result: z.object({
      kind: z.enum(["database", "page"]),
      target: z.string(),
      pageId: uuid,
      rowId: uuid.optional(),
      inboxId: uuid,
      titleChanged: z.boolean(),
      contentChanged: z.boolean(),
    }),
  },
  {
    action: "inbox.rules",
    summary: "Save your rules for sorting the capture inbox",
    description:
      "The whole ordered list, per person and workspace (at most 50): \"if the title / content / either contains … → destination\". `contains` may list alternatives separated by commas; matching ignores case and accents. The first rule that matches and whose destination you may still write to is the suggestion (\"Regel\"), before what was learned from your earlier moves and the AI.",
    input: z.object({
      action: z.literal("inbox.rules"),
      workspaceId: uuid,
      rules: z
        .array(
          z.object({
            id: z.string().min(1).max(40),
            field: z.enum(["title", "content", "any"]),
            contains: z.string().min(1).max(200),
            target: z.string().regex(/^(space|page):[0-9a-f-]{36}$/i),
          }),
        )
        .max(50),
    }),
    result: z.object({ rules: z.array(z.object({}).passthrough()) }),
  },
  {
    action: "study.settings",
    summary: "Turn a database into a flashcard deck (card mapping and defaults)",
    description:
      "Needs editor rights. `settings` is stored as the database's `settings.study`: `front` and `back` each a property (`{ field }`, text-like properties) or the record's document (`front: { document: \"above\" }` – above its first horizontal rule; `back: { document: \"all\" | \"below\" }`), optional `hint` and `extra` properties, `reverse` (a second card back → front), and the deck's defaults `newPerDay` (20), `reviewsPerDay` (200), `retention` (0.7–0.99, 0.9), `learningSteps` ([1, 10] minutes), `relearningSteps` ([10]), `maxInterval` (days), `buryNew`/`buryReviews`, `leechThreshold` (lapses that make a card a leech, 8; 0 off) and `leechAction` (`tag`: only marked, or `suspend`: marked and suspended). `type`: `{ fixed: \"basic\" | \"cloze\" | \"typed\" | \"choice\" | \"occlusion\" }` for all records, or `{ field, map? }` – a select property whose options name the type (unmapped options by their name: \"Lückentext\"/\"Cloze\", \"Eintippen\"/\"Typed\", \"Multiple Choice\", \"Bildverdeckung\"/\"Image occlusion\"; else basic). Basic records whose sides hold clozes (`{{c1::answer::hint}}` or the editor's mark) give one cloze card per number (`sub` \"c1\" …). Image occlusion records give one card per mask or group of the pictures in their document (`<img data-occlusion>`, JSON `{ v: 1, mode: \"hide-all\" | \"hide-one\", masks: [{ id, shape: \"rect\" | \"ellipse\" | \"polygon\", x, y, w, h, points?, group?, label? }] }` in proportions 0–1; `sub` \"o:<mask id>\" or \"g:<group id>\"). `choices`: a property with the wrong options of multiple choice cards (else they come from the backs of other cards the person may see), `tags`: a tags property (preferred for those). `typedCompare`: `{ ignoreCase, ignoreAccents, ignorePunctuation }` for typed answers. `settings: null` removes the mapping; everyone's learning state rests and returns with it. Views of type `study` learn the cards their filters select.",
    input: z.object({ action: z.literal("study.settings"), pageId: uuid, settings: studySettingsSchema.nullable() }),
    result: z.object({ settings: studySettingsSchema.nullable() }),
  },
  {
    action: "study.queue",
    summary: "Your next flashcards of a deck, with counts and limits",
    description:
      "Read access is enough. Your own learning state only – nobody sees another person's. `zone` (IANA, else the one you sent last, else UTC) decides the study day, which starts at 04:00 local. Answers the counts left today (`counts`: new, learning, review – within your limits), `limits`, `done` today, `params` (retention, steps), and up to `limit` cards (default 50, 0 for the counts only) in session order, each with `front`/`back` (`{ text, formatted? }` – inline Markdown – or `{ html }` from the record's document) and its `memory` (null for a new card); an image occlusion card also has `occlusion` (`src`, `alt`, `mode`, all `masks` of the picture, the `target` mask ids asked, `index` and `total` among the record's cards), its labels as `back` and the record's sides as `context`/`note`. With `viewId` the view's filters select the cards. `blocked: \"hidden\"`: a side is a property hidden from you. With no card left (and `limit` not 0) also your `streak` in the workspace (study days in a row). Also as GET /api/pages/{pageId}/study (read tokens).",
    input: z.object({
      action: z.literal("study.queue"),
      pageId: uuid,
      viewId: z.string().max(100).optional(),
      zone: z.string().max(100).optional(),
      limit: z.number().int().min(0).max(50).optional(),
      ahead: z.boolean().optional().describe("Also learning cards due later today (\"Show sooner\")"),
    }),
    result: z.object({}).passthrough(),
  },
  {
    action: "study.review",
    summary: "Rate a flashcard (1 Again, 2 Hard, 3 Good, 4 Easy)",
    description:
      "Read access is enough – it changes only your own learning state (FSRS), not the database, and is not shown as an edit. Not for read-only tokens. `id` is a UUID you make when the card is shown: sending it again changes nothing (`duplicate: true`), and it seeds the interval's fuzz. `reviewedAt` (ms) is kept between the card's last rating and five minutes from now. Answers the deck's counts and the card's new `memory` (`state` 1 learning, 2 review, 3 relearning; `due`, `dueDay`, `stability`, `difficulty`). Limited to 600 per minute.",
    input: z.object({
      action: z.literal("study.review"),
      pageId: uuid,
      rowId: uuid,
      sub: z.string().max(40).describe("The card of the record: \"\" (front → back) or \"r\" (reverse)"),
      rating: z.number().int().min(1).max(4),
      id: uuid,
      zone: z.string().max(100).optional(),
      viewId: z.string().max(100).optional(),
      durationMs: z.number().int().min(0).optional(),
      reviewedAt: z.number().int().optional(),
    }),
    result: z.object({}).passthrough(),
  },
  {
    action: "study.reviews",
    summary: "Send flashcard ratings made offline (up to 500)",
    description:
      "Read access is enough, as for study.review. Each rating carries the UUID made when the card was shown: one that exists already is skipped (`duplicate`) – with no time limit, so ratings may wait for days. They are taken in the order of `reviewedAt` (ms): a rating older than the card's last one is put in its place and the card's log replayed (`replayed`; the state is the fold of the log, the fuzz seeded with each review's id). `reviewedAt` is kept no later than five minutes from now; one older than 30 days is marked as an offline rating. A rating of a card that is gone or no longer yours to study is kept for your statistics without changing any state (`orphaned`). Answers `results` (`id`, `status`: ok, replayed, duplicate, orphaned, conflict – the id belongs to someone else) and the `decks` changed.",
    input: z.object({
      action: z.literal("study.reviews"),
      source: z.enum(["web", "app"]).optional(),
      reviews: z
        .array(
          z.object({
            id: uuid,
            pageId: uuid,
            rowId: uuid,
            sub: z.string().max(40),
            rating: z.number().int().min(1).max(4),
            reviewedAt: z.number().int(),
            zone: z.string().max(100).optional(),
            durationMs: z.number().int().min(0).optional(),
            baseReps: z.number().int().min(0).optional(),
          }),
        )
        .min(1)
        .max(500),
    }),
    result: z.object({ results: z.array(z.object({ id: uuid, status: z.enum(["ok", "replayed", "duplicate", "orphaned", "conflict"]) })), decks: z.array(uuid) }),
  },
  {
    action: "study.reminder",
    summary: "Your daily study reminder: a time or off",
    description:
      "`remindAt` 'HH:MM' in `zone` (IANA, else the one you sent last), or null to switch it off. On study days with cards due that you have not studied yet you get one notification of the kind \"study\" (push by default, not in the inbox) that opens #study. After 30 days without studying one notice says the reminders pause. A time already past today starts tomorrow.",
    input: z.object({ action: z.literal("study.reminder"), remindAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(), zone: z.string().max(100).optional() }),
    result: z.object({ remindAt: z.string().nullable(), zone: z.string() }),
  },
  {
    action: "study.undo",
    summary: "Undo your last rating of a card",
    description: "Only the last rating of that card, within 24 hours. The card's state is computed again from the rest of its log; answers the counts and the card to show again (`card`).",
    input: z.object({ action: z.literal("study.undo"), pageId: uuid, reviewId: uuid, zone: z.string().max(100).optional(), viewId: z.string().max(100).optional() }),
    result: z.object({}).passthrough(),
  },
  {
    action: "ticket.numbers",
    summary: "Next ticket number and preview of taking over existing numbers",
    description:
      "#1087: needs the right to change the database's properties. Answers `next` (the number the next new record gets) and `highest` (the highest number a record has). With `fieldId` (a text or number property) or `numbers` (the values of an import, in file order) also `preview`: `taken` numbers kept, `invalid` values without a valid number, `duplicates` (a number taken already), `highest` of the kept ones and `prefix` – the prefix all values share, when no other database of the workspace uses it (else null). Changes nothing.",
    input: z.object({
      action: z.literal("ticket.numbers"),
      pageId: uuid.describe("Page ID of the database"),
      fieldId: z.string().max(100).optional(),
      numbers: z.array(z.union([z.number(), z.string().max(40), z.null()])).max(100000).optional(),
    }),
    result: z.object({
      next: z.number().int(),
      highest: z.number().int(),
      preview: z
        .object({ taken: z.number().int(), invalid: z.number().int(), duplicates: z.number().int(), highest: z.number().int(), prefix: z.string().nullable() })
        .optional(),
    }),
  },
  {
    action: "ticket.next",
    summary: "Set the next ticket number",
    description:
      "#1087 („Nächste Nummer“ in the ticket number property's settings): the number the next new record gets – at least the highest number a record has plus 1, at most 9999999 (400 otherwise). Needs the right to change the database's properties and a ticket number property.",
    input: z.object({ action: z.literal("ticket.next"), pageId: uuid.describe("Page ID of the database"), next: z.number().int() }),
    result: z.object({ next: z.number().int(), highest: z.number().int() }),
  },
  {
    action: "time.undoStart",
    summary: "Take back a timer you just started",
    description:
      "#1030: `entryId` is the `entryId` that `time.start` answers. Only your own entry on this database, only while it still runs and within 2 minutes of starting, and only while you may still change the record and its time property – otherwise 404 or 409 and nothing changes. The entry is deleted; the timer that starting it stopped (yours, ended at that moment) runs on from its original start, unless another timer of yours runs, it was marked billed meanwhile or you may no longer change its record (then it stays stopped, its time counted). Answers the record's time (as `time.start`) and `resumed` – the timer that runs again (`pageId`, `rowId`, `fieldId`, `start`) or null.",
    input: z.object({ action: z.literal("time.undoStart"), pageId: uuid, entryId: uuid }),
    result: z.object({}).passthrough(),
  },
  {
    action: "study.prefs",
    summary: "Your own limits and retention for a deck; study more today",
    description:
      "Read access is enough. `newPerDay`, `reviewsPerDay`, `retention` override the deck's defaults for you (`null`: the deck's again). `options` overrides the deck options for you – `learningSteps`, `relearningSteps` (minutes), `maxInterval` (days), `buryNew`, `buryReviews`, `leechThreshold`, `leechAction` – each `null` for the deck's again, a missing key stays. `more: { new?, review? }` adds to today's limits only (\"Study more today\"); it lapses with the study day. The answer (like study.queue) has `options` (what applies to you), `prefs.options` (your own) and `deckDefaults.options` (the deck's).",
    input: z.object({
      action: z.literal("study.prefs"),
      pageId: uuid,
      zone: z.string().max(100).optional(),
      newPerDay: z.number().int().min(0).max(9999).nullable().optional(),
      reviewsPerDay: z.number().int().min(0).max(99999).nullable().optional(),
      retention: z.number().min(0.7).max(0.99).nullable().optional(),
      options: studyPrefsInput.shape.options,
      more: z.object({ new: z.number().int().min(0).optional(), review: z.number().int().min(0).optional() }).optional(),
    }),
    result: z.object({}).passthrough(),
  },
  {
    action: "study.cards",
    summary: "The cards of a deck with your own learning state",
    description:
      "Read access is enough; your own state only. Every card you may study in the deck (with `viewId` the view's filters), suspended ones too, at most 5,000 (`truncated`): `rowId`, `sub`, `kind`, `front` and `back` as plain text (up to 160 characters), `state` (new, learning, review, relearning), `due` (a study day for a card in review, else ms; null for a new card), `interval` (days until due), `stability`, `difficulty`, `reps`, `lapses`, `suspended`, `buried` (until the next study day), `flag` (0 none, 1 red, 2 orange, 3 green, 4 blue), `leech`, `tags` (of the deck's tags property) and `dueIn` (days until due: 0 today, negative overdue; null for a new card). `query` (#814) keeps only the cards a search finds – terms separated by spaces, all must match, a leading `-` negates one, double quotes keep a phrase: words in the front or back, `is:new|learning|review|relearning|due|suspended|buried|flagged|leech`, `flag:0`–`flag:4`, `tag:name` (`tag:bio*` a prefix, `tag:none` untagged), `type:basic|cloze|typed|choice|occlusion`, `prop:due|ivl|lapses|reps|s|d` with `= != < <= > >=` and a number (e.g. `prop:lapses>=3 prop:s<10`); `total` still counts the whole deck.",
    input: z.object({ action: z.literal("study.cards"), pageId: uuid, viewId: z.string().max(100).optional(), zone: z.string().max(100).optional(), query: z.string().max(500).optional() }),
    result: z.object({ pageId: uuid, day: z.string(), zone: z.string(), total: z.number(), truncated: z.boolean(), cards: z.array(z.object({}).passthrough()) }).passthrough(),
  },
  {
    action: "study.custom",
    summary: "The cards of a custom study session (forgotten, ahead, preview, cram)",
    description:
      "Read access is enough; your own state only, and nothing is written. `mode`: `forgotten` – cards you rated Again in the last `days` days (default 1); `ahead` – cards in review due in the next `days` days (default 1) that are not due yet; `preview` – new cards in the order added; `cram` – the cards a `query` finds (the search of study.cards; suspended cards only with `is:suspended`). Suspended and buried cards are left out (cram takes buried ones). At most `limit` cards (1–200, default 50), each with its content and `memory` as in study.queue. `custom.reschedule` says whether the session's ratings reschedule: `preview` and `cram` never do – keep their ratings on your side and send nothing, the learning state stays untouched; `forgotten` and `ahead` do unless you send `reschedule: false` – then send each rating with study.review as usual (it counts toward today's reviews; FSRS takes the real time since the last review into account).",
    input: z.object({
      action: z.literal("study.custom"),
      pageId: uuid,
      mode: z.enum(["forgotten", "ahead", "preview", "cram"]),
      days: z.number().int().min(1).max(365).optional(),
      limit: z.number().int().min(1).max(200).optional(),
      query: z.string().max(500).optional(),
      reschedule: z.boolean().optional(),
      viewId: z.string().max(100).optional(),
      zone: z.string().max(100).optional(),
    }),
    result: z
      .object({ custom: z.object({ mode: z.string(), days: z.number(), reschedule: z.boolean(), query: z.string().optional() }), counts: z.object({}).passthrough(), total: z.number(), cards: z.array(z.object({}).passthrough()) })
      .passthrough(),
  },
  {
    action: "study.occlusion.create",
    summary: "Add an image occlusion record to a deck (cards from a notebook's tape)",
    description:
      "Needs editor rights on the deck. Adds one record whose document holds the picture `fileId` (an image file of the deck's page, uploaded before with POST /api/upload) with `masks` over it (`[{ id, shape: \"rect\" | \"ellipse\" | \"polygon\", x, y, w, h, points?, group?, label? }]` in proportions 0–1, at most 100) – one image occlusion card per mask, `mode` hide-all (default) or hide-one. `title` goes into the first property when it is text. The deck must hold image occlusion records: type `occlusion` for all, or a card type property (its option for image occlusion, added by name when missing); else 409. Answers `deckId`, `title` and the number of `cards`.",
    input: z.object({
      action: z.literal("study.occlusion.create"),
      pageId: uuid,
      fileId: uuid,
      masks: z.array(z.object({}).passthrough()).min(1).max(100),
      mode: z.enum(["hide-all", "hide-one"]).optional(),
      title: z.string().max(200).optional(),
      alt: z.string().max(200).optional(),
      timeZone: z.string().max(100).optional(),
    }),
    result: z.object({ deckId: uuid, title: z.string(), cards: z.number() }),
  },
  {
    action: "study.card",
    summary: "Suspend, bury, flag, reset or reschedule your cards",
    description:
      "Read access is enough: it changes only your own learning state, never the record. `op` on up to 500 `cards`: `suspend`/`unsuspend` (a suspended card never comes), `bury`/`unbury` (the card waits until the next study day in your zone – 04:00 local), `flag` with `flag` 0–4 (0 removes it), `reset` (the card is new again; its log stays for the statistics), `due` with `due: { days }` (0 today) or `due: { date: 'YYYY-MM-DD' }` (a study day, today or later; a card in learning becomes a card in review; new cards are skipped). Cards it does not change are counted in `skipped`. Answers the deck's overview like study.queue (limit 0) and `action` (`id` for study.card.undo – null when nothing changed –, `op`, `changed`, `skipped`).",
    input: z.object({
      action: z.literal("study.card"),
      pageId: uuid,
      op: z.enum(["suspend", "unsuspend", "bury", "unbury", "flag", "reset", "due"]),
      cards: z.array(z.object({ rowId: uuid, sub: z.string().max(40) })).min(1).max(500),
      flag: z.number().int().min(0).max(4).optional(),
      due: z.union([z.object({ days: z.number().int().min(0).max(36500) }), z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })]).optional(),
      zone: z.string().max(100).optional(),
      viewId: z.string().max(100).optional(),
    }),
    result: z.object({}).passthrough(),
  },
  {
    action: "study.card.undo",
    summary: "Undo a card action",
    description:
      "Takes back one study.card action (its `action.id`) on all its cards, within 24 hours: suspensions, burials and flags return to what they were; a reset or due date gives the card its state before – or, when it was rated since, the state its log gives without the change. Answers the deck's overview and the `cards` changed.",
    input: z.object({ action: z.literal("study.card.undo"), pageId: uuid, id: uuid, zone: z.string().max(100).optional(), viewId: z.string().max(100).optional() }),
    result: z.object({}).passthrough(),
  },
  {
    action: "study.info",
    summary: "The information and history of one of your cards",
    description:
      "Read access is enough; your own state only. The card's `front` and `back` (plain text), `added`, `state`, `memory`, `due`, `interval` (days), `retrievability` (now, for a card in review), `suspended`, `buried`, `flag`, `leech`, its `reviews` (newest first, undone ones left out: `at`, `day`, `rating` 1–4, `stateBefore`, `interval` in days, `stability`, `difficulty`, `durationMs`, `source`) and the manual changes (`events`: `kind` suspend, unsuspend, bury, unbury, flag, reset, due, leech; `at`; `value`).",
    input: z.object({ action: z.literal("study.info"), pageId: uuid, rowId: uuid, sub: z.string().max(40), zone: z.string().max(100).optional() }),
    result: z.object({}).passthrough(),
  },
  {
    action: "study.history",
    summary: "Your review log of a deck, for fitting FSRS parameters",
    description:
      "Read access is enough; your own ratings only (undone ones left out). `scope`: `deck` (this deck's reviews) or `all` (all your decks). With at least `minimum` (1000) ratings: `cards`, each `{ t, r }` – the ratings in order and the study days since the review before (`t[0]` is 0) – of cards whose log starts with their first rating, at most 200,000 reviews (`truncated`); `costs` (seconds per learning, recalled and forgotten review, shares of the first ratings and of Hard/Good/Easy) for the recommended retention. Also `current` (the weights this scope uses now, null: FSRS-6's defaults), `defaults`, `retention`, `maxInterval`, `model` (what the deck uses: `source` default, deck or all, `at`, `reviews`, `groups`: parts with weights of their own), `groups` (the parts of the deck that may have weights of their own: `key` `subdeck:<value>` – the values of the select the card mapping names as `subdeck` – or, with more than one card type, `type:<card type>`; `cards`, `stored`) and `deck` (the deck's cards with a memory – `s`, `d`, `elapsed` and `due` in days –, `newCards`, `newPerDay`, `reviewsPerDay`, for the workload simulation). `group` limits the log to one part of the deck. Flowplan fits the weights in your browser and stores them with study.params; study.optimize does both on the server.",
    input: z.object({
      action: z.literal("study.history"),
      pageId: uuid,
      scope: z.enum(["deck", "all"]).optional(),
      group: z.string().max(110).optional().describe("A part of the deck: subdeck:<value> or type:<basic|cloze|typed|choice|occlusion>"),
      zone: z.string().max(100).optional(),
    }),
    result: z.object({}).passthrough(),
  },
  {
    action: "study.params",
    summary: "Store or reset your FSRS parameters",
    description:
      "Read access is enough. `weights`: the 21 FSRS-6 weights (clamped to FSRS-6's bounds), or `null` for FSRS-6's defaults again; `scope` `deck` (this deck) or `all` (every deck without weights of its own); `group` (one of study.history's `groups`) stores them for that part of the deck only – its cards use them before the deck's (a sub-deck's before a card type's), `null` lets them use the deck's again. Optional `reviews` and `fit` (`before`/`after`: `logLoss`, `rmse`, `items`) are kept for the statistics. The stability and difficulty of your cards in the scope are computed again from their log (`recomputed`: how many changed); due dates stay. Answers the deck's overview like study.prefs.",
    input: z.object({
      action: z.literal("study.params"),
      pageId: uuid,
      scope: z.enum(["deck", "all"]).optional(),
      group: z.string().max(110).optional().describe("A part of the deck: subdeck:<value> or type:<card type>"),
      weights: z.array(z.number()).length(21).nullable(),
      reviews: z.number().int().min(0).optional(),
      fit: z
        .object({
          before: z.object({ logLoss: z.number(), rmse: z.number(), items: z.number().int() }),
          after: z.object({ logLoss: z.number(), rmse: z.number(), items: z.number().int() }),
        })
        .optional(),
      zone: z.string().max(100).optional(),
    }),
    result: z.object({}).passthrough(),
  },
  {
    action: "study.optimize",
    summary: "Fit your FSRS parameters on the server and recommend a retention",
    description:
      "Read access is enough. The same optimiser as \"Parameter optimieren\" in the browser (FSRS-6, fsrs-rs's outlier filter and initialisation of w0–w3), run on the server for `scope` `deck`, `all` or one `group` of the deck (see study.history). Needs at least 1000 of your ratings (409 otherwise); at most 50,000 reviews count (the longest-studied cards, `truncated`). Limits: one optimisation per server at a time (503: try again shortly), five per person in ten minutes (429), 30 seconds at most (503: optimise in the browser or a smaller part). Answers `weights`, `fits` (`defaults`, `current`, `fitted`: `logLoss`, `rmse`, `items`), `better` (the fitted weights predict your ratings better than those in use), `removed` (cards left out as outliers), and `retention`: the `current` desired retention, the `recommended` one and the `curve` – per desired retention 70–95 % the simulated `cardsPerDay`, `minutesPerDay` and `knowledge` (cards remembered after a year) of this deck within your daily limits and the optional time budget `minutesPerDay`. With `apply: true` the weights are stored like study.params when they are `better` (`applied`).",
    input: z.object({
      action: z.literal("study.optimize"),
      pageId: uuid,
      scope: z.enum(["deck", "all"]).optional(),
      group: z.string().max(110).optional().describe("A part of the deck: subdeck:<value> or type:<card type>"),
      apply: z.boolean().optional(),
      minutesPerDay: z.number().int().min(1).max(1440).optional().describe("A time budget per day for the recommended retention"),
      zone: z.string().max(100).optional(),
    }),
    result: z.object({}).passthrough(),
  },
  {
    action: "study.due",
    summary: "What is left to study today in all your decks of a workspace",
    description: "Read access is enough. Per deck you may study: `new`, `learning`, `review` left today within your limits, and `total` cards; plus your `streak` (study days in a row). Counted for the whole deck (a study view's filters are not applied). Also as GET /api/study/due (read tokens).",
    input: z.object({ action: z.literal("study.due"), workspaceId: uuid, zone: z.string().max(100).optional(), pageIds: z.array(uuid).max(50).optional() }),
    result: z.object({}).passthrough(),
  },
  {
    action: "study.stats",
    summary: "Your flashcard statistics, of one deck or of all",
    description: "Your own numbers only. With `pageId` one deck, else all decks of `workspaceId`: `today` (ratings, new, minutes, share correct), `streak`, `heatmap` (ratings and minutes per study day, a year), `forecast` (cards due per day, 30 days; overdue ones count today), `retention` (true retention: share of reviews not rated Again, over 7, 30 and 365 days) and the deck's `target`, `states` (new, learning, young, mature – stability of 21 days or more –, suspended). Also as GET /api/study/stats (read tokens).",
    input: z.object({ action: z.literal("study.stats"), workspaceId: uuid.optional(), pageId: uuid.optional(), zone: z.string().max(100).optional() }),
    result: z.object({}).passthrough(),
  },
  {
    action: "workspace.create",
    summary: "Create a workspace",
    description:
      "Without `setup` the workspace gets one space “Teamspace” and the defaults. With `setup` (the configurator of “Create workspace”) it is set up in the same transaction, through the commands that change each part later (space.update and space.create, workspace.modules, workspace.update, workspace.theme, inviteLink.create, member.invite – each with its own permissions and limits): `spaces` the starter spaces (the first renames “Teamspace”), `modulesOff` the building blocks switched off in the workspace (all others on, also chat and calls), `icon`, `accent`, `library`, `hidden`, `inviteLink` an invitation link valid for 7 days (its address comes back as `inviteLink`), `invites` invitations by e-mail. If one part fails, nothing is created.",
    input: z.object({ action: z.literal("workspace.create"), name: str, setup: workspaceSetupSchema.optional() }),
    result: z.object({ id: z.string(), inviteLink: z.string().optional() }),
  },
  {
    action: "workspace.update",
    summary: "Change a workspace's name, icon or library mode",
    description:
      "Needs the owner role. Fields left out keep their value. `library`: show every space of the workspace as a library (shelves of books, also spaces created later) without changing the spaces' own `library` – switched off, each space shows as it is set. `hidden`: places of the sidebar the workspace does without for every member (tasks: My tasks, journal: “Journal: Today”, study: flashcard study, graph: the graph of links) – their entries in the sidebar, the quick search and the start page's widgets go; nothing is deleted and their addresses still open. With either field the answer carries the new `navigation`. Members get it in the bootstrap (`navigation`); there the spaces carry `library: 1` while the workspace is a library and their own choice in `own_library`.",
    input: z.object({
      action: z.literal("workspace.update"),
      workspaceId: uuid,
      name: str.optional(),
      icon: z.string().max(150_000).optional(),
      library: z.boolean().optional().describe("Show every space as a library"),
      hidden: z.array(z.enum(WORKSPACE_PLACES)).max(WORKSPACE_PLACES.length).optional().describe("Sidebar places hidden for every member"),
    }),
    result: z.object({ ok: z.literal(true), navigation: z.object({ library: z.boolean(), hidden: z.array(z.enum(WORKSPACE_PLACES)) }).optional() }),
  },
  {
    action: "workspace.theme",
    summary: "Set the workspace's appearance",
    description:
      "Needs the owner role. The look every member, guest, publication and form of the workspace shows: `accent` (#rrggbb; its light and dark palette is derived, its lightness adjusted for WCAG AA contrast), `logoColor` (#rrggbb, #591: the colour of the logo in the sidebar and the browser tab; absent or null: it follows the accent), `background` (a preset) and `fonts` per slot (`ui`, `display`, `mono`): a bundled face id or `custom:<id>` of a face uploaded with POST /api/workspace-fonts. Values equal to the default are dropped; `theme: null` restores Flowplan's own look. No custom CSS. Answers the look with every uploaded face.",
    input: z.object({
      action: z.literal("workspace.theme"),
      workspaceId: uuid,
      theme: workspaceThemeSchema.nullable(),
    }),
    result: z.object({ theme: workspaceThemeSchema.nullable(), fonts: z.array(z.object({ id: uuid, name: str, format: z.enum(["woff2", "woff", "truetype", "opentype"]), variable: z.boolean() })) }),
  },
  {
    action: "workspace.branding",
    summary: "The workspace's own logo and icon",
    description:
      "For members and guests. `assets.logo` and `assets.icon` (the 192 px icon) are the addresses of the workspace's own logo and icon (#1127), absent when none is uploaded. Owners upload them with POST /api/branding/upload and remove them with workspace.branding.remove. They show on the workspace's shared links and publications (header, browser tab, link previews) and as the browser tab's icon while the workspace is open; the note “Made with Flowplan” stays in the footer of every shared page.",
    input: z.object({ action: z.literal("workspace.branding"), workspaceId: uuid }),
    result: z.object({ assets: z.object({ logo: z.string().optional(), icon: z.string().optional() }) }),
  },
  {
    action: "workspace.branding.remove",
    summary: "Remove the workspace's own logo or icon",
    description: "Needs the owner role. `slot` is `logo` or `icon` (with every size drawn from it). Answers like workspace.branding.",
    input: z.object({ action: z.literal("workspace.branding.remove"), workspaceId: uuid, slot: z.enum(["logo", "icon"]) }),
    result: z.object({ assets: z.object({ logo: z.string().optional(), icon: z.string().optional() }) }),
  },
  {
    action: "workspace.linkRules",
    summary: "Set the workspace's automatic link rules",
    description:
      "Needs the owner role. Replaces the whole list (at most 50 rules). Text that matches a rule's `pattern` (a JavaScript regular expression, at most 200 characters, run with the `g` and `u` flags; it may not match empty text or repeat a group that repeats itself) becomes a link while someone types or pastes it in a page, a record's document or a comment. `template` is an http(s) or mailto address with `{match}` (the whole match) and `$1`…`$9` or `{1}`…`{9}` (capture groups), each URL-encoded. Existing text is not changed. Every member and guest gets the rules in the bootstrap (`linkRules`).",
    input: z.object({
      action: z.literal("workspace.linkRules"),
      workspaceId: uuid,
      rules: autoLinkRulesSchema,
    }),
    result: z.object({ rules: z.array(z.object({ id: str, name: str, pattern: str, template: str, enabled: z.boolean() })) }),
  },
  {
    action: "workspace.printPresets",
    summary: "Set the workspace's print presets",
    description:
      "Needs the owner role (guests never). Replaces the whole list (at most 30 presets): named sets of print options (cover, icon, tags, properties, page numbers, title page, table of contents, paper, title size, typefaces, links) that every member and guest can pick in the print dialog but not change. `defaultId` names the preset the dialog starts with for people who have not printed yet (null: none). Every member and guest gets them in the bootstrap (`printPresets`).",
    input: z.object({
      action: z.literal("workspace.printPresets"),
      workspaceId: uuid,
      presets: printPresetsSchema,
      defaultId: z.string().max(64).nullable().optional(),
    }),
    result: z.object({ presets: z.array(printPresetSchema.extend({ options: printOptionsSchema })), defaultId: z.string().nullable() }),
  },
  // PDF templates (#1206, lib/pdf-templates.ts).
  {
    action: "pdfTemplate.list",
    summary: "List the PDF templates one can choose",
    description:
      "The workspace's PDF templates and, with `databaseId`, also that database's (the database's default first). Without `full` the sources are left out. `canEdit`: whether the caller may change the template (workspace templates: owners; database templates: editors of the database). `starter` is the source a new template starts with.",
    input: z.object({ action: z.literal("pdfTemplate.list"), workspaceId: uuid.optional(), databaseId: uuid.optional(), full: z.boolean().optional() }),
    result: z.object({ templates: z.array(pdfTemplateResult), starter: z.string() }),
  },
  {
    action: "pdfTemplate.get",
    summary: "Read one PDF template",
    description: "With its Typst source. Anyone who may use it reads it.",
    input: z.object({ action: z.literal("pdfTemplate.get"), id: uuid, databaseId: uuid.optional() }),
    result: pdfTemplateResult,
  },
  {
    action: "pdfTemplate.save",
    summary: "Create or change a PDF template",
    description:
      "Without `id` a new template of the workspace (`workspaceId`) or of a database (`databaseId`); with `id` a change, refused with 409 when `version` is not the stored one. `source` is Typst (at most 200,000 characters), `logo` is \"\" (none), \"workspace\" (the workspace's logo) or a file address `/api/files/<id>` (shown only to people who may read that file). `isDefault` makes a database template the database's default. At most 50 templates per workspace. Test a source with POST /api/pdf-templates/preview, use it with `/api/export/pdf-file?template=<id>`.",
    input: z.object({
      action: z.literal("pdfTemplate.save"),
      template: z.object({
        id: uuid.optional(),
        workspaceId: uuid.optional(),
        databaseId: uuid.nullable().optional(),
        name: z.string().min(1).max(80),
        source: z.string().max(200_000),
        logo: z.string().max(60).optional(),
        isDefault: z.boolean().optional(),
        version: z.number().int().optional(),
      }),
    }),
    result: pdfTemplateResult,
  },
  {
    action: "pdfTemplate.delete",
    summary: "Delete a PDF template",
    description: "Owners for the workspace's templates, editors of the database for a database's.",
    input: z.object({ action: z.literal("pdfTemplate.delete"), id: uuid }),
    result: z.object({ ok: z.literal(true) }),
  },
  {
    action: "profile.print",
    summary: "Remember the caller's print options and own print presets",
    description:
      "For the caller, on all devices. `options` is the last choice in the print dialog (null forgets it); `presets` replaces the caller's own list of presets (at most 30). Either may be left out. Unknown or invalid option values in a preset are replaced by the defaults.",
    input: z.object({
      action: z.literal("profile.print"),
      options: printOptionsSchema.nullable().optional(),
      presets: printPresetsSchema.optional(),
    }),
    result: z.object({ last: printOptionsSchema.nullable(), presets: z.array(printPresetSchema.extend({ options: printOptionsSchema })) }),
  },
  {
    action: "profile.plainLook",
    summary: "Use Flowplan's own look instead of the workspaces' appearance",
    description: "For the caller, in every workspace and on all devices; light or dark stays a choice per device.",
    input: z.object({ action: z.literal("profile.plainLook"), plain: z.boolean() }),
    result: z.object({ plainLook: z.boolean() }),
  },
  {
    action: "profile.personalLook",
    summary: "Use your own accent colour and background in every workspace",
    description:
      "For the caller, in every workspace and on all devices (#796): `look` is an accent colour (`#rrggbb`) and optionally a background tint (`standard`, `neutral`, `cool`, `sepia`); it replaces the workspace's look (accent, background, typefaces, logo colour) for the caller only and makes the bootstrap's `lookChoice` `own`. The accent is fitted for WCAG AA contrast in light and dark like a workspace's; the personal font (`profile.font`) stays. `profile.plainLook` switches to the workspace's or Flowplan's own look and keeps the colours; null forgets them (and goes back to the workspace's look if they were in use). The bootstrap returns them as `personalLook`. `patch` (instead of or with `look`) changes only the fields it names – `accent` and/or `background` – on the colours as stored now, so a change made meanwhile on another device is kept; while none are stored, `look` is the base (or `patch` must name an accent).",
    input: z.object({ action: z.literal("profile.personalLook"), look: personalLookSchema.nullable().optional(), patch: personalLookPatchSchema.optional() }),
    result: z.object({ lookChoice: z.enum(LOOK_CHOICES), plainLook: z.boolean(), personalLook: personalLookSchema.nullable() }),
  },
  {
    action: "profile.font",
    summary: "Choose the typeface you read Flowplan in",
    description: `For the caller, in every workspace and on all devices (#512): the face of the interface and of the text of pages, records and comments, over the workspace's interface font; headings, code and pages set in serif or mono keep theirs. One of ${PERSONAL_FONTS.map((f) => "`" + f + "`").join(", ")} (\`system\`: the device's own interface font); null for the default – the workspace's interface font, or Flowplan's own. Published pages and forms are not affected. The bootstrap returns it as \`uiFont\`.`,
    input: z.object({ action: z.literal("profile.font"), font: personalFontSchema }),
    result: z.object({ font: personalFontSchema }),
  },
  {
    action: "profile.textSize",
    summary: "Choose how large you read pages, records and comments",
    description: "For the caller, in every workspace and on all devices (#857): the size of the text of pages, records and comments – `small` (90 %), `normal` (the default, unchanged), `large` (112.5 %) or `x-large` (125 %). Headings, code and captions grow alike; menus, the sidebar and toolbars keep their sizes. Shared and published pages look the same to others. The bootstrap returns it as `textSize`.",
    input: z.object({ action: z.literal("profile.textSize"), textSize: textSizeSchema }),
    result: z.object({ textSize: textSizeSchema }),
  },
  {
    action: "profile.sidebarTools",
    summary: "Choose which symbols the sidebar's bottom row shows",
    description: `For the caller, in every workspace and on all devices (#589): \`hidden\` lists the symbols left out of the row at the bottom of the sidebar (${SIDEBAR_TOOL_IDS.map((id) => "`" + id + "`").join(", ")}); an empty list shows them all. Hidden places stay reachable through the quick search; on phones the "More" sheet leaves them out too but always keeps \`settings\`, and on wider windows a hidden \`settings\` appears in the workspace menu. A workspace that hides Study or Graph for everyone still does. The bootstrap returns it as \`hiddenSidebarTools\`. Instead of the whole \`hidden\` list, \`hide\` and \`show\` change only the symbols they name, merged into the list as stored now – a change made meanwhile on another device is kept.`,
    input: z.object({
      action: z.literal("profile.sidebarTools"),
      hidden: hiddenSidebarToolsSchema.optional(),
      hide: z.array(z.enum(SIDEBAR_TOOL_IDS)).optional(),
      show: z.array(z.enum(SIDEBAR_TOOL_IDS)).optional(),
    }),
    result: z.object({ hidden: z.array(z.enum(SIDEBAR_TOOL_IDS)) }),
  },
  {
    action: "profile.textMenu",
    summary: "When selecting text shows the text menu",
    description: "For the caller, on all devices: always, only for a selection made with a mouse, trackpad or keyboard (computer, the default), or never. A right click opens the menu in every case.",
    input: z.object({ action: z.literal("profile.textMenu"), textMenu: textMenuPrefSchema }),
    result: z.object({ textMenu: textMenuPrefSchema }),
  },
  {
    action: "profile.pageIcon",
    summary: "Where the page icon sits in the page header",
    description: "For the caller, on all devices: the large icon above the title (above, the default) or a small icon next to the title on its first line (inline). Only how the caller sees pages; published pages keep the default.",
    input: z.object({ action: z.literal("profile.pageIcon"), pageIcon: pageIconPrefSchema }),
    result: z.object({ pageIcon: pageIconPrefSchema }),
  },
  {
    action: "profile.externalLinkIcon",
    summary: "Show the arrow after links to the web",
    description: "For the caller, on all devices: whether links to the web show a small outward arrow after them (true, the default) or only their colour and underline (false). Only how the caller sees pages, comments and records; published pages keep the default, and the arrow is never printed.",
    input: z.object({ action: z.literal("profile.externalLinkIcon"), externalLinkIcon: externalLinkIconSchema }),
    result: z.object({ externalLinkIcon: externalLinkIconSchema }),
  },
  {
    action: "profile.vocabularyMarks",
    summary: "Show the marks of vocabulary terms",
    description: "For the caller, on all devices: whether the terms of the workspaces' vocabularies (`database.settings` `vocabulary`) are marked in documents, records and whiteboards (true, the default). Display only, like the marks themselves.",
    input: z.object({ action: z.literal("profile.vocabularyMarks"), vocabularyMarks: vocabularyMarksSchema }),
    result: z.object({ vocabularyMarks: vocabularyMarksSchema }),
  },
  {
    action: "profile.discoveryPanels",
    summary: "Show or hide the panels below pages and records",
    description:
      "For the caller, on all devices: which panels show below pages and records – `related` (Related pages), `backlinks` (Linked from, with the backlinks of records) and `mentions` (Unlinked mentions). Turned off, a panel is neither shown nor loaded. null goes back to the workspace's default (set by its owners with workspace.discoveryPanels; without one all on). The bootstrap's `discoveryPanels` carries what applies (`shown`), the caller's own choice (`own`, null: none) and the workspace's default (`workspace`).",
    input: z.object({ action: z.literal("profile.discoveryPanels"), discoveryPanels: discoveryPanelsSchema.nullable() }),
    result: z.object({ discoveryPanels: discoveryPanelsSchema.nullable() }),
  },
  {
    action: "profile.discoveryFold",
    summary: "Fold Related pages or Linked from below pages",
    description:
      "For the caller, on all devices and for all pages: whether `related` (Related pages) or `backlinks` (Linked from) below a page is folded to its heading with the count (`collapsed: true`) or open (false, the default). The other panel keeps its choice. Records fold their related pages per database instead (database.collapseRelated). The bootstrap's `discoveryFolds` carries both.",
    input: z.object({ action: z.literal("profile.discoveryFold"), panel: discoveryFoldSchema, collapsed: z.boolean() }),
    result: z.object({ discoveryFolds: discoveryFoldsSchema }),
  },
  {
    action: "profile.discoveryLists",
    summary: "Choose what Linked from, Unlinked mentions and Related pages list",
    description:
      "Personal, all choices at once. `skipLinked` leaves out entries the page or record names in its own relations, `spaces` those of these spaces – also in the API's lists for the caller. `mentions` and `records` are looks.",
    input: z.object({ action: z.literal("profile.discoveryLists"), discoveryLists: discoveryListsSchema }),
    result: z.object({ discoveryLists: discoveryListsSchema }),
  },
  {
    action: "profile.quoteShortcut",
    summary: "Choose what typing \"> \" creates",
    description: "For the caller, on all devices: what typing \"> \" at the start of an empty line in the editor creates – a toggle (\"toggle\", the default) or a quote as in Markdown (\"quote\"). Only that typing shortcut: pasted and imported Markdown \"> text\" stays a quote, and documents and exports do not change.",
    input: z.object({ action: z.literal("profile.quoteShortcut"), quoteShortcut: quoteShortcutSchema }),
    result: z.object({ quoteShortcut: quoteShortcutSchema }),
  },
  {
    action: "profile.googleEmbedsAuto",
    summary: "Load Google embeds without their card",
    description: "For the caller, on all devices: whether embedded Google Drive files, Docs, Sheets, Slides, Forms, Google Maps and My Maps load right away (true) or first show a card with \"Load from Google\" (false, the default). Loading contacts Google. Published pages, exports and print never load them on their own. The bootstrap's `googleEmbedsAuto` carries the choice, `instance.googleEmbeds` whether the administrators allow Google embeds at all.",
    input: z.object({ action: z.literal("profile.googleEmbedsAuto"), googleEmbedsAuto: googleEmbedsAutoSchema }),
    result: z.object({ googleEmbedsAuto: googleEmbedsAutoSchema }),
  },
  {
    action: "profile.nextcloudEmbedsAuto",
    summary: "Load Nextcloud embeds without their card",
    description: "For the caller, on all devices: whether embedded Nextcloud share links (servers listed by the administrators, `instance.nextcloudServers` in the bootstrap) load right away (true) or first show a card with \"Load from Nextcloud\" (false, the default). Loading makes this server fetch the file from the Nextcloud server. Shares with a password, published pages, exports and print never load on their own. The bootstrap's `nextcloudEmbedsAuto` carries the choice.",
    input: z.object({ action: z.literal("profile.nextcloudEmbedsAuto"), nextcloudEmbedsAuto: nextcloudEmbedsAutoSchema }),
    result: z.object({ nextcloudEmbedsAuto: nextcloudEmbedsAutoSchema }),
  },
  {
    action: "profile.formattingToolbar",
    summary: "Show or hide the fixed formatting toolbar of pages and records",
    description: "For the caller, on all devices: show or hide (the default for accounts created since 0.17.0; accounts from before keep it shown). Hidden, the text menu over a selection offers the whole formatting set; on a phone the formatting row on the keyboard stays.",
    input: z.object({ action: z.literal("profile.formattingToolbar"), formattingToolbar: formattingToolbarSchema }),
    result: z.object({ formattingToolbar: formattingToolbarSchema }),
  },
  {
    action: "profile.toolbarLayout",
    summary: "Choose, order and group the buttons of the fixed formatting toolbar",
    description: `For the caller, on all devices: \`order\` lists the toolbar's buttons (${TOOLBAR_BUTTONS.join(", ")}) each at most once, with "${TOOLBAR_DIVIDER}" for a divider between two groups (at most ${TOOLBAR_ORDER_MAX} entries); \`hidden\` lists the buttons not shown. Buttons left out of \`order\` (for example ones added in a later version) appear at their default place; the blocks of the "/" menu (${TOOLBAR_BLOCKS.join(", ")}) are only in the toolbar where \`order\` lists them. null restores the default – the instance's default toolbar if an administrator set one, else the built-in one; a layout equal to that default is stored as none. The result is the layout as it now applies and whether it is the caller's own (\`custom\`). \`base\` (recommended): the layout the change was made on, as last read; when the stored layout differs – changed meanwhile on another device – the write is refused with 409, and the client reads the layout again (\`profile.toolbarLayoutState\`) and makes its change on that.`,
    input: z.object({ action: z.literal("profile.toolbarLayout"), toolbarLayout: toolbarLayoutSchema, base: toolbarLayoutSchema.optional() }),
    result: z.object({ toolbarLayout: toolbarLayoutSchema.unwrap(), custom: z.boolean() }),
  },
  {
    action: "profile.toolbarLayoutState",
    summary: "Read the fixed formatting toolbar's layout as it applies to you",
    description: "The caller's layout (\`toolbarLayout\`), the default it falls back to (\`standard\`: the instance's default toolbar or the built-in one) and whether the layout is the caller's own (\`custom\`) – the \`base\` for the next \`profile.toolbarLayout\`.",
    input: z.object({ action: z.literal("profile.toolbarLayoutState") }),
    result: z.object({ toolbarLayout: toolbarLayoutSchema.unwrap(), standard: toolbarLayoutSchema.unwrap(), custom: z.boolean() }),
  },
  {
    action: "profile.motion",
    summary: "How much the interface animates: normal, reduced or off",
    description: "For the caller, on all devices: normal (the default; menus and dialogs fade and scale slightly, side panels slide in), reduced (short fades only) or off (nothing animates). The system's reduce-motion setting always turns animations off.",
    input: z.object({ action: z.literal("profile.motion"), motion: motionPrefSchema }),
    result: z.object({ motion: motionPrefSchema }),
  },
  {
    action: "profile.corners",
    summary: "How round the interface's corners are: sharp, medium or round",
    description: "For the caller, on all devices: sharp (square corners), medium (the default) or round (larger corners) – for buttons, fields, cards, menus, dialogs and panels alike. Pills and avatars stay round. The bootstrap returns it as `corners`.",
    input: z.object({ action: z.literal("profile.corners"), corners: cornersSchema }),
    result: z.object({ corners: cornersSchema }),
  },
  {
    action: "profile.installHint",
    summary: "Close, switch off or switch on the \"Install the app\" hint in the sidebar",
    description: "For the caller, in the web app's sidebar: `dismiss` closes the hint once (after 3 closes it stays away), `never` switches it off for good, `show` switches it on again. The result is how often it was closed (3: off); the bootstrap returns it as `installHint`.",
    input: z.object({ action: z.literal("profile.installHint"), installHint: installHintStepSchema }),
    result: z.object({ installHint: z.number().int() }),
  },
  {
    action: "profile.fullWidthPages",
    summary: "Show every page and record page at full width for the caller",
    description: "For the caller, on all devices: true shows pages and records opened as a page at the full width of the main area, as if each had its own full-width switch on. The pages' own full_width stays as stored and still applies for everyone else. Off by default.",
    input: z.object({ action: z.literal("profile.fullWidthPages"), fullWidthPages: fullWidthPagesSchema }),
    result: z.object({ fullWidthPages: fullWidthPagesSchema }),
  },
  {
    action: "profile.commentMargin",
    summary: "Show open text comments in the margin or below the document",
    description: "For the caller, on all devices: true (the default) shows open text comments on wide screens as cards in a margin beside their passage; false keeps them in the panel below the document. Narrow screens and phones always use the panel.",
    input: z.object({ action: z.literal("profile.commentMargin"), commentMargin: commentMarginSchema }),
    result: z.object({ commentMargin: commentMarginSchema }),
  },
  {
    action: "profile.subpageList",
    summary: "Show all sub-pages below a page, only those the text does not link, or none",
    description: "For the caller, on all devices: the automatic list of sub-pages below a page and below a record's content. \"unlinked\" (the default) leaves out the sub-pages the page's text already links, mentions or embeds (and lists none while the text has a sub-pages block without a tag filter); \"all\" shows every sub-page; \"hide\" shows none. The sub-pages stay in the page tree either way. Delivered with the bootstrap as `subpageList`.",
    input: z.object({ action: z.literal("profile.subpageList"), subpageList: subpageListSchema }),
    result: z.object({ subpageList: subpageListSchema }),
  },
  {
    action: "profile.pageComments",
    summary: "Show a page's comments in the panel on the right or above the text",
    description: "For the caller, on all devices: \"side\" (the default) opens a page's comments in the panel on the right; \"above\" shows them below the page's properties and above its content, over the width of the text, and on records opened as a page above the record's content. Delivered with the bootstrap as `pageComments`.",
    input: z.object({ action: z.literal("profile.pageComments"), pageComments: pageCommentsSchema }),
    result: z.object({ pageComments: pageCommentsSchema }),
  },
  {
    action: "profile.strikeDoneTasks",
    summary: "Strike through done tasks, or show them only ticked",
    description: "For the caller, on all devices: true (the default) strikes through the text of done tasks in the web app; false shows done tasks only with their ticked box and a faded text colour – in documents, journals, records, My tasks and the start page's widgets. Cancelled tasks stay struck through. Display only: documents, exports and published pages are unchanged. Delivered with the bootstrap as `strikeDoneTasks`.",
    input: z.object({ action: z.literal("profile.strikeDoneTasks"), strikeDoneTasks: strikeDoneTasksSchema }),
    result: z.object({ strikeDoneTasks: strikeDoneTasksSchema }),
  },
  {
    action: "profile.whiteboardCanvas",
    summary: "Show the whiteboard canvas dark in dark mode, always light or always dark",
    description: "For the caller, on all devices: \"theme\" (the default) shows whiteboards on a dark canvas while the dark colour scheme is used – very dark strokes and text shown light, light fills toned down; \"light\" keeps the canvas light, \"dark\" keeps it dark in the light colour scheme too. Display only: the boards' colours are stored unchanged, others see their own choice and exports stay light.",
    input: z.object({ action: z.literal("profile.whiteboardCanvas"), whiteboardCanvas: whiteboardCanvasSchema }),
    result: z.object({ whiteboardCanvas: whiteboardCanvasSchema }),
  },
  {
    action: "profile.pageOpen",
    summary: "Choose how clicks open pages: full, centred or beside",
    description: "For the caller, on all devices: how a click in an overview (a sub-space's wiki, cards or list), a database view or the search results opens a page or record in the web app – \"full\" (the default: the page itself; records as their view says), \"center\" (a large window over the current page, with buttons to open it full or beside) or \"side\" (pages in the split view's other frame, records in the side panel). The page tree in the sidebar always opens pages full. Delivered with the bootstrap as `pageOpen`.",
    input: z.object({ action: z.literal("profile.pageOpen"), pageOpen: pageOpenSchema }),
    result: z.object({ pageOpen: pageOpenSchema }),
  },
  {
    action: "profile.sidebarTabs",
    summary: "Show the sidebar with tabs or as one list",
    description: "For the caller, on all devices: true (the default) shows a row of tabs below the sidebar's navigation – Pages, Chat (while chat is on) and Calendar (while calendar or meetings are on) – each with its own list; false stacks everything in one list as before. Without chat and calendar there are no tabs either way. Display only. Delivered with the bootstrap as `sidebarTabs`.",
    input: z.object({ action: z.literal("profile.sidebarTabs"), sidebarTabs: sidebarTabsSchema }),
    result: z.object({ sidebarTabs: sidebarTabsSchema }),
  },
  {
    action: "profile.sidebarTabLayout",
    summary: "Choose which sidebar tabs show and their order",
    description: "For the caller, on all devices: the order of the sidebar's tabs – `pages`, `chat`, `calendar`, `tasks` (a compact My tasks) and `favorites` – and which of them are hidden. Missing tabs follow at the end; at least one tab stays shown. By default `tasks` and `favorites` are hidden. Display only. Delivered with the bootstrap as `sidebarTabLayout`.",
    input: z.object({ action: z.literal("profile.sidebarTabLayout"), sidebarTabLayout: sidebarTabLayoutSchema }),
    result: z.object({ sidebarTabLayout: sidebarTabLayoutSchema }),
  },
  {
    action: "profile.workspaceOrder",
    summary: "Arrange the caller's own workspaces",
    description: "For the caller, on all devices: the order of their workspaces in the workspace menu, its shortcuts (Ctrl/⌘ + Shift + 1 … 9 open the 1st … 9th) and the bootstrap's `workspaces`. `workspaceIds` come first in the given order (ids of workspaces the caller does not belong to are ignored); the caller's other workspaces keep their places after them, and workspaces joined or created later go to the end. Returns the whole order now in effect. Only the caller's view: nobody else's order changes.",
    input: z.object({ action: z.literal("profile.workspaceOrder"), ...workspaceOrderInput.shape }),
    result: z.object({ workspaceIds: z.array(z.string()) }),
  },
  {
    action: "profile.pageMode",
    summary: "Choose whether pages open for editing or reading",
    description: "For the caller, on all devices: whether documents and database records open in the web app for editing (\"edit\", the default) or in reading mode (\"read\": the text can only be viewed; the reading mode button or Mod+Alt+E switches to editing). A space's own default (`pageMode` of `space.update`) comes first, a page or record the caller switched on a device beats both, and a page the caller has just created opens for editing. Display only: rights, locked pages and the API are not affected. Delivered with the bootstrap as `pageMode`.",
    input: z.object({ action: z.literal("profile.pageMode"), pageMode: pageModeSchema }),
    result: z.object({ pageMode: pageModeSchema }),
  },
  {
    action: "profile.notificationSound",
    summary: "Choose the sound for new notifications in the open app",
    description: "For the caller, on all devices: the short sound the web app (and the desktop app's window) plays when a new notification reaches the inbox while Flowplan is open – \"soft\" (the default), \"clear\", \"bell\" or \"off\". Only one open tab plays it, never for the caller's own doing, and only after the page was clicked or typed in once (the browser's autoplay rule). Push on phones and the desktop app's system notifications keep their own sound.",
    input: z.object({ action: z.literal("profile.notificationSound"), notificationSound: notificationSoundSchema }),
    result: z.object({ notificationSound: notificationSoundSchema }),
  },
  {
    action: "profile.taskDoneSound",
    summary: "Play a short sound when ticking a task off",
    description: "For the caller, on all devices: whether the web app plays a short, quiet chime when the caller ticks a task off in My tasks (list and board) or in the start page's task widget – true (the default) or false. Never when unticking, in documents or in databases, or while the tab is hidden. The short animation of the checkbox stays either way (it follows the motion setting). Delivered with the bootstrap as `taskDoneSound`.",
    input: z.object({ action: z.literal("profile.taskDoneSound"), taskDoneSound: taskDoneSoundSchema }),
    result: z.object({ taskDoneSound: taskDoneSoundSchema }),
  },
  {
    action: "profile.clock",
    summary: "Show times of day in 24 or 12 hours",
    description: "For the caller, on all devices: how the web app shows times of day – \"auto\" (the default: the device's 24-hour setting where the iPhone, iPad or Android app reports it, otherwise what the interface language uses), \"24\" or \"12\" in every language. Database date properties keep their own time format. Delivered with the bootstrap as `clock`.",
    input: z.object({ action: z.literal("profile.clock"), clock: clockPrefSchema }),
    result: z.object({ clock: clockPrefSchema }),
  },
  {
    action: "profile.weekNumbers",
    summary: "Show week numbers in the small calendars",
    description: "For the caller, on all devices: whether the sidebar's calendar, the start page's month and the date pickers show the number of each week before its row (false, the default). Weeks that start on Monday count by ISO 8601, weeks that start on Sunday from the week with 1 January. Calendar views and \"All calendars\" keep their own switch. Delivered with the bootstrap as `weekNumbers`.",
    input: z.object({ action: z.literal("profile.weekNumbers"), weekNumbers: weekNumbersSchema }),
    result: z.object({ weekNumbers: weekNumbersSchema }),
  },
  {
    action: "profile.postponeOptions",
    summary: "Choose the postpone options of My tasks",
    description:
      "For the caller, on all devices (#1031): which options \"Move to …\" in My tasks offers, each with `on` and its own setting – `laterToday` (`hours`: 1, 2, 3, 4 or 6 from now), `thisEvening`, `tomorrow` and `tomorrowEvening` (`time`, \"HH:MM\"), `laterThisWeek` (`days`: 2 to 5, `time`), `weekend` (`day`: 6 Saturday or 7 Sunday, `time`), `nextWeek` (`day`: 1 Monday … 7 Sunday, `time`) and `inAWeek` (in 7 days, the task keeps its time). Each kind at most once; missing ones keep their default, null restores all defaults (tomorrow, next week and in a week on). Times are set only on records whose due date can hold one: later today, this evening and tomorrow evening always set theirs, the others only when the record already has a time. The answer is the whole list in its fixed order. Delivered with the bootstrap as `postponeOptions`.",
    input: z.object({ action: z.literal("profile.postponeOptions"), postponeOptions: postponeOptionsSchema }),
    result: z.object({ postponeOptions: z.array(z.record(z.string(), z.unknown())) }),
  },
  {
    action: "profile.startScreen",
    summary: "What a phone shows when Flowplan is opened fresh",
    description: "For the caller, on all devices: \"capture\" opens the quick capture first when Flowplan is opened on a phone at its bare address (not for deep links, tablets or computers), \"home\" opens the app as always. The default is \"home\".",
    input: z.object({ action: z.literal("profile.startScreen"), startScreen: startScreenSchema }),
    result: z.object({ startScreen: startScreenSchema }),
  },
  {
    action: "profile.defaultSpace",
    summary: "The space your new pages start in",
    description: "For the caller, in one workspace, on all devices: the space that is preselected for a new page where nothing names another one. Any space the caller may write in; null goes back to the automatic choice (the open page's space, else the first one open to the team). Delivered with the bootstrap as `defaultSpace`. `page.create` still needs its `spaceId`.",
    input: z.object({ action: z.literal("profile.defaultSpace"), workspaceId: z.uuid(), spaceId: z.uuid().nullable() }),
    result: z.object({ defaultSpace: z.uuid().nullable() }),
  },
  {
    action: "profile.updateNotes",
    summary: "What's new after updates: the level, or mark the running version as seen",
    description:
      "For the caller, on all devices. level: show the release notes of every version since the last one seen (all, the default), only when one of them has breaking changes and then only those (breaking), or never. seen: true marks the running version as seen (the dialog was closed); it only ever moves forward. The bootstrap's updateNotes carries the level and, once after an update, the versions to show.",
    input: z.object({
      action: z.literal("profile.updateNotes"),
      level: updateNotesLevelSchema.optional(),
      seen: z.literal(true).optional(),
    }),
    result: z.object({ level: updateNotesLevelSchema, seenVersion: z.string().nullable() }),
  },
  {
    action: "profile.settingsLevel",
    summary: "The caller's settings level: beginner, normal or expert",
    description:
      "For the caller, on all devices: which settings Settings shows – those of the level and below (beginner ⊂ normal ⊂ expert); the settings search finds all of them. Without a level of their own a person follows the instance's default (normal unless the administration chose another). The bootstrap's settingsLevel carries the level and whether it is the caller's own.",
    input: z.object({ action: z.literal("profile.settingsLevel"), level: settingsLevelSchema }),
    result: z.object({ settingsLevel: z.object({ level: settingsLevelSchema, own: z.boolean() }) }),
  },
  {
    action: "profile.modules",
    summary: "Features the caller switches off for a calmer interface",
    description: `For the caller, on all devices: \`hidden\` lists the features (${FEATURE_MODULES.join(", ")}) whose entry points the interface leaves out – the kinds of page in "New page", entries of the "/" menu and the formatting toolbar, quick search commands, sidebar places, home widgets and view types. Only the interface: pages, records and views of a hidden kind stay visible and usable, and nothing about permissions or this API changes – except \`comments\`, which also takes existing comments out of the interface and stops notifications about comments to the caller. null goes back to the instance's default (what new accounts start with, set by the administration). The bootstrap's \`modules\` carries the hidden features that apply, whether they are the caller's own choice and the instance's default, and \`off\` (only when there are any): features the administration switched off for the whole instance – hidden whatever the choice and refused by the server (403) in commands, routes and MCP tools. Instead of the whole \`hidden\` list, \`hide\` and \`show\` change only the features they name, merged into the list as stored now (without an own choice: the instance's default) – a change made meanwhile on another device is kept.`,
    input: z.object({
      action: z.literal("profile.modules"),
      hidden: hiddenModulesSchema.nullable().optional(),
      hide: z.array(z.enum(FEATURE_MODULES)).optional(),
      show: z.array(z.enum(FEATURE_MODULES)).optional(),
    }),
    result: z.object({ modules: z.object({ hidden: z.array(z.enum(FEATURE_MODULES)), own: z.boolean(), standard: z.array(z.enum(FEATURE_MODULES)), off: z.array(z.enum(FEATURE_MODULES)).optional() }) }),
  },
  {
    action: "features.counts",
    summary: "How much exists of each switchable feature",
    description:
      "For the warning before switching a feature off (\"You have 3 decks – hide anyway?\"): per feature the number of pages, views, comments, links or entries of it. `scope` me counts what the caller made (any workspace), workspace what exists in `workspaceId` (owners only), instance everything (administrators only, not with API tokens). Features without a count are left out.",
    input: z.object({ action: z.literal("features.counts"), scope: z.enum(["me", "workspace", "instance"]), workspaceId: z.uuid().optional() }),
    result: z.object({ counts: z.record(z.enum(FEATURE_MODULES), z.number().int()) }),
  },
  {
    action: "workspace.modules",
    summary: "Features switched off for a workspace (owners)",
    description: `The features (${FEATURE_MODULES.join(", ")}) nobody can create anything of inside the workspace: hidden for every member and refused by the server (403 “… in diesem Arbeitsbereich ausgeschaltet”) when creating pages, views, properties, comments, calendar links, meeting notes, public links, plugins or using the AI there – also through the API and MCP. What exists stays readable and editable. Features needing a switched-off one go with it (calendar sync needs “views”). Workspace owners only; in the activity log. The bootstrap's \`modules.workspaceOff\` (only when there are any) carries the list and \`workspaceOffBy\` who changed it last. Instead of the whole \`off\` list, \`turnOff\` and \`turnOn\` change only the features they name, merged into the list as stored now – a change another owner made meanwhile is kept. Chat is off in a workspace until its owners switch it on: only \`turnOn: ["chat"]\` does (a whole \`off\` list without it keeps its state).`,
    input: z.object({
      action: z.literal("workspace.modules"),
      workspaceId: z.uuid(),
      off: hiddenModulesSchema.optional(),
      turnOff: z.array(z.enum(FEATURE_MODULES)).optional(),
      turnOn: z.array(z.enum(FEATURE_MODULES)).optional(),
    }),
    result: z.object({ workspaceOff: z.array(z.enum(FEATURE_MODULES)), workspaceOffBy: z.string().nullable() }),
  },
  {
    action: "workspace.discoveryPanels",
    summary: "The workspace's default for the panels below pages and records (owners)",
    description:
      "Needs the owner role. Which panels below pages and records – `related` (Related pages), `backlinks` (Linked from, with the backlinks of records) and `mentions` (Unlinked mentions) – show for every member who has not chosen for themselves (profile.discoveryPanels). All on by default. In the activity log; members get it with the bootstrap (`discoveryPanels.workspace`).",
    input: z.object({ action: z.literal("workspace.discoveryPanels"), workspaceId: z.uuid(), discoveryPanels: discoveryPanelsSchema }),
    result: z.object({ discoveryPanels: discoveryPanelsSchema }),
  },
  {
    action: "profile.htmlScripts",
    summary: "Always run (or stop remembering) the scripts of an uploaded HTML file",
    description:
      "For the caller, on all devices: allow true remembers the file (its id and a hash of its current content, computed by the server) so the HTML viewer starts with its scripts running – isolated as with \"Run scripts\", without network or access to Flowplan; allow false forgets it. Allowing needs a file the caller may read, an HTML file within the preview limit, and scripts allowed on the instance (409 otherwise). If the file's content changes, the viewer asks again. Never applies to shared links or published pages. At most 500 files; the oldest is dropped.",
    input: z.object({ action: z.literal("profile.htmlScripts"), fileId: z.uuid(), allow: z.boolean() }),
    result: z.object({ fileId: z.uuid(), allow: z.boolean() }),
  },
  {
    action: "profile.htmlScriptsClear",
    summary: "Forget every HTML file whose scripts always run",
    description: "For the caller: every file remembered with profile.htmlScripts is forgotten; the HTML viewer asks again for each.",
    input: z.object({ action: z.literal("profile.htmlScriptsClear") }),
    result: z.object({ ok: z.literal(true) }),
  },
  {
    action: "releaseNotes.list",
    summary: "The latest release notes up to the running version",
    description: "Curated notes bundled with the server (no request to the internet), newest first, whatever the caller's level. Release builds leave out pre-release notes.",
    input: z.object({ action: z.literal("releaseNotes.list"), limit: z.number().int().min(1).max(20).optional().describe("Default 5") }),
    result: z.object({
      current: z.string().nullable(),
      changelog: z.string(),
      versions: z.array(
        z.object({
          version: str,
          date: z.string().optional(),
          breaking: z.array(releaseNoteItemSchema).optional(),
          security: z.array(releaseNoteItemSchema).optional(),
          features: z.array(releaseNoteItemSchema).optional(),
          improvements: z.array(releaseNoteItemSchema).optional(),
          fixes: z.array(releaseNoteItemSchema).optional(),
        }),
      ),
    }),
  },
  {
    action: "space.create",
    summary: "Create a space in a workspace",
    input: z.object({
      action: z.literal("space.create"),
      workspaceId: uuid,
      name: str,
      private: z.boolean().optional().describe("Only visible to its owner; for a sub-space: access of its own (only its owner and who is given rights with grant.set) instead of the parent's"),
      icon: z.string().max(150_000).optional().describe("Emoji, icon name, `icon:<name>:<colour>` or a square image as data URL (`data:image/png|jpeg|webp;base64,…`, at most 150,000 characters); default `folder`"),
      iconColor: z.string().max(40).optional(),
      parentId: uuid.optional().describe("Create a sub-space (#818) in this space: needs editor rights there, at most 3 levels below a top-level space, not in an end-to-end encrypted space. It inherits the parent's access unless `private`."),
    }),
    result: idResult,
  },
  {
    action: "space.overview",
    summary: "Change the overview page of a sub-space",
    description:
      "Needs editor rights in the space. Fields left out keep their value. `overview`: how opening the sub-space shows it – `wiki` (the default: description, pinned pages, its sub-spaces with a few pages each, recently changed, further pages), `cards`, `list` or `page` (the page `overviewPage` is the overview). `pinned` replaces the pinned pages (pages of this space only; others are left out). `cards`: what the cards of the `cards` overview show – the page's tags, a date (`updated`, `created` or none) and up to two page properties of the workspace or this space (computed ones are left out); their values come from GET /api/space-cards. The bootstrap's spaces carry `description`, `overview`, `overview_page`, `pinned` (JSON list of page IDs) and `card_fields` (JSON of `cards`, null for the default: tags and the date changed).",
    input: z.object({
      action: z.literal("space.overview"),
      spaceId: uuid,
      description: z.string().max(2000).optional(),
      overview: z.enum(["wiki", "cards", "list", "page"]).optional(),
      overviewPage: uuid.nullable().optional(),
      pinned: z.array(uuid).max(24).optional(),
      cards: z.object({ tags: z.boolean(), date: z.enum(["", "updated", "created"]), properties: z.array(uuid).max(2) }).optional(),
    }),
    result: z.object({
      ok: z.literal(true),
      description: z.string(),
      overview: z.enum(["wiki", "cards", "list", "page"]),
      overviewPage: uuid.nullable(),
      pinned: z.array(uuid),
      cards: z.object({ tags: z.boolean(), date: z.enum(["", "updated", "created"]), properties: z.array(uuid) }),
    }),
  },
  {
    action: "space.move",
    summary: "Move a space into another space or to the top level",
    description:
      "Space owners (also of a space it sits in) and workspace owners, who can see the space and have editor rights in the new parent. Moves a sub-space or a top-level space; `parentId: null` makes it a top-level space. Never into itself or below itself, and at most 3 levels below a top-level space (409). With inherited access (`visibility: team`) it then follows the new parent's access, and grants of its own rest until it is a top-level space again; with own access nothing changes about who sees it. space.moveCheck says beforehand who gets or loses access.",
    input: z.object({
      action: z.literal("space.move"),
      spaceId: uuid,
      parentId: uuid.nullable(),
    }),
    result: okResult,
  },
  {
    action: "space.moveCheck",
    summary: "Where a space may go and what that changes about access",
    description:
      "Same rights as space.move. `spaces`: the possible parents with the `path` of the spaces above that the caller sees; `top`: whether it may lie at the top level. With `parentId` also `move`: `access` (`own` list, as the `parent`, or the whole `team`), `change` (who `gains` or `loses` access, now also `writes`, or only `reads`; a total and at most 5 names each; null when the caller may not see who has access to one of the two spaces), `ai` (whether a space above being closed to AI `opens` or `closes` it to AI there; null without a change or without AI in the workspace), `git` (a Git export of a space above that takes it along from then on, `name` null when the caller does not see that space), `emergency` (the caller's own private space becomes readable to their trusted contacts once these are granted access), `account` (the new place is in a private space, which is deleted with everything in it when its owner's account is) and `back` (whether the caller could move it back). `private`: the visibility to count with, when it is about to change too. Changes nothing.",
    input: z.object({
      action: z.literal("space.moveCheck"),
      spaceId: uuid,
      parentId: uuid.nullable().optional(),
      private: z.boolean().optional(),
    }),
    result: z.object({
      top: z.boolean(),
      spaces: z.array(z.object({ id: uuid, name: z.string(), path: z.array(z.string()) })),
      move: z
        .object({
          access: z.enum(["own", "parent", "team"]),
          change: z.object({ gains: movePeople, loses: movePeople, writes: movePeople, reads: movePeople }).nullable(),
          ai: z.enum(["opens", "closes"]).nullable(),
          git: z.object({ name: z.string().nullable() }).nullable(),
          emergency: z.boolean(),
          account: z.boolean(),
          back: z.boolean(),
        })
        .nullable(),
    }),
  },
  {
    action: "space.update",
    summary: "Change a space's name, visibility, look, library view or how its pages open",
    description: "Space owners and workspace owners. Fields left out keep their value, except `name` and `private`, which are always set. `library`: show the space as a library – books (top-level pages), chapters and pages – whose name in the sidebar opens the library, its page tree folded. A sub-space can be one too, whatever its parent is.",
    input: z.object({
      action: z.literal("space.update"),
      spaceId: uuid,
      name: str,
      private: z.boolean().optional().describe("Only visible to people with access"),
      icon: z.string().max(150_000).optional(),
      iconColor: z.string().max(40).optional(),
      library: z.boolean().optional().describe("Show as library"),
      pageMode: spacePageModeSchema.optional().describe("How documents and records in the space open in the web app: \"personal\" (as each person's `profile.pageMode` says), \"read\" or \"edit\" for everyone; delivered as the space's `page_mode` (null: personal)"),
      version: z.number().int().optional().describe("The space's version you saw; 409 when it changed meanwhile"),
    }),
    result: okResult,
  },
  {
    action: "space.reorder",
    summary: "Change the order of the spaces in a workspace",
    description:
      "Needs the owner role in the workspace. `order` lists the spaces the caller sees in the sidebar in their new order; only those move, between their new neighbours, so spaces the caller cannot see keep their place. Visible spaces left out keep theirs too; an unknown or hidden space answers 404. Sending the same order again changes nothing. The answer lists the visible spaces in their new order.",
    input: z.object({
      action: z.literal("space.reorder"),
      workspaceId: uuid,
      order: z.array(uuid).min(1).max(1000).describe("Space IDs in the new order"),
    }),
    result: z.object({ ok: z.literal(true), order: z.array(uuid) }),
  },
  {
    action: "space.reorderChildren",
    summary: "Change the order of the sub-spaces in a space",
    description:
      "Needs edit rights on the parent space (as for its pages). `order` lists the sub-spaces directly in `parentId` that the caller sees, in their new order; only those move, among their siblings. Sub-spaces left out keep their place. An unknown or hidden parent, and any ID that is not a visible sub-space of it, answer 404. Never moves a sub-space into another space (see `space.move`). The answer lists the visible sub-spaces in their new order.",
    input: z.object({
      action: z.literal("space.reorderChildren"),
      parentId: uuid.describe("The space whose sub-spaces are reordered"),
      order: z.array(uuid).min(1).max(1000).describe("Sub-space IDs in the new order"),
    }),
    result: z.object({ ok: z.literal(true), order: z.array(uuid) }),
  },
  {
    action: "page.create",
    summary: "Create a page",
    description: "Needs editor rights on the space. Databases start with the `tasks` setup unless `databaseKind` says otherwise (`flashcards`: front, back and tags with the card mapping and the views Study and All cards).",
    input: z.object({
      action: z.literal("page.create"),
      workspaceId: uuid,
      spaceId: uuid,
      title: str.optional().describe("Required unless `templateId` or `starterTemplate` is given: from a template the given title wins, without one the page takes the template's name"),
      kind: z.enum(["document", "database", "whiteboard", "journal", "dashboard", "notebook", "workflow", "folder"]).optional().describe("Default: document"),
      parentId: uuid.optional().describe("Parent page in the same space"),
      parentRowId: uuid.optional().describe("A record of the parent database (`parentId`): the page goes below that record and inherits its access. Needs edit rights on the record"),
      databaseKind: z.enum(["tasks", "documents", "contacts", "empty", "flashcards"]).optional(),
      templateId: z.string().max(100).optional().describe("A saved page template of the workspace. A document template's placeholders (`{{Title}}`, `{{Today}}`, `{{Now}}`, `{{Creator}}`, `{{Me}}`, `{{Space}}` and `{{Property name}}`) in its title, text and text properties are filled once, from the new page"),
      timeZone: z.string().max(100).optional().describe("IANA time zone: a workflow's schedule, and the day of a template's `{{Today}}` and `{{Now}}` (default UTC)"),
      meta: metaPlanInput.optional().describe("With a template of another space: what to do with its space's tags and properties (see template.dependencies); default `auto`"),
      properties: z
        .record(z.string().max(200), z.unknown())
        .optional()
        .describe(
          "Property values of the new page by property ID or name (the `key`s of template.properties), as in page.properties `values`; `null` removes the template's value. Set after the template's values and before its placeholders are filled, so `{{Property name}}` gets these values. Checked like page.properties, with the same rights; a refused value creates nothing. Not for pages of end-to-end encrypted spaces (409). Without it the page keeps the template's values",
        ),
      starterTemplate: z.string().max(100).optional().describe("A built-in starter template key"),
      pageId: uuid.optional().describe("The new page's id, chosen by the client (pages made offline): a UUID nobody uses yet. Sent again by the same person for the same space, the existing page answers and nothing is created twice"),
      rowIds: z.array(uuid).max(1000).optional().describe("With `starterTemplate` of a database: the ids of its example records, one per record"),
      sheetId: z.string().regex(/^[\w-]{1,40}$/).optional().describe("Notebooks: the id of the first sheet"),
    }),
    result: idResult,
  },
  {
    action: "block.ids",
    summary: "Give the blocks of a document their ids",
    description:
      "For a link to a block (#88) of an older document whose block has no id yet: every linkable block of the page (or with `rowId` the record) gets one; the answer names the id of the `index`-th block (from GET /api/blocks), or of the block with that `text`. A block that has an id already: its id, for read access. Naming blocks without one changes the stored document (without counting as an edit), so it needs edit access; readers and guests get 403. Refused for end-to-end encrypted pages.",
    input: z.object({
      action: z.literal("block.ids"),
      pageId: uuid,
      rowId: uuid.optional(),
      index: z.number().int().min(0).max(100000),
      text: z.string().max(500).optional().describe("The start of the block's text, to find it when the document changed"),
    }),
    result: z.object({ blockId: z.string() }),
  },
  {
    action: "page.update",
    summary: "Change title, icon, cover or settings of a page",
    description: "On a read-only page (`locked`) everything but `locked` itself is refused with 409, unless the same patch sets `locked` to false.",
    input: z.object({
      action: z.literal("page.update"),
      pageId: uuid,
      patch: z.object({
        title: str.optional(),
        icon: pageIconSchema.optional().describe("Emoji, `icon:<name>` or `/api/files/<id>`"),
        cover: coverSchema.optional().describe("`#rrggbb` or `/api/files/<id>`, optionally with its crop, turn and mirroring as the fragment: `#crop=x,y,w,h&rotate=90&flip=h` (shares 0–1 of the turned picture)"),
        cover_position: z.number().min(0).max(100).optional(),
        locked: z.boolean().optional(),
        full_width: z.boolean().optional(),
        full_width_below: z.boolean().optional().describe("Folders only: full width for this folder and every folder below it, also later ones. true switches full_width on as well; full_width false switches this off"),
        caption_numbers: z.boolean().optional().describe("Number the captions of images, tables and code blocks (Figure 1, Table 1, Listing 1)"),
        font: z.enum(["sans", "serif", "mono"]).optional(),
        icon_size: iconSizeSchema.optional(),
      }),
    }),
    result: okResult,
  },
  {
    action: "e2ee.append",
    summary: "Append an encrypted update to a document of an encrypted space",
    description:
      "End-to-end encrypted spaces (docs/e2ee-design.md): the client encrypts a Yjs update with the space key (AES-256-GCM, lib/e2ee.ts) and sends the ciphertext. Needs editor rights and the space's current key; `version` is the space key version used. Plaintext commands (`document.sync`, exports, comments, share links …) are refused for these pages.",
    input: z.object({
      action: z.literal("e2ee.append"),
      pageId: uuid,
      version: z.number().int().positive(),
      data: z.string().describe("Base64 ciphertext: format byte, 12-byte IV, AES-GCM ciphertext and tag"),
      client: z.string().max(100).optional().describe("Editor instance ID; the live channel does not echo the update to it"),
    }),
    result: z.object({ seq: z.number().int() }),
  },
  {
    action: "e2ee.file.meta",
    summary: "Rename a file of a folder in an encrypted space",
    description: "Name, type and size of the file, encrypted anew by the client (lib/e2ee.ts, `encryptFileMeta`); the server cannot read them. Needs edit rights on the folder and the space's current key.",
    input: z.object({ action: z.literal("e2ee.file.meta"), pageId: uuid.describe("The folder"), fileId: uuid, cipher: z.string().max(4000) }),
    result: okResult,
  },
  {
    action: "e2ee.file.move",
    summary: "Move files between folders of one encrypted space",
    description: "All or none. Needs edit rights on both folders. Into or out of an encrypted space files go only through a client that decrypts and encrypts them.",
    input: z.object({ action: z.literal("e2ee.file.move"), fileIds: z.array(uuid).min(1).max(500), pageId: uuid.describe("The target folder") }),
    result: okResult,
  },
  {
    action: "page.owner",
    summary: "Set or remove the owner of a page",
    description: "Needs editor rights. The owner must be a member (not a guest) of the workspace who can read the page; they get the review reminders.",
    input: z.object({ action: z.literal("page.owner"), pageId: uuid, ownerId: z.string().max(60).nullable() }),
    result: okResult,
  },
  {
    action: "page.review",
    summary: "Plan, change or complete the review of a page",
    description:
      "Needs editor rights. `reviewAt` is the next review date, `everyDays` repeats it; an interval without a date starts from today. `done: true` marks the page as reviewed: the date moves to today plus the interval, a one-off date is cleared. Marked by the page's owner, the review also verifies the page (`verified` is the day; readers see \"Verified until\" the next review date); marked by someone else, or with a changed date, the page is no longer verified. `null` removes a value.",
    input: z.object({
      action: z.literal("page.review"),
      pageId: uuid,
      reviewAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      everyDays: z.number().int().min(1).max(3650).nullable().optional(),
      done: z.literal(true).optional(),
    }),
    result: z.object({ ok: z.literal(true), reviewAt: z.string().nullable(), everyDays: z.number().nullable(), verified: z.string().nullable() }),
  },
  {
    action: "page.aliases",
    summary: "Set the aliases of a page",
    description:
      "Needs editor rights. Other names of the page (at most 10, each at most 100 characters; trimmed, duplicates ignoring case removed). @ mentions, the search and unlinked mentions find the page by them like by its title. An empty list removes them. Records keep their aliases in a property of type `aliases`.",
    input: z.object({
      action: z.literal("page.aliases"),
      pageId: uuid,
      aliases: z.array(z.string().max(100)).max(10),
    }),
    result: z.object({ ok: z.literal(true), aliases: z.array(z.string()) }),
  },
  {
    action: "page.properties",
    summary: "Set the tags and property values of a page",
    description:
      "Needs editor rights on the page. `tags` replaces the page's tags, `addTags` and `removeTags` change them; each entry is a tag ID or a name (a new name creates the tag – members with edit rights, not guests). `values` sets property values by property ID or name; `null` removes a value. Values follow the property type: text, url, email and phone as text (at most 2000 characters), number, date (YYYY-MM-DD or with time), select (one option), multiselect (options), checkbox (boolean), person (member ID), relation (IDs of records of its database you may read; links already there may stay). Rollups and created_at/updated_at/created_by/updated_by are read-only. Not for pages of end-to-end encrypted spaces (409). The definitions and tags of a workspace: GET /api/tags.",
    input: z.object({
      action: z.literal("page.properties"),
      pageId: uuid,
      tags: z.array(z.string().max(200)).max(200).optional(),
      addTags: z.array(z.string().max(200)).max(200).optional(),
      removeTags: z.array(z.string().max(200)).max(200).optional(),
      values: z.record(z.string(), z.unknown()).optional(),
    }),
    result: z.object({ ok: z.literal(true), tags: z.array(uuid), values: z.record(z.string(), z.unknown()).describe("With the results of rollups; `related` (when a relation has a value) has the linked records you may read, with icon and title") }).passthrough(),
  },
  {
    action: "pages.tag",
    summary: "Add or remove tags on several pages",
    description: "Needs editor rights on every page. Tags by ID or name, as in page.properties.",
    input: z.object({
      action: z.literal("pages.tag"),
      workspaceId: uuid,
      pageIds: z.array(uuid).min(1).max(500),
      addTags: z.array(z.string().max(200)).max(200).optional(),
      removeTags: z.array(z.string().max(200)).max(200).optional(),
    }),
    result: z.object({ ok: z.literal(true), pages: z.number().int() }),
  },
  {
    action: "tag.save",
    summary: "Create or change a tag",
    description:
      "Without `tagId` a new tag: with `spaceId` one of that space (members who may write there), without it (or `spaceId: null`) one of the whole workspace (workspace owners). With `tagId` rename or recolour it (workspace owners; space owners for their space's tags). A space's tags are used only by pages of that space; names are unique within a space together with the workspace's tags, ignoring case (409) – two spaces may each have a tag of the same name. Colours: gray, blue, green, red, yellow, orange, purple, pink, teal. A colour given is kept from then on; without one a new tag named like a colour (blue, Blau, rouge …) gets that colour, others the next colour in turn, and renaming a tag whose colour was never chosen to a colour name gives it that colour. `icon`: an emoji or `icon:<Name>` of the icon library (shown in the tag's colour); `\"\"` or null removes it, missing keeps it. Also tag.delete {workspaceId, tagId}, tag.merge {workspaceId, tagId, into} (into a workspace tag or one of the same space) and tag.reorder {workspaceId, order}. Renaming, merging and deleting also change the values of database properties with the tags as options (`tagOptions`) where the tag is known. Tags in GET /api/tags carry `spaceId` (null: whole workspace). A name may be a path with `/` (`Health/Skin/Eczema`, #1045): spaces around `/` and empty segments are dropped, a new path creates its missing ancestors (`Health`, `Health/Skin`) where it may, and the tag counts as each of them in filters (any_of, all_of, none_of on a property with `tagOptions`), the search (`#Health`) and GET /api/tags/{id}. Renaming a tag renames the tags below it (`Health` → `Wellbeing` makes `Health/Skin` `Wellbeing/Skin`): those of its scope and, for a workspace tag, of the spaces you manage; a name already taken refuses the whole rename (409).",
    input: z.object({
      action: z.literal("tag.save"),
      workspaceId: uuid,
      tagId: uuid.optional(),
      spaceId: uuid.nullable().optional().describe("New tags: the space it belongs to; null or missing: the whole workspace"),
      name: z.string().max(60),
      color: z.enum(["gray", "blue", "green", "red", "yellow", "orange", "purple", "pink", "teal"]).optional(),
      icon: z.string().max(64).nullable().optional().describe("An emoji or icon:<Name> (e.g. icon:Star); empty or null removes it"),
    }),
    result: idResult,
  },
  {
    action: "collection.create",
    summary: "Create a collection",
    description:
      "A saved query in the search language (see GET /api/search): pages and database records that match it whenever it is run (GET /api/collections/{id}). Private unless `shared` – then every member of the workspace (not guests) sees it; guests cannot share. The query is stored in its canonical form (returned as `query`). At most 100 collections per person and workspace and 100 shared ones per workspace (409).",
    input: z.object({
      action: z.literal("collection.create"),
      workspaceId: uuid,
      name: z.string().min(1).max(120),
      query: z.string().min(1).max(1000),
      icon: z.string().max(16).optional().describe("An emoji"),
      shared: z.boolean().optional(),
    }),
    result: z.object({ id: uuid, query: z.string() }),
  },
  {
    action: "collection.update",
    summary: "Change a collection",
    description:
      "Its creator, and workspace owners for shared collections. Only the creator shares or unshares it. Also: collection.delete {collectionId} (into the trash for 30 days), collection.restore {collectionId}, collection.duplicate {collectionId, name?} (a private copy, for anyone who sees it) and collection.reorder {workspaceId, order} (the person's own order of the collections they see).",
    input: z.object({
      action: z.literal("collection.update"),
      collectionId: uuid,
      name: z.string().min(1).max(120).optional(),
      query: z.string().min(1).max(1000).optional(),
      icon: z.string().max(16).optional(),
      shared: z.boolean().optional(),
    }),
    result: z.object({ id: uuid, query: z.string() }),
  },
  {
    action: "property.save",
    summary: "Create or change a page property",
    description:
      "Workspace owners; for a space's own properties (`spaceId` on creation) also that space's owner. A property every page of the workspace – or of that space – can have a value for; names are unique within a space together with the workspace's properties. Types: text, number, date, select, multiselect, checkbox, person, url, email, phone, relation, rollup, created_at, updated_at, created_by, updated_by (the last four are read from the page). `options` for select and multiselect. A relation needs `relationPage`, a database of the workspace you may read; its values are record IDs, and the database gets no property in return. A rollup needs `relationField` (a relation property of the page's context), `aggregate` (as in databases, default count) and, except for count, `rollupField` (a property ID of the related database); it is worked out for each reader from the records they may read. Changing the type or removing options converts the values where possible and removes the others. Also property.delete {workspaceId, propertyId} and property.reorder {workspaceId, order}.",
    input: z.object({
      action: z.literal("property.save"),
      workspaceId: uuid,
      propertyId: uuid.optional(),
      name: z.string().max(80),
      type: z.enum(["text", "number", "date", "select", "multiselect", "checkbox", "person", "url", "email", "phone", "relation", "rollup", "created_at", "updated_at", "created_by", "updated_by"]).optional(),
      options: z.array(z.string().max(100)).max(100).optional(),
      relationPage: uuid.optional().describe("relation: the database"),
      showWithSubPages: z.boolean().optional().describe("relation, since 0.18.0: also list the records below the page's sub-pages"),
      relationField: uuid.optional().describe("rollup: the relation property it follows"),
      rollupField: z.string().max(200).optional().describe("rollup: the property of the related database"),
      aggregate: z.enum(rollupAggregates).optional().describe("rollup: the calculation"),
      spaceId: uuid.nullable().optional().describe("New properties: the space it belongs to; null or missing: the whole workspace"),
    }),
    result: idResult,
  },
  {
    action: "property.target",
    summary: "What a relation of a page can point to",
    description:
      "The records of a database you may read, with icon and title, and its properties you see: for choosing the values of a page's relation and the property of a rollup over it. `related` and `relatedSchemas` (by database) name records titled by a linked record: those linked records with their titles, as far as you may read them. Changes nothing.",
    input: z.object({ action: z.literal("property.target"), workspaceId: uuid, databaseId: uuid }),
    result: z.object({
      fields: z.array(z.object({}).passthrough()),
      rows: z.array(z.object({ id: uuid }).passthrough()),
      related: z.record(uuid, z.array(z.object({ id: uuid }).passthrough())),
      relatedSchemas: z.record(uuid, z.array(z.object({}).passthrough())),
    }),
  },
  {
    action: "tag.scope",
    summary: "Change the scope of a tag (whole workspace or one space)",
    description:
      "Workspace owners. `spaceId: null` makes a space's tag one of the whole workspace (same-named tags of other spaces are refused with 409 unless `mergeSameName` folds them into it). A space's id limits it to that space: pages and database records outside it that carry the tag are refused with 409 (`resolve: \"block\"`, the default), get a tag of the same name in their own space (`resolve: \"copy\"`) or lose it (`resolve: \"remove\"`). See where it is used first with meta.usage. property.scope {workspaceId, propertyId, spaceId, resolve?, mergeSameName?} does the same for page properties (merging needs the same type).",
    input: z.object({
      action: z.literal("tag.scope"),
      workspaceId: uuid,
      tagId: uuid,
      spaceId: uuid.nullable(),
      resolve: z.enum(["block", "copy", "remove"]).optional(),
      mergeSameName: z.boolean().optional(),
    }),
    result: idResult.extend({ ok: z.literal(true) }),
  },
  {
    action: "tag.usage",
    summary: "How much tags are used",
    description:
      "Since 0.17.1. Workspace owners for all tags, a space's owner for that space's. Per tag `pages` and `records` that carry it (every one, also in the trash and in spaces the person cannot open), `elsewhere` – places that name it without carrying it: texts, filters and automations of databases, saved searches, dashboards, workflows, templates – and `below`, the used tags under it (`Health/Skin` below `Health`). `unused`: none of these. Without `tagIds` all tags the person manages. Changes nothing.",
    input: z.object({ action: z.literal("tag.usage"), workspaceId: uuid, tagIds: z.array(uuid).max(1000).optional() }),
    result: z.object({ tags: z.array(z.object({ id: uuid, name: z.string(), spaceId: uuid.nullable(), ...tagUses, unused: z.boolean() })) }),
  },
  {
    action: "tag.mergeMany",
    summary: "Merge several tags into one",
    description:
      "Since 0.17.1. As tag.merge for each of `tagIds`, in one step: what carries one of them carries `into`, they are deleted. `into` among them stays. A tag that cannot be merged (gone, not yours to manage, of another space than `into`) stays and has the result `refused` with the reason; when all are refused, the command answers with the first reason. Cannot be undone.",
    input: z.object({ action: z.literal("tag.mergeMany"), workspaceId: uuid, tagIds: z.array(uuid).min(1).max(1000), into: uuid }),
    result: tagResults,
  },
  {
    action: "tag.deleteMany",
    summary: "Delete several tags",
    description:
      "Since 0.17.1. As tag.delete for each of `tagIds`, in one step. A tag that is used (see tag.usage) is deleted only with `used: true`; otherwise it stays with the result `in_use` and its counts. Refusals as in tag.mergeMany. Cannot be undone.",
    input: z.object({ action: z.literal("tag.deleteMany"), workspaceId: uuid, tagIds: z.array(uuid).min(1).max(1000), used: z.boolean().optional() }),
    result: tagResults,
  },
  {
    action: "tag.scopeMany",
    summary: "Change the scope of several tags",
    description: "Since 0.17.1. Workspace owners. As tag.scope for each of `tagIds`; refusals as in tag.mergeMany. A same-named tag folded into another one of the call has the result `merged`.",
    input: z.object({
      action: z.literal("tag.scopeMany"),
      workspaceId: uuid,
      tagIds: z.array(uuid).min(1).max(200),
      spaceId: uuid.nullable(),
      resolve: z.enum(["block", "copy", "remove"]).optional(),
      mergeSameName: z.boolean().optional(),
    }),
    result: tagResults,
  },
  {
    action: "property.scope",
    summary: "Change the scope of a page property (whole workspace or one space)",
    description: "As tag.scope, for page properties.",
    input: z.object({
      action: z.literal("property.scope"),
      workspaceId: uuid,
      propertyId: uuid,
      spaceId: uuid.nullable(),
      resolve: z.enum(["block", "copy", "remove"]).optional(),
      mergeSameName: z.boolean().optional(),
    }),
    result: idResult.extend({ ok: z.literal(true) }),
  },
  {
    action: "group.rename",
    summary: "Rename a workspace group",
    description:
      "Owners of the group's workspace. `name`: 1–200 characters without control characters, unique in the workspace (ignoring case; 409 otherwise). Everything that uses the group refers to its id – space and page shares, record grants, SSO group mappings, AI rules and limits per group, property rules – and keeps working. `limitsFile: true`: the group has limits or AI rules, and a limits file names a workspace group by its name – an exported file needs the new name. SCIM groups (`dir:<name>` or a SCIM group's id) are refused with 409: they belong to their SCIM client; LDAP and SSO groups to the directory. Audited with the old and new name.",
    input: z.object({ action: z.literal("group.rename"), groupId: z.string().describe("The workspace group's id"), name: z.string().min(1).max(200) }),
    result: z.object({ ok: z.literal(true), limitsFile: z.boolean() }),
  },
  {
    action: "group.usage",
    summary: "Where a workspace group is used",
    description:
      "Owners of the group's workspace, before group.delete. `spaces` and `pages`: the space access and page/database shares of the group with their role (`name`/`title` null for private content the caller cannot see); `records`: record grants; `fields`: databases whose property rules name the group; `sso`: SSO group mappings to the group (`scim`: the SSO group is a SCIM group); `aiQuota`, `aiModel`, `limits`: the instance's AI quota and model rule and the limits for the group. Changes nothing.",
    input: z.object({ action: z.literal("group.usage"), groupId: z.string().describe("The workspace group's id") }),
    result: z.object({
      group: z.object({ id: uuid, name: z.string(), members: z.number().int() }),
      spaces: z.array(z.object({ id: uuid, name: z.string().nullable(), role: z.enum(["viewer", "editor"]) })),
      pages: z.array(z.object({ id: uuid, title: z.string().nullable(), kind: z.string(), role: z.enum(["viewer", "editor"]) })),
      records: z.number().int(),
      fields: z.number().int(),
      sso: z.array(z.object({ id: uuid, ssoGroup: z.string(), role: z.enum(["owner", "editor", "viewer"]).nullable(), scim: z.boolean() })),
      aiQuota: z.boolean(),
      aiModel: z.boolean(),
      limits: z.boolean(),
    }),
  },
  {
    action: "group.delete",
    summary: "Delete a workspace group and what it granted",
    description:
      "Owners of the group's workspace. Removes the group, its memberships, its space access, page/database shares and record grants, the SSO group mappings to it, and the instance's AI rules and limits for it – in one transaction. People keep the access they have otherwise. Property rules of databases that name the group stay; nobody matches them any more (only the database's owners pass). `confirmName`: the name the caller saw – 409 when the group was renamed meanwhile. SCIM groups are refused with 409 (their SCIM client would create them again), LDAP and SSO groups too. Audited with the name and the counts of `removed`.",
    input: z.object({ action: z.literal("group.delete"), groupId: z.string().describe("The workspace group's id"), confirmName: z.string().max(500).optional() }),
    result: z.object({
      ok: z.literal(true),
      removed: z.object({ members: z.number().int(), spaces: z.number().int(), pages: z.number().int(), records: z.number().int(), sso: z.number().int(), aiRules: z.number().int(), limits: z.number().int() }),
    }),
  },
  {
    action: "space.access",
    summary: "Who has access to a space",
    description:
      "Workspace owners (as grant.set). The space's `visibility` and `owner`, the workspace's `groups` with their role in the space (null: no grant), the `people` with a grant of their own and the other `members` who could get one. `canGrant`: whether the caller may give rights with grant.set – only someone who can see the space; removing a grant is open to every owner. Changes nothing.",
    input: z.object({ action: z.literal("space.access"), spaceId: uuid }),
    result: z.object({
      spaceId: uuid,
      visibility: z.enum(["team", "private"]),
      canGrant: z.boolean(),
      owner: z.object({ id: uuid, name: z.string() }).nullable(),
      groups: z.array(z.object({ id: uuid, name: z.string(), members: z.number().int(), role: z.enum(["viewer", "editor"]).nullable() })),
      people: z.array(z.object({ id: uuid, name: z.string(), email: z.string(), role: z.enum(["viewer", "editor"]) })),
      members: z.array(z.object({ id: uuid, name: z.string(), email: z.string() })),
    }),
  },
  {
    action: "meta.usage",
    summary: "Where a tag or property is used outside a space",
    description: "Workspace owners. Before tag.scope/property.scope: per other space the pages and records using it (`usage`), and same-named ones it would meet (`clashes`). Changes nothing.",
    input: z.object({ action: z.literal("meta.usage"), workspaceId: uuid, kind: z.enum(["tag", "property"]), id: uuid, spaceId: uuid.nullable() }),
    result: z.object({
      usage: z.array(z.object({ spaceId: uuid, spaceName: z.string(), pages: z.number().int(), records: z.number().int(), titles: z.array(z.string()) })),
      clashes: z.array(z.object({ id: uuid, spaceId: uuid.nullable(), spaceName: z.string() }).passthrough()),
    }),
  },
  {
    action: "page.moveCheck",
    summary: "What a move would bring that its destination lacks",
    description:
      "Same input as page.move. Lists the tags and properties of the source space (into another workspace: all) that the page, its sub-pages and their databases' records carry and that the destination does not use (`foreign`: kind, id, name, pages, records, `sameName` – the same-named one there – and `candidates` to map to). Changes nothing.",
    input: z.object({
      action: z.literal("page.moveCheck"),
      pageId: uuid,
      targetId: uuid.optional(),
      placement: z.enum(["before", "after", "inside"]).optional(),
      parentId: uuid.optional(),
      spaceId: uuid.optional(),
    }),
    result: z.object({ foreign: z.array(z.object({}).passthrough()), target: z.object({ workspaceId: uuid, spaceId: uuid, spaceName: z.string() }) }),
  },
  {
    action: "page.movePlaces",
    summary: "Where pages can be moved",
    description:
      "For the page `pageId` (or the selection `pageIds`): which destinations of a workspace `page.move` accepts – the workspace of the pages, or another one with `toWorkspaceId`. `spaces` are the spaces whose top level takes them, `refused` the pages you can read that do not (no write access, locked, behind a PIN or password, or in a space the pages may not go to). Changes nothing; page.move checks again.",
    input: z.object({ action: z.literal("page.movePlaces"), pageId: uuid.optional(), pageIds: z.array(uuid).min(1).optional(), toWorkspaceId: uuid.optional() }),
    result: z.object({ spaces: z.array(uuid), refused: z.array(uuid) }),
  },
  {
    action: "template.copy",
    summary: "Copy a saved template into another space or the whole workspace",
    description:
      "Needs write access to the target space; for the whole workspace (`spaceId: null`, not private) workspace owners, and only with the workspace's tags and properties (409, or `spaceMeta: \"remove\"` leaves the space's out). Into another space its space's tags and properties are mapped, copied (created there now) or removed per `meta` (see template.dependencies; default `auto`). template.update takes `spaceId`, `spaceMeta` and `meta` the same way to change a template's own scope.",
    input: z.object({
      action: z.literal("template.copy"),
      workspaceId: uuid,
      templateId: uuid,
      spaceId: uuid.nullable(),
      name: z.string().max(500).optional(),
      private: z.boolean().optional(),
      meta: metaPlanInput.optional(),
      spaceMeta: z.literal("remove").optional(),
    }),
    result: idResult.extend({ ok: z.literal(true) }),
  },
  {
    action: "template.dependencies",
    summary: "What a template of another space brings into a space",
    description:
      "The tags and properties of the template's own space (and names the target lacks) when it is used in `spaceId`: each with `sameName` (the same-named one there) and `candidates`. Their ids (`tag:<name>`, `property:<name>`) are the keys of `meta` in page.create, template.apply and template.copy. Empty for templates of the whole workspace or of that space. Changes nothing.",
    input: z.object({ action: z.literal("template.dependencies"), workspaceId: uuid, templateId: uuid, spaceId: uuid }),
    result: z.object({ items: z.array(z.object({}).passthrough()) }),
  },
  {
    action: "template.properties",
    summary: "The page properties a template brings into a space",
    description:
      "The page properties a page created from the template in `spaceId` gets, in the template's order, with the template's values – as the New page dialog offers them. `key` is what page.create's `properties` takes: the property's ID, or for a property the template creates there (`id` null) its name. Read-only properties (created/edited at/by) are left out; empty for end-to-end encrypted spaces. Needs editor rights in the space. Changes nothing.",
    input: z.object({
      action: z.literal("template.properties"),
      workspaceId: uuid,
      templateId: uuid,
      spaceId: uuid,
      meta: metaPlanInput.optional().describe("As in page.create: what to do with the tags and properties of the template's space"),
    }),
    result: z.object({
      properties: z.array(
        z.object({
          key: z.string(),
          id: uuid.nullable(),
          name: z.string(),
          type: z.enum(["text", "number", "date", "select", "multiselect", "checkbox", "person", "url", "email", "phone", "relation"]),
          options: z.array(z.string()),
          value: z.unknown(),
          relationPage: uuid.optional().describe("relation: its database"),
        }),
      ),
    }),
  },
  {
    action: "row.button",
    summary: "Press a button of a record",
    description:
      "Since 0.18.0 (#2087). Runs the active automations and workflows that have this button (a property of the type `button`) as their trigger, for this one record; they act with the rights of the person who set them up. Needs what changing this property of this record needs: editor rights on the record, an unlocked page and a property that is neither hidden nor locked for the caller. `ran`: rules that ran; `workflows`: workflows started; `used: false`: no active rule or workflow uses the button; `used: true` with `ran` and `workflows` at 0: their conditions did not hold. `record` is there when the press changed the record. 400 when the property is no button, 404 when it does not exist or is hidden. Automations take the trigger `{ type: \"button\", field }`, workflows the node `trigger.record.button`.",
    input: z.object({ action: z.literal("row.button"), pageId: uuid, rowId: uuid, fieldId: z.string().describe("ID of the button property") }),
    result: z.object({
      ran: z.number().int(),
      workflows: z.number().int(),
      used: z.boolean(),
      record: z.object({ id: uuid, version: z.number().int(), updated_at: z.string(), cells: z.record(z.string(), z.unknown()) }).optional(),
      rowVersion: z.number().int().optional(),
    }),
  },
  {
    action: "row.repeat",
    summary: "Make a record repeat when it is done",
    description:
      "Needs editor rights on the record. When the record becomes done (the database's done rule), a copy is created with `field` (a date property) moved to the next occurrence and other dates moved by as many days. Monthly and yearly rules keep the day of the month (`day`, default: the current date's day); `weekdays` (1 = Monday) picks days of a weekly rule. `timeZone` (IANA, default UTC) is the zone a timed date's day and local time are counted in. `repeat: null` removes the rule.",
    input: z.object({
      action: z.literal("row.repeat"),
      pageId: uuid,
      rowId: uuid,
      version: z.number().int().positive(),
      repeat: repeatSchema.nullable(),
    }),
    result: okResult,
  },
  {
    action: "database.settings",
    summary: "Change the settings of a database (done rule, due date, workflow, automations, sprints, SLA, compact header, locked comments)",
    description:
      "Needs editor rights. Each key replaces that setting; `null` removes it. `due` is the date a record is due for My tasks, due notifications and the app's widgets: `{ field }` (a date property) or `{ none: true }` (no due date); without it a date property named like a due date is used, else the first. `mentionColor` is the id of a select property: mentions of the database's records show the colour of the record's option. `vocabulary` (since 0.17.0, #1799) makes the database a vocabulary: the titles and aliases of its records are marked wherever they stand in documents, records and whiteboards of the workspace, for everyone who may read the database (GET /api/vocabulary); `style` is `background`, `solid`, `dashed`, `dotted` (default) or `wavy`, `color` one of the option colours, `colorField` the id of a select property whose option colour a term takes instead, `plural: true` (since 0.18.0, #1965) also marks each title and alias with an `s` at the end (\"APIs\" for \"API\"), except names ending in s, ß, x, z or a sign, `spaces` (since 0.17.1, #1879) the ids of the spaces its terms are marked in, their sub-spaces included (without it: the whole workspace; at least one, that the caller can see and that is not encrypted, else 400; spaces chosen before that the caller cannot see are kept and told as `otherSpaces: true`); `null` switches it off. Automations with a `schedule` trigger only take `create` actions (a new record from a record template, with dates relative to the run); they run as the person who last saved them, at most once per scheduled time. `createdBy` and `since` are set by the server. `compactHeader: true` shows the database, opened as a page (also in the split view and when published), with a compact header: the title on one line beside the view tabs, the toolbar in the same row where there is room, cover, icon and page properties hidden (kept); `null` switches it off. Inline databases in documents are not affected. `lockComments: true` – comments can't be changed after sending: the comments of the database's records can no longer be edited or deleted by anyone (`comment.edit` and `comment.delete` answer 403; reactions and resolving stay), owners of the workspace may remove one (`comment.remove`); `null` switches it off. Switching it on locks the existing record comments as well; earlier edits stay as they are. A locked comment stays locked when the setting is switched off again and when its record moves to another database or becomes a page (the comment's `locked`). Text comments on passages of a record's content are not affected. `requesterRetentionDays` (1–3650, #1093): the requester addresses of records solved (the done rule) for that many days are cleared – the requester property, the reply token and the senders of received answers; mails already sent stay sent. `null` keeps them. `sla` (since 0.16.0, #1264): SLA tracking – `enabled`, the working `hours` (`days` 1–7 = Monday–Sunday, `from`/`to` as HH:MM, `to` may be \"24:00\", `timeZone`), `holidays` (YYYY-MM-DD, no working time), the targets in minutes of working time – `response` (first response) and `resolution`, by default and per value of the select property `field` in `rules` (`{ value, response, resolution }`, `null`: no target) –, `status` (a select property; its first change away from the record's first status, or a comment by a member other than the record's creator, is the first response; default the done rule's select), `pause` (its values that stop the clock) and `warn` (`{ unit: \"percent\" | \"minutes\", value }`: at risk this long before a deadline). Switched on, the database gets a property of the type `sla` whose cells hold each record's state (`ok`, `risk`, `missed`, `paused`, `met`; filterable); records created before (`since`, set by the server) have none. Automations take the trigger `{ type: \"sla\", level: \"risk\" | \"missed\", target: \"any\" | \"response\" | \"resolution\" }`. The state of one record: GET /api/pages/{pageId}/rows/{rowId}/sla; records in `GET /api/pages/{pageId}` carry it as `sla`.",
    input: z.object({
      action: z.literal("database.settings"),
      pageId: uuid,
      settings: z.object({
        done: settingsSchema.shape.done.nullable(),
        due: settingsSchema.shape.due.nullable(),
        workflow: settingsSchema.shape.workflow.nullable(),
        automations: settingsSchema.shape.automations.nullable(),
        sprints: settingsSchema.shape.sprints.nullable(),
        pointsField: settingsSchema.shape.pointsField.nullable(),
        mentionColor: settingsSchema.shape.mentionColor.nullable(),
        vocabulary: settingsSchema.shape.vocabulary.nullable(),
        compactHeader: settingsSchema.shape.compactHeader.nullable(),
        lockComments: settingsSchema.shape.lockComments.nullable(),
        requesterRetentionDays: settingsSchema.shape.requesterRetentionDays.nullable(),
        sla: settingsSchema.shape.sla.nullable(),
      }).partial(),
    }),
  },
  {
    action: "page.move",
    summary: "Move a page",
    input: z.object({
      action: z.literal("page.move"),
      pageId: uuid,
      targetId: uuid.optional().describe("The page to place it next to or inside"),
      placement: z.enum(["before", "after", "inside"]).optional().describe("Default: inside"),
      parentId: uuid.optional().describe("New parent when there is no target"),
      parentRowId: uuid.optional().describe("Below this record of the new parent database (with `parentId`, or `targetId` and placement `inside`). Next to a page (`before`/`after`) the page joins that page's record, if any"),
      spaceId: uuid.optional().describe("Move into another space"),
      meta: metaPlanInput
        .optional()
        .describe(
          "Into another space or workspace: what to do with the source space's tags and properties the pages carry (page.moveCheck lists them, by id): map to one of the destination, copy there, or remove. Without it such a move is refused with 409 – nothing is dropped silently.",
        ),
    }),
    result: okResult,
  },
  {
    action: "page.delete",
    summary: "Move a page and its sub-pages to the trash",
    description: "409 when the page is read-only (`locked`): switch that off with page.update first. Read-only sub-pages go along.",
    input: z.object({ action: z.literal("page.delete"), pageId: uuid }),
    result: okResult,
  },
  {
    action: "page.trashCheck",
    summary: "Which public links the trash would end",
    description:
      "Before page.delete, or pages.bulk with `delete`: which of the pages `pageIds` and the pages below them are published or have an open public link (to the page, to one of its records, or to collect files). The trash ends these for good; page.restore does not bring them back. `forms`: the pages with an open public form, which the trash switches off; restored, it stays off until someone switches it on again, at the same address. Changes nothing.",
    input: z.object({ action: z.literal("page.trashCheck"), pageIds: z.array(uuid).min(1).max(1000) }),
    result: z.object({ linked: z.array(uuid), forms: z.array(uuid) }),
  },
  {
    action: "page.archive",
    summary: "Archive a page and its sub-pages",
    description:
      "Needs editor rights on the page and every sub-page (as moving or deleting it). Archived pages leave the page tree, the default search (`archived=1` includes them), the quick search, My tasks, the graph, related pages and the AI's context, but stay readable and linkable. Not the trash: nothing is deleted after a while. The pages archived together share `archivedAt`. 409 when it is archived already or read-only (`locked`).",
    input: z.object({ action: z.literal("page.archive"), pageId: uuid }),
    result: z.object({ ok: z.literal(true), archived: z.array(uuid), archivedAt: z.string() }),
  },
  {
    action: "page.unarchive",
    summary: "Restore an archived page",
    description:
      "Needs editor rights on the page and the sub-pages archived with it, which come back with it (sub-pages archived on their own before stay archived). The page goes back where it was, or to the top of its space when the parent is gone meanwhile (in the trash, archived, or a record no longer there). 409 when it is not archived.",
    input: z.object({ action: z.literal("page.unarchive"), pageId: uuid }),
    result: z.object({ ok: z.literal(true), restored: z.array(uuid) }),
  },
  {
    action: "page.restore",
    summary: "Restore a page from the trash",
    input: z.object({ action: z.literal("page.restore"), pageId: uuid }),
    result: okResult,
  },
  {
    action: "page.purge",
    summary: "Delete a page from the trash permanently",
    description:
      "The page must be in the trash (`page.delete`), and the caller needs edit rights on it – the same right as moving it to the trash. Its sub-pages in the trash that the caller may edit go with it; others stay in the trash on their own. Deleted for good: the page's content, versions, comments, records and database schema, uploads, favorites, publications, share links, notifications and search entries. Cannot be undone. Pages in the trash are also deleted automatically after the instance's trash period (default 30 days, set by admins).",
    input: z.object({ action: z.literal("page.purge"), pageId: uuid }),
    result: z.object({ ok: z.literal(true), pages: z.number().int().describe("Pages deleted, the page itself included") }),
  },
  {
    action: "file.delete",
    summary: "Move files to the trash",
    description:
      "Files of pages the caller may edit (full members only, not guests – except in folders, where the edit right is enough; not on a locked page). All or none. A file in the trash is no longer served (`/api/files/<id>` answers 404), listed, searched, copied or exported; documents that still show it get a missing-image placeholder. Restore it with `file.restore`; it is deleted for good with `file.purge`, `trash.empty` or after the trash period. Removing an image from a document never deletes the file.",
    input: z.object({
      action: z.literal("file.delete"),
      fileIds: z.array(uuid).min(1).max(500),
      unusedOnly: z.boolean().optional().describe("Only while no current content of the workspace refers to the files (as `usage=unused` of `GET /api/media`); otherwise 409 and nothing is moved. Files of end-to-end encrypted spaces always count as used."),
    }),
    result: z.object({ ok: z.literal(true), files: z.number().int() }),
  },
  {
    action: "files.deleteUnused",
    summary: "Move all unused files to the trash",
    description:
      "Every file of the media library (`GET /api/media`, same `kind` and `query` filter) that no current content of the workspace refers to – documents, records, whiteboards, comments, page icons and covers – and that the caller may delete. Version history does not count: restoring a version whose file was deleted for good shows the image as missing.",
    input: z.object({
      action: z.literal("files.deleteUnused"),
      workspaceId: uuid,
      kind: z.enum(["all", "image", "video", "audio", "pdf", "model", "other"]).optional(),
      query: z.string().max(200).optional(),
    }),
    result: z.object({ ok: z.literal(true), files: z.number().int().describe("Files moved to the trash") }),
  },
  {
    action: "file.restore",
    summary: "Restore a file from the trash",
    input: z.object({ action: z.literal("file.restore"), fileId: uuid }),
    result: okResult,
  },
  {
    action: "file.purge",
    summary: "Delete a file from the trash permanently",
    description:
      "The file must be in the trash (`file.delete`); the same right as moving it there. Deleted for good: the upload on disk and in object storage, its extracted text, handwriting, placeholder and search entries. Cannot be undone.",
    input: z.object({ action: z.literal("file.purge"), fileId: uuid }),
    result: okResult,
  },
  {
    action: "file.rename",
    summary: "Rename an uploaded file",
    description:
      "Changes the file's stored name – the name of downloads (`Content-Disposition`), the media library, search, file cards and exports. The extension stays: `name` is the new name without it, or with the same extension (`Booking confirmation` and `Booking confirmation.pdf` both give `Booking confirmation.pdf`; another extension is kept as part of the name). Content, id, address (`/api/files/<id>`), rights and links stay. Not empty, no slashes or control characters, not starting with a dot, at most 200 characters with the extension; names need not be unique, except in a folder (409 when another file of the folder has the name). Blocks that show the file under its name (a file card's title, an image's alternative text, a link whose text is the name) show the current name wherever they are shown, without a change to the documents (the earlier names are kept, see `GET /api/file-names`); a label of their own stays. Open views are told. The same rights as `file.delete`. 409 for files of end-to-end encrypted spaces (their name is encrypted) and of chat messages.",
    input: z.object({
      action: z.literal("file.rename"),
      fileId: uuid,
      name: z.string().min(1).max(1000).describe("The new name, without the extension or with the file's own"),
    }),
    result: z.object({ ok: z.literal(true), id: uuid, name: z.string().describe("The stored name, with the extension"), url: z.string() }),
  },
  {
    action: "file.move",
    summary: "Move files of folders into another folder",
    description:
      "Files of folders (pages of the kind `folder`) of one workspace into the folder `targetId`, in any space; all or none. Needs edit rights on both folders; neither may be locked or in an end-to-end encrypted space, and a file never leaves a password-protected folder (409). The address (`/api/files/<id>`), and with it every link, stays; from now on the target folder decides who may open the file. Pages that show the file because it was put there (`media.use`, `media.toPage`, the editor) go on showing it to their readers. A name the target already has gets a number (`Scan (2).pdf`). Files of other pages cannot be moved (409): copy them with `file.copy`. See `file.moveCheck` for what a move changes.",
    input: z.object({ action: z.literal("file.move"), fileIds: z.array(uuid).min(1).max(500), targetId: uuid.describe("The folder") }),
    result: z.object({ ok: z.literal(true), targetId: uuid, files: z.array(z.object({ id: uuid, name: z.string(), url: z.string() })).describe("The files that moved, with their names there") }),
  },
  {
    action: "file.moveCheck",
    summary: "What moving files into a folder changes",
    description: "Changes nothing; refuses what `file.move` would refuse. For the question before the move.",
    input: z.object({ action: z.literal("file.moveCheck"), fileIds: z.array(uuid).min(1).max(500), targetId: uuid }),
    result: z.object({
      targetId: uuid,
      files: z.number().int().describe("Files that would move (those already there not counted)"),
      renamed: z.array(z.object({ id: uuid, from: z.string(), to: z.string() })),
      keeps: z.array(z.object({ id: uuid, title: z.string() })).describe("Pages that show one of the files and go on showing it"),
      keepsHidden: z.number().int().describe("The same, pages the caller may not read"),
      loses: z.array(z.object({ id: uuid, title: z.string() })).describe("Pages on which a file is missing afterwards for readers without access to the target folder"),
      losesHidden: z.number().int(),
      public: z.boolean().describe("The target folder is published or has a share link"),
      gain: z.number().int().nullable().describe("People who may open the files only afterwards; null in workspaces with more than 300 members"),
      lose: z.number().int().nullable().describe("People who may not open them any more"),
    }),
  },
  {
    action: "folder.sameNames",
    summary: "Which names a folder already has",
    description: "Changes nothing. Before an upload: which of `names` belong to a file of the folder (upper and lower case alike), and whether it can take a new version (POST /api/upload with `purpose=version`). `annotated`: it has handwriting or highlights, which stay with the version it has now. Needs edit rights on the folder.",
    input: z.object({ action: z.literal("folder.sameNames"), pageId: uuid.describe("The folder"), names: z.array(z.string().min(1).max(1000)).min(1).max(500) }),
    result: z.object({
      files: z.array(z.object({ name: z.string().describe("As asked"), file: z.object({ id: uuid, name: z.string(), mime: z.string(), version: z.number().int(), annotated: z.boolean(), replaceable: z.boolean() }) })),
      limits: z.object({ max: z.number().int(), days: z.number().int() }).describe("Earlier versions kept per file, and for how many days (0: no limit)"),
    }),
  },
  {
    action: "folder.checkTree",
    summary: "What an upload of a whole folder meets",
    description:
      "Changes nothing; refuses what `folder.createTree` would refuse. Before a folder with its subfolders is uploaded: which of the folders `paths` exist (`blocked`: visible to you, but not yours to change), and for `files` the file of the same name each one meets, with the SHA-256 of its content and of what was sent (a photo loses its location) – a file with the same hash is there already and need not be sent again. `copies`: the hashes of files kept beside it (`Scan (2).pdf`). Upload each file with POST /api/upload and the folder as `pageId`.",
    input: z.object({
      action: z.literal("folder.checkTree"),
      spaceId: uuid,
      parentId: uuid.nullish().describe("The page the folder goes below, usually a folder; without it the space itself"),
      paths: z.array(z.string().min(1)).max(500).optional().describe("Folders as `Photos/2026`, `/` between the names"),
      files: z.array(z.object({ path: z.string().describe("The file's folder; empty: the folder `parentId` itself"), name: z.string().min(1).max(1000) })).max(1000).optional(),
    }),
    result: z.object({
      folders: z.array(z.object({ path: z.string(), id: uuid, blocked: z.boolean() })),
      files: z.array(
        z.object({
          path: z.string(),
          name: z.string(),
          file: z.object({ id: uuid, name: z.string(), mime: z.string(), size: z.number().int(), annotated: z.boolean() }),
          hashes: z.array(z.string()),
          copies: z.array(z.string()),
        }),
      ),
      limits: z.object({
        maxFileBytes: z.number().int(),
        freeBytes: z.number().int().nullable().describe("Storage left for you in this workspace; null: no limit"),
        folders: z.number().int().describe("Folders per upload"),
        files: z.number().int().describe("Files per upload"),
        depth: z.number().int().describe("Subfolders inside each other"),
        versions: z.object({ max: z.number().int(), days: z.number().int() }),
      }),
    }),
  },
  {
    action: "folder.createTree",
    summary: "Create a folder with its subfolders",
    description:
      "Up to 500 paths such as `Photos/2026/July`, all or none, with the rights of a new page at that place. A folder that is there already (upper and lower case alike) is used instead of made again, so the call can be repeated. Names are cleaned like page titles; absolute paths, `..`, empty parts and more than 20 folders inside each other are refused (400), a folder you may not change with 409. Not in end-to-end encrypted spaces.",
    input: z.object({ action: z.literal("folder.createTree"), spaceId: uuid, parentId: uuid.nullish().describe("The page the folders go below; without it the space itself"), paths: z.array(z.string().min(1)).min(1).max(500) }),
    result: z.object({ folders: z.array(z.object({ path: z.string().describe("As sent"), id: uuid, created: z.boolean() })) }),
  },
  {
    action: "collect.create",
    summary: "Make a link to collect files in a folder",
    description:
      `Since 0.17.0. People without an account send files into the folder through the returned \`url\`. They see \`title\` (never the folder's name), \`intro\` and what they sent themselves. The rights of a share link: edit the folder and be allowed to share it publicly. The link works with your rights and your storage and stops with them. \`password\`: at least 6 characters. \`expiresAt\` (epoch milliseconds): ${COLLECT_DEFAULT_DAYS} days from now when left out, null for no end. At most ${COLLECT_LIMITS.linksPerFolder} links per folder. Not in end-to-end encrypted spaces (409).`,
    input: z.object({ action: z.literal("collect.create"), pageId: uuid.describe("The folder"), title: z.string().min(1).max(COLLECT_LIMITS.title), intro: z.string().max(COLLECT_LIMITS.intro).optional(), password: z.string().min(6).max(200).nullish(), expiresAt: z.number().int().nullable().optional(), options: collectLinkOptions.partial().optional() }),
    result: collectLink,
  },
  {
    action: "collect.update",
    summary: "Change, pause or resume a link to collect files",
    description: "Since 0.17.0. Each field is optional and replaces what it names; `options` may hold only some of its keys. `enabled: false` pauses the link, `password: null` removes the password.",
    input: z.object({ action: z.literal("collect.update"), pageId: uuid.describe("The folder"), id: uuid.describe("The link"), title: z.string().min(1).max(COLLECT_LIMITS.title).optional(), intro: z.string().max(COLLECT_LIMITS.intro).optional(), enabled: z.boolean().optional(), password: z.string().min(6).max(200).nullish(), expiresAt: z.number().int().nullable().optional(), options: collectLinkOptions.partial().optional() }),
    result: collectLink,
  },
  {
    action: "collect.renew",
    summary: "Give a link to collect files a new address",
    description: "Since 0.17.0. The old address stops working at once; everything else stays.",
    input: z.object({ action: z.literal("collect.renew"), pageId: uuid.describe("The folder"), id: uuid.describe("The link") }),
    result: collectLink,
  },
  {
    action: "collect.delete",
    summary: "Delete a link to collect files",
    description: "Since 0.17.0. What has arrived stays in the folder, with who sent it.",
    input: z.object({ action: z.literal("collect.delete"), pageId: uuid.describe("The folder"), id: uuid.describe("The link") }),
    result: z.object({ ok: z.literal(true) }),
  },
  {
    action: "file.copy",
    summary: "Copy files into a folder",
    description:
      "Copies of files the caller may read – of a folder, a document or any other page of the same workspace – into the folder `targetId` the caller may edit. Each copy is a file of its own with a new address and counts against the storage; annotations on a PDF stay with the original. A taken name gets a number. Not from or into end-to-end encrypted spaces.",
    input: z.object({ action: z.literal("file.copy"), fileIds: z.array(uuid).min(1).max(500), targetId: uuid.describe("The folder") }),
    result: z.object({ ok: z.literal(true), targetId: uuid, files: z.array(z.object({ id: uuid, name: z.string(), url: z.string(), from: uuid.describe("The original") })) }),
  },
  {
    action: "media.use",
    summary: "Use a file of the media library on another page",
    description:
      "For an image or file block, a cover or a mention: the file stays one file (same id, stored once) and is linked to the page. The caller must be able to read the file (`GET /api/files/<id>`) and edit the page (not locked, not end-to-end encrypted, same workspace). Write the returned `url` into the page: whoever may read that page may then read the file while the page shows it – and nobody else.",
    input: z.object({ action: z.literal("media.use"), fileId: uuid, pageId: uuid }),
    result: z.object({ id: uuid, url: z.string(), name: z.string(), mime: z.string(), size: z.number().int() }),
  },
  {
    action: "media.toRecord",
    summary: "Make a record of a database for a file of the media library",
    description:
      "As dropping a file onto a database view (`POST /api/upload` with purpose `record`), but with an existing file: a record titled with the file's name, the file in a Files property (`fileField`, the only one the caller may change, or a new one with `createFileField`). Same rights as `media.use` on the database.",
    input: z.object({
      action: z.literal("media.toRecord"),
      fileId: uuid,
      pageId: uuid.describe("The database"),
      fileField: z.string().max(100).nullish(),
      createFileField: z.boolean().optional(),
    }),
    result: z.object({
      id: uuid,
      url: z.string(),
      name: z.string(),
      mime: z.string(),
      size: z.number().int(),
      record: z.object({ pageId: uuid, rowId: uuid, fileField: z.string() }),
    }),
  },
  {
    action: "media.toPage",
    summary: "Append a file of the media library to a page",
    description:
      "Appends the file's block – an image, a PDF, a card for 3D, HTML, spreadsheet and Office files, a player, else a link – at the end of a document page, or of a record's document with `rowId`. Same rights as `media.use`; open editors receive the change.",
    input: z.object({ action: z.literal("media.toPage"), fileId: uuid, pageId: uuid, rowId: uuid.optional() }),
    result: z.object({ id: uuid, url: z.string(), name: z.string(), mime: z.string(), size: z.number().int(), pageId: uuid, rowId: uuid.optional() }),
  },
  {
    action: "files.merge",
    summary: "Merge duplicate files",
    description:
      "Files with the same content (`GET /api/media/duplicates`, exact groups): every reference to the others – documents, record documents, records, comments, whiteboards, notebooks, icons, covers, page properties, database settings, dashboards, the workspace's own settings – is pointed at `keepId`, then the others move to the file trash (restore them with `file.restore`). The caller must be able to read every file and edit every page involved (the files' own pages and the pages using them; the workspace's settings need its owner), otherwise 403 and nothing changes. 409 when the files are not byte for byte the same. Annotations on a PDF belong to the file: with one annotated file, it is the default `keepId` and choosing another gives 409; with two or more annotated files, 409 (the group is `blocked: \"annotations\"` in `GET /api/media/duplicates`). A file in a folder is never merged away: it is the one that stays, and two of them give 409 (`blocked: \"folders\"`).",
    input: z.object({
      action: z.literal("files.merge"),
      fileIds: z.array(uuid).min(2).max(100).describe("The whole group"),
      keepId: uuid.optional().describe("The file that stays (default: the annotated one, else the first)"),
    }),
    result: z.object({ ok: z.literal(true), kept: uuid, merged: z.number().int(), pages: z.number().int().describe("Pages whose references changed") }),
  },
  {
    action: "template.purge",
    summary: "Delete a template from the template trash permanently",
    description:
      "The template must be in the template trash (`template.delete`). Its creator or a workspace owner may delete it; templates for all workspaces or the public gallery need an administrator. Its stored files go with it. Pages already created from it are kept.",
    input: z.object({
      action: z.literal("template.purge"),
      workspaceId: uuid,
      templateId: uuid,
      version: z.number().int().optional().describe("The template's version, refused when it changed meanwhile"),
    }),
    result: okResult,
  },
  {
    action: "template.draft",
    summary: "Open a draft page to edit a saved template's content",
    description:
      "Who may change the template's name and visibility may edit its content: its creator or a workspace owner, an administrator for templates of all workspaces or the public gallery; not in the template trash. The draft is a page made from the template – in the template's space, or for a template of the whole workspace in `spaceId` (write access needed). Only its creator sees it: it is not listed in the page tree or found by search, for nobody. Calling it again returns the same draft (`resumed: true`). Save it into the template with template.content, throw it away with template.draft.discard; drafts left alone for 7 days are deleted. Pages already created from the template are not changed.",
    input: z.object({
      action: z.literal("template.draft"),
      workspaceId: uuid,
      templateId: uuid,
      spaceId: uuid.optional().describe("Where a template of the whole workspace opens"),
      version: z.number().int().optional().describe("The template's version, refused when it changed meanwhile"),
    }),
    result: idResult.extend({ resumed: z.boolean() }),
  },
  {
    action: "template.draft.discard",
    summary: "Throw away a template draft",
    description: "Deletes the draft (template.draft) with its files and sub-pages for good. Only its creator; the template stays as it was.",
    input: z.object({ action: z.literal("template.draft.discard"), pageId: uuid }),
    result: okResult,
  },
  {
    action: "template.content",
    summary: "Replace a saved template's content with a page's",
    description:
      "Same rights as template.draft, plus write access to `pageId`, a page of the template's kind – its draft or any other page (\"Replace from page\"). Saved as by template.save: the page's content, appearance, tags and property values (for a database its properties, views, the records the person sees and its record templates), with own copies of its files (at most 200, 10 MB each, 100 MB in all) and at most 20 MB. A template of a space takes only pages of that space; one of the whole workspace only the workspace's tags and properties (409 naming the space's, or `spaceMeta: \"remove\"` leaves them out). A draft is deleted afterwards. Pages already created from the template are not changed.",
    input: z.object({
      action: z.literal("template.content"),
      workspaceId: uuid,
      templateId: uuid,
      pageId: uuid,
      version: z.number().int().optional().describe("The template's version, refused when it changed meanwhile"),
      spaceMeta: z.literal("remove").optional(),
    }),
    result: okResult.extend({ version: z.number().int(), draftDeleted: z.boolean() }),
  },
  {
    action: "trash.empty",
    summary: "Empty the trash of a workspace",
    description:
      "Deletes for good everything in the workspace's trash the caller may delete: pages they can edit, spaces they manage, and deleted records they can edit. Pages of others' private spaces and read-only items are never touched. With `scope: \"templates\"` the template trash is emptied instead (templates the caller manages). Needs the editor role. Cannot be undone.",
    input: z.object({
      action: z.literal("trash.empty"),
      workspaceId: uuid,
      scope: z.enum(["workspace", "templates"]).optional().describe("What to empty (default `workspace`)"),
    }),
    result: z.object({
      ok: z.literal(true),
      pages: z.number().int().optional(),
      spaces: z.number().int().optional(),
      records: z.number().int().optional(),
      templates: z.number().int().optional(),
    }),
  },
  {
    action: "page.duplicate",
    summary: "Duplicate a page with its sub-pages",
    description:
      "The copy of a database keeps its properties, views, records, record templates, PDF templates and (since 0.18.0, #1992) its settings, not what shares or connects it: links, publications, permissions, webhooks, Git and issue sync, calendars, inbound e-mail, automations that notify people or create tasks. Copied automations act as the caller. Records and properties the caller cannot see are left out.",
    input: z.object({ action: z.literal("page.duplicate"), pageId: uuid }),
  },
  {
    action: "page.follow",
    summary: "Follow or unfollow a page (notifications about changes)",
    input: z.object({ action: z.literal("page.follow"), pageId: uuid, follow: z.boolean() }),
    result: z.object({ following: z.boolean() }),
  },
  {
    action: "page.collapseProperties",
    summary: "Collapse or open the bar with tags and properties of a page, for yourself on all devices (null: back to the default)",
    input: z.object({ action: z.literal("page.collapseProperties"), pageId: uuid, collapsed: z.boolean().nullable() }),
    result: z.object({ collapsed: z.boolean().nullable() }),
  },
  {
    action: "database.collapseRecordProperties",
    summary: "Fold or open the properties of a database's records, for yourself – one choice for all records of the database, separately for phones and larger screens (null: back to the default)",
    description: "`pageId` is the database. Without a choice records open with their properties shown, on phones folded when a record shows more than four. The page data of the database (GET /api/pages/{id}) carries the choices as `recordPropertiesCollapsed` ({ phone, desktop }).",
    input: z.object({ action: z.literal("database.collapseRecordProperties"), pageId: uuid, device: z.enum(["phone", "desktop"]), collapsed: z.boolean().nullable() }),
    result: z.object({ device: z.enum(["phone", "desktop"]), collapsed: z.boolean().nullable() }),
  },
  {
    action: "database.collapseRelated",
    summary: "Fold or open \"Related pages\" below the properties of a database's records, for yourself – one choice for all records of the database (null: back to the default, folded)",
    description: "`pageId` is the database. The page data of the database (GET /api/pages/{id}) carries the choice as `recordRelatedCollapsed` (null: none).",
    input: z.object({ action: z.literal("database.collapseRelated"), pageId: uuid, collapsed: z.boolean().nullable() }),
    result: z.object({ collapsed: z.boolean().nullable() }),
  },
  {
    action: "database.feedFolds",
    summary: "Fold or open records in a database's feed view, for yourself on all devices – a folded record shows its title and properties, not its content",
    description: "`pageId` is the database, `viewId` the feed view. `folds.all`: every record folded (true; also records added later) or open (false); `folds.rows`: the records that differ from it (at most 500). The view's whole state is replaced; `{ all: false, rows: [] }` opens every record. The page data of the database (GET /api/pages/{id}) carries the states as `feedFolds` ({ viewId: { all, rows } }).",
    input: z.object({ action: z.literal("database.feedFolds"), pageId: uuid, viewId: z.string().min(1).max(100), folds: feedViewFoldsSchema }),
    result: z.object({ viewId: z.string(), folds: feedViewFoldsSchema.nullable() }),
  },
  {
    action: "database.lastView",
    summary: "Remember which view of a database you had open last – only for you, on all devices",
    description: "`pageId` is the database, `viewId` one of its views (404 otherwise). Flowplan opens the database there next time; a view that was deleted since falls back to the first one. The page data of the database (GET /api/pages/{id}) carries it as `lastView` (null: none yet). Anyone who may read the database may set it.",
    input: z.object({ action: z.literal("database.lastView"), pageId: uuid, viewId: z.string().min(1).max(100) }),
    result: z.object({ viewId: z.string() }),
  },
  {
    action: "view.personalFilters",
    summary: "Set your own filters on a database view, on top of its saved filters – only for you, on all devices; the view stays as it is",
    description: "`pageId` is the database, or the document that holds a linked database (with `blockId`, and `rowId` when the document is a record's content); `viewId` the view. `filters`: a group joined with `and` whose rules are conditions or nested groups (as a view's `filterGroup`, at most 20 rules); `null` or no rules removes them. Anyone who may read the view may set them. The page data of the database (GET /api/pages/{id}) and of a linked database carry them as `personalFilters` ({ viewId: group }).",
    input: z.object({
      action: z.literal("view.personalFilters"),
      pageId: uuid,
      rowId: uuid.optional(),
      blockId: uuid.optional(),
      viewId: z.string().min(1).max(100),
      filters: z.object({ kind: z.literal("group"), join: z.literal("and"), rules: z.array(z.record(z.string(), z.unknown())).max(20) }).nullable(),
    }),
    result: z.object({ viewId: z.string(), filters: z.record(z.string(), z.unknown()).nullable() }),
  },
  {
    action: "journal.completedMine",
    summary: "Choose \"Only mine\" or \"All\" for the records completed below the days of a journal, for yourself on all devices",
    description: "`pageId` is the journal. GET /api/journals/{dayId}/completed without `mine` then answers with this choice (\"Only mine\" until one is made).",
    input: z.object({ action: z.literal("journal.completedMine"), pageId: uuid, mine: z.boolean() }),
    result: z.object({ mine: z.boolean() }),
  },
  {
    action: "sidebar.state",
    summary: "Remember what you folded or unfolded in the sidebar of a workspace, for yourself on all devices",
    description:
      "`changes` maps keys to true (set) or false (remove): `p:<pageId>` a page unfolded in the tree (pages start folded), `s:<spaceId>` a space folded, `g:favorites` / `g:collections` that group folded, `go:favorites` / `go:collections` that group unfolded by hand (phones start with both folded), `jo:<journalId>:<YYYY or YYYY-MM>` / `jc:…` a journal folder opened / closed by hand. Unknown keys are ignored; keys of deleted pages and spaces, and of pages without sub-pages, drop out. The answer is the stored list (the bootstrap sends it as `sidebar`).",
    input: z.object({
      action: z.literal("sidebar.state"),
      workspaceId: uuid,
      changes: z.record(z.string().max(80), z.boolean()).describe("At most 2000 changes"),
    }),
    result: z.object({ keys: z.array(z.string()), updatedAt: z.number().int() }),
  },
  {
    action: "task.add",
    summary: "Add a task to your own task page, your task database or today's journal day (\"Add a task\" in My tasks)",
    description:
      "Writes an open task where you chose with `task.target`: by default into your own page \"Aufgaben\"/\"Tasks\" of the workspace, a normal document made on first use in your first private space (a new private space when you have none; not an encrypted one). The page is remembered by id; when it was deleted or you can no longer edit it, the next task makes a new one. The shorthand of quick capture applies to `text`: a repeat (\"every monday\", \"jeden Montag\", \"every 2 weeks\", \"monthly on the last day\", \"täglich nach Erledigung\" – #810) makes it a recurring task due on its first day (into a task database: the record's repeat rule, without \"after completion\"), a date (\"tomorrow\", \"Friday\", \"24.12.\" – relative to `today`, read in `locale`) becomes the due date, `@name` gives the task to that member only when they may open the page (otherwise the name stays in the text and `unassigned` names them). `due` wins over a date in the text. With a task database chosen the task becomes a record of it (`target: \"database\"`, `pageId` the database, `rowId` the record): the text without the shorthand is its title, the date goes into its due date property, `@name` into its person property (only someone who may open the database), #tag and !priority into their properties; without `@name` the person property gets you. A select status gets the database's first \"open\" option unless a default value or the default record template sets one; default values, the default record template and the database's automations apply. When the chosen database can no longer take tasks (`fallback`: `missing` – deleted, `readonly` – you may no longer add records, `untracked` – it has no status or done checkbox any more) the task goes to your own page instead. With a journal chosen (`target: \"journal\"`, `pageId` today's day, `journalId` the journal, `date` the day) the task is written into today's day of that journal – today in `zone` (an IANA time zone; without it `today`) –, the day made as opening the journal makes it (template, tasks handed over; also in journals that create a day only on the first write) when there is none yet, or anew when today's day is in the trash; the task's due date is the date in the text, else that day; `@name` only for someone who may open the day; in a journal and day someone else made, a task without `@name` is given to you. When the chosen journal can no longer take tasks (`fallback`: `missing` – in the trash or deleted, `readonly`, `locked` – behind a PIN not entered in this session, `encrypted` – in an end-to-end encrypted space) the task goes to your own page instead. Needs full membership with edit rights (not guests or readers).",
    input: z.object({
      action: z.literal("task.add"),
      workspaceId: uuid,
      text: z.string().min(1).max(500),
      today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      locale: z.enum(["de", "en", "fr"]).optional(),
      due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      zone: z.string().max(100).optional().describe("Your IANA time zone: which day is today for a journal target"),
    }),
    result: z.object({
      pageId: uuid.describe("Your own task page, the task database, or today's journal day"),
      title: z.string(),
      created: z.boolean().describe("Whether the page was made now"),
      spaceCreated: z.boolean().describe("Whether a private space was made for it"),
      target: z.enum(["page", "database", "journal"]).describe("Where the task went"),
      rowId: uuid.nullable().describe("The new record in the task database; null for the page"),
      journalId: uuid.optional().describe("With `target: \"journal\"`: the journal"),
      date: z.string().optional().describe("With `target: \"journal\"`: the day (YYYY-MM-DD)"),
      task: z.object({ text: z.string(), due: z.string().nullable(), assignee: z.string().nullable() }),
      unassigned: z.string().nullable().describe("The member `@name` named who did not get the task: the name stays in the text"),
      unassignedReason: z.enum(["access", "property"]).nullable().describe("`access`: they cannot open the page or database; `property`: the database has no person property you may fill"),
      fallback: z.enum(["missing", "readonly", "untracked", "locked", "encrypted"]).nullable().describe("Your chosen task database or journal could not take the task, so it went to your own page"),
    }),
  },
  {
    action: "task.update",
    summary: "Change a task in a document: its state, due date, person or repeat",
    description:
      "The task is found by its position `index` among the task items of the page (or of the record's document with `rowId`) and checked by its `text` or `key` (the hash the widgets send): a document changed meanwhile gives 409, never the wrong task. `checked` or `status` sets its state (ticking a task off ticks off its subtasks), `due` its due date, `assignee` the person it is given to, shown next to its date (#998; a @mention in its line is taken out; null removes the person and every mention). `assignees` (#1089, wins over `assignee`) gives it to up to 20 people at once – an empty list to nobody; a @mention in its line of someone who stays stays, the others are taken out. Each person must be a member of the workspace who may read the page (and, in a record's document, the record), else 400; newly given people are notified as when giving a task in the editor. `repeat` makes it a recurring task (#810): a rule as text (`daily/1`, `weekly/1/d=1,3`, `monthly/1/m=31`, `yearly/1`, optionally `/done`) or as `{ freq, interval, weekdays, day, done }` – `weekdays` ISO (1 = Monday) for weekly rules, `day` the day of the month for monthly and yearly ones (31: the last day), `done` counts the next date from the day it is ticked off instead of from its due date; null makes it a one-off. Ticking a recurring task off (to done) puts the next occurrence right after it – the same text and subtasks, open, due on the rule's next day – and the rule moves on to it. `today` (YYYY-MM-DD) is your today for rules with `done`; without it the server's. `newText` (#962) changes the text of the task's line, given as the line reads (mentions as `@Name`): only the part that differs is replaced – mentions, formatting, subtasks and the rest of the document stay; a line longer than 500 characters gives 409. Needs edit rights (not on locked pages or locked journals).",
    input: z.object({
      action: z.literal("task.update"),
      pageId: uuid,
      rowId: uuid.nullable().optional(),
      index: z.number().int().min(0).max(5000),
      text: z.string().max(500).optional(),
      key: z.string().min(1).max(64).optional(),
      checked: z.boolean().optional(),
      status: z.enum(["open", "progress", "done", "cancelled", "deferred"]).optional(),
      due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      assignee: uuid.nullable().optional(),
      assignees: z.array(uuid).max(20).optional(),
      repeat: z
        .union([
          z.string().max(60),
          z.object({
            freq: z.enum(["daily", "weekly", "monthly", "yearly"]),
            interval: z.number().int().min(1).max(99).optional(),
            weekdays: z.array(z.number().int().min(1).max(7)).max(7).optional(),
            day: z.number().int().min(1).max(31).optional(),
            done: z.boolean().optional(),
          }),
        ])
        .nullable()
        .optional(),
      today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      newText: z.string().min(1).max(500).optional(),
    }),
    result: okResult,
  },
  {
    action: "task.delete",
    summary: "Delete a task from its document",
    description:
      "Takes the task item – with its subtasks – out of the page (or of the record's document with `rowId`), found and checked like `task.update` (#882). A task list or block left without content goes with it; an otherwise empty document keeps an empty paragraph. The answer's `removed` (the node and its place) puts it back with `task.restore`. Needs edit rights.",
    input: z.object({
      action: z.literal("task.delete"),
      pageId: uuid,
      rowId: uuid.nullable().optional(),
      index: z.number().int().min(0).max(5000),
      text: z.string().max(500).optional(),
      key: z.string().min(1).max(64).optional(),
    }),
    result: z.object({
      removed: z.object({ path: z.array(z.number().int()), node: z.record(z.string(), z.unknown()), placeholder: z.boolean().optional() }),
    }),
  },
  {
    action: "task.restore",
    summary: "Put a deleted task back",
    description:
      "Undoes `task.delete`: `removed` as that command answered goes back to its place in the page (or the record's document with `rowId`). 409 when the document changed so that it no longer fits there. Needs edit rights.",
    input: z.object({
      action: z.literal("task.restore"),
      pageId: uuid,
      rowId: uuid.nullable().optional(),
      removed: z.object({ path: z.array(z.number().int().min(0)).min(1).max(64), node: z.record(z.string(), z.unknown()), placeholder: z.boolean().optional() }),
    }),
    result: okResult,
  },
  {
    action: "task.move",
    summary: "Move a task to another document or database",
    description:
      "My tasks' “Move to page …” (#969). `source` is a task in a document (`kind: \"task\"`, found and checked like `task.update`) or a record (`kind: \"record\"`); `targetId` a document or a task database (one with a status or done checkbox) of the same workspace. Document → document: the task item with its state, due date, person, repeat rule, notes and subtasks leaves its document and joins the task list at the end of the target. Document → database: a new record – the line without the person's mention as title, the due date in the due date property, the person in the first person property, a closed task done; notes and subtasks become the record's document – and the task leaves its document. Record → document: a task item with the record's title, due date, person and done state at the end of the document, and the record goes to the trash. Needs edit rights on both sides; locked pages, journals behind a PIN not entered and encrypted spaces are refused. A journal as `targetId` (#1037) means its today's day – `today` (YYYY-MM-DD) and `zone` (IANA time zone) say which day that is for you; the day is made the way opening the journal makes it when it does not exist yet. Refused while the journal is switched off for the instance or workspace. The answer's `undo` goes to `task.move.undo` unchanged.",
    input: z.object({
      action: z.literal("task.move"),
      source: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("task"), pageId: uuid, rowId: uuid.nullable().optional(), index: z.number().int().min(0).max(5000), text: z.string().max(500) }),
        z.object({ kind: z.literal("record"), pageId: uuid, rowId: uuid }),
      ]),
      targetId: uuid,
      today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      zone: z.string().max(100).optional(),
    }),
    result: z.object({
      target: z.object({ id: uuid, kind: z.enum(["document", "database"]), title: z.string() }),
      undo: z.object({ from: z.record(z.string(), z.unknown()), to: z.record(z.string(), z.unknown()) }),
    }),
  },
  {
    action: "task.move.undo",
    summary: "Undo moving a task to another document or database",
    description:
      "Undoes `task.move` with its answer's `undo`: the task item (found by its block id) or the record it made leaves the destination, and the original goes back – the task item to its place in its document, the record out of the trash. 409 when a document changed so that it no longer fits. Needs edit rights on both sides.",
    input: z.object({ action: z.literal("task.move.undo"), from: z.record(z.string(), z.unknown()), to: z.record(z.string(), z.unknown()) }),
    result: okResult,
  },
  {
    action: "tasks.batch",
    summary: "Change several tasks at once",
    description:
      "My tasks' selection (#971): up to 200 `items` – tasks in documents (`kind: \"task\"`, found and checked like `task.update`) and records (`kind: \"record\"`) – get the same `op`: `due` sets the due date (an item's own `due` wins – a record's may have a time of day, #1031; null removes it; with the IANA `zone` the other end of a range keeps its time of day across clock changes), `done` ticks them off, `delete` removes the tasks from their documents and moves the records to the trash, `move` moves them like `task.move` to `targetId`, `assign` (#1089) gives them to `people` instead of whoever has them (an empty list: nobody) – tasks in documents through `task.update` `assignees`, records through their assignment property (the first person property, as `assignField` of GET /api/records says; one person only unless it takes several), each person a member who may read the task. Each item goes through the command for one task with its own checks; items you may not change (read-only, locked, behind a PIN, changed meanwhile) are skipped and counted in `skipped`, the first one's reason in `reason`. `undo` goes to `tasks.batch.undo` unchanged and puts the whole batch back.",
    input: z.object({
      action: z.literal("tasks.batch"),
      items: z
        .array(
          z.discriminatedUnion("kind", [
            z.object({ kind: z.literal("task"), pageId: uuid, rowId: uuid.nullable().optional(), index: z.number().int().min(0).max(5000), text: z.string().max(500), due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }),
            z.object({ kind: z.literal("record"), pageId: uuid, rowId: uuid, due: z.string().regex(/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/).nullable().optional() }),
          ]),
        )
        .min(1)
        .max(200),
      op: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("due"), due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), zone: z.string().max(100).optional() }),
        z.object({ kind: z.literal("done"), today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
        z.object({ kind: z.literal("delete") }),
        z.object({ kind: z.literal("move"), targetId: uuid, today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), zone: z.string().max(100).optional() }),
        z.object({ kind: z.literal("assign"), people: z.array(uuid).max(20) }),
      ]),
    }),
    result: z.object({ done: z.number().int(), skipped: z.number().int(), reason: z.string().optional(), undo: z.array(z.record(z.string(), z.unknown())) }),
  },
  {
    action: "tasks.batch.undo",
    summary: "Undo a change of several tasks",
    description: "Runs the `undo` of a `tasks.batch` answer: every task and record back as it was before. Opening a completed one again also takes back what its completion did, as the server noted it (for 7 days): subtasks closed with it, and of a recurring one the next occurrence, the rule and the reminders. One whose next occurrence was changed in the meantime stays completed: 409 when nothing else was undone, otherwise counted in `skipped`, with the first one's reason in `reason`. Needs the same rights.",
    input: z.object({ action: z.literal("tasks.batch.undo"), undo: z.array(z.record(z.string(), z.unknown())).max(400) }),
    result: okResult.extend({ skipped: z.number().int().optional(), reason: z.string().optional() }),
  },
  {
    action: "undo.batch",
    summary: "Undo a change of many records, pages or files",
    description: "Runs up to 500 `steps` in one transaction, each a command that takes back one record, page or file: `row.update` (the old values, on the record's version), `row.trash.restore`, `page.restore`, `page.unarchive`, `page.move` and `file.restore`, with the rights and checks of that command. A step that is refused (changed meanwhile, already restored) is left out: `done` and `skipped` count, `reason` is why the first one was refused. When every step is refused, the first refusal is the answer.",
    input: z.object({ action: z.literal("undo.batch"), steps: z.array(z.object({ action: z.enum(UNDO_ACTIONS) }).catchall(z.unknown())).min(1).max(UNDO_STEPS_MAX) }),
    result: okResult.extend({ done: z.number().int(), skipped: z.number().int(), reason: z.string().optional() }),
  },
  {
    action: "tasks.assignable",
    summary: "Whom tasks can be given to",
    description:
      "My tasks' “Assign …” (#1089): for up to 200 `items` (as `tasks.batch` takes them) the members who may read every one of them – the page and, for a record or a task in a record's document, the record – you first (`self` is your id), then by name (a guest sees only themselves). `unseeing`: the other members, who may not read every item and cannot be given it. `current`: who has the task now when there is one item; `multiple`: whether several people can be chosen (a record's assignment property may take one person only); `max`: how many at most. Refused (400) for a record whose database has no person property you see.",
    input: z.object({
      action: z.literal("tasks.assignable"),
      items: z
        .array(
          z.discriminatedUnion("kind", [
            z.object({ kind: z.literal("task"), pageId: uuid, rowId: uuid.nullable().optional(), index: z.number().int().min(0).max(5000) }),
            z.object({ kind: z.literal("record"), pageId: uuid, rowId: uuid }),
          ]),
        )
        .min(1)
        .max(200),
    }),
    result: z.object({
      self: uuid,
      people: z.array(z.object({ id: uuid, name: z.string(), email: z.string() })),
      unseeing: z.array(z.object({ id: uuid, name: z.string(), email: z.string() })),
      current: z.array(uuid),
      multiple: z.boolean(),
      max: z.number().int(),
    }),
  },
  {
    action: "task.moveTargets",
    summary: "Where a task can be moved",
    description:
      "The destinations of `task.move` in a workspace as a tree – spaces, pages and databases in sidebar order, without encrypted spaces. Entries with `disabled` are shown for orientation only: only documents and task databases you may write to, unlocked, can be chosen. `exclude` (a page id) marks that page as not choosable. First come the journals you may write in (#1037), `kind: \"journal\"` with the value `journal:<id>` – “Today (journal)”: moving there goes to the journal's today's day (pass its id as `targetId`); left out while the journal is switched off. `today`/`zone` say which day is today (for `exclude`).",
    input: z.object({ action: z.literal("task.moveTargets"), workspaceId: uuid, exclude: uuid.optional(), today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), zone: z.string().max(100).optional() }),
    result: z.object({
      targets: z.array(
        z.object({ value: z.string(), label: z.string(), path: z.array(z.string()), level: z.number().int(), kind: z.enum(["space", "page", "database", "record", "journal"]), disabled: z.boolean().optional() }),
      ),
    }),
  },
  {
    action: "pageReminder.set",
    summary: "Remind yourself of a page or record at a date and time",
    description:
      "\"Remind me …\" (#810): at `at` (ISO 8601 with offset, or epoch milliseconds; seconds are dropped, not in the past, at most ten years ahead) you get a notification of the kind `page_reminder` – in the inbox, by push, e-mail and chat apps as your notification settings say – that opens the page (or the record with `rowId`). `timeZone` (IANA) is kept for showing the time again; `note` (at most 300 characters, not on end-to-end encrypted pages) is shown with it. With `id` one of your reminders changes instead. Reminders are private: only you see them, they are not in the activity log. Needs read access; a reminder lapses unseen when you can no longer read the page or the page is in the trash at its time, and goes with the page when it is deleted for good. Reminders of archived pages still arrive. At most 500 open reminders per person.",
    input: z.object({
      action: z.literal("pageReminder.set"),
      id: uuid.optional(),
      pageId: uuid,
      rowId: uuid.nullable().optional(),
      at: z.union([z.string(), z.number().int()]),
      timeZone: z.string().max(100).optional(),
      note: z.string().max(300).optional(),
    }),
    result: z.object({ reminder: z.object({ id: uuid, pageId: uuid, rowId: uuid.nullable(), workspaceId: uuid, at: z.string().describe("The minute it is due (ISO 8601, UTC)"), timeZone: z.string(), note: z.string(), title: z.string().describe("The page's title, or the record's"), icon: z.string() }) }),
  },
  {
    action: "pageReminder.delete",
    summary: "Delete one of your page reminders",
    input: z.object({ action: z.literal("pageReminder.delete"), id: uuid }),
    result: okResult,
  },
  {
    action: "pageReminder.list",
    summary: "Your open page reminders, soonest first",
    description: "All of them, or those of one workspace, page or record (`rowId` null: of the page itself). Pages you can no longer read are left out.",
    input: z.object({ action: z.literal("pageReminder.list"), workspaceId: uuid.optional(), pageId: uuid.optional(), rowId: uuid.nullable().optional() }),
    result: z.object({ reminders: z.array(z.object({ id: uuid, pageId: uuid, rowId: uuid.nullable(), workspaceId: uuid, at: z.string().describe("The minute it is due (ISO 8601, UTC)"), timeZone: z.string(), note: z.string(), title: z.string().describe("The page's title, or the record's"), icon: z.string(), paused: z.boolean().optional().describe("Its task is done: it waits and does not go out"), task: z.boolean().optional().describe("It belongs to a task in the page's or record's document (its note is the task's text)") })) }),
  },
  {
    action: "task.target",
    summary: "Choose where \"Add a task\" in My tasks writes",
    description:
      "Per workspace: `databaseId` null for your own page \"Aufgaben\"/\"Tasks\" (the default), or a task database you may add records to that counts for My tasks – one with a status or a done checkbox you can see, outside end-to-end encrypted spaces (GET /api/tasks/targets lists them) – or, with `journalId` instead, a journal you may write in (outside end-to-end encrypted spaces, its PIN entered if it has one): then tasks go into its day of today. `task.add` follows the choice. Only for you; the answer is the choice as it is now.",
    input: z.object({
      action: z.literal("task.target"),
      workspaceId: uuid,
      databaseId: uuid.nullable().optional().describe("A task database; null or left out (and no `journalId`): your own page"),
      journalId: uuid.nullable().optional().describe("A journal: its day of today (#803); not together with `databaseId`"),
    }),
    result: z.object({ target: taskTargetSchema }),
  },
  {
    action: "tasks.unassigned",
    summary: "Also list unassigned tasks without a date from your own pages in My tasks",
    description:
      "For you, in every workspace: true also lists the open tasks without a person and without a date in pages you created (`fromMyPages` in GET /api/tasks) – in My tasks, your other workspaces, the start page's and the app's task widgets, the weekly digest and MCP's `tasks`; false (the default) lists unassigned tasks from your pages only when they have a due date. Tasks of your journals and your own task page are listed either way. GET /api/tasks returns the choice as `unassigned`.",
    input: z.object({ action: z.literal("tasks.unassigned"), unassigned: unassignedTasksSchema }),
    result: z.object({ unassigned: unassignedTasksSchema }),
  },
  {
    action: "tasks.folded",
    summary: "Fold due groups in My tasks",
    description:
      "For you, in every workspace and on all devices (#961): `folded` lists the due groups of My tasks' list whose tasks are folded away – any of `Überfällig` (overdue), `Heute` (today), `Nächste 7 Tage` (next 7 days), `Später` (later), `Ohne Datum` (no date) and `Erledigt` (completed); their headers and counts stay. The whole list is replaced; an empty list unfolds them all. Display only: the tasks, the board and the widgets are not affected. Delivered with the bootstrap as `myTasksFolded`.",
    input: z.object({ action: z.literal("tasks.folded"), folded: foldedGroupsSchema }),
    result: z.object({ folded: foldedGroupsSchema }),
  },
  {
    action: "tasks.properties",
    summary: "Choose the properties My tasks shows for the records of a task database",
    description: `For you, per database: \`fields\` lists the properties shown on the records' cards and rows in My tasks (#820), at most ${MY_TASK_PROPERTIES_MAX}; null goes back to the default – the properties the database's first board view shows on its cards. Properties you may not read, and those My tasks shows anyway or cannot show (title, status, due date, person properties, ID, formulas, rollups, progress, time, files, checklists), are left out. GET /api/records and /api/tasks/all return the choice per database as \`properties\` and each record's values as \`properties\`. The answer is the choice as stored.`,
    input: taskPropertiesSchema.extend({ action: z.literal("tasks.properties") }),
    result: z.object({ databaseId: uuid, fields: z.array(z.string()).nullable() }),
  },
  {
    action: "tasks.seen",
    summary: "Mark My tasks as seen: tasks given to you until now are no longer new",
    description: "The bootstrap's `newTasks` counts open tasks given to you by others since then; GET /api/tasks marks them `fresh`.",
    input: z.object({ action: z.literal("tasks.seen") }),
    result: z.object({ seenAt: z.number().int() }),
  },
  {
    action: "favorite",
    summary: "Add a page to or remove it from the favourites",
    input: z.object({ action: z.literal("favorite"), pageId: uuid, value: z.boolean() }),
    result: okResult,
  },
  {
    action: "favorite.today",
    summary: "Add a journal's \"Today\" link to or remove it from the favourites",
    description: "The link opens the journal's day of the date it is used on (#537); separate from the journal page's own favourite. The bootstrap lists them in `todayFavorites`. Journals only (400 otherwise).",
    input: z.object({ action: z.literal("favorite.today"), pageId: uuid, value: z.boolean() }),
    result: okResult,
  },
  {
    action: "database.update",
    summary: "Change the properties and views of a database",
    description:
      "`version` must be the database's current version (optimistic locking, 409 otherwise). A multiselect with `tagOptions: true` offers the workspace's tags as its options (its `options` are set by the server); cells keep the tag names, and a new name creates the tag (members with edit rights, not guests). Switching an existing multiselect to `tagOptions` maps its options to tags (missing ones are created) and keeps the values; switching back makes the tags in use its own options. Not in end-to-end encrypted spaces (409). `optionRenames` renames options of select and multiselect properties (not tag-backed ones): `from` must be one of the property's current options and missing from the new `options`, `to` one of the new `options`. Records, record templates, records in the trash, the views' filters and groups, the done rule, workflow, automations, form conditions and the issue sync's status mapping follow; a `to` that already was an option merges the two. Without `optionRenames`, changed options leave the records' values as they are. `optionColors` gives options of select and multiselect properties a colour (gray, blue, green, red, yellow, orange, purple, pink, teal): options new to the property without one get the next colour in turn, options without a colour keep the default look, a renamed option keeps its colour, colours of removed options are dropped. A property sent without `optionColors` keeps its stored colours; `{}` removes them. Tag-backed properties use the tags' colours. `multiPerson: true` on a person property (\"Several people\", #535) makes its value a list of member ids (one id otherwise); switching it on turns the records' values into lists, switching it off keeps each record's first person. Cells of person properties take one id or a list either way – a list with more than one person only with `multiPerson` (400 otherwise). A property left out of `fields` is removed with its values: the records, record templates and records in the trash lose them, and the database as it was is kept as a version first. `restoreValues: true` (undo) gives properties that come back as they were (same ID, type and rules) their values from the latest versions that hold them, in records that have none.",
    input: z.object({
      action: z.literal("database.update"),
      pageId: uuid,
      version: z.number().int(),
      fields: z.array(field).min(1).max(80),
      views: z.array(view).min(1).max(30).optional(),
      optionRenames: optionRenamesSchema.optional(),
      restoreValues: z.boolean().optional(),
      undoTypes: uuid.optional().describe("Since 0.17.1 (undo): the `typeVersion` of your own call that changed a property's type. A property that gets its earlier type back gets its earlier values too, except where a value was changed since"),
      ticketTakeover: z
        .object({
          fieldId: z.string().max(100).describe("The text or number property that becomes the ticket number (`type: \"id\"`) in this call"),
          copyName: z.string().min(1).max(200).optional().describe("Keep the old values in a new text property of this name (placed after the ticket number; a taken name gets a number)"),
        })
        .optional()
        .describe(
          "#1087: the property's values become the records' ticket numbers – 17, 0042 or PRJ-17 (any prefix of letters and a dash; the number after it counts) up to 9999999. Empty or unreadable values and the second and later record of a repeated number (by their current number) get new numbers after the highest; new records continue after the highest number. References in text (PRJ-17) point at whichever record has the number now; links of Git commits already made stay with their records. The database before the change is kept as a version. Preview with `ticket.numbers`.",
        ),
    }),
    result: z.object({}).passthrough().describe("With `ticketTakeover`: `ticketNumbers` (`taken`, `invalid`, `duplicates`, `highest`) and `copyField`, the new property's ID. When a property with values changed its type: `typeVersion`, the version kept before (see `undoTypes`)"),
  },
  {
    action: "row.create",
    summary: "Create a record in a database",
    description:
      "Properties without a value in `cells` (missing or empty) get their `defaultValue`, after the record template's values: a fixed value, `now` (today, or the current time for a date property with time) or `creator` (the calling person). A property with `required: true` without a value gets its default; without one, a select gets its first option, other properties stay empty (shown as missing). One with `requiredWhen` (since 0.18.0) only in records that match these conditions, judged after the plain defaults. Since 0.16.1 a call with an API token is refused (400, the message names the property, nothing is created) when `cells` holds a value that does not fit its property, an unknown property or a computed one; before, such values were stored. Existing records never change – unless `match` names a key property. Importing from other tools (since 0.16.0, #1263): `match` updates the one record whose key property has the key of `cells` (compared as `rows.import` with `match` does) instead of adding a second one; the answer's `status` says `created`, `updated` or `unchanged`. Several records with the key change nothing (409), a record you may only read 403, no key in `cells` 400, `addMissing: false` without a match 404. `createdAt` (API tokens with write access only, 403 otherwise) is the record's original creation time: ISO 8601, a time without zone counts as UTC, not in the future and not before 1970 (400); `now` defaults use it, and the activity log notes it (`row.import.createdAt`). `ticketNumber` keeps an existing ticket number (17, 0042 or PRJ-17: the number counts under the database's prefix): 409 when a record has it, 400 when it is unreadable or the database has no ticket number; new records continue after it.",
    input: z.object({
      action: z.literal("row.create"),
      pageId: uuid.describe("Page ID of the database"),
      cells: cells.optional(),
      templateId: z.string().max(100).optional().describe("Record template to start from"),
      templateOptional: z.boolean().optional().describe("Since 0.18.0 (#2004): a `templateId` that no longer exists counts as not given instead of answering 404"),
      rowId: uuid.optional().describe("Own ID (idempotent: repeating the call is a no-op)"),
      timeZone: z.string().max(100).optional().describe("IANA time zone for the day of `now` defaults and template placeholders (default UTC)"),
      match: z
        .object({
          fieldId: z.string().max(100).describe("The key property: text, number, date, select, URL, e-mail or phone (e.g. an \"External ID\" text property)"),
          addMissing: z.boolean().optional().describe("Create the record when no record has the key (default true); false answers 404"),
        })
        .optional()
        .describe("Since 0.16.0 (#1263): update the record with the same key instead of adding one"),
      createdAt: z.string().max(40).optional().describe("Since 0.16.0 (#1263): the original creation time (ISO 8601), API tokens with write access only"),
      ticketNumber: z.union([z.string().max(40), z.number().int()]).optional().describe("Since 0.16.0 (#1263): keep this ticket number (17 or PRJ-17) when no record has it"),
      notes: z
        .array(importNote)
        .max(500)
        .optional()
        .describe(
          "Since 0.16.0 (#1285): the record's comment history, added as imported comments of the token's person after the record was created or updated – API tokens with write access only (403). Nobody is notified, no webhook, workflow or issue sync hears of them, nothing is mailed.",
        ),
    }),
    result: z.object({
      id: uuid,
      status: z.enum(["created", "updated", "unchanged"]).optional().describe("With `match`"),
      number: z.number().int().optional().describe("The kept `ticketNumber`"),
      notes: importNotesAnswer.optional(),
    }),
  },
  {
    action: "row.update",
    summary: "Change properties of a record",
    description:
      "`version` must match the record's current version – or, with `base`, the properties in `cells` must still have the values in `base` (the values the change was made on); properties not named stay as they are. Values that do not fit their property and unknown properties are refused (400, the message names the property). Clearing a property with `required: true` that has a value is refused (400); with `requiredWhen` (since 0.18.0) only while the record matches its conditions after the change. The answer holds the record's new `rowVersion`.",
    input: z.object({
      action: z.literal("row.update"),
      pageId: uuid,
      rowId: uuid,
      version: z.number().int(),
      cells: cells.optional(),
      base: cells.optional().describe("The values of the changed properties the change was made on"),
    }),
    result: z.object({ ok: z.literal(true), rowVersion: z.number().int() }),
  },
  {
    action: "row.delete",
    summary: "Move a record to the trash of its database",
    input: z.object({ action: z.literal("row.delete"), pageId: uuid, rowId: uuid }),
    result: okResult,
  },
  {
    action: "whiteboard.toRecords",
    summary: "Turn sticky notes of a whiteboard into database records",
    description:
      "Needs edit rights on the whiteboard and the database (same workspace). Each note becomes a record: its first line the title, further lines the record's document; optionally its colour a select option (`colorField`, `colorOptions`) and its author a person (`personField`). Values are checked like every edit. At most 100 records per call; `rowId` makes it idempotent (an existing record answers `created: false`). The whiteboard itself is not changed – the app replaces or links the notes with record cards.",
    input: toRecordsInput,
    result: z.object({ records: z.array(z.object({ itemId: z.string(), rowId: uuid, created: z.boolean() })) }),
  },
  {
    action: "page.toRecord",
    summary: "Move a page into a database",
    description:
      "Needs edit rights on the page and the right to create records in the database (same workspace, no encrypted space); GET /api/pages/{pageId}/to-record shows first what changes (`mode`, the databases with `fileFields` and `canAddFileField` for a file). By `mode`: `document`: the page becomes a record with its text, files, comments, text comments, versions and favourites; `file`: a page that is only its file (a page made from a file: a picture, PDF or other file block and empty lines) becomes a record whose file goes into a Files property (`fileField`; without it the only Files property you may change; with `createFileField` and none there, a new one named “Files”, which needs the right to change the database's properties); the file keeps its ID and bytes and belongs to the database, and the block the page showed it with (a picture, a PDF or other card, a player; not a plain link) also opens the record's document, referring to the same file; `subpage`: a whiteboard, notebook, journal, dashboard or workflow stays a page and moves with its sub-pages below a new record with its title and icon (into the database's space; tags and properties of another space are mapped or copied). For `document` and `file` links to the page are rewritten to the record, its sub-pages become the record's sub-pages and the page goes to the trash. In every mode grants, share links and the publication of the page end, and the record follows the database's permissions; the record takes the page's title, icon, aliases and tags and the database's default record template. Property values (#1098): the page's properties and, on a page made by record.toPage, the values it listed go into the database's properties of the same name (case and surrounding spaces ignored; into the property they came from for that database), converted where the types fit (text, number, date, select and multi-select – missing options are added –, checkbox, person, URL, e-mail, phone, a relation to the same database, files of the page); back into the same database the values are restored exactly. Only properties you may change are filled; what does not fit stays as a list “Other properties” at the top of the record's text (in mode `subpage` it stays on the page). pages.toRecordsPlan with `databaseId` shows which values come along. Databases, journal days and synced blocks are refused (400). All in one transaction.",
    input: z.object({
      action: z.literal("page.toRecord"),
      pageId: uuid.describe("The page to move"),
      databaseId: uuid.describe("Page ID of the database"),
      fileField: z.string().max(100).optional().describe("For a file page: the Files property the file goes into"),
      createFileField: z.boolean().optional().describe("For a file page: add a Files property when the database has none you may change"),
    }),
    result: z.object({ id: uuid.describe("The database"), rowId: uuid.describe("The new record"), pageId: uuid.optional().describe("mode `subpage`: the page, now below the record") }),
  },
  {
    action: "pages.toRecordsPlan",
    summary: "What moving several pages into a database would change",
    description:
      "For up to 1000 pages of the workspace: per page what page.toRecord would change (`mode`, `file`, `subpages`, `grants`, `shareLinks`, `published`, `comments`, `versions`), the pages that cannot go with the reason (`refused`: no edit rights, locked, behind a journal PIN, encrypted, a database, journal day or synced block; `title` only for a page you may read) and the databases you may write to (with `fileFields` and `canAddFileField` when a file page is among them). Changes nothing.",
    input: z.object({
      action: z.literal("pages.toRecordsPlan"),
      workspaceId: uuid,
      pageIds: z.array(uuid).min(1).max(1000),
      databaseId: uuid.optional().describe("A database you may write to: also answer `properties` for it"),
    }),
    result: z.object({
      pages: z.array(z.object({ id: uuid, title: z.string(), kind: z.string(), mode: z.enum(["document", "file", "subpage"]) }).passthrough()),
      refused: z.array(z.object({ id: uuid, title: z.string().nullable(), status: z.number().int(), reason: z.string() })),
      databases: z.array(z.object({ id: uuid, title: z.string(), space: z.string() }).passthrough()),
      properties: z
        .object({
          matched: z.array(z.object({ name: z.string(), field: z.string() })).describe("Page property values (and values listed by “Turn into page”) the database takes: the page's name and the property it goes into"),
          unmatched: z.array(z.object({ name: z.string() })).describe("Values that fit no property you may change: kept as a list “Other properties” at the top of the record's text"),
        })
        .optional()
        .describe("With `databaseId`"),
    }),
  },
  {
    action: "pages.toRecords",
    summary: "Move several pages into a database",
    description:
      "page.toRecord for up to 1000 pages of the workspace, in one transaction: every page is checked and converted like a single one (same rights and modes; `fileField` and `createFileField` apply to the file pages among them). A page that cannot go is skipped and listed in `skipped` with the reason, without stopping the others; a database you may not write to refuses the whole call (400). A page below another selected one becomes a record too.",
    input: z.object({
      action: z.literal("pages.toRecords"),
      workspaceId: uuid,
      pageIds: z.array(uuid).min(1).max(1000).describe("The pages to move, in this order"),
      databaseId: uuid.describe("Page ID of the database"),
      fileField: z.string().max(100).optional().describe("For file pages: the Files property their files go into"),
      createFileField: z.boolean().optional().describe("For file pages: add a Files property when the database has none you may change"),
    }),
    result: z.object({
      id: uuid.describe("The database"),
      records: z.array(z.object({ pageId: uuid, rowId: uuid, mode: z.enum(["document", "file", "subpage"]) })),
      skipped: z.array(z.object({ pageId: uuid, status: z.number().int(), reason: z.string() })),
    }),
  },
  {
    action: "page.tasksToDatabase",
    summary: "Move the tasks of a document into a database",
    description:
      "Needs edit rights on the document and the database (same workspace, no encrypted space). Every task item becomes a record (sub-tasks too, linked to their parent's record through `parentField`, the database's parent property, or flat without it): its line the title, its further blocks the record's document; closed tasks take `doneValue` of the select `statusField` (or tick a checkbox), the others `openValue`; the due date goes to `dueField`, the first @mentioned member to `personField` (and leaves the title). Records are created like `row.create` (field rights, defaults, the default record template). `document`: `link` (default) replaces each task by a link to its record, `remove` removes the tasks, `keep` leaves the document as it is. All in one transaction. The answer's `rowIds` and `restore` are what `page.tasksToDatabase.undo` takes.",
    input: tasksToDatabaseInput,
    result: z.object({
      databaseId: uuid,
      rowIds: z.array(uuid),
      done: z.number().int(),
      document: z.enum(["link", "remove", "keep"]),
      restore: z.array(z.object({}).passthrough()),
    }),
  },
  {
    action: "page.tasksToDatabase.undo",
    summary: "Undo moving the tasks of a document into a database",
    description:
      "Puts the task lists of `restore` back where they were (in place of the links, else beside their neighbour, else at the end) and moves the records of `rowIds` that you created to the database's trash.",
    // The document nodes as the command answered them (ProseMirror JSON; the
    // server checks them against the document schema).
    input: z.object({
      action: z.literal("page.tasksToDatabase.undo"),
      pageId: uuid,
      databaseId: uuid,
      rowIds: z.array(uuid).max(1000),
      restore: z.array(z.object({}).passthrough()).max(1000).optional(),
    }),
    result: z.object({ removed: z.number().int() }),
  },
  {
    action: "rows.import",
    summary: "Add several records at once",
    description:
      "Needs edit rights on the database. Values are checked like every edit: numbers, checkboxes and dates must fit their property, or the whole call is refused (400) unless `skipUnreadable` is set; with an API token also unknown and computed properties and people or linked records that do not exist (since 0.16.1). Values of select and multi-select properties that are not options yet become new options (a different letter case takes the existing option's spelling); at most 100 new options per call. `newOptions` lists what was added. More than 5,000 records go in several calls (the app sends a file of up to 100,000 records that way); each call's records come after the database's last record, and new properties (`newFields`) go with the first call only – the later ones fill them by their ids. A date with a time for a date property without time (`noTime: true`) keeps only its day, counted in `timeZone` (IANA, default UTC). `documents` (optional) gives records their document as HTML, by the index of the record (sanitized like every document; `null` for none). `contents` (optional, #1096) gives records their content as text, by the index of the record – a column of a CSV or Excel file: Markdown (headings, lists, quotes, code, tables, bold text, links) is converted, other text becomes a paragraph per line; empty or `null` makes no content, at most 100,000 characters each, and a document of `documents` for the same record wins. `newFields` (optional) adds properties before the records are imported, in the same call – for columns of a file that no property takes: a new UUID as `id`, a `name` no property has (letter case and spaces aside) and the type `text`, `number`, `date`, `checkbox` or `url`; the records then fill them by that id. Adding properties needs the same right as changing them (edit rights on the database) and is refused in an embedded view of a database (400).",
    input: z.object({
      action: z.literal("rows.import"),
      pageId: uuid,
      rows: z.array(cells).max(5000),
      documents: z.array(z.string().max(200000).nullable()).max(5000).optional(),
      contents: z.array(z.string().max(100000).nullable()).max(5000).optional(),
      timeZone: z.string().max(100).optional(),
      newFields: z
        .array(z.object({ id: uuid, name: z.string().min(1).max(200), type: z.enum(["text", "number", "date", "checkbox", "url", "id"]), prefix: z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/).optional() }))
        .max(80)
        .optional(),
      match: z
        .object({
          fieldId: z.string().max(100).describe("The key property: text, number, date, select, URL, e-mail or phone"),
          addMissing: z.boolean().optional().describe("Add rows whose key no record has (default true); false skips them"),
        })
        .optional()
        .describe(
          "#1175 (since 0.14.4): update existing records by a key column instead of only adding. A row whose key (the value of `fieldId`, compared as text without formatting, white space trimmed, letter case counting) matches exactly one record you may change updates that record: the cells the row has are written (an empty value clears it), properties without a cell keep their value. Rows without a match are added (unless `addMissing: false`). Skipped and counted in `skipped`: rows without a key (`noKey`), keys the call has more than once (`duplicateInFile`), keys several records have (`duplicateInDatabase`), records you may only read (`readOnly`) and, with `addMissing: false`, rows without a match (`notAdded`). Records hidden from you are not matched. `contents` and `documents` go only with added records; not with `ticketFloor` (400). The answer adds `updated` (records changed) and `unchanged` (matched, values already so). Changed records run their rules and workflows like an edit. Preview with `rows.import.match`.",
        ),
      relationMatch: z
        .record(z.string().max(100), z.string().max(100))
        .optional()
        .describe(
          "#1268 (since 0.16.0): link relations by another property of their database instead of by record id. Maps a relation property's id to the id of a property of the database it points to (text, number, select, URL, e-mail, phone or ticket number; one you may read). The rows' cells of that relation property then hold values of that property: a text (split at commas, as a CSV cell; a value with a comma that a record has stays whole) or a list of texts. Compared as the key of `match` (text without formatting, white space trimmed, letter case counting; a ticket number as `PRJ-17` or `17`), except e-mail addresses: letter case and a leading `mailto:` do not count. Each value that exactly one record you may read has links that record; values that no record or several records have leave their link out and are counted in `relations`. Never creates records in the other database. At most 50 relation properties. Preview with `rows.import.relations`.",
        ),
      ticketFloor: z
        .number()
        .int()
        .min(0)
        .max(9999999)
        .optional()
        .describe(
          "#1087: take the values of the ticket number property's cells (17, 0042, PRJ-17) as the records' numbers. A number no record has keeps its record; empty or unreadable values and numbers taken already (by a record or earlier in the file) get new numbers after the highest. Send the highest number of the whole file with every call, so new numbers come after it. Without it, cells of the ticket number property are ignored. Not in an embedded view (400). Preview with `ticket.numbers` (`numbers`).",
        ),
      keepTicketNumbers: z
        .boolean()
        .optional()
        .describe(
          "Since 0.16.0 (#1263), instead of `ticketFloor` (400 with both), also with `match`: each added record keeps the number in its ticket number property's cell (17, 0042 or PRJ-17; the number counts under the database's prefix). A number a record already has (or an earlier row of the call) and an unreadable value add nothing for that row – `ticketTaken` and `ticketInvalid` in `results`; an empty cell gets the next number. The counter moves past the highest kept number. Updated records keep their numbers. 400 when the database has no ticket number.",
        ),
      createdAt: z
        .array(z.string().max(40).nullable())
        .max(5000)
        .optional()
        .describe(
          "Since 0.16.0 (#1263): the records' original creation times by index (ISO 8601, a time without zone counts as UTC; `null`: now) – API tokens with write access only (403), not in the future and not before 1970 (400). Only for added records; an updated record keeps its own. The activity log notes it (`row.import.createdAt`).",
        ),
      notes: z
        .array(z.array(importNote).max(500).nullable())
        .max(5000)
        .optional()
        .describe(
          "Since 0.16.0 (#1285): each record's notes by index (`null`: none), at most 500 per record and 10,000 per call (413) – added as imported comments to the record the row created or updated (also an unchanged one; none for a skipped row). API tokens with write access only (403). A note whose `externalId` the record already has is skipped and not changed, so a re-run adds only new notes.",
        ),
      report: z.boolean().optional().describe("Since 0.16.0 (#1263): answer `results`, what became of each row"),
      skipUnreadable: z
        .boolean()
        .optional()
        .describe(
          "Since 0.17.1: import without the values a number, checkbox or date property cannot hold, instead of refusing the call. They stay empty in added records; an updated record (`match`) keeps the value it has, and a row whose key cannot be read is skipped (`noKey`). The answer names them in `unreadable`.",
        ),
    }),
    result: z.object({
      imported: z.number().int(),
      newOptions: z.array(z.object({ id: z.string(), name: z.string(), options: z.array(z.string()) })),
      newFields: z.array(z.string()).optional(),
      relations: z
        .record(z.string(), relationMatchAnswer)
        .optional()
        .describe("With `relationMatch`: per relation property, how many of its values linked a record (`matched`), found none (`missing`) or several (`ambiguous`), with the first 20 of those values"),
      unreadable: z
        .object({ count: z.number().int(), values: z.array(z.object({ index: z.number().int(), field: z.string(), name: z.string(), value: z.string() })) })
        .optional()
        .describe("With `skipUnreadable`: how many values were left out, and the first 20 with the row's index, the property and the value (at most 80 characters)"),
      updated: z.number().int().optional(),
      unchanged: z.number().int().optional(),
      notes: importNotesAnswer.optional().describe("With `notes`: all records together"),
      skipped: z
        .object({ duplicateInFile: z.number().int(), duplicateInDatabase: z.number().int(), noKey: z.number().int(), readOnly: z.number().int(), notAdded: z.number().int() })
        .optional(),
      results: z
        .array(
          z.object({
            index: z.number().int(),
            id: uuid.optional().describe("The record created or updated"),
            status: z.enum(["created", "updated", "unchanged", "skipped", "error"]),
            reason: z
              .enum(["duplicateInFile", "duplicateInDatabase", "noKey", "readOnly", "notAdded", "ticketTaken", "ticketInvalid"])
              .optional()
              .describe("Why nothing changed for the row: `duplicateInDatabase` several records have the key, `duplicateInFile` the call has the key more than once, `noKey`, `readOnly`, `notAdded` (`addMissing: false`), `ticketTaken`, `ticketInvalid`"),
            number: z.number().int().optional().describe("The ticket number kept"),
            notes: importNotesAnswer.optional(),
          }),
        )
        .optional()
        .describe("With `report: true`, by the rows' index. Keep such calls to a few hundred rows so the answer stays below 64 KB, which an `Idempotency-Key` replays."),
    }),
  },
  {
    action: "rows.import.match",
    summary: "Preview an import that updates records by a key column",
    description:
      "#1175 (since 0.14.4): needs edit rights on the database and write access to the key property. For the keys of a file (`keys`, in the form `rows.import` with `match` compares them: text without formatting, white space trimmed; each key once) answers how many match exactly one record you may change (`matched`), one you may only read (`readOnly`), several records (`ambiguous`, the first 10 in `ambiguousKeys`) or none (`missing`). Records hidden from you do not count. Changes nothing.",
    input: z.object({
      action: z.literal("rows.import.match"),
      pageId: uuid.describe("Page ID of the database"),
      fieldId: z.string().max(100),
      keys: z.array(z.union([z.string().max(1000), z.number()])).max(100000),
    }),
    result: z.object({
      matched: z.number().int(),
      readOnly: z.number().int(),
      ambiguous: z.number().int(),
      missing: z.number().int(),
      ambiguousKeys: z.array(z.string()),
    }),
  },
  {
    action: "rows.import.relations",
    summary: "Preview the links of a relation column matched by another property",
    description:
      "#1268 (since 0.16.0): needs edit rights on the database and write access to the relation property; the database it points to must be one you may read. For the cells of a file's relation column (`values`, as `rows.import` with `relationMatch` reads them) and a property of the other database (`propertyId`), answers how many values exactly one record you may read has (`matched`), how many none (`missing`) and how many several (`ambiguous`), each value counted once, with the first 20 of the values not found and not clear. Changes nothing.",
    input: z.object({
      action: z.literal("rows.import.relations"),
      pageId: uuid.describe("Page ID of the database"),
      fieldId: z.string().max(100).describe("The relation property"),
      propertyId: z.string().max(100).describe("The property of the related database to match by"),
      values: z.array(z.union([z.string().max(10000), z.number(), z.array(z.string().max(1000)).max(500)])).max(100000),
    }),
    result: relationMatchAnswer,
  },
  {
    action: "comment.create",
    summary: "Comment on a page or record",
    description:
      "Plain text in `body` (\"@Full Name\" mentions a member), or a formatted comment in `content` – the format of text comments (`doc` with paragraphs, lists, quotes, code, links, `mention` nodes `{ userId, label }` and `pageMention` nodes `{ pageId, rowId? }` for a page or record the author may read). `content.attrs.attachments` lists up to 10 files the author uploaded to the page (`POST /api/upload` with `purpose=comment`), each `{ src: \"/api/files/<id>\" }`; name, type and size are taken from the file. `content.attrs.previews` holds up to 2 link cards (`{ url, title, site, description, image }`, e.g. from `GET /api/embed`) for links of the comment. With `content`, `body` is derived from it (and may be empty when there are attachments). Mentioning a page notifies nobody. Since 0.14.3 (#1093) a record comment can be a reply to the requester: `kind: \"external_reply\"` (default `internal`, an internal note) sends the comment by e-mail to the address(es) in the record's requester property – only when an inbound e-mail address into the database has replies on, only for people who may edit the record and read that property, without mentions (400), at most 10 per record and 30 per person and hour (429), and only to known addresses – ones that mailed the inbound address, sent a form of the database or already got a reply; addresses typed in by hand only when an owner switched on `repliesUnknown` for the inbound address (otherwise they are left out, and 403 when none is left). It goes out from the instance's address with a per-record Reply-To (`inbox+<token>-<ticket>@<INBOUND_MAIL_DOMAIN>`), the subject `[<ticket number>] <record title>`, threading headers and the comment's files up to 10 MB; nothing else of the record. Such a comment is always locked. The requester's answers come back as comments with `kind: \"external_answer\"` (no author). Since 0.16.0 (#1263) API tokens with write access import a comment's history (403 for others): `createdAt`, its original time (ISO 8601, not in the future and not before 1970), and `authorName`, the original author's name (1–100 characters), shown as \"Name (imported)\" (`importedAuthor`) – never as a member; the comment belongs to the token's person. An imported comment notifies nobody (also not people it mentions), sends no webhook, starts no workflow, is not synced to a linked issue and can't be an `external_reply` (400); the activity log notes it (`comment.import`).",
    input: z.object({
      action: z.literal("comment.create"),
      pageId: uuid,
      rowId: uuid.optional(),
      body: z.string().trim().max(5000),
      content: z.record(z.string(), z.unknown()).optional(),
      kind: z.enum(["internal", "external_reply"]).optional().describe("`external_reply`: send to the record's requester by e-mail (#1093)"),
      createdAt: z.string().max(40).optional().describe("Since 0.16.0 (#1263): the comment's original time (ISO 8601), API tokens with write access only"),
      authorName: z.string().max(100).optional().describe("Since 0.16.0 (#1263): the original author's name, shown as \"Name (imported)\""),
      internal: z.boolean().optional().describe("Since 0.16.0 (#1285): an imported internal note – marked \"Internal\", never shown to the workspace's guests; API tokens with write access only"),
      system: z.boolean().optional().describe("Since 0.16.0 (#1285): an imported system line, shown muted like the record's activity; API tokens with write access only"),
      externalId: z.union([z.string().max(200), z.number().int()]).optional().describe("Since 0.16.0 (#1285): the comment's id in the other tool; when the page or record already has it, nothing is added and the answer is that comment's `id` with `skipped: true`"),
    }),
    result: z.object({ id: uuid, kind: z.literal("external_reply").optional(), skipped: z.literal(true).optional().describe("Since 0.16.0 (#1285): `externalId` was imported before") }),
  },
  {
    action: "comment.resolve",
    summary: "Resolve or reopen a comment",
    input: z.object({ action: z.literal("comment.resolve"), pageId: uuid, commentId: uuid, resolved: z.boolean() }),
    result: okResult,
  },
  {
    action: "comment.edit",
    summary: "Edit a page or record comment",
    description:
      "Only the comment's author, with read access to the page (and the record). `version` is the comment's `version` as last read; a comment changed meanwhile is refused (409) and stays as it is. Takes `body` or `content` as `comment.create` does and replaces both; files and link previews the comment already had stay allowed. The comment gets `edited_at`. People mentioned anew are notified (and the `mention` webhook fires), nobody else; attachments the edit removes go to the file trash when nothing else uses them. Guests' comments cannot be edited. A locked comment (`locked`: written under `lockComments` of its database, or a record's comment in a database with it) can't be edited (403), a removed comment neither (409).",
    input: z.object({
      action: z.literal("comment.edit"),
      pageId: uuid,
      commentId: uuid,
      version: z.number().int().positive(),
      body: z.string().trim().max(5000),
      content: z.record(z.string(), z.unknown()).optional(),
    }),
    result: z.object({ id: uuid, version: z.number().int() }),
  },
  {
    action: "comment.delete",
    summary: "Delete a page or record comment",
    description:
      "Only the comment's author, with read access to the page (and the record), and the comment's current `version` (409 otherwise). Removes the comment with its reactions; its attachments go to the file trash when nothing else uses them. Notifies nobody. A locked comment (see `comment.edit`) can't be deleted (403), a removed comment neither (409).",
    input: z.object({ action: z.literal("comment.delete"), pageId: uuid, commentId: uuid, version: z.number().int().positive() }),
    result: okResult,
  },
  {
    action: "comment.remove",
    summary: "Remove a record comment that can't be changed (workspace owners)",
    description:
      "Only for a locked comment (`locked`, see `comment.edit`; 400 otherwise) and only by an owner of the workspace (403 otherwise), with read access to the page and the record – e.g. for legal reasons. Text, formatted content and reactions are removed, its attachments go to the file trash when nothing else uses them; the comment keeps its place with `removed` (`by`: the owner's name, `at`), and the audit log records who removed which comment of whom (not its text). Removing a removed comment again changes nothing.",
    input: z.object({ action: z.literal("comment.remove"), pageId: uuid, commentId: uuid }),
    result: okResult,
  },
  {
    action: "member.invite",
    summary: "Invite a person to a workspace",
    description: "Owners only. At most 40 invitations per hour per person (429 beyond that). An address that belongs to an account with a confirmed address becomes a member right away (with a notification); any other gets an open invitation. The answer is the same either way. `groupIds`: workspace groups (ids of this workspace's groups, at most 20; no directory groups) the person is added to when the invitation is taken – also as a member already; a group deleted meanwhile is skipped. Inviting the same address again replaces role, guest and groups.",
    input: z.object({
      action: z.literal("member.invite"),
      workspaceId: uuid,
      email: z.email(),
      role: z.enum(["editor", "viewer"]),
      guest: z.boolean().optional(),
      groupIds: z.array(uuid).max(20).nullable().optional(),
    }),
  },
  {
    action: "inviteLink.create",
    summary: "Create an invite link for several people",
    description: "Owners only. Whoever opens `url` signs in or signs up (also while sign-ups are closed) and joins the workspace with `role` (as a guest with `guest`); never as owner. The link expires after `expires` (24h, 7d or 30d) and accepts at most `maxUses` joins (null: no limit); joining as a member already counts nothing. `groupIds`: workspace groups (ids of this workspace's groups, at most 20; no directory groups) whoever joins is added to – also a member already who opens the link while it is valid; a group deleted meanwhile is skipped. They cannot be changed later: revoke the link and create a new one. The URL carries the link's secret: it is answered here and to owners in GET /api/settings (`inviteLinks`), never logged. 403 while the instance has invite links switched off; at most 40 invitations per hour per person and 50 open links per workspace.",
    input: z.object({
      action: z.literal("inviteLink.create"),
      workspaceId: uuid,
      role: z.enum(["editor", "viewer"]),
      guest: z.boolean().optional(),
      expires: z.enum(["24h", "7d", "30d"]),
      maxUses: z.number().int().min(1).max(1000).nullable().optional(),
      groupIds: z.array(uuid).max(20).nullable().optional(),
    }),
    result: z.object({ id: z.string(), url: z.string(), expiresAt: z.number(), maxUses: z.number().nullable(), role: z.enum(["editor", "viewer"]), guest: z.boolean(), groupIds: z.array(z.string()) }),
  },
  {
    action: "inviteLink.revoke",
    summary: "Revoke an invite link",
    description: "Owners only. The link no longer opens; people who joined through it stay members.",
    input: z.object({ action: z.literal("inviteLink.revoke"), workspaceId: uuid, linkId: uuid }),
    result: okResult,
  },
  {
    action: "calendar.feed",
    summary: "Create the iCalendar link of a calendar view",
    description: "Only signed in in the browser or the app: refused with 403 for personal API tokens, since the link would outlive the token.",
    input: z.object({ action: z.literal("calendar.feed"), pageId: uuid, viewId: z.string().max(100) }),
  },
  {
    action: "calendar.feed.revoke",
    summary: "Revoke the iCalendar link of a calendar view",
    input: z.object({ action: z.literal("calendar.feed.revoke"), pageId: uuid, viewId: z.string().max(100) }),
    result: okResult,
  },
  {
    action: "dashboard.save",
    summary: "Replace the tiles of a dashboard page",
    description: "Needs editor rights on the page. Each tile has an `id`, a `type` (view, number, chart, journal, tasks, recent, text, links, flowlet), a `size` (small, medium, large, full) and the settings of its type; the order of the list is the order on the page. A `flowlet` tile names `pluginId`, `blockType` and `label`; the `data` and `bindings` of one that is there already are kept (`dashboard.flowlet` changes them). A `number` tile may have a `look` (since 0.17.0): `icon` (an emoji or `icon:<Name>`), `color` (gray, blue, green, red, yellow, orange, purple, pink, teal), `hideSource` and up to three `rules` of `{ op, value, color }`, where `op` is `below` (smaller than the value) or `from` (the value or more); the first rule that applies sets the colour. A `links` tile (since 0.17.0) has up to 12 `links` of `{ page, label }`: the id of a page in the same workspace and an optional name. Links to pages the caller may not read and the settings of a tile over such a database are missing from the tiles they get; saving keeps them. A `chart` tile (since 0.17.0) may have up to four `measures` of `{ field, aggregate }` next to its value, or a `seriesField` with `seriesMode` (`grouped`, `stacked`).",
    input: z.object({
      action: z.literal("dashboard.save"),
      pageId: uuid,
      tiles: z.array(z.object({ id: z.string().max(40), type: z.enum(tileTypes), size: z.enum(tileSizes).optional() }).passthrough()).max(MAX_TILES),
    }),
    result: z.object({ tiles: z.array(z.object({ id: z.string() }).passthrough()) }),
  },
  {
    action: "dashboard.flowlet",
    summary: "Save the state or the data sources of a Flowlet's tile",
    description: "Since 0.16.0. Needs editor rights on the dashboard. `data` is the block's state as JSON text (at most 16 KB), `bindings` its data sources; at least one of them.",
    input: z.object({ action: z.literal("dashboard.flowlet"), pageId: uuid, tileId: z.string().max(40), data: z.string().optional(), bindings: z.string().optional() }),
    result: okResult,
  },
  {
    action: "database.flowlet",
    summary: "Save the state or the data sources of a view of the type flowlet",
    description: "Since 0.16.0. Needs editor rights on the database. Does not count the database's `version` on. The first data source is always the view itself; `bindings` keeps which property is which. `database.update` never changes `data` and `bindings` of a view that shows the same Flowlet already.",
    input: z.object({ action: z.literal("database.flowlet"), pageId: uuid, viewId: z.string().max(100), data: z.string().optional(), bindings: z.string().optional() }),
    result: okResult,
  },
  {
    action: "notebook.sheet.add",
    summary: "Add sheets to a notebook page",
    description:
      "Needs editor rights. Adds `count` (default 1) empty sheets after the sheet `after` (null or missing: at the end; `at` = start: before the first sheet), optionally with their own `paper` (template blank, lined-college, lined-wide, grid, dotted, cornell, music; size a4, letter, a5, b5, square, widescreen or custom – custom with `custom: {width, height}` in points, 72–2880, upright; orientation portrait or landscape; color light, cream, gray, blue, green or dark). The ink of a sheet is read and written with GET/POST /api/pages/{id}/ink?surface={sheetId}. Other notebook actions: notebook.sheet.duplicate {sheetId}, notebook.sheet.delete {sheetId}, notebook.sheet.move {order}, notebook.sheet.paper {sheetIds, paper|null}, notebook.paper {paper, all?}, notebook.import {fileId (a PDF attached to the page), pages: [{width, height}] (at most 500), after? or at = start, replaceEmpty?, outline?: [{title, level, page, y?}] (the PDF's outline, at most 1000 items, joins the table of contents on the sheets made from its pages)} – each PDF page becomes a sheet with that page as background; notebook.attach {fileId (a PDF attached to the page)} keeps the PDF whole as an attachment beside the sheets (moved to the end when attached again, at most 50), notebook.detach {fileId} takes it off the list (the file stays). Organising: notebook.sheet.meta {sheetIds, title? (one sheet), bookmark?}, notebook.sheet.links {sheetId, links: [{id, x, y, w, h, label?, target: {sheet} | {page}}]}, notebook.sheet.tapes {sheetId, tapes: [{id, x, y, w, h, color?}]} (tape strips covering parts of the sheet, at most 200; color blue, yellow, green, pink or grey; whether one is revealed is each viewer's own), notebook.outline {outline: [{id, sheet, title, level 0–2, y?}]} (the table of contents), notebook.outline.add {sheetId, title, level?, y?}, notebook.sheets.duplicate {sheetIds}, notebook.sheets.delete {sheetIds} (into the notebook's trash, kept 30 days; answers `trashed`), notebook.trash.restore {trashIds}, notebook.sheets.transfer {sheetIds, targetPageId, mode copy|move, after? or at = start} (editor rights on the target, and on the source to move). All answer with the notebook's paper, sheets (with title, bookmark, links, tapes where set), outline and attachments ([{id, name}]).",
    input: z.object({
      action: z.literal("notebook.sheet.add"),
      pageId: uuid,
      after: z.string().max(40).nullable().optional(),
      at: z.literal("start").optional(),
      count: z.number().int().min(1).max(50).optional(),
      paper: z
        .object({
          template: z.enum(PAPER_TEMPLATES).optional(),
          size: z.enum(PAPER_SIZES).optional(),
          orientation: z.enum(PAPER_ORIENTATIONS).optional(),
          color: z.enum(PAPER_COLORS).optional(),
          custom: z.object({ width: z.number().min(72).max(2880), height: z.number().min(72).max(2880) }).optional(),
        })
        .optional(),
    }),
    result: z.object({
      created: z.array(z.string()),
      paper: z.object({ template: z.string(), size: z.string(), orientation: z.string(), color: z.string(), custom: z.object({ width: z.number(), height: z.number() }).optional() }),
      sheets: z.array(
        z.object({
          id: z.string(),
          position: z.number(),
          paper: z.object({}).passthrough(),
          background: z.object({}).passthrough().nullable(),
          title: z.string().optional(),
          bookmark: z.boolean().optional(),
          links: z.array(z.object({}).passthrough()).optional(),
        }),
      ),
      outline: z.array(z.object({ id: z.string(), sheet: z.string(), title: z.string(), level: z.number(), y: z.number().optional() })).optional(),
    }),
  },
  {
    action: "webhook.delete",
    summary: "Remove a webhook",
    description: "Workspace owners only.",
    input: z.object({ action: z.literal("webhook.delete"), workspaceId: uuid, id: z.string() }),
    result: okResult,
  },
  {
    action: "inbound.save",
    summary: "Create or change an inbound e-mail address",
    description:
      "Workspace owners only. Mail to the address becomes a page below `pageId` (a document) or a record in it (a database). Only the listed senders (addresses or domains) get in; `*` lets everyone in, with limits per sender, and mail without a passing sender check (SPF/DKIM/DMARC of the own mailbox, `INBOUND_MAIL_AUTHSERV_ID`, or a signed delivery) waits in the review list (`inbound.review`). Without `id` a new address with a fresh token is created (at most 50 per workspace). `secret` sets a signing key for the HMAC check of the webhook (\"\" removes it).",
    input: z.object({
      action: z.literal("inbound.save"),
      workspaceId: uuid,
      id: uuid.optional().describe("Change this address instead of creating one"),
      pageId: uuid.describe("Target page (document) or database"),
      label: z.string().max(100).optional(),
      senders: z.array(z.string().max(254)).min(1).max(100).describe("Allowed senders: e-mail addresses, domains (`@customer.com`) or `*` for everyone"),
      secret: z.string().max(500).optional().describe("Signing key (X-Flowplan-Signature or Mailgun signature)"),
      replies: z.boolean().optional().describe("Replies to requesters (#1093, database targets only): the sender goes into the requester property, records can answer by e-mail"),
      requesterField: z.string().max(100).nullable().optional().describe("The requester property (an e-mail property of the database); empty: one named “Anfragende Person”/“Requester”, created when missing"),
      repliesUnknown: z.boolean().optional().describe("Since 0.14.3: replies also to addresses typed into the requester property by hand (default false: only to addresses that mailed this inbound address, sent a form of the database or already got a reply); the first reply to each such address is audited"),
    }),
    result: idResult,
  },
  {
    action: "inbound.review",
    summary: "Approve or reject a held-back e-mail",
    description:
      "Since 0.14.3 (#1093). Workspace owners only. Mail an address held back – from an unlisted sender of an address open to everyone (`*`) without a passing sender check, or an answer to a record from someone else than its requester or with a failed sender check – waits in the address's `review` list (`GET /api/inbound-mail`) for 14 days. `approve` files it as if it had passed (a new record or page, or a comment of the record); `reject` drops it.",
    input: z.object({ action: z.literal("inbound.review"), workspaceId: uuid, id: uuid.describe("The inbound address"), review: uuid.describe("The held-back mail"), decision: z.enum(["approve", "reject"]) }),
    result: z.object({ ok: z.literal(true), status: z.string() }).passthrough(),
  },
  {
    action: "inbound.rotate",
    summary: "Give an inbound e-mail address a new token",
    description: "Workspace owners only. The old webhook URL and address stop working at once.",
    input: z.object({ action: z.literal("inbound.rotate"), workspaceId: uuid, id: uuid }),
    result: z.object({ id: uuid, token: z.string() }),
  },
  {
    action: "inbound.delete",
    summary: "Remove an inbound e-mail address",
    description: "Workspace owners only.",
    input: z.object({ action: z.literal("inbound.delete"), workspaceId: uuid, id: uuid }),
    result: okResult,
  },
  {
    action: "issueSync.connect",
    summary: "Connect GitHub, GitLab or Forgejo/Gitea for issue sync",
    description:
      "Workspace owners and administrators. Without `id` a new connection (token required); with `id` an update (the token stays unless given). The token is stored encrypted. Self-hosted servers only when listed in ISSUE_SYNC_ALLOWED_HOSTS; Forgejo/Gitea (`forgejo`) always needs `baseUrl`, codeberg.org without a listing. Check the token first with POST /api/issue-sync `{ op: \"test\" }`.",
    input: z.object({
      action: z.literal("issueSync.connect"),
      workspaceId: uuid,
      id: uuid.optional().describe("Existing connection to update"),
      provider: z.enum(["github", "gitlab", "forgejo"]).describe("`forgejo` for Forgejo and Gitea (the same API)"),
      baseUrl: z.string().max(500).optional().describe("Self-hosted server, e.g. https://gitlab.example.org; empty for github.com or gitlab.com; required for Forgejo/Gitea"),
      repo: z.string().max(300).optional().describe("Default repository: `owner/name` (GitHub, Forgejo/Gitea) or `group/project` (GitLab)"),
      token: z.string().max(1000).optional(),
      people: z.array(z.object({ login: z.string().max(100), email: z.string().max(200) })).max(500).optional().describe("Login ↔ e-mail of a member, for assignees"),
    }),
    result: idResult,
  },
  {
    action: "issueSync.disconnect",
    summary: "Remove a GitHub, GitLab or Forgejo/Gitea connection",
    description: "Workspace owners and administrators. Ends the sync of every database using it; records stay.",
    input: z.object({ action: z.literal("issueSync.disconnect"), workspaceId: uuid, id: uuid }),
    result: okResult,
  },
  {
    action: "issueSync.map",
    summary: "Sync a database with the issues of one or more repositories",
    description:
      "Workspace owners and administrators with edit rights on the database. The sync acts as the person who set up the connection. `config` maps properties: `title`, `body` (a text property or `@document`), `status` ({ field, map: [{ value, state: open|closed, label }] }), `labels` (multi-select), `assignee` (person), `milestone` (date ↔ milestone due date), `number` and `url` (read-only), `repository` (a select with the repositories; since 0.17.0), `direction` (both, pull, push), `comments` ({ pull, push }), `importExisting`. Statuses without an entry in `status.map` get the suggested one (done, closed or cancelled close the issue, the others keep it open). A repository already synced with another database answers 409; the answer names that database (`database: { id, title }`) only when the caller may open it, and with several repositories which one it is (`repo`).\n\nSince 0.17.0 `repos` syncs up to 20 repositories of the same connection with one mapping. With more than one, `config.repository` is required: it says where a record belongs, the sync fills it, and a new record becomes an issue only once one of the repositories is chosen there. `repos` replaces the list: repositories left out lose their links (records stay), the others keep theirs and their progress. With `repo` alone the database syncs with that one; if it already is one of several, the list stays.",
    input: z.object({
      action: z.literal("issueSync.map"),
      pageId: uuid,
      connectionId: uuid,
      repo: z.string().max(300).optional().describe("A single repository. Default: the repository of the connection"),
      repos: z.array(z.string().max(300)).max(20).optional().describe("All repositories of the database, instead of `repo`"),
      config: z.object({}).passthrough(),
    }),
    result: okResult,
  },
  {
    action: "issueSync.unmap",
    summary: "Stop syncing a database with issues",
    description: "Workspace owners and administrators. Records and issues stay; only the links end.",
    input: z.object({ action: z.literal("issueSync.unmap"), pageId: uuid }),
    result: okResult,
  },  {
    action: "calendarSync.map",
    summary: "Sync a database view with a Google or Microsoft 365 calendar",
    description:
      "Needs editor rights on the database and a calendar connection of the caller (set up in the browser under Settings → Calendars & issues). The view needs a date property. One calendar per view and person; changing the calendar starts the sync anew. The sync runs every ten minutes. Since 0.17.0 `newDatabase` instead of `pageId` and `viewId` makes a database for the calendar (title, date, end, location; a calendar and a table view) and syncs that.",
    input: z.object({
      action: z.literal("calendarSync.map"),
      connectionId: uuid,
      pageId: uuid.optional().describe("Required without newDatabase"),
      viewId: z.string().max(100).optional().describe("Required without newDatabase"),
      newDatabase: z.object({ spaceId: uuid.describe("A space you may write in, not an encrypted one"), title: z.string().min(1).max(300) }).optional(),
      calendarId: z.string().min(1).max(1000).describe("Calendar ID from the provider's calendar list"),
      calendarName: z.string().max(300).optional(),
      move: z.boolean().optional().describe("The calendar is already synced with another view of the caller: move that sync to this view (same database: links kept; another database: starts anew)"),
    }),
    result: idResult,
  },
  {
    action: "calendarSync.unmap",
    summary: "Stop syncing a view with its calendar",
    description: "Events already in the calendar and records in the database stay.",
    input: z.object({ action: z.literal("calendarSync.unmap"), id: uuid }),
    result: okResult,
  },
  {
    action: "calendarSync.disconnect",
    summary: "Remove a calendar connection of the caller",
    description: "Ends all syncs of the connection and forgets its tokens. Access can also be revoked in the Google or Microsoft account.",
    input: z.object({ action: z.literal("calendarSync.disconnect"), connectionId: uuid }),
    result: okResult,
  },
  {
    action: "icalCalendar.add",
    summary: "Add a calendar by iCal link",
    description:
      "Since 0.17.1. Browser sessions only. Shows the calendar of an https or webcal link in “All calendars”, the start page's agenda and the sidebar's Calendar tab of one workspace, for the caller alone and read only. The link is loaded once and refused when it is no calendar; it is stored encrypted and never answered again. At most 20 per person. `name` defaults to the calendar's own.",
    input: z.object({ action: z.literal("icalCalendar.add"), workspaceId: uuid, url: z.string().min(1).max(1000), name: z.string().max(80).optional(), color: z.string().regex(/^#[0-9a-f]{6}$/i).nullable().optional().describe("As #rrggbb; without one a colour from the name") }),
    result: z.object({ id: uuid, name: z.string(), events: z.number().int().describe("Events in the calendar, a series counted once") }),
  },
  {
    action: "icalCalendar.update",
    summary: "Rename or colour a calendar added by iCal link",
    description: "Since 0.17.1. Browser sessions only; one's own.",
    input: z.object({ action: z.literal("icalCalendar.update"), id: uuid, name: z.string().min(1).max(80).optional(), color: z.string().regex(/^#[0-9a-f]{6}$/i).nullable().optional().describe("null: a colour from the name") }),
    result: idResult,
  },
  {
    action: "icalCalendar.remove",
    summary: "Remove a calendar added by iCal link",
    description: "Since 0.17.1. Browser sessions only; one's own. The calendar itself stays as it is.",
    input: z.object({ action: z.literal("icalCalendar.remove"), id: uuid }),
    result: okResult,
  },
  {
    action: "meeting.note",
    summary: "Create a meeting note for an appointment of a journal day",
    description:
      "Needs editor rights on the journal. For a record (`event.pageId` and `event.rowId`) the title, people and attendees come from the record; for a calendar event they come from `event`. Attendees whose e-mail belongs to a member become mentions. Returns the existing note when there already is one for the appointment.",
    input: z.object({
      action: z.literal("meeting.note"),
      pageId: uuid.describe("The journal day"),
      zone: z.string().max(100).optional().describe("IANA time zone for the times in the note"),
      event: z.object({
        title: z.string().max(500).optional(),
        start: z.string().max(40),
        end: z.string().max(40).optional(),
        timed: z.boolean().optional(),
        pageId: uuid.optional(),
        rowId: uuid.optional(),
        uid: z.string().max(500).optional(),
        attendees: z.array(z.object({ email: z.string().max(254), name: z.string().max(200).optional() })).max(200).optional(),
      }),
    }),
    result: z.object({ id: uuid, existing: z.boolean() }),
  },
  {
    action: "notification.weekly",
    summary: "Weekly digest e-mail on or off",
    description:
      "Every Monday at 07:00 in `timeZone`: changes in followed pages, open and overdue tasks. `aiSummary` adds a short AI summary only while AI is usable for you; otherwise the plain list is sent. Needs SMTP on the instance.",
    input: z.object({
      action: z.literal("notification.weekly"),
      enabled: z.boolean(),
      aiSummary: z.boolean().optional(),
      timeZone: z.string().max(100).optional().describe("IANA time zone, e.g. Europe/Berlin"),
    }),
    result: z.object({ enabled: z.boolean(), aiSummary: z.boolean(), timeZone: z.string() }),
  },
  {
    action: "shortcuts.save",
    summary: "Save your own keyboard shortcuts",
    description:
      "Replaces the whole set. Keys are actions (" + ALL_SHORTCUTS.join(", ") + "), values up to " + MAX_COMBOS + " combinations such as `Mod+Alt+N` (`Mod` is ⌘ on Apple devices, Ctrl elsewhere) or sequences of two such as `G T` (G, then T); the digit shortcuts (" + DIGIT_ACTIONS.join(", ") + ") take a chord of modifiers alone such as `Mod+Shift`, held with the digits 1 … 9 (at least Mod, Ctrl, Meta or Alt); an empty list removes the shortcut, a missing action uses its default. `{}` resets everything. Instead of `bindings`, `set` changes only the actions it names (null: back to the default), merged into the set as stored now – a shortcut changed meanwhile on another device is kept. `singleKeys: false` switches off every shortcut of a single letter, digit or punctuation key without Ctrl, ⌘ or Alt (true: on, the default); it is sent alone or with either of the two, and `{}` leaves it as it is.",
    input: z.object({
      action: z.literal("shortcuts.save"),
      bindings: z.partialRecord(z.enum(ALL_SHORTCUTS as [AnyShortcut, ...AnyShortcut[]]), z.array(z.string().max(40)).max(MAX_COMBOS)).optional(),
      set: z.partialRecord(z.enum(ALL_SHORTCUTS as [AnyShortcut, ...AnyShortcut[]]), z.array(z.string().max(40)).max(MAX_COMBOS).nullable()).optional(),
      singleKeys: z.boolean().optional(),
    }),
    result: z.object({ bindings: z.record(z.string(), z.array(z.string())), singleKeys: z.boolean() }),
  },
  {
    action: "home.save",
    summary: "Save your start page layout",
    description:
      "The widgets of your start page (kind, size, settings) and its look, versioned (`version: 1`, see lib/home-layout-schema.ts). `scope: \"workspace\"` keeps it for this workspace, `\"personal\"` makes it your default for every workspace without its own. At most " + MAX_HOME_WIDGETS + " widgets and " + MAX_LAYOUT_BYTES + " bytes. `home.reset` goes back one step, `home.note` saves the text of one note widget, `home.config` one setting changed on a widget itself (`{ widgetId, config: { period } }` of a `myActivity` widget), `home.default` (owners) sets the layout members see by default.",
    input: saveSchema.extend({ action: z.literal("home.save") }),
    result: z.object({ layout: z.unknown(), source: z.enum(["workspace", "personal", "team", "builtin"]), fallback: z.unknown(), fallbackSource: z.string(), teamDefault: z.boolean(), updatedAt: z.number().nullable() }),
  },
  // Chat (#951, lib/chat.ts). Full members of the workspace only (never
  // guests); off until the workspace's owners switch it on
  // (workspace.modules turnOn ["chat"]).
  {
    action: "chat.channel.create",
    summary: "Create a chat channel in a space",
    description:
      "Who may edit the space creates channels (every space also has its channel “General”, made when chat is listed). `private`: only its members see it (`members`: people who may read the space; the creator is one). Names are unique per space (409). In an end-to-end encrypted space send `nameCipher` (encrypted with the space key, bound to `id`, a client-chosen id) instead of `name`, and no topic. `voice`: a voice room – its call is always open, joined with one click, never announced or rung (see `chat.channel.update`).",
    input: z.object({ action: z.literal("chat.channel.create"), id: uuid.optional(), spaceId: uuid, name: z.string().min(1).max(80).optional(), nameCipher: z.string().max(64000).optional(), topic: z.string().max(250).optional(), private: z.boolean().optional(), members: z.array(uuid).max(200).optional(), voice: z.boolean().optional() }),
    result: idResult,
  },
  {
    action: "chat.channel.update",
    summary: "Change a chat channel's settings",
    description:
      "Who may edit the space or is a channel admin changes `name` (not of “General”; `nameCipher` in end-to-end encrypted spaces), `topic`, `description` (up to 1000 characters), `icon` (one emoji; null removes it), `linkedPageId` (a page or database of the workspace you may read, shown in the channel's header only to people who may read it; null removes it) and `archived` (not “General”). Channel admins – who manages the space, who created the channel and people promoted with `chat.channel.admins` – also change `private` (public → private: who has opened the channel and not left it becomes a member; “General” stays public), the rules `postRule` (`all`, `editors`: editors of the space and channel admins, `admins`: an announcement channel), `mentionRule` (`all`, `admins`: who may use `<!channel>`), `callRule` (`all`, `editors`, `none`: who starts calls – joining a running one stays open), `threadsOnly` (replies only in threads, never also to the channel; then everyone who may write there replies, while `postRule` limits new messages), `slowMode` (5 to 21600 seconds between two messages of one person, channel admins exempt; null: off) `retentionDays` (shorter than or as long as the workspace's retention; null: as the workspace) and `voice` (a voice room: the channel's call is always open – no announcement message, `chat.send` with `call` answers 409 – and the channel's `voicePeople` lists who is in it). Topic, description and icon are not possible in end-to-end encrypted spaces.",
    input: z.object({
      action: z.literal("chat.channel.update"),
      channelId: uuid,
      name: z.string().min(1).max(80).optional(),
      nameCipher: z.string().max(64000).optional(),
      topic: z.string().max(250).nullable().optional(),
      archived: z.boolean().optional(),
      icon: z.string().max(32).nullable().optional(),
      description: z.string().max(1000).nullable().optional(),
      linkedPageId: uuid.nullable().optional(),
      private: z.boolean().optional(),
      postRule: z.enum(["all", "editors", "admins"]).optional(),
      mentionRule: z.enum(["all", "admins"]).optional(),
      callRule: z.enum(["all", "editors", "none"]).optional(),
      threadsOnly: z.boolean().optional(),
      slowMode: z.number().int().min(5).max(21600).nullable().optional(),
      retentionDays: z.number().int().min(1).max(36500).nullable().optional(),
      voice: z.boolean().optional(),
    }),
    result: okResult,
  },
  {
    action: "chat.channel.join",
    summary: "Join a public chat channel again",
    description: "After `chat.channel.leave` of a public channel: it is in your list again and notifies you as before. Private channels and direct conversations: nothing to do (you read them as a member).",
    input: z.object({ action: z.literal("chat.channel.join"), channelId: uuid }),
    result: okResult,
  },
  {
    action: "chat.channel.admins",
    summary: "Promote or demote channel admins",
    description: "Channel admins promote people who may read the channel (`add`) or demote promoted ones (`remove`); who manages the space or created the channel stays one. Answers with the conversation's people as `GET /api/chat/people` does.",
    input: z.object({ action: z.literal("chat.channel.admins"), channelId: uuid, add: z.array(uuid).max(50).optional(), remove: z.array(uuid).max(50).optional() }),
    result: z.object({ people: z.array(z.object({ id: uuid, name: z.string(), admin: z.enum(["space", "creator", "promoted"]).nullable() })), more: z.boolean() }),
  },
  {
    action: "chat.dm.open",
    summary: "Open a direct conversation",
    description: "With up to 8 other full members of the workspace: the existing conversation of exactly these people, else a new one (`created`). An empty list is a conversation with yourself.",
    input: z.object({ action: z.literal("chat.dm.open"), workspaceId: uuid, userIds: z.array(uuid).max(8) }),
    result: z.object({ id: uuid, created: z.boolean() }),
  },
  {
    action: "chat.send",
    summary: "Post a chat message",
    description:
      "Markdown (the editor's subset, up to 8000 characters) to a channel or direct conversation; needs comment rights in the space (every reader of a space may comment) and membership of a private channel. References: `<@accountId>` mentions a person, `<!channel>` everyone in the conversation (each is notified unless they muted it), `<#page:pageId>` or `<#page:pageId/recordId>` a page or record – readers get its title only when they may open it. `threadId`: a reply in that message's thread (`alsoChannel`: also shown in the channel). `attachments`: files of the media library you may read (no copy; not of encrypted spaces, protected pages or journals with a PIN), or files you uploaded into this conversation (POST /api/upload with `purpose=chat` and `channelId`; each shown by one message, deleted with it). `call`: the announcement of the conversation's running call you are in – it may be empty, and it rings everyone in a direct conversation, in a channel only the people it mentions. In an end-to-end encrypted space send `cipher` (`{\"v\":keyVersion,\"d\":base64}`, encrypted with the space key) instead of `text`, plus `mentions`/`mentionsChannel` for the notifications. `messageId`: a client-chosen id – a repeat answers with the stored message. A channel's rules apply (`chat.channel.update`): who may post (403), threads only (no `alsoChannel`), who may use `<!channel>` (403) and slow mode (429 with the seconds to wait; channel admins exempt).",
    input: z.object({
      action: z.literal("chat.send"),
      channelId: uuid,
      messageId: uuid.optional(),
      text: z.string().max(8000).optional(),
      cipher: z.string().max(64000).optional(),
      mentions: z.array(uuid).max(50).optional(),
      mentionsChannel: z.boolean().optional(),
      threadId: uuid.optional(),
      alsoChannel: z.boolean().optional(),
      attachments: z.array(uuid).max(10).optional(),
      call: z.boolean().optional(),
    }),
    result: z.object({ message: z.record(z.string(), z.unknown()) }),
  },
  {
    action: "chat.edit",
    summary: "Edit your own chat message",
    description: "Your own messages stay editable for good; the message shows as edited. Only people newly mentioned are notified.",
    input: z.object({ action: z.literal("chat.edit"), messageId: uuid, text: z.string().max(8000).optional(), cipher: z.string().max(64000).optional(), mentions: z.array(uuid).max(50).optional(), mentionsChannel: z.boolean().optional() }),
    result: z.object({ message: z.record(z.string(), z.unknown()) }),
  },
  {
    action: "chat.delete",
    summary: "Delete a chat message",
    description: "Your own messages, or anyone's in a space you manage (logged). Its text, reactions, attachments and notifications go; the place stays (`deleted`) and so does its thread.",
    input: z.object({ action: z.literal("chat.delete"), messageId: uuid }),
    result: okResult,
  },
  {
    action: "chat.react",
    summary: "React to a chat message",
    description: "One emoji; `on: false` takes your reaction back.",
    input: z.object({ action: z.literal("chat.react"), messageId: uuid, emoji: z.string().max(32), on: z.boolean().optional() }),
    result: z.object({ reactions: z.array(z.object({ emoji: z.string(), count: z.number().int(), mine: z.boolean() })) }),
  },
  {
    action: "chat.read",
    summary: "Mark a conversation as read",
    description: "Up to message number `seq` (default: the latest). A read mark never goes back.",
    input: z.object({ action: z.literal("chat.read"), channelId: uuid, seq: z.number().int().min(0).optional() }),
    result: z.object({ unread: z.object({ messages: z.number().int(), mentions: z.number().int() }) }),
  },
  {
    action: "chat.notify",
    summary: "When a conversation notifies you",
    description: "`all` (every message), `mentions` (only when you are mentioned – the default of channels), `muted` (never); `null` goes back to the default (direct conversations: all). `mutedUntil` (ms since 1970, up to eight days ahead): muted until then whatever the level – a snooze; null ends it.",
    input: z.object({ action: z.literal("chat.notify"), channelId: uuid, level: z.enum(["all", "mentions", "muted"]).nullable().optional(), mutedUntil: z.number().int().nullable().optional() }),
    result: z.object({ notify: z.enum(["all", "mentions", "muted"]), own: z.boolean(), mutedUntil: z.number().int().nullable() }),
  },
  {
    action: "chat.toTask",
    summary: "Make a task (record) of a chat message",
    description: "A record in `databaseId` (default: your capture database of the workspace) with the message as its text and a link back. Not for messages of encrypted spaces.",
    input: z.object({ action: z.literal("chat.toTask"), messageId: uuid, databaseId: uuid.optional(), title: z.string().max(300).optional() }),
    result: z.object({ pageId: uuid, rowId: uuid }),
  },
  {
    action: "chat.retention",
    summary: "How long the workspace keeps chat messages (owners)",
    description: "`days` (1–36500), or `null` to keep them for good (the default). Older messages are deleted automatically, with their threads once the last reply is that old too.",
    input: z.object({ action: z.literal("chat.retention"), workspaceId: uuid, days: z.number().int().min(1).max(36500).nullable() }),
    result: z.object({ retentionDays: z.number().int().nullable() }),
  },
  {
    action: "chat.pin",
    summary: "Pin a chat message to its conversation",
    description: "Who may post there pins (`on: false` unpins); at most 50 per conversation. GET /api/chat/messages lists their IDs in `pinned`, GET /api/chat/pins has the messages.",
    input: z.object({ action: z.literal("chat.pin"), messageId: uuid, on: z.boolean().optional() }),
    result: z.object({ pinned: z.array(uuid) }),
  },
  {
    action: "chat.schedule",
    summary: "Send a chat message later",
    description: "The content as `chat.send` takes it, sent at `sendAt` (epoch milliseconds, one minute to a year ahead) as you – if you may still post there then, else it lapses. `messageId` is the ID it is sent under; in encrypted spaces it is required, because the text is encrypted for this ID. At most 100 waiting; GET /api/chat/scheduled?channel= lists yours, `chat.schedule.cancel` takes one back.",
    input: z.object({
      action: z.literal("chat.schedule"),
      channelId: uuid,
      messageId: uuid.optional(),
      sendAt: z.number().int(),
      text: z.string().max(8000).optional(),
      cipher: z.string().max(64000).optional(),
      mentions: z.array(uuid).max(50).optional(),
      mentionsChannel: z.boolean().optional(),
      threadId: uuid.optional(),
      alsoChannel: z.boolean().optional(),
      attachments: z.array(uuid).max(10).optional(),
    }),
    result: z.object({ id: uuid, sendAt: z.number().int() }),
  },
  {
    action: "chat.schedule.cancel",
    summary: "Take back a message sent later",
    description: "One of your messages that has not gone yet.",
    input: z.object({ action: z.literal("chat.schedule.cancel"), id: uuid }),
    result: okResult,
  },
  {
    action: "chat.remind",
    summary: "Remind me of a chat message later",
    description: "At `at` (epoch milliseconds, one minute to a year ahead) you get a notification (inbox and push) that opens the message – only while you may still read it. At most 200 open reminders.",
    input: z.object({ action: z.literal("chat.remind"), messageId: uuid, at: z.number().int() }),
    result: z.object({ id: uuid, at: z.number().int() }),
  },
  {
    action: "chat.receipts",
    summary: "Read receipts in direct conversations",
    description: "Off: you neither show the others how far you read nor see how far they did (conversation `receipts`). On by default.",
    input: z.object({ action: z.literal("chat.receipts"), on: z.boolean() }),
    result: z.object({ receipts: z.boolean() }),
  },
  // Scheduled meetings (#953, lib/scheduling/). Full members of the
  // workspace only; off until the owners switch it on (workspace.modules
  // turnOn ["scheduling"]); guest links need "guestlinks" as well.
  {
    action: "scheduling.create",
    summary: "Plan a meeting",
    description:
      "A meeting at `start` (local time `YYYY-MM-DDTHH:MM`) in `timeZone` (IANA) for `duration` minutes, optionally a series (`rule`: `freq` daily/weekly/monthly/yearly, `interval`, `until` or `count`, `exclude`). `members`: user ids of full members of the workspace; `emails`: addresses without an account (needs SMTP, 400 otherwise) – they answer through a signed link in their mail and are kept only while the meeting exists and at most 30 days after its end. Everyone invited gets a notification (kind `meeting`) and an e-mail with an iCalendar file (`METHOD:REQUEST`, the meeting's UID, `SEQUENCE`). `spaceId`: the agenda and minutes page is made there from a template (you need edit rights; a series gets a series page and each occurrence its own page once it starts or is opened). `poll`: 2–20 proposed local times instead of one – the meeting waits for the vote (`scheduling.vote`, `scheduling.decide`). `calendar`: a calendar view the meeting was planned in – a record for it is added there. `guestLink`: create a guest link right away (also done when addresses are invited and guest links are on). `remindMin`: the reminder before each start (default 10, 0: none); with `allDay` (since 0.18.0) `-540` is the morning of the day at 9:00 and `360` the evening before at 18:00, both in each person's own time zone (default and any other value: none). `allDay` (since 0.17.1): the whole day of `start` in `timeZone` – `duration` is ignored, there is no call or guest link, it blocks nobody's time, and the calendar file carries dates only; not for a poll. `room`: a meeting room for its times (since 0.16.0, `GET /api/rooms`; 409 when it is taken, as `POST /api/rooms/booking`). Returns the meeting as `GET /api/scheduling/meeting` shows it.",
    input: z.object({
      action: z.literal("scheduling.create"),
      workspaceId: uuid,
      spaceId: uuid.nullable().optional(),
      title: z.string().min(1).max(200),
      agenda: z.string().max(5000).optional(),
      start: z.string(),
      timeZone: z.string().max(100),
      duration: z.number().int().min(5).max(1440),
      allDay: z.boolean().optional(),
      rule: z.object({ freq: z.enum(["daily", "weekly", "monthly", "yearly"]), interval: z.number().int(), until: z.string().optional(), count: z.number().int().optional(), exclude: z.array(z.string()).optional() }).nullable().optional(),
      members: z.array(uuid).max(100).optional(),
      emails: z.array(z.object({ email: z.string(), name: z.string().max(120).optional() })).max(50).optional(),
      remindMin: z.number().int().min(-540).max(10080).optional(),
      poll: z.array(z.string()).min(2).max(20).optional(),
      calendar: z.object({ pageId: uuid, viewId: z.string() }).optional(),
      guestLink: z.boolean().optional(),
      room: z.object({ id: uuid, show: z.boolean().optional(), skipTaken: z.boolean().optional() }).nullable().optional(),
    }),
    result: z.object({ id: uuid }).passthrough(),
  },
  {
    action: "scheduling.update",
    summary: "Change a meeting",
    description:
      "Organiser and moderators (who may edit the meeting's space; without a space the workspace's owners and editors). A new time, title or agenda sends everyone an update (`SEQUENCE` + 1, same UID); a new time asks everyone to answer again. `members` and `emails` replace the lists: new people are invited, removed ones get a cancellation (`METHOD:CANCEL`) and removed addresses are deleted – their links stop working. `room` (since 0.16.0): another meeting room, null gives it back; left out, the booking follows a new time – 409 when the room is taken then. `allDay` (since 0.17.1): a whole day, or a time again; a guest link goes with it. `remindMin`: as in `scheduling.create`.",
    input: z.object({ action: z.literal("scheduling.update"), meetingId: uuid, room: z.object({ id: uuid, show: z.boolean().optional(), skipTaken: z.boolean().optional() }).nullable().optional(), title: z.string().max(200).optional(), agenda: z.string().max(5000).optional(), start: z.string().optional(), timeZone: z.string().optional(), duration: z.number().int().optional(), allDay: z.boolean().optional(), rule: z.unknown().optional(), members: z.array(uuid).optional(), emails: z.array(z.object({ email: z.string(), name: z.string().optional() })).optional(), remindMin: z.number().int().optional() }),
    result: z.object({ id: uuid }).passthrough(),
  },
  {
    action: "scheduling.cancel",
    summary: "Cancel a meeting or one occurrence",
    description:
      "Moderators. Without `occurrence`: everyone gets a cancellation (`METHOD:CANCEL`), the meeting is deleted with its invited addresses, the record of a calendar view goes to its trash; minutes pages stay. With `occurrence` (its start, epoch ms) of a series: only that one is skipped (`EXDATE`) and announced with its `RECURRENCE-ID`.",
    input: z.object({ action: z.literal("scheduling.cancel"), meetingId: uuid, occurrence: z.number().int().optional() }),
    result: z.object({ ok: z.boolean() }).passthrough(),
  },
  {
    action: "scheduling.respond",
    summary: "Answer a meeting invitation",
    description: "Members invited answer `accepted`, `tentative` or `declined` (addresses answer through their link, `POST /api/meet/respond`). Who accepted (or tentatively) shows as “im Meeting” while it runs.",
    input: z.object({ action: z.literal("scheduling.respond"), meetingId: uuid, response: z.enum(["accepted", "declined", "tentative"]) }),
    result: z.object({ id: uuid }).passthrough(),
  },
  {
    action: "scheduling.vote",
    summary: "Vote on the proposed times",
    description: "Members invited to a meeting whose time is being voted on: `votes` maps slot ids to `yes`, `maybe` or `no`.",
    input: z.object({ action: z.literal("scheduling.vote"), meetingId: uuid, votes: z.record(z.string(), z.enum(["yes", "maybe", "no"])) }),
    result: z.object({ id: uuid }).passthrough(),
  },
  {
    action: "scheduling.decide",
    summary: "Pick the time of a poll",
    description: "Moderators: the meeting gets this slot's time, the votes go and the invitations with their calendar files are sent.",
    input: z.object({ action: z.literal("scheduling.decide"), meetingId: uuid, slotId: uuid }),
    result: z.object({ id: uuid }).passthrough(),
  },
  {
    action: "scheduling.minutes",
    summary: "The minutes page of an occurrence",
    description: "The page of a single meeting, or of a series' occurrence (`occurrence`: its start, epoch ms; default the next) – made from the template under the series page when it does not exist yet. `pageId` null: the meeting has no space for pages, or no occurrence starts then.",
    input: z.object({ action: z.literal("scheduling.minutes"), meetingId: uuid, occurrence: z.number().int().optional() }),
    result: z.object({ pageId: uuid.nullable() }),
  },
  {
    action: "scheduling.actions",
    summary: "Take over action items as records",
    description: "The open tasks of one of the meeting's minutes pages become records of a database you may add to (`databaseId`), each task once; the records link back to the meeting.",
    input: z.object({ action: z.literal("scheduling.actions"), meetingId: uuid, pageId: uuid, databaseId: uuid }),
    result: z.object({ created: z.array(z.object({ text: z.string(), rowId: uuid })) }),
  },
  {
    action: "scheduling.guestLink",
    summary: "A meeting's guest link",
    description:
      "Moderators, while guest links are on for the workspace (403 otherwise). `on`: a link (kept when there is one), `new`: a new one – every earlier link stops working and waiting guests go, `off`: none. `share`: the token of a share link of the workspace whose page guests may see beside the call (null: none). Guests come into a waiting room and join only the meeting's call (audio, video, screen) once let in; never the chat, nothing else of the workspace.",
    input: z.object({ action: z.literal("scheduling.guestLink"), meetingId: uuid, mode: z.enum(["on", "new", "off"]), share: uuid.nullable().optional() }),
    result: z.object({ url: z.string().nullable(), share: z.string().nullable() }),
  },
  {
    action: "scheduling.guest",
    summary: "Admit or send away a guest",
    description: "Moderators: `allow` lets a guest from the waiting room in; false refuses them or takes them out of the call at once.",
    input: z.object({ action: z.literal("scheduling.guest"), meetingId: uuid, guestId: uuid, allow: z.boolean() }),
    result: z.object({ guests: z.array(z.object({ id: uuid, name: z.string(), since: z.number(), state: z.string() })) }),
  },
  {
    action: "scheduling.freebusy",
    summary: "Show your busy times in finding a time",
    description: "`off`: nobody sees when you are busy (not even that you are free) – `GET /api/scheduling/freebusy` says `shared: false` for you. On by default; only busy blocks are ever shown, never titles.",
    input: z.object({ action: z.literal("scheduling.freebusy"), off: z.boolean() }),
    result: z.object({ off: z.boolean() }),
  },
  // Booking pages (#1655, lib/appointments/). Each person's own page; full
  // members only, off until the owners switch "appointments" on.
  {
    action: "appointments.page",
    summary: "Change your booking page",
    description:
      "Since 0.17.0. Your own page in this workspace, made with the first change. `slug`: the end of its address `/book/<slug>` (small letters, digits and single hyphens, at least three characters, 409 when taken; links with the old one stop working). `title`: the name on the page (empty: yours), `intro`: a welcome text. `enabled`: on – needs an instance that can send e-mail and the right to publish – or off, then the page does not exist for visitors; what is booked stays. `websites`: the websites that may show the page in a frame (`https://…` without a path, `http` for localhost only; empty, the default: none).",
    input: z.object({ action: z.literal("appointments.page"), workspaceId: uuid, slug: z.string().max(60).optional(), title: z.string().max(120).optional(), intro: z.string().max(APPOINTMENT_LIMITS.intro).optional(), enabled: z.boolean().optional(), websites: bookingWebsites.optional() }),
    result: z.object({ slug: z.string(), title: z.string(), intro: z.string(), enabled: z.boolean(), websites: z.array(z.string()), url: z.string() }),
  },
  {
    action: "appointments.create",
    summary: "Add an appointment type",
    description:
      "Since 0.17.0. One kind of appointment on your booking page. `duration` in minutes; `weekly`: free times per weekday (`1` Monday to `7` Sunday) as `[from, to]` in `timeZone` (IANA), `exceptions`: other times on single days (none: nothing is free); `bufferBefore`/`bufferAfter`, `notice` in minutes, `horizon` in days, `perDay` (0: no limit). `place.kind`: `call` (a Flowplan call with a guest link, needs calls and guest links), `link`, `phone` (without a number the visitor is asked for theirs) or `address`; `value` is only told once the appointment is firm. `roomId`: a meeting room booked with it. `questions`: up to ten. `confirm`: firm only after the click in the e-mail (default true), the time is held for 15 minutes. `reminders`: e-mails to the visitor, minutes before the start. `enabled`: true, on the page (default), `\"link\"`, only one-time links (`appointments.link`) open it and its public address does not exist, or false, off. `teamId`: a type of a team page you manage, `together`: booked with all of its `hosts` at once instead of the next free one in turn, `hosts`: members of the page with a `priority` (0 later, 1 normal, 2 first; everybody when left out). `contact`: `{ pageId }` of a database with an e-mail property you may write to, in which visitors are entered once each by their e-mail address, with the rights of whoever has the appointment (null, the default: nobody is entered). What is left out has its default; `slug` is made from the name.",
    input: z.object({ action: z.literal("appointments.create"), workspaceId: uuid, teamId: uuid.optional(), together: z.boolean().optional(), hosts: teamHosts.optional(), name: z.string().min(1).max(120), slug: z.string().max(60).optional(), enabled: typeOpen.optional(), ...appointmentConfig }),
    result: teamType,
  },
  {
    action: "appointments.update",
    summary: "Change an appointment type",
    description: "Since 0.17.0. The fields of `appointments.create`, each optional; a list or object replaces the whole one. `position` orders the page. What is already booked keeps its length and place.",
    input: z.object({ action: z.literal("appointments.update"), typeId: uuid, together: z.boolean().optional(), hosts: teamHosts.optional(), name: z.string().min(1).max(120).optional(), slug: z.string().max(60).optional(), enabled: typeOpen.optional(), position: z.number().int().min(0).max(1000).optional(), ...appointmentConfig }),
    result: teamType,
  },
  {
    action: "appointments.delete",
    summary: "Delete an appointment type",
    description: "Since 0.17.0. What is booked stays booked; times held but not confirmed are free again.",
    input: z.object({ action: z.literal("appointments.delete"), typeId: uuid }),
    result: z.object({ ok: z.boolean() }),
  },
  {
    action: "appointments.calendars",
    summary: "Choose the calendars of your booking page",
    description:
      "Since 0.17.0. Calendars of your connected accounts (Google, Microsoft 365, CalDAV); the choice holds in every workspace. `busy`: the whole list of calendars whose busy times cannot be booked – only start and end are read and kept. `target`: the calendar bookings are entered in, moved and deleted with the meeting; null for none, then they come by e-mail. 409 when the account has not allowed it yet: accounts are connected and allowed more in the browser only. Returns `accounts` and `calendars` (`failing`: not reached at the moment, `closed`: for more than an hour, nothing can be booked).",
    input: z.object({ action: z.literal("appointments.calendars"), busy: z.array(calendarChoice).max(30).optional(), target: calendarChoice.nullable().optional() }),
    result: z.object({ off: z.boolean(), providers: z.array(z.string()), accounts: z.array(z.object({}).passthrough()), calendars: z.array(z.object({}).passthrough()) }),
  },
  {
    action: "appointments.calendarAnswer",
    summary: "Decide about a booking changed in your calendar",
    description:
      "Since 0.17.0. Its event was deleted or moved in your calendar (`question` of the booking in `GET /api/scheduling/appointments`); until you answer, the booking stays as it is. `cancel`: the booking, its visitor gets an e-mail. `move`: the booking to the time in the calendar, given as `start` as you saw it. `keep`: the booking stays and its event is put back. 409 when the calendar changed again.",
    input: z.object({ action: z.literal("appointments.calendarAnswer"), bookingId: uuid, answer: z.enum(["cancel", "move", "keep"]), start: z.number().int().optional() }),
    result: z.object({ ok: z.boolean() }),
  },
  {
    action: "appointments.link",
    summary: "Create a link for a single booking",
    description:
      "Since 0.17.0. An address that books one of your appointment types once, for `days` (1 to 365, 30 by default). A firm booking uses it up, a held one blocks it meanwhile, a cancelled one frees it until its end. `note` is only for you. The address is in this answer only: Flowplan stores a hash of it.",
    input: z.object({ action: z.literal("appointments.link"), typeId: uuid, days: z.number().int().min(1).max(APPOINTMENT_LIMITS.linkDays).optional(), note: z.string().max(120).optional() }),
    result: z.object({ id: uuid, url: z.string(), expires: z.number().int() }),
  },
  {
    action: "appointments.linkDelete",
    summary: "Withdraw a link for a single booking",
    description: "Since 0.17.0. `linkId` from `links` in `GET /api/scheduling/appointments`. A time held through it is free again; what is booked stays booked.",
    input: z.object({ action: z.literal("appointments.linkDelete"), linkId: uuid }),
    result: z.object({ ok: z.boolean() }),
  },
  {
    action: "appointments.noShow",
    summary: "Mark a past booking as “did not show up”",
    description: "Since 0.17.0. A booking of yours that is over, while its visitor's details are kept (30 days); `noShow: false` undoes it. Where the type's `noShowMail` is on, the e-mail goes out at `mailAt`, ten minutes later, and at most once.",
    input: z.object({ action: z.literal("appointments.noShow"), bookingId: uuid, noShow: z.boolean() }),
    result: z.object({ ok: z.boolean(), mailAt: z.number().int().nullable() }),
  },
  // Team booking pages (#1656).
  {
    action: "appointments.team",
    summary: "Create or change a team booking page",
    description:
      "Since 0.17.0. With `workspaceId` and `title` a new page, still off: owners of the workspace only. With `teamId` a page you manage. `slug`, `intro`, `websites` and `enabled` as in `appointments.page`; `people`: visitors see the members' names and pictures (off by default: the page names nobody before a booking). Its types come with `appointments.create` and `teamId`, its settings from `GET /api/scheduling/appointments?team=`.",
    input: z.object({ action: z.literal("appointments.team"), workspaceId: uuid.optional(), teamId: uuid.optional(), title: z.string().min(1).max(120).optional(), slug: z.string().max(60).optional(), websites: bookingWebsites.optional(), intro: z.string().max(APPOINTMENT_LIMITS.intro).optional(), enabled: z.boolean().optional(), people: z.boolean().optional() }),
    result: z.object({ id: uuid, slug: z.string(), title: z.string(), intro: z.string(), enabled: z.boolean(), people: z.boolean(), url: z.string() }),
  },
  {
    action: "appointments.teamDelete",
    summary: "Delete a team booking page",
    description: "Since 0.17.0. Owners of the workspace only. Its types and links go with it; what is booked stays with the members it is with.",
    input: z.object({ action: z.literal("appointments.teamDelete"), teamId: uuid }),
    result: z.object({ ok: z.boolean() }),
  },
  {
    action: "appointments.teamMember",
    summary: "Ask a member to join a team booking page",
    description:
      "Since 0.17.0. `hosts: true` asks a full member of the workspace; they can be booked once they agree themselves (`appointments.teamAnswer`; adding yourself is a yes). `hosts: false` takes them off the page and its types, upcoming bookings stay with them. `manages`: may change the page – owners only. Nobody sees through the page when somebody else is busy.",
    input: z.object({ action: z.literal("appointments.teamMember"), teamId: uuid, userId: uuid, hosts: z.boolean().optional(), manages: z.boolean().optional() }),
    result: z.object({ ok: z.boolean() }),
  },
  {
    action: "appointments.teamAnswer",
    summary: "Agree to be on a team booking page, or leave it",
    description: "Since 0.17.0. Only for yourself. `agree: false` also leaves a page you had agreed to; your upcoming bookings stay with you until they are handed over.",
    input: z.object({ action: z.literal("appointments.teamAnswer"), teamId: uuid, agree: z.boolean() }),
    result: z.object({ ok: z.boolean() }),
  },
  {
    action: "appointments.host",
    summary: "Hand a team's booking to another member",
    description:
      "Since 0.17.0. For the members a booking is with and for who manages its page. `from`: whose place is taken (yourself, else its first host), `to`: who takes it, null for whoever is free and next in turn. Only to somebody who agreed to the page and is free at that time; 400 or 409 with the same sentence whatever the reason. The visitor's calendar event changes, there is no second one.",
    input: z.object({ action: z.literal("appointments.host"), bookingId: uuid, from: uuid.optional(), to: uuid.nullable().optional() }),
    result: z.object({ ok: z.boolean(), host: z.object({ id: uuid, name: z.string() }) }),
  },
  {
    action: "appointments.cancel",
    summary: "Cancel a booking",
    description: "Since 0.17.0. An upcoming booking of yours, or of a team page as far as you may cancel its meeting (`bookingId` from `GET /api/scheduling/bookings`). The visitor gets an e-mail at once. 409 when it is over or already cancelled.",
    input: z.object({ action: z.literal("appointments.cancel"), bookingId: uuid }),
    result: z.object({ ok: z.boolean() }),
  },
  {
    action: "chat.status",
    summary: "Set your chat status",
    description: "An emoji and a short text (up to 100 characters) the full members of your workspaces see next to your name, with an optional end (`expiresAt`, epoch milliseconds, up to a year ahead). Both empty or null clears it.",
    input: z.object({ action: z.literal("chat.status"), emoji: z.string().max(32).nullable().optional(), text: z.string().max(100).nullable().optional(), expiresAt: z.number().int().nullable().optional() }),
    result: chatOwnStatus,
  },
  {
    action: "chat.dnd",
    summary: "Do not disturb",
    description: "Until `until` (epoch milliseconds, up to a year ahead; null: off) no push notifications reach you and calls ring without a sound and without a push; the inbox still collects everything.",
    input: z.object({ action: z.literal("chat.dnd"), until: z.number().int().nullable() }),
    result: chatOwnStatus,
  },
  {
    action: "chat.quiet",
    summary: "Quiet hours",
    description: "Every day from `from` to `to` (minutes after midnight in `timeZone`, an IANA zone; across midnight when `from` is later) do not disturb applies. null: none.",
    input: z.object({ action: z.literal("chat.quiet"), quiet: z.object({ from: z.number().int().min(0).max(1439), to: z.number().int().min(0).max(1439), timeZone: z.string().max(64) }).nullable() }),
    result: chatOwnStatus,
  },
  {
    action: "chat.typing",
    summary: "Say that you are writing in a conversation",
    description: "`on: true` while you type (at most every 3 s), `on: false` when you stop; `threadId`: in that message's thread. The people who may read the conversation see “… is typing” for 6 s after the last word – only your id goes out, never text. Needs the rights of `chat.send`. Kept in memory only; nothing is passed on when you switched it off (`chat.showTyping`) or say it more than 40 times a minute (`sent: false`).",
    input: z.object({ action: z.literal("chat.typing"), channelId: uuid, threadId: uuid.nullable().optional(), on: z.boolean() }),
    result: z.object({ sent: z.boolean() }),
  },
  {
    action: "chat.showTyping",
    summary: "Show the others when you are writing",
    description: "Off: `chat.typing` passes nothing on – nobody sees that you are writing. On by default; `GET /api/chat/channels` says `showTyping`.",
    input: z.object({ action: z.literal("chat.showTyping"), on: z.boolean() }),
    result: z.object({ showTyping: z.boolean() }),
  },
  // Incoming webhooks (#1234, lib/chat-webhooks.ts).
  {
    action: "chat.webhook.create",
    summary: "Create an incoming chat webhook",
    description:
      "Since 0.15.0 (#1234). Channel admins of a channel (not a direct conversation, not in an end-to-end encrypted space, not archived; 409 otherwise) make a Slack-compatible address external tools post to: `POST /api/chat/webhooks/{token}`. `url` is shown this once – only a hash of its token is stored. `name` (1–80 characters) is what its messages show unless the payload sends `username`. At most 20 per channel (409). In the activity log.",
    input: z.object({ action: z.literal("chat.webhook.create"), channelId: uuid, name: z.string().min(1).max(80) }),
    result: z.object({ webhook: z.record(z.string(), z.unknown()), url: z.string() }),
  },
  {
    action: "chat.webhook.regenerate",
    summary: "Give an incoming chat webhook a new address",
    description: "Since 0.15.0 (#1234). Channel admins only. A new token: the old address answers 403 `invalid_token` at once; `url` is shown this once. In the activity log.",
    input: z.object({ action: z.literal("chat.webhook.regenerate"), webhookId: uuid }),
    result: z.object({ webhook: z.record(z.string(), z.unknown()), url: z.string() }),
  },
  {
    action: "chat.webhook.revoke",
    summary: "Revoke an incoming chat webhook",
    description: "Since 0.15.0 (#1234). Channel admins only. The address stops working; the messages it posted stay. Webhooks also go with their channel. In the activity log.",
    input: z.object({ action: z.literal("chat.webhook.revoke"), webhookId: uuid }),
    result: okResult,
  },
];
const otherActions = commandActionNames.filter((name) => !commandActions.some((a) => a.action === name));
export const commandSchemaName = (action: string) =>
  "Command" + action.split(".").map((part) => part[0].toUpperCase() + part.slice(1)).join("");

// ---- Request and response schemas ----

const webhookEventSchema = z.enum(noticeEvents);
const webhookFormatSchema = z
  .enum(chatFormats)
  .describe("json: the signed event envelope (WebhookDelivery); slack: Block Kit for an Incoming Webhook or chat.postMessage; matrix: a room webhook or the Matrix client API; teams: an Adaptive Card for an Incoming Webhook / Workflow; discord: embeds for a Discord webhook");
const webhookTemplatesSchema = templatesSchema.describe(
  "Message text per event for chat formats, with the placeholders {title}, {actor}, {page}, {changes}, {url}, {text}, {date}, {count} and Markdown (**bold**, _italic_, `code`, [text](url), - lists, > quotes); missing events use the default text",
);
const webhookConfigSchema = hookConfigSchema
  .partial()
  .describe("language of chat messages; digestTime (HH:MM) and timeZone of the daily digest; matrixRoom for the Matrix client API; slackChannel (channel ID) for a Slack bot token");
const webhookCredentialsSchema = z
  .object({
    token: z.string().min(8).max(500).optional().describe("Matrix access token (url is then the homeserver) or Slack bot token (xoxb-…, sent via chat.postMessage)"),
    signingSecret: z.string().min(8).max(200).optional().describe("Slack signing secret: thread replies come back as comments (Event Subscriptions URL: repliesUrl)"),
  })
  .describe("Stored encrypted, never returned");
export const webhookCreateSchema = z.object({
  workspaceId: uuid,
  url: z.string().max(2000).describe("Public HTTPS address (FLOWPLAN_WEBHOOK_ALLOW_PRIVATE=true allows internal ones)"),
  events: z.array(webhookEventSchema).min(1),
  pageId: uuid.nullable().optional().describe("Only events of this database"),
  format: webhookFormatSchema.optional(),
  templates: webhookTemplatesSchema.optional(),
  config: webhookConfigSchema.optional(),
  credentials: webhookCredentialsSchema.optional(),
});
export const webhookUpdateSchema = webhookCreateSchema.extend({
  id: z.string().max(60),
  url: z.string().max(2000).optional().describe("A new address (checked again); left out: unchanged"),
  credentials: webhookCredentialsSchema.nullable().optional().describe("Left out: unchanged; null: removed; given: the parts replace the stored ones"),
});
export const markdownExportSchema = z
  .object({
    pageId: uuid.optional().describe("The page to export (or spaceId)"),
    spaceId: uuid.optional().describe("A whole space as ZIP (or pageId)"),
    format: z.enum(["markdown", "zip"]),
    includeSubpages: z.boolean().default(false),
    rowId: uuid.optional().describe("One record of a database page"),
    history: z.boolean().default(false).describe("Include the version history"),
  })
  .describe("Exactly one of pageId and spaceId.");
const mcpRequest = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string().describe("initialize, tools/list, tools/call, resources/read, prompts/list, …"),
  params: z.record(z.string(), z.unknown()).optional(),
});

// The mobile widget API: one configuration schema per kind, one body per action.
const widgetName = (name: string) => name.replace(/(^|[.-])(\w)/g, (_, __, c: string) => c.toUpperCase());
const widgetSchemas: Record<string, Json> = {
  ...Object.fromEntries(widgetKinds.map((kind) => [`WidgetConfig${widgetName(kind)}`, { ...jsonSchema(widgetConfigs[kind]), description: `Configuration of a \`${kind}\` widget.` }])),
  ...Object.fromEntries(
    widgetActions.map((action) => {
      const schema = jsonSchema(actionSchemas[action]);
      const properties = { action: { type: "string", const: action }, ...((schema.properties as Json) || {}) };
      return [`WidgetAction${widgetName(action)}`, { ...schema, properties, required: ["action", ...((schema.required as string[]) || [])] }];
    }),
  ),
  WidgetDataRequest: {
    ...jsonSchema(dataRequestSchema),
    description: `Up to ${MAX_WIDGETS} widgets in one request. \`config\` follows the WidgetConfig schema of its \`kind\` (e.g. WidgetConfigTasks); \`today\` and \`zone\` are the phone's day and IANA time zone, \`lang\` de, en or fr.`,
  },
  WidgetDataResponse: {
    type: "object",
    properties: {
      at: { type: "integer", description: "Server time (ms)" },
      today: { type: "string", format: "date" },
      zone: { type: "string" },
      widgets: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: ["string", "null"], description: "The `id` sent with the widget" },
            kind: { type: "string", enum: [...widgetKinds] },
            ok: { type: "boolean" },
            data: { type: "object", additionalProperties: true, description: `The widget's data: at most ${MAX_ITEMS} items and about ${MAX_WIDGET_BYTES} bytes (\`truncated: true\` when shortened). Pages behind a journal PIN answer \`locked: true\`, end-to-end encrypted ones \`encrypted: true\`, without content.` },
            status: { type: "integer", description: "HTTP status of a widget that failed (403, 404 …)" },
            error: { type: "string" },
            theme: {
              type: "object",
              description:
                "The colours of the workspace the widget's content belongs to (person-wide widgets: the workspace used last): its accent for light and dark mode and the text colour on it, contrast-checked like the web app; Flowplan's own colours (the app's Flowplan blue) for a workspace without an accent or a person who chose Flowplan's look. `instance` (#1147): the instance branding's accent on the request's host, derived the same way, or null without one. A refused refresh (401, 429 …) carries `theme` next to `error` as well.",
              properties: {
                workspaceId: { type: ["string", "null"] },
                accent: { type: "string", pattern: "^#[0-9a-f]{6}$" },
                accentDark: { type: "string", pattern: "^#[0-9a-f]{6}$" },
                onAccent: { type: "string", pattern: "^#[0-9a-f]{6}$" },
                onAccentDark: { type: "string", pattern: "^#[0-9a-f]{6}$" },
                instance: {
                  type: ["object", "null"],
                  properties: {
                    accent: { type: "string", pattern: "^#[0-9a-f]{6}$" },
                    accentDark: { type: "string", pattern: "^#[0-9a-f]{6}$" },
                    onAccent: { type: "string", pattern: "^#[0-9a-f]{6}$" },
                    onAccentDark: { type: "string", pattern: "^#[0-9a-f]{6}$" },
                  },
                  required: ["accent", "accentDark", "onAccent", "onAccentDark"],
                },
              },
              required: ["workspaceId", "accent", "accentDark", "onAccent", "onAccentDark"],
            },
          },
          required: ["id", "kind", "ok"],
        },
      },
    },
    required: ["at", "today", "zone", "widgets"],
  },
  WidgetAction: { oneOf: widgetActions.map((action) => ref(`WidgetAction${widgetName(action)}`)), discriminator: { propertyName: "action" } },
};

const schemas: Record<string, Json> = {
  ...widgetSchemas,
  ErrorResponse: {
    type: "object",
    description: "Every error answer. `error` is a sentence in the reader's language (German by default, English with Accept-Language).",
    properties: {
      error: { type: "string" },
      details: { type: "array", items: { type: "string" }, description: "Validation messages (400)" },
      code: {
        type: "string",
        description:
          "Set on refusals of the Idempotency-Key: `idempotency_key_invalid` (400), `idempotency_key_reused` (422, the key was used for another request), `idempotency_in_progress` (409, try again after `Retry-After`), `idempotency_already_applied` (409, the answer is not kept – it held a secret or was larger than 64 KB).",
      },
    },
    required: ["error"],
  },
  Ok: jsonSchema(okResult),
  Created: jsonSchema(idResult),
  Workspace: {
    type: "object",
    properties: {
      id: { type: "string", format: "uuid" },
      name: { type: "string" },
      icon: { type: "string" },
      role: { type: "string", enum: ["owner", "editor", "viewer"], description: "Your role" },
      guest: { type: "integer", description: "1 when you only see pages shared with you" },
    },
    required: ["id", "name", "icon", "role"],
  },
  Space: {
    type: "object",
    properties: {
      id: { type: "string", format: "uuid" },
      workspace_id: { type: "string", format: "uuid" },
      name: { type: "string" },
      icon: { type: "string" },
      icon_color: { type: "string" },
      library: { type: "integer", enum: [0, 1], description: "1: shown as a library (books, chapters, pages); its name in the sidebar opens the library" },
      visibility: { type: "string", enum: ["team", "private"] },
      owner_id: { type: "string", format: "uuid" },
      deleted_at: { type: ["string", "null"] },
      parent_id: { type: ["string", "null"], format: "uuid", description: "A sub-space: the space it sits in (null: a top-level space). Its `visibility` team inherits the parent's access, private has its own." },
      description: { type: "string", description: "A sub-space's description on its overview page" },
      overview: { type: "string", enum: ["wiki", "cards", "list", "page"], description: "How a sub-space's overview page shows" },
      overview_page: { type: ["string", "null"], format: "uuid", description: "The page shown as overview with `overview: page`" },
      pinned: { type: "string", description: "JSON list of the IDs of the pinned pages of the overview" },
      card_fields: { type: ["string", "null"], description: "JSON of what the overview's cards show (`tags`, `date`, `properties`); null: the tags and the date changed" },
      page_mode: { type: ["string", "null"], enum: ["read", "edit", null], description: "How documents and records in the space open in the web app for everyone (`pageMode` of `space.update`); null: as in each person's settings" },
    },
    required: ["id", "workspace_id", "name", "icon", "visibility", "owner_id"],
  },
  LibraryOverview: (() => {
    const brief = { id: { type: "string", format: "uuid" }, title: { type: "string" }, icon: { type: "string" }, kind: { type: "string" }, updatedAt: { type: "string" } };
    const shelf = {
      type: "object",
      properties: {
        id: { type: "string", format: "uuid" },
        name: { type: "string" },
        icon: { type: "string" },
        iconColor: { type: "string" },
        visibility: { type: "string", enum: ["team", "private"] },
        pages: { type: "integer", description: "Pages of all its books" },
        canManage: { type: "boolean", description: "You may change who can see the shelf (the space's access)" },
        books: {
          type: "array",
          items: {
            type: "object",
            properties: { ...brief, cover: { type: "string" }, pages: { type: "integer" }, chapters: { type: "integer" }, updatedAt: { type: ["string", "null"] } },
            required: ["id", "title", "icon", "kind", "pages", "chapters"],
          },
        },
      },
      required: ["id", "name", "visibility", "pages", "canManage", "books"],
    };
    return {
      type: "object",
      properties: {
        personal: { type: "array", items: shelf, description: "Your own private library spaces and the sub-spaces with their access" },
        shared: { type: "array", items: shelf, description: "Team library spaces and private ones shared with you" },
        continueReading: {
          type: "array",
          items: {
            type: "object",
            properties: {
              spaceId: { type: "string", format: "uuid" },
              book: { type: "object", properties: brief },
              page: { type: "object", properties: brief },
              position: { type: "integer", description: "Place of the page in the book's reading order (1 = the book's own page)" },
              total: { type: "integer" },
              visitedAt: { type: "string", format: "date-time" },
            },
            required: ["spaceId", "book", "page", "position", "total", "visitedAt"],
          },
        },
      },
      required: ["personal", "shared", "continueReading"],
    };
  })(),
  LibrarySearch: (() => {
    const hit = {
      type: "object",
      properties: {
        id: { type: "string", format: "uuid", description: "The space (shelves) or page" },
        rowId: { type: "string", description: "A record of a database page" },
        title: { type: "string" },
        icon: { type: "string" },
        kind: { type: "string", description: "shelf, a page kind, row, comment or file" },
        spaceId: { type: "string", format: "uuid" },
        level: { type: "integer", description: "0 book, 1 chapter, 2 and more a page further down" },
        path: { type: "array", items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" } }, required: ["id", "title"] } },
        snippet: { type: "string" },
      },
      required: ["id", "title", "icon", "kind", "spaceId", "path"],
    };
    const list = { type: "array", items: hit };
    return {
      type: "object",
      properties: {
        query: { type: "string" },
        shelves: list,
        books: list,
        chapters: list,
        pages: list,
        total: { type: "object", properties: { shelves: { type: "integer" }, books: { type: "integer" }, chapters: { type: "integer" }, pages: { type: "integer" } }, required: ["shelves", "books", "chapters", "pages"] },
      },
      required: ["query", "shelves", "books", "chapters", "pages", "total"],
    };
  })(),
  Library: (() => {
    const entry = {
      id: { type: "string", format: "uuid" },
      title: { type: "string" },
      icon: { type: "string" },
      kind: { type: "string" },
      updatedAt: { type: "string" },
    };
    const page = { type: "object", properties: { ...entry, below: { type: "integer", description: "Pages below this one" } }, required: ["id", "title", "icon", "kind", "below"] };
    return {
      type: "object",
      properties: {
        space: { type: "object", properties: { id: { type: "string", format: "uuid" }, name: { type: "string" }, library: { type: "boolean" } }, required: ["id", "name", "library"] },
        books: {
          type: "array",
          items: {
            type: "object",
            properties: {
              ...entry,
              cover: { type: "string" },
              pages: { type: "integer", description: "Pages of the book, its own page included" },
              updatedAt: { type: ["string", "null"], description: "Latest change of a page of the book (UTC)" },
              chapters: { type: "array", items: { type: "object", properties: { ...page.properties, pages: { type: "array", items: page } }, required: [...page.required, "pages"] } },
            },
            required: ["id", "title", "icon", "kind", "pages", "chapters"],
          },
        },
      },
      required: ["space", "books"],
    };
  })(),
  Page: {
    type: "object",
    properties: {
      id: { type: "string", format: "uuid" },
      workspace_id: { type: "string", format: "uuid" },
      space_id: { type: "string", format: "uuid" },
      parent_id: { type: ["string", "null"], format: "uuid" },
      parent_row_id: { type: ["string", "null"], format: "uuid", description: "Below this record of the parent database (parent_id)" },
      title: { type: "string" },
      icon: { type: "string" },
      cover: { type: "string" },
      cover_position: { type: "number" },
      kind: { type: "string", enum: ["document", "database", "whiteboard", "journal", "dashboard", "notebook", "workflow", "folder"] },
      position: { type: "number" },
      deleted_at: { type: ["string", "null"] },
      created_by: { type: "string", format: "uuid" },
      updated_at: { type: "string" },
      locked: { type: "integer", description: "1 when locked" },
      public_token: { type: ["string", "null"] },
      full_width: { type: "integer" },
      full_width_below: { type: "integer", description: "1 when a folder shows the folders below it at full width as well" },
      caption_numbers: { type: "integer", description: "1 when captions of images, tables and code blocks are numbered" },
      icon_size: { type: "string", enum: ["", "small", "medium", "large"] },
      font: { type: "string" },
      journal_date: { type: ["string", "null"], description: "Day pages of a journal: YYYY-MM-DD" },
      protected_at: { type: ["string", "null"], description: "When the page was marked \"Protected\" (null: not marked). A protected page and everything below it is never delivered to an API token or MCP (423); its title stays visible in the page tree and in search." },
    },
    required: ["id", "workspace_id", "space_id", "parent_id", "title", "icon", "cover", "kind", "position", "deleted_at", "created_by", "updated_at", "locked", "public_token", "full_width", "font"],
  },
  Field: { ...jsonSchema(field), description: "A database property (column)." },
  View: { ...jsonSchema(view), description: "A view of a database (table, board, calendar, …)." },
  Database: {
    type: "object",
    properties: {
      page_id: { type: "string", format: "uuid" },
      fields: { type: "array", items: ref("Field") },
      views: { type: "array", items: ref("View") },
      version: { type: "integer", description: "Changes with every database.update" },
      recordLayout: { type: "object", additionalProperties: true },
      settings: { type: "object", additionalProperties: true },
    },
    required: ["page_id", "fields", "views", "version"],
  },
  Row: {
    type: "object",
    description: "A database record. `cells` maps property IDs to values: strings, numbers, booleans, option names, arrays of option names or record IDs, `YYYY-MM-DD` dates.",
    properties: {
      id: { type: "string", format: "uuid" },
      page_id: { type: "string", format: "uuid" },
      cells: { type: "object", additionalProperties: true },
      position: { type: "number" },
      created_at: { type: "string" },
      updated_at: { type: "string" },
      created_by: { type: "string", format: "uuid" },
      updated_by: { type: "string", format: "uuid" },
      version: { type: "integer", description: "Pass it with row.update (optimistic locking)" },
      number: { type: ["integer", "null"], description: "Running number in its database" },
      icon: { type: "string" },
      cover: { type: "string" },
      recurrence: { type: "string" },
      access: { type: "string", description: "Record permissions mode" },
      role: { type: "string", enum: ["owner", "editor", "viewer"], description: "Your role on this record" },
      preview: { type: "object", additionalProperties: true, description: "Preview of the record document (not the full content)" },
    },
    required: ["id", "page_id", "cells", "position", "created_at", "updated_at", "created_by", "updated_by", "version"],
  },
  Comment: {
    type: "object",
    properties: {
      id: { type: "string" },
      page_id: { type: "string", format: "uuid" },
      row_id: { type: ["string", "null"], format: "uuid" },
      author_id: { type: ["string", "null"] },
      name: { type: "string" },
      body: { type: "string" },
      resolved: { type: "integer" },
      created_at: { type: "string" },
      version: { type: "integer", description: "Counts the author's edits; `comment.edit` and `comment.delete` name it" },
      edited_at: { type: ["string", "null"], description: "When the author last edited the comment (null: never)" },
      locked: { type: "boolean", description: "Written under `lockComments` of its database (it stays so wherever the record goes and when the setting is off again), or a record's comment in a database with it: can't be edited or deleted" },
      removable: { type: "boolean", description: "Locked, and the reader is an owner of the workspace: `comment.remove` takes it" },
      removed: {
        type: "object",
        description: "Removed by an owner of the workspace (`comment.remove`): `body` is empty, no content or reactions",
        properties: { by: { type: "string", description: "The name of who removed it" }, at: { type: "string" } },
        required: ["by", "at"],
      },
      kind: { type: "string", enum: ["external_reply", "external_answer"], description: "Since 0.14.3 (#1093), read-only: absent for an internal note; `external_reply` a reply sent to the requester by e-mail, `external_answer` the requester's answer received by e-mail (no `author_id`; `name` is the sender). Both are always `locked`." },
      external: {
        type: "object",
        description: "An `external_answer`: `from` its sender (null once the database's retention cleared it), `original` the whole mail text when quoted history was stripped from `body`",
        properties: { from: { type: ["string", "null"] }, original: { type: "string" } },
        required: ["from"],
      },
      importedAuthor: { type: "string", description: "Since 0.16.0 (#1263): imported through the API (`comment.create` with `authorName`): the original author's name, shown as \"Name (imported)\"; `name` and `author_id` are the member who imported it" },
      internal: { type: "boolean", description: "Since 0.16.0 (#1285): an imported internal note (`internal: true` on `comment.create` or a note of `row.create`/`rows.import`); guests of the workspace never get it" },
      system: { type: "boolean", description: "Since 0.16.0 (#1285): an imported system line of the other tool" },
    },
    required: ["id", "page_id", "row_id", "name", "body", "resolved", "created_at"],
  },
  Member: {
    type: "object",
    properties: {
      id: { type: "string", format: "uuid" },
      name: { type: "string" },
      email: { type: "string" },
      disabled: { type: "integer" },
      avatar: { type: ["string", "null"] },
      role: { type: "string", enum: ["owner", "editor", "viewer"] },
      guest: { type: "integer" },
    },
    required: ["id", "name", "email", "role"],
  },
  Bootstrap: {
    type: "object",
    description: "Everything the workspace shell needs. Only the parts integrations use are described; the answer carries more.",
    properties: {
      user: { type: "object", properties: { id: { type: "string", format: "uuid" }, name: { type: "string" }, email: { type: "string" }, apiScope: { type: "string", enum: ["read", "write"] } }, required: ["id", "name", "email"] },
      workspaces: { type: "array", items: ref("Workspace") },
      workspace: ref("Workspace"),
      spaces: { type: "array", items: ref("Space") },
      pages: { type: "array", items: ref("Page"), description: "Pages you may read, outside the trash" },
      favorites: { type: "array", items: { type: "string", format: "uuid" } },
      members: { type: "array", items: ref("Member") },
      instance: { type: "object", properties: { name: { type: "string" }, announcement: { type: "string" } }, additionalProperties: true },
      dueTasks: { type: "integer", description: "My tasks: your open tasks and records due today or overdue (on `taskDay`)" },
      overdueTasks: { type: "integer", description: "Of `dueTasks`, those due before `taskDay`" },
      newTasks: { type: "integer", description: "Open tasks given to you by others since you last opened My tasks" },
      taskDay: { type: "string", format: "date", description: "The day `dueTasks` and `overdueTasks` count from: today in the time zone of the browser's `flowplan-zone` cookie, else the server's day" },
    },
    required: ["user", "workspaces", "workspace", "spaces", "pages", "favorites", "members"],
    additionalProperties: true,
  },
  PageData: {
    type: "object",
    description: "A page with its content. Documents carry `html`; databases `database`, `rows` and `related`; whiteboards `whiteboard`.",
    properties: {
      page: ref("Page"),
      role: { type: "string", enum: ["owner", "editor", "viewer"] },
      comments: { type: "array", items: ref("Comment") },
      snapshots: { type: "array", items: { type: "object", additionalProperties: true } },
      backlinks: { type: "array", items: { type: "object", additionalProperties: true } },
      html: { type: "string", description: "Documents and whiteboards: the content as HTML" },
      generation: { type: "string" },
      database: ref("Database"),
      rows: { type: "array", items: ref("Row"), description: "Databases: the records you may see. With `rows=slim` or `rows=window` slim (see the parameter `rows`); left out when `rowsDelta` is sent." },
      rowsCursor: { type: "string", description: "Only with `rows`: the state of the records in this answer; pass it as `rowsSince` to get only what changed since." },
      rowsDelta: {
        type: "object",
        description: "Only with `rowsSince`, instead of `rows`: the records changed or added since the cursor (slim), and the IDs of those removed – deleted, moved away or no longer visible to you.",
        properties: { changed: { type: "array", items: { type: "object", additionalProperties: true } }, removed: { type: "array", items: { type: "string", format: "uuid" } } },
        required: ["changed", "removed"],
      },
      rowsOmitted: { type: "boolean", description: "Only with `rows=none`, for a database: no `rows` were sent, whatever it holds." },
      rowsPaged: { type: "object", properties: { total: { type: "integer" } }, required: ["total"], description: "Only with `rows=window`, for a database above the threshold (10,000 records you can see): `rows` is empty – load windows with GET /api/pages/{pageId}/rows. `total`: the records you can see." },
      related: { type: "object", additionalProperties: { type: "array", items: ref("Row") }, description: "Rows of related databases by page ID. With `relatedSince` without the databases that did not change." },
      relatedTags: { type: "object", additionalProperties: { type: "string" }, description: "Since 0.18.0, only with `rows`: by page ID a tag of the state of a related database's records; pass them as `relatedSince` to get only the databases that changed. A database named here but not in `related` is unchanged." },
      textTag: { type: "string", description: "Since 0.18.0, only with `rows`: a tag of a document's text (`html` and `state`); pass it as `textSince` to get the text only when it changed." },
      relatedCreate: { type: "array", items: { type: "string", format: "uuid" }, description: "Since 0.16.0 (#1517): databases the relation properties point to in which the caller may create a record from its title (`row.create`)" },
      files: { type: "array", items: ref("FileInfo") },
      whiteboard: { type: "object", additionalProperties: true },
      locked: { type: "object", properties: { journalId: { type: "string", format: "uuid" }, title: { type: "string" }, icon: { type: "string" }, digits: { type: ["integer", "null"], description: "Digits of the PIN (null: set before the length was kept)" } }, description: "Present when a journal PIN hides the content" },
    },
    required: ["page", "role", "comments", "snapshots"],
    additionalProperties: true,
  },
  RowDocument: {
    type: "object",
    description: "A record with its document.",
    properties: { row: ref("Row"), html: { type: "string" }, generation: { type: "string" } },
    required: ["row"],
    additionalProperties: true,
  },
  FolderListing: {
    type: "object",
    properties: {
      pageId: { type: "string", format: "uuid" },
      pages: {
        type: "array",
        description: "Pages directly below the folder (first window only, not with `kind` or `person`)",
        items: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            title: { type: "string" },
            icon: { type: "string" },
            kind: { type: "string" },
            updatedAt: { type: "string" },
            files: { type: "integer", description: "Folders: how many files lie in it" },
          },
          required: ["id", "title", "icon", "kind", "updatedAt"],
        },
      },
      files: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            name: { type: "string" },
            mime: { type: "string" },
            size: { type: "integer" },
            url: { type: "string", description: "`/api/files/<id>`; stays the same when the file is moved or renamed" },
            kind: { type: "string", enum: ["image", "video", "audio", "pdf", "model", "other"] },
            createdAt: { type: "string" },
            createdBy: { oneOf: [{ type: "object", properties: { id: { type: "string" }, name: { type: "string" } }, required: ["id", "name"] }, { type: "null" }], description: "null also for a file somebody without an account sent (`sentBy`)" },
            sentBy: {
              type: "object",
              description: `Since 0.17.0: sent through a link to collect files. \`name\` and \`email\` as they were given, only for those who may edit the folder, otherwise empty; the address is deleted ${COLLECT_EMAIL_DAYS} days after the visitor's last file.`,
              properties: { name: { type: "string" }, email: { type: "string" } },
              required: ["name", "email"],
            },
          },
          required: ["id", "name", "mime", "size", "url", "kind", "createdAt", "createdBy"],
        },
      },
      total: { type: "integer", description: "Files that match" },
      sent: { type: "boolean", description: "Some files came through a link to collect files (`person=sent`)" },
      bytes: { type: "integer", description: "Their size together" },
      offset: { type: "integer" },
      people: { type: "array", description: "Who uploaded files here", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } }, required: ["id", "name"] } },
      canEdit: { type: "boolean" },
      blocked: { type: "string", enum: ["locked", "read-only", "off"], description: "Why nothing can be changed (`off`: folders are switched off here)" },
    },
    required: ["pageId", "pages", "files", "total", "bytes", "offset", "people", "canEdit"],
  },
  FileInfo: {
    type: "object",
    properties: {
      id: { type: "string", format: "uuid" },
      url: { type: "string", description: "`/api/files/<id>`" },
      name: { type: "string" },
      mime: { type: "string" },
      size: { type: "integer" },
      placeholder: ref("ImagePlaceholder"),
    },
    required: ["id", "url", "name", "mime"],
  },
  ImagePlaceholder: {
    type: "object",
    description: "Uploaded images: the size they are shown in and a ThumbHash (https://evanw.github.io/thumbhash/, base64) of a blurred preview. Never for files of end-to-end encrypted spaces.",
    properties: {
      w: { type: "integer", minimum: 1 },
      h: { type: "integer", minimum: 1 },
      hash: { type: "string", description: "Missing for types without a preview (AVIF, HEIC)" },
    },
    required: ["w", "h"],
  },
  SearchResult: {
    type: "object",
    properties: {
      id: { type: "string", format: "uuid", description: "Page ID" },
      rowId: { type: "string", format: "uuid", description: "Record ID for kind `row`" },
      title: { type: "string" },
      pageTitle: { type: "string" },
      icon: { type: "string" },
      space_id: { type: "string", format: "uuid" },
      kind: { type: "string", enum: ["document", "database", "whiteboard", "row", "comment", "file"] },
      snippet: { type: "string", description: "Matches are wrapped in U+0002 … U+0003" },
      alias: { type: "string", description: "The alias the query matched" },
      journalDate: { type: "string", format: "date", description: "A hit on a journal day: its date (ranked after other pages)" },
      updatedAt: { type: "string", format: "date-time", description: "Last change of the page or record (UTC)" },
    },
    required: ["id", "title", "icon", "space_id", "kind", "snippet"],
  },
  RecentVisit: {
    allOf: [
      ref("SearchResult"),
      { type: "object", properties: { visitedAt: { type: "integer", description: "Your last visit, milliseconds since 1970" } }, required: ["visitedAt"] },
    ],
  },
  ApiToken: {
    type: "object",
    properties: {
      id: { type: "string" },
      name: { type: "string" },
      scope: { type: "string", enum: ["read", "write", "clipper"], description: "`clipper` tokens (browser extension) only reach /api/clipper/*" },
      prefix: { type: "string", description: "The first characters of the token" },
      created_at: { type: "integer", description: "Milliseconds since 1970" },
      last_used_at: { type: ["integer", "null"] },
      expires_at: { type: ["integer", "null"] },
      ai: { type: "integer", enum: [0, 1], description: "1: the token has the permission “AI and transcription” (AI features, transcription, meeting notes)" },
      marketplace_check: { type: "integer", enum: [0, 1], description: "1: the token has the permission “Marketplace check” (POST /api/marketplace/check only, never a real import)" },
    },
    required: ["id", "name", "scope", "prefix", "created_at"],
  },
  WebhookEvent: { ...jsonSchema(webhookEventSchema), description: "row.created: new record (also from a form); row.updated: record changed (`changed` names the properties); row.done: a record became done; form.submitted; page.created; comment.created (`text`, `attachments` = the number of attached files when there are any); mention (`userId`, `text` = the name); booking.created, booking.moved, booking.cancelled (since 0.17.0): an appointment of a booking page – only to webhooks set up by the person it is with, or by somebody who manages the team page (then only the visitor's name), and not to webhooks of a single database; `start`, `end`, `type`, `hosts`, `visitor`, for a moved one `previousStart` and `previousEnd`; digest.due: once a day at `config.digestTime`, the open records due today or overdue (`items`). Test messages carry the event `test`." },
  Webhook: {
    type: "object",
    properties: {
      id: { type: "string" },
      url: { type: "string" },
      events: { type: "array", items: ref("WebhookEvent") },
      page_id: { type: ["string", "null"], format: "uuid" },
      created_at: { type: "integer" },
      format: jsonSchema(webhookFormatSchema),
      templates: jsonSchema(webhookTemplatesSchema),
      config: jsonSchema(webhookConfigSchema),
      credentials: {
        type: "object",
        description: "Which credentials are stored (never their values)",
        properties: { token: { type: "boolean" }, signingSecret: { type: "boolean" } },
        required: ["token", "signingSecret"],
      },
      repliesUrl: { type: ["string", "null"], description: "Slack Event Subscriptions Request URL, when a signing secret is stored" },
      last: {
        type: ["object", "null"],
        description: "The last delivery",
        properties: { status: { type: ["integer", "null"] }, error: { type: ["string", "null"] }, delivered_at: { type: ["integer", "null"] } },
      },
      lastError: {
        type: ["object", "null"],
        description: "The last failed attempt",
        properties: { error: { type: "string" }, at: { type: "integer" } },
      },
    },
    required: ["id", "url", "events", "page_id", "created_at", "format", "templates", "config", "credentials", "repliesUrl", "last", "lastError"],
  },
  WebhookCreate: jsonSchema(webhookCreateSchema),
  WebhookUpdate: jsonSchema(webhookUpdateSchema),
  WebhookTestResult: {
    type: "object",
    properties: { ok: { type: "boolean" }, status: { type: ["integer", "null"] }, error: { type: ["string", "null"] } },
    required: ["ok", "status", "error"],
  },
  WebhookCreated: {
    type: "object",
    properties: { id: { type: "string" }, secret: { type: "string", description: "Signs deliveries (X-Flowplan-Signature: sha256=HMAC); shown only here" } },
    required: ["id", "secret"],
  },
  WebhookDelivery: {
    type: "object",
    description: "What a webhook of the format json receives (POST, JSON). The header `X-Flowplan-Signature: sha256=<hex>` is the HMAC-SHA256 of the body with the webhook's secret. Chat formats receive the platform's own message instead.",
    properties: {
      event: ref("WebhookEvent"),
      id: { type: "string" },
      createdAt: { type: "string", format: "date-time" },
      workspaceId: { type: "string", format: "uuid" },
      data: { type: "object", properties: { pageId: { type: "string", format: "uuid" }, rowId: { type: "string", format: "uuid" }, cells: { type: "object", additionalProperties: true } }, additionalProperties: true },
    },
    required: ["event", "id", "createdAt", "workspaceId", "data"],
  },
  MarkdownExportOptions: jsonSchema(markdownExportSchema),
  WorkspaceExport: {
    type: "object",
    properties: {
      format: { type: "string", enum: ["flowplan-1"] },
      exportedAt: { type: "string", format: "date-time" },
      workspace: { type: "object", properties: { name: { type: "string" }, icon: { type: "string" } } },
      pages: {
        type: "array",
        items: {
          allOf: [ref("Page"), { type: "object", properties: { data: { description: "Databases: `{ database, rows }`; otherwise `{ html }`", type: "object", additionalProperties: true } } }],
        },
      },
    },
    required: ["format", "exportedAt", "workspace", "pages"],
  },
  Task: {
    type: "object",
    description: "A task in a document or record.",
    additionalProperties: true,
    properties: {
      pageId: { type: "string", format: "uuid" },
      text: { type: "string" },
      done: { type: "boolean" },
      due: { type: ["string", "null"] },
      own: { type: "boolean", description: "In your own task page (My tasks)" },
      fresh: { type: "boolean", description: "Given to you by someone else since you last opened My tasks" },
      fromMyPages: { type: "boolean", description: "Unassigned and undated, in a page you created: listed only with command `tasks.unassigned` on (#511)" },
      repeat: { type: "string", description: "A recurring task's rule (#810), e.g. `weekly/1/d=1` – see command `task.update`" },
      record: {
        type: ["object", "null"],
        description: "A task in a record's document (#1027): the record's title and icon when you may see its title property, else null (GET /api/tasks)",
        properties: { title: { type: "string" }, icon: { type: "string" } },
      },
    },
  },
  McpRequest: jsonSchema(mcpRequest),
  McpResponse: {
    type: "object",
    properties: {
      jsonrpc: { type: "string", enum: ["2.0"] },
      id: { type: ["string", "number", "null"] },
      result: { type: "object", additionalProperties: true },
      error: { type: "object", properties: { code: { type: "integer" }, message: { type: "string" } }, required: ["code", "message"] },
    },
    required: ["jsonrpc"],
  },
  Health: {
    type: "object",
    properties: {
      service: { type: "string", enum: ["flowplan"] },
      status: { type: "string", enum: ["ok", "error"] },
      checks: { type: "object", description: "Details only with the metrics token or for an administrator.", additionalProperties: { type: "string", enum: ["ok", "error"] } },
      searchBacklog: { type: "integer" },
      failedPushDeliveries: { type: "integer" },
      objectStorage: { oneOf: [{ type: "string", enum: ["off"] }, { type: "object", properties: { pending: { type: "integer" }, retrying: { type: "boolean" } } }] },
      uptimeSeconds: { type: "integer" },
    },
    required: ["service", "status"],
    additionalProperties: true,
  },
  ServerErrors: {
    type: "object",
    properties: {
      version: { type: ["string", "null"], description: "Flowplan's version, null when not known" },
      hours: { type: "integer" },
      errors: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "The same for the same kind of error; can change with a new build" },
            kind: { type: "string", enum: ["request", "worker", "job"] },
            route: { type: "string", description: "The route's pattern, or `worker …` / `job …`" },
            command: { type: ["string", "null"], description: "The action of `/api/command` or the MCP tool" },
            name: { type: "string" },
            message: { type: "string" },
            status: { type: "integer" },
            count: { type: "integer" },
            first: { type: "string", format: "date-time" },
            last: { type: "string", format: "date-time" },
            frames: { type: "array", items: { type: "object", properties: { file: { type: "string" }, function: { type: "string" }, line: { type: "integer" } }, required: ["file", "function", "line"] } },
          },
          required: ["id", "kind", "route", "command", "name", "message", "status", "count", "first", "last", "frames"],
        },
      },
      upstream: {
        type: "array",
        items: {
          type: "object",
          properties: {
            place: { type: "string", description: "Route and command, or the worker or job" },
            service: { type: "string", description: "`ai`, `calendar`, `smtp` …" },
            host: { type: ["string", "null"], description: "Only the fixed address of a public service; null for every other host, which may be somebody's own server" },
            status: { type: "integer" },
            message: { type: "string" },
            count: { type: "integer" },
            first: { type: "string", format: "date-time" },
            last: { type: "string", format: "date-time" },
          },
          required: ["place", "service", "host", "status", "message", "count", "first", "last"],
        },
      },
    },
    required: ["version", "hours", "errors", "upstream"],
  },
  Diagnostics: {
    type: "object",
    description: "The backend part of the installation details for bug reports. Everyone signed in gets version, channel, build and build date; administrators (a browser session of the admin group – API tokens never carry admin rights) also Node.js, the install method, the database, the storage and the mode. Never host names, addresses or secrets.",
    properties: {
      scope: { type: "string", enum: ["member", "admin"], description: "`admin`: the instance details are included" },
      version: { type: "string", description: "Flowplan's version, empty when not known" },
      channel: { type: "string", enum: ["beta", "release", ""] },
      commit: { type: "string", description: "Short commit of the build (7 characters), empty when not known" },
      builtAt: { type: "string", description: "Build time (ISO 8601), empty when not known" },
      node: { type: "string", description: "Administrators only: the Node.js version, e.g. `v26.13.1`" },
      database: { type: "string", enum: ["sqlite", "postgres"], description: "Administrators only" },
      databaseVersion: { type: ["integer", "null"], description: "Administrators only: PostgreSQL's major version (null for SQLite or when not known)" },
      storage: { type: "string", enum: ["local", "s3"], description: "Administrators only: files on the local disk or in S3 object storage" },
      mode: { type: "string", enum: ["single", "cluster"], description: "Administrators only" },
      installMethod: { type: "string", description: "Administrators only: as set by the operator (e.g. `docker-compose`, `helm`), otherwise detected (`kubernetes`, `docker`, `podman`, `no container`)" },
      installMethodSource: { type: "string", enum: ["setting", "detected"], description: "Administrators only" },
      text: { type: "string", description: "One line for a bug report, e.g. `Flowplan 0.12.2 (release, build 28c0c38, built 2026-11-27T12:10Z)`. The frontend part is added in the browser." },
    },
    required: ["scope", "version", "channel", "commit", "builtAt", "text"],
  },
  SiteInfo: {
    type: "object",
    properties: {
      signupOpen: { type: "boolean" },
      demo: { type: "boolean" },
      sso: { type: "boolean" },
      movedTo: { type: ["string", "null"], description: "After an instance move: the new address (apps can point there)" },
      readOnly: { type: "boolean", description: "The instance is read-only during or after a move; changes are refused with 423" },
    },
    required: ["signupOpen", "demo", "sso"],
  },
  CommandResult: {
    type: "object",
    description: "Depends on the action: `{ ok: true }` for most changes, `{ id }` for everything created.",
    additionalProperties: true,
  },
  CommandOther: {
    type: "object",
    description: "Every other action the interface sends. The server validates the fields of each; see lib/api.ts command() in the source.",
    properties: { action: { type: "string", enum: [...otherActions] } },
    required: ["action"],
    additionalProperties: true,
  },
};

// Shapes that appear in many places are written once and referred to: a rule
// of a filter, the same rule inside a filter group (with its `kind`) and a
// toolbar layout. The document stays below a megabyte (tests/openapi.test.ts).
const filterRule = jsonSchema(filterSchema) as Json & { properties: Json; required: string[] };
const sharedSchemas: Record<string, Json> = {
  FilterRule: filterRule,
  FilterCondition: { ...filterRule, properties: { ...filterRule.properties, kind: { type: "string", const: "condition" } }, required: [...filterRule.required, "kind"] },
  ToolbarLayout: jsonSchema(toolbarLayoutSchema.unwrap()),
};
const sharedNames = new Map(Object.entries(sharedSchemas).map(([name, schema]) => [JSON.stringify(schema), name]));
function shareSchemas(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(shareSchemas);
  if (!node || typeof node !== "object") return node;
  const { type, properties } = node as { type?: unknown; properties?: Json };
  const candidate = type === "object" && !!properties && ("op" in properties || "hidden" in properties);
  const name = candidate ? sharedNames.get(JSON.stringify(node)) : undefined;
  return name ? ref(name) : Object.fromEntries(Object.entries(node).map(([key, value]) => [key, shareSchemas(value)]));
}
// Workflows (#168): the graph format (lib/workflows/graph.ts) and what the routes answer.
const loose = (properties: Record<string, Json>, required: string[] = []): Json => ({ type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: true });
const person: Json = { type: ["object", "null"], properties: { id: { type: "string" }, name: { type: "string" }, email: { type: "string" } } };
Object.assign(schemas, {
  WorkflowNode: { ...jsonSchema(workflowNodeSchema), description: "A node: `type` from the catalogue (GET /api/workflows/catalog), `config` per its schema; ids n_ + 6–12 of [a-z0-9]; labels unique, without . | { } [ ]." },
  WorkflowEdge: { ...jsonSchema(workflowEdgeSchema), description: "A connection from a node's output port to another node's input." },
  WorkflowGraph: {
    type: "object",
    description: "A workflow graph (format flowplan.workflow, version 1): at least one trigger, at most 150 nodes, 300 edges and 1 MB; no cycles outside “For each”.",
    properties: {
      format: { type: "string", const: "flowplan.workflow" },
      version: { type: "integer", minimum: 1 },
      settings: jsonSchema(workflowSettingsSchema),
      nodes: { type: "array", items: ref("WorkflowNode"), maxItems: 150 },
      edges: { type: "array", items: ref("WorkflowEdge"), maxItems: 300 },
    },
    required: ["nodes", "edges"],
  },
  WorkflowIssue: loose({ level: { type: "string", enum: ["error", "warning"] }, code: { type: "string" }, nodeId: { type: "string" }, edgeId: { type: "string" }, params: { type: "object", additionalProperties: true }, message: { type: "string" } }, ["level", "code", "message"]),
  WorkflowCheckResult: loose({ ok: { type: "boolean" }, issues: { type: "array", items: ref("WorkflowIssue") } }, ["ok", "issues"]),
  WorkflowSummary: loose({ pageId: { type: "string", format: "uuid" }, title: { type: "string" }, status: { type: "string", enum: ["draft", "active", "paused", "auto_paused"] }, runner: person, manual: { type: "boolean" }, lastRun: { type: ["object", "null"], additionalProperties: true } }, ["pageId", "title", "status"]),
  WorkflowCatalogNode: loose({ type: { type: "string" }, category: { type: "string" }, name: { type: "array", items: { type: "string" } }, description: { type: "array", items: { type: "string" } }, icon: { type: "string" }, inline: { type: "boolean" }, event: { type: ["string", "null"] }, ports: { type: "array", items: { type: "string" } }, outputs: { type: "array", items: { type: "object", additionalProperties: true } }, config: { type: "object", additionalProperties: true } }, ["type", "category", "config"]),
  WorkflowState: loose(
    {
      pageId: { type: "string", format: "uuid" },
      title: { type: "string" },
      status: { type: "string", enum: ["draft", "active", "paused", "auto_paused"] },
      pauseReason: { type: ["string", "null"] },
      runner: person,
      canEdit: { type: "boolean" },
      active: { type: ["object", "null"], properties: { id: { type: "string" }, number: { type: "integer" }, graph: ref("WorkflowGraph"), note: { type: "string" } }, additionalProperties: true },
      draft: { type: ["object", "null"], properties: { graph: ref("WorkflowGraph"), changed: { type: "boolean" }, issues: { type: "array", items: ref("WorkflowIssue") } }, additionalProperties: true },
      lastRun: { type: ["object", "null"], additionalProperties: true },
    },
    ["pageId", "status", "canEdit"],
  ),
  WorkflowRun: loose({ id: { type: "string" }, status: { type: "string", enum: ["queued", "running", "waiting", "held", "succeeded", "failed", "cancelled"] }, mode: { type: "string", enum: ["live", "test", "dry"] }, version: { type: ["integer", "null"] }, triggerNodeId: { type: "string" }, steps: { type: "integer" }, error: { type: ["string", "null"] }, failedNodeId: { type: ["string", "null"] }, createdAt: { type: "integer" }, finishedAt: { type: ["integer", "null"] } }, ["id", "status", "mode"]),
  WorkflowStep: loose({ id: { type: "string" }, nodeId: { type: "string" }, iteration: { type: "string" }, status: { type: "string" }, attempt: { type: "integer" }, port: { type: ["string", "null"] }, errorKind: { type: ["string", "null"] }, error: { type: ["string", "null"] }, input: {}, output: {} }, ["id", "nodeId", "status"]),
  WorkflowRunDetail: loose({ id: { type: "string" }, pageId: { type: "string" }, status: { type: "string" }, mode: { type: "string" }, graph: ref("WorkflowGraph"), runner: person, contentsVisible: { type: "boolean" }, timeline: { type: "array", items: ref("WorkflowStep") } }, ["id", "status", "timeline"]),
  WorkflowUnresolved: loose({ id: { type: "string" }, kind: { type: "string", enum: ["page", "database", "person", "chatHook", "address", "credential", "template", "tag", "field"] }, title: { type: "string" }, of: { type: "string" } }, ["id", "kind"]),
  WorkflowExport: loose(
    {
      format: { type: "string", const: "flowplan.workflow" },
      version: { type: "integer" },
      exportedAt: { type: "string" },
      source: { type: "object", additionalProperties: true },
      title: { type: "string" },
      graph: ref("WorkflowGraph"),
      references: { type: "object", additionalProperties: { type: "object", properties: { kind: { type: "string" }, title: { type: "string" } }, additionalProperties: true } },
    },
    ["format", "version", "graph"],
  ),
});
const okSchema = (): Json => ({ type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] });

for (const a of commandActions) {
  const name = commandSchemaName(a.action);
  schemas[name] = { ...jsonSchema(a.input), title: a.action, description: [a.summary, a.description].filter(Boolean).join(". ") };
  if (a.result) schemas[`${name}Result`] = jsonSchema(a.result);
}
schemas.Command = {
  description: "One action of the interface, as sent by POST /api/command.",
  oneOf: [...commandActions.map((a) => ref(commandSchemaName(a.action))), ref("CommandOther")],
};

// ---- Operations ----

type Param = { name: string; in: "path" | "query" | "header"; required?: boolean; description?: string; schema: Json };
type Op = {
  id: string;
  summary: string;
  description?: string;
  tag: string;
  params?: Param[];
  body?: { content: string; schema: Json; description?: string; required?: boolean; example?: Json };
  ok?: { status?: number; content?: string; schema?: Json; description: string };
  errors?: number[];
  // "tokenOrDevice": a personal API token or an app's device token.
  // "watch": the Apple Watch's token or the phone's device token (#1471).
  security?: "token" | "none" | "metrics" | "device" | "tokenOrDevice" | "watch" | "display";
  write?: boolean;
};
const errorText: Record<number, string> = {
  400: "Invalid input (`details` lists the validation messages)",
  401: "No or invalid token",
  403: "Not allowed: no access, a read token on a write request, or an action tokens may not take",
  404: "Not found",
  409: "Conflict: the page is locked, the version is stale or a limit is reached",
  410: "Gone: the file or upload is no longer there",
  411: "The request must state its Content-Length",
  413: "Request too large",
  422: "The Idempotency-Key was already used for a different request",
  423: "Locked: the instance is read-only for an instance move, or has moved (the message names the new address); or the page lies behind a journal PIN or is protected (\"This page is protected\" – tokens never unlock protected pages)",
  415: "Unsupported file type",
  428: "Consent required: the workspace asks to confirm that everyone recorded agreed (`consent: true`)",
  429: "Too many requests; wait for `Retry-After` seconds (MCP) or try again later",
  501: "Not set up on this instance (e.g. no transcription service)",
  503: "Not healthy",
};
const p = (name: string, description: string, schema: Json = { type: "string", format: "uuid" }): Param => ({ name, in: "path", required: true, description, schema });
const q = (name: string, description: string, schema: Json = { type: "string" }, required = false): Param => ({ name, in: "query", required, description, schema });
const workspace = q("workspace", "Workspace ID", { type: "string", format: "uuid" }, true);
const noStore = "Answered with `Cache-Control: no-store`.";

const displaySchema: Json = { type: "object", additionalProperties: true };

const operations: { path: string; method: "get" | "post" | "put" | "delete"; op: Op }[] = [
  // Instance
  { path: "/api/health", method: "get", op: { id: "health", tag: "Instance", summary: "Liveness and readiness", description: "No authentication: answers only `service` and `status` (200, or 503 when the database or the storage fails). The details (`checks`, backlogs, object storage, uptime) come with `FLOWPLAN_METRICS_TOKEN` as bearer token or for a signed-in instance administrator.", security: "none", ok: { schema: ref("Health"), description: "Healthy" }, errors: [503] } },
  { path: "/api/diagnostics", method: "get", op: { id: "diagnostics", tag: "Instance", summary: "Installation details for a bug report", description: `What Settings → About Flowplan copies with “Copy for bug report”, backend part only (the browser adds the frontend): version, channel, build and build date for everyone; Node.js, install method, database, storage and mode only for administrators signed in in the browser – API tokens get the member view. ${noStore}`, ok: { schema: ref("Diagnostics"), description: "Installation details" }, errors: [401] } },
  { path: "/api/site-info", method: "get", op: { id: "siteInfo", tag: "Instance", summary: "Whether sign-up, the demo and SSO are open", security: "none", ok: { schema: ref("SiteInfo"), description: "Public facts" }, errors: [] } },
  { path: "/api/openapi.json", method: "get", op: { id: "openapi", tag: "Instance", summary: "This document", description: "Signed-in people and API tokens; public (`info.version` with the major version only for visitors) when the instance sets `FLOWPLAN_PUBLIC_API_DOCS=true`.", ok: { schema: { type: "object", additionalProperties: true }, description: "The OpenAPI document" }, errors: [401] } },
  { path: "/api/metrics", method: "get", op: { id: "metrics", tag: "Instance", summary: "Prometheus metrics", description: "Only with `FLOWPLAN_METRICS_TOKEN` set, sent as bearer token. 404 when metrics are off.", security: "metrics", ok: { content: "text/plain", description: "Prometheus text format" }, errors: [401, 404] } },
  { path: "/api/server-errors", method: "get", op: { id: "serverErrors", tag: "Instance", summary: "Collected server errors", description: `Since 0.18.0. For an outside monitoring tool, only with \`FLOWPLAN_METRICS_TOKEN\` set, sent as bearer token; 404 when it is unset. The server errors (\`errors\`) and the failures of third-party services (\`upstream\`) seen in the last \`hours\`, newest first, at most 100 of each; \`count\` within these hours, \`first\` and \`last\` overall (at most 14 days are kept). Messages come as templates: quoted values, names of files and servers, paths and numbers are replaced. Nothing about people or workspaces. ${noStore}`, security: "metrics", params: [q("hours", "How far back, in whole hours", { type: "integer", minimum: 1, maximum: 336, default: 24 })], ok: { schema: ref("ServerErrors"), description: "Errors and failures" }, errors: [400, 401, 404] } },
  // Workspace
  { path: "/api/bootstrap", method: "get", op: { id: "bootstrap", tag: "Workspace", summary: "Workspaces, spaces, pages and members", description: "`workspaces` in the caller's own order (`profile.workspaceOrder`); without `workspace` the first of them. Start here to find IDs.", params: [q("workspace", "Workspace ID (default: the first)", { type: "string", format: "uuid" }), q("pages", "Since 0.18.0: `slim` sends the page list in a smaller form instead of `pages`, as the app reloads it: `pagesSlim` with `base` (the values most pages share) and `pages` (of each page only what differs from `base`), and `pagesCursor`. With that cursor in the header `X-Flowplan-Pages-Since` the next answer has `pagesDelta` instead when little changed: `changed` (whole pages, or only the ID of one that merely moved), `at` (the place of each in the new list) and `removed` (IDs). A cursor the server no longer knows is answered with `pagesSlim`.", { type: "string", enum: ["slim"] })], ok: { schema: ref("Bootstrap"), description: "The workspace" }, errors: [401, 404] } },
  // Chat (#951, lib/chat.ts): reading; writing is chat.* through /api/command.
  { path: "/api/chat/channels", method: "get", op: { id: "chatChannels", tag: "Workspace", summary: "Chat conversations of a workspace", description: `The channels of the spaces you may read (each space's “General”, private channels only as a member) and your direct conversations, with \`unread\` and \`mentions\` counts, your notification level and what you may do. \`enabled\`: whether chat is switched on for the workspace (off until its owners switch it on). With \`ids\` only these conversations, and \`order\`: all you may read as \`[id, last message, read up to]\`, in the list's order. Full members only (403 for guests). ${noStore}`, params: [workspace, q("ids", "Only these conversations (IDs separated by commas, at most 50)")], ok: { schema: { type: "object", additionalProperties: true }, description: "Conversations" }, errors: [400, 401, 403] } },
  { path: "/api/chat/channel", method: "get", op: { id: "chatChannel", tag: "Workspace", summary: "One chat conversation", description: `Its name, members (private channels and direct conversations), unread counts and rights. ${noStore}`, params: [q("id", "Conversation ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "The conversation" }, errors: [400, 401, 404] } },
  { path: "/api/chat/messages", method: "get", op: { id: "chatMessages", tag: "Workspace", summary: "Messages of a chat conversation", description: `Oldest first: the latest \`limit\` (default 50, at most 100), older ones with \`before\` (a \`seq\`; \`hasOlder\`), newer ones with \`after\` (\`hasNewer\`). Replies of threads only when also sent to the channel. \`refs\`: the people and pages the texts name (\`<@id>\`, \`<#page:id>\`) – a page's title only when you may open it, else null. In encrypted spaces \`cipher\` instead of \`text\`. ${noStore}`, params: [q("channel", "Conversation ID", { type: "string", format: "uuid" }, true), q("before", "Only messages before this seq", { type: "integer" }), q("after", "Only messages after this seq", { type: "integer" }), q("limit", "At most this many (1–100)", { type: "integer" })], ok: { schema: { type: "object", additionalProperties: true }, description: "Messages" }, errors: [400, 401, 404] } },
  { path: "/api/chat/pins", method: "get", op: { id: "chatPins", tag: "Workspace", summary: "The pinned messages of a chat conversation", description: `Since 0.18.0. The messages \`pinned\` of \`GET /api/chat/messages\` names, wherever in the history or in a thread they are, oldest first. ${noStore}`, params: [q("channel", "Conversation ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "`messages`" }, errors: [400, 401, 404] } },
  { path: "/api/chat/thread", method: "get", op: { id: "chatThread", tag: "Workspace", summary: "A chat thread", description: `A message (or a reply's thread) with all its replies. ${noStore}`, params: [q("message", "Message ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "The thread" }, errors: [400, 401, 404] } },
  { path: "/api/chat/webhooks", method: "get", op: { id: "chatWebhooks", tag: "Workspace", summary: "Incoming webhooks of a chat channel", description: `Since 0.15.0 (#1234). Channel admins only (403 otherwise). Each webhook with \`name\`, \`hint\` (the last four characters of its address – the address itself is shown only on \`chat.webhook.create\` and \`chat.webhook.regenerate\`), who created it, \`createdAt\`, \`rotatedAt\` and \`lastUsedAt\`. \`available\`: false for direct conversations and channels of encrypted spaces (no webhooks there). ${noStore}`, params: [q("channel", "Conversation ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Webhooks" }, errors: [400, 401, 403, 404] } },
  { path: "/api/chat/people", method: "get", op: { id: "chatPeople", tag: "Workspace", summary: "Who is in a chat conversation", description: `The members of a private channel or direct conversation, the readers of a public channel who have not left it (up to 500; \`more\` when there are more) – each with \`admin\`: why they are a channel admin (\`space\`: manages the space, \`creator\`, \`promoted\`) or null. ${noStore}`, params: [q("channel", "Conversation ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "People" }, errors: [400, 401, 404] } },
  { path: "/api/chat/export", method: "get", op: { id: "chatExport", tag: "Workspace", summary: "Export a chat conversation's history", description: "The conversation's messages as a file (`format`: `md` Markdown, thread replies quoted under their message; `json` with authors, times, threads, files and reactions) – for whoever may read it, references resolved as you may see them (a page's title only when you may read it), deleted messages left out, at most the newest 20000. Not for end-to-end encrypted spaces (409): the server cannot read their messages.", params: [q("channel", "Conversation ID", { type: "string", format: "uuid" }, true), q("format", "md or json", { type: "string", enum: ["md", "json"] })], ok: { schema: { type: "string" }, description: "The file (Content-Disposition: attachment)" }, errors: [400, 401, 404, 409] } },
  { path: "/api/chat/typing", method: "get", op: { id: "chatTyping", tag: "Workspace", summary: "Who is writing in a chat conversation", description: `The people writing there now (\`userId\`, and \`threadId\` when in a thread), not you – as \`chat.typing\` says it; the live channel (\`GET /api/live\`) carries the changes as \`typing\` events. ${noStore}`, params: [q("channel", "Conversation ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Who is writing" }, errors: [400, 401, 404] } },
  { path: "/api/chat/scheduled", method: "get", op: { id: "chatScheduled", tag: "Workspace", summary: "Your chat messages sent later", description: `Your messages waiting in a conversation (\`chat.schedule\`), the next first. ${noStore}`, params: [q("channel", "Conversation ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Scheduled messages" }, errors: [400, 401, 404] } },
  // Meeting rooms (#1472, app/api/rooms/[[...path]]/handler.ts).
  { path: "/api/rooms", method: "get", op: { id: "rooms", tag: "Workspace", summary: "Meeting rooms a workspace may book", description: `Since 0.16.0. Name, capacity, equipment, building and floor. Full members only. ${noStore}`, params: [workspace], ok: { schema: { type: "object", additionalProperties: true }, description: "Rooms" }, errors: [400, 401, 403] } },
  { path: "/api/rooms/day", method: "get", op: { id: "roomDay", tag: "Workspace", summary: "When the rooms are taken", description: `Since 0.16.0. Taken times (epoch ms) per room, never who has it or what for; at most two days. ${noStore}`, params: [workspace, q("from", "Start (epoch ms)", { type: "integer" }, true), q("to", "End (epoch ms)", { type: "integer" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Rooms" }, errors: [400, 401, 403] } },
  { path: "/api/rooms/available", method: "post", op: { id: "roomsAvailable", tag: "Workspace", summary: "Which rooms are free for an event", description: "Since 0.16.0. Changes nothing. For times (`start` local, `timeZone`, `duration` minutes, optional `rule`; `meetingId`: that meeting's own times do not count) or a calendar's record (`pageId`, `rowId`, `viewId`, `timeZone`). Per room `times`, how many are `taken` within a year, and the first taken blocks.", body: { content: "application/json", required: true, schema: { type: "object", properties: { workspaceId: { type: "string", format: "uuid" }, timeZone: { type: "string" }, start: { type: "string" }, duration: { type: "integer" }, rule: { type: ["object", "null"], additionalProperties: true }, meetingId: { type: "string", format: "uuid" }, pageId: { type: "string", format: "uuid" }, rowId: { type: "string", format: "uuid" }, viewId: { type: "string" } }, required: ["workspaceId", "timeZone"] } }, ok: { schema: { type: "object", additionalProperties: true }, description: "Rooms" }, errors: [400, 401, 403, 404] } },
  { path: "/api/rooms/booking", method: "get", op: { id: "recordRoom", tag: "Records", summary: "The meeting room of a calendar's record", description: `Since 0.16.0. \`room\` or null; \`meetingId\` when the record belongs to a scheduled meeting, whose room it shows. ${noStore}`, params: [q("page", "Database ID", { type: "string", format: "uuid" }, true), q("row", "Record ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "The room" }, errors: [400, 401, 403, 404] } },
  { path: "/api/rooms/booking", method: "post", op: { id: "bookRecordRoom", tag: "Records", summary: "Book a meeting room for a calendar's record", description: "Since 0.16.0. `room: null` gives it back. The booking follows the record's date, repeating entries included. 409 `conflict` when somebody else has the room then; `skipTaken` books a series' free times only. `show`: title and organizer on the room's display, only the organizer may switch it on.", write: true, body: { content: "application/json", required: true, schema: { type: "object", properties: { pageId: { type: "string", format: "uuid" }, rowId: { type: "string", format: "uuid" }, viewId: { type: ["string", "null"] }, timeZone: { type: "string" }, room: { type: ["object", "null"], properties: { id: { type: "string", format: "uuid" }, show: { type: "boolean" }, skipTaken: { type: "boolean" } } } }, required: ["pageId", "rowId", "timeZone", "room"] } }, ok: { schema: { type: "object", additionalProperties: true }, description: "The room" }, errors: [400, 401, 403, 404, 409] } },
  { path: "/api/rooms/checkin", method: "post", op: { id: "roomCheckIn", tag: "Workspace", summary: "Check in to a booked room", description: "Since 0.16.0. `id`: `room.checkin.id` of the meeting or record, from 10 minutes before the start. 409 `not_now` otherwise.", write: true, body: { content: "application/json", required: true, schema: { type: "object", properties: { id: { type: "string", format: "uuid" } }, required: ["id"] } }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" } } }, description: "Checked in" }, errors: [400, 401, 403, 404, 409] } },
  // Scheduled meetings (#953, app/api/scheduling/[...path]/handler.ts).
  { path: "/api/scheduling/meetings", method: "get", op: { id: "schedulingMeetings", tag: "Workspace", summary: "Scheduled meetings of a workspace", description: `The meetings you organise, are invited to or moderate, one item per occurrence in [\`from\`, \`to\`) (epoch ms, at most 400 days), and polls still running. Whole-day meetings carry \`allDay\` and \`day\` (YYYY-MM-DD, since 0.17.1). Full members only. ${noStore}`, params: [workspace, q("from", "Start of the span (epoch ms)", { type: "integer" }, true), q("to", "End of the span (epoch ms)", { type: "integer" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Meetings" }, errors: [400, 401, 403] } },
  { path: "/api/scheduling/meeting", method: "get", op: { id: "schedulingMeeting", tag: "Workspace", summary: "One scheduled meeting", description: `Time, zone, series rule, agenda, who is invited with their answers (addresses only for moderators), your answer and rights, the minutes page, the next occurrence and whether it runs; for moderators the guest link and the waiting room. 404 when you may not see it. ${noStore}`, params: [q("id", "Meeting ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "The meeting" }, errors: [400, 401, 404] } },
  { path: "/api/scheduling/waiting", method: "get", op: { id: "schedulingWaiting", tag: "Workspace", summary: "A meeting's waiting room", description: `For moderators: the guests who came through the guest link and wait, were let in or are in the call (\`id\`, \`name\`, \`since\`, \`state\` waiting/admitted/incall). Let them in or refuse them with \`scheduling.guest\`. 403 for others. ${noStore}`, params: [q("id", "Meeting ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "The waiting room" }, errors: [400, 401, 403, 404] } },
  { path: "/api/scheduling/freebusy", method: "get", op: { id: "schedulingFreeBusy", tag: "Workspace", summary: "When members are busy", description: `Busy blocks (start and end, epoch ms) of up to 30 members over at most 62 days – from their meetings, their connected calendars and calendar records that name them – never titles or sources. Someone who switched it off shows \`shared: false\` without blocks. With \`duration\` (minutes) and \`zone\`: free \`slots\` for everyone on weekdays, 8–18 h. Full members only. ${noStore}`, params: [workspace, q("users", "Member ids, comma-separated", { type: "string" }, true), q("from", "Start (epoch ms)", { type: "integer" }, true), q("to", "End (epoch ms)", { type: "integer" }, true), q("duration", "Length of a free slot in minutes", { type: "integer" }), q("zone", "IANA time zone of the working hours", { type: "string" }), q("except", "A meeting whose own times are not busy", { type: "string", format: "uuid" })], ok: { schema: { type: "object", additionalProperties: true }, description: "Busy blocks and free slots" }, errors: [400, 401, 403] } },
  { path: "/api/scheduling/status", method: "get", op: { id: "schedulingStatus", tag: "Workspace", summary: "Whether someone is in a meeting", description: `\`status: "meeting"\` while a meeting runs that the member organises or accepted, with \`until\` – never which meeting. Only about people you share a workspace with as a full member. ${noStore}`, params: [q("user", "User ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Status" }, errors: [400, 401, 404] } },
  { path: "/api/scheduling/appointments", method: "get", op: { id: "appointments", tag: "Workspace", summary: "Your booking page", description: `Since 0.17.0. Your own booking page in this workspace: \`page\` (\`slug\`, \`title\`, \`intro\`, \`enabled\`, \`websites\`: who may show it in a frame), \`base\` (what its address starts with), your appointment \`types\` with their \`config\`, the \`upcoming\` bookings (with who booked), the bookable \`rooms\`, the databases visitors can be entered in (\`targets\`), and whether the instance can send e-mail (\`mail\`) and offer calls with a guest link (\`calls\`); \`calendars\`: your connected accounts and the calendars chosen for booking, and per booking the \`question\` when its event was deleted or moved in your calendar; \`links\`: your links for a single booking and their state, without their address; \`past\`: bookings that are over, while who booked is kept; \`numbers\`: bookings, cancellations, moves and no-shows per type and month of the last twelve months; \`teams\`: the team booking pages you are on, were asked to join or manage, and \`owner\`, whether you may make new ones. With \`team\` the settings of a team page you manage instead: its \`types\` with \`hosts\`, \`members\` (asked, agreed, managing – never when somebody is busy), \`upcoming\` bookings with their hosts, \`links\` and \`numbers\`. Full members only; 403 while the building block is off. ${noStore}`, params: [{ ...workspace, required: false }, { name: "team", in: "query", schema: { type: "string", format: "uuid" }, description: "A team page's id (#1656), in place of `workspace`." }], ok: { schema: { type: "object", additionalProperties: true }, description: "The page, its types and bookings" }, errors: [400, 401, 403, 404] } },
  { path: "/api/scheduling/bookings", method: "get", op: { id: "bookings", tag: "Workspace", summary: "Bookings of a time span", description: `Since 0.17.0. Appointments visitors booked with you, and those of the team pages you manage, soonest first (at most 500): \`bookingId\`, \`type\`, \`typeId\`, \`state\` (\`confirmed\` or \`cancelled\`), \`start\` and \`end\` (ISO 8601), \`meetingId\`, \`team\`, \`hosts\` and \`visitor\` with \`name\`, \`email\`, \`timeZone\`, \`phone\`, \`answers\` (question to answer) and \`reason\`. Of a team page's bookings you are not part of, the visitor's name only. Visitors' details are deleted 30 days after the appointment; the booking is not listed then. Full members only; 403 while the building block is off. ${noStore}`, params: [workspace, { name: "from", in: "query", schema: { type: "integer" }, description: "Epoch milliseconds (default: now)." }, { name: "to", in: "query", schema: { type: "integer" }, description: "Epoch milliseconds, at most 400 days after `from` (default: 14 days after it)." }], ok: { schema: { type: "object", properties: { bookings: { type: "array", items: { type: "object", additionalProperties: true } } }, required: ["bookings"] }, description: "The bookings" }, errors: [400, 401, 403] } },
  { path: "/api/chat/search", method: "get", op: { id: "chatSearch", tag: "Workspace", summary: "Search chat messages", description: `Messages containing all words of \`q\`, newest first, in the conversations you may read – never of end-to-end encrypted spaces. ${noStore}`, params: [workspace, q("q", "Search words", { type: "string" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Matches" }, errors: [400, 401, 403] } },
  { path: "/api/search", method: "get", op: { id: "search", tag: "Workspace", summary: "Full-text search", description: `Pages, records, comments and file contents of a workspace. In \`q\`, \`#tag\` (or \`#"two words"\`) keeps pages with that tag, \`-#tag\` leaves them out – a tag named as a path counts as each of its ancestors (\`#Health\` also finds \`Health/Skin/Eczema\`, #1045) –, and \`name:value\` compares a page property (text contains; select and multiselect equal an option; numbers and dates also \`>\`, \`<\`, \`>=\`, \`<=\`, \`a..b\`; checkboxes yes/no; people by name or \`me\`; relations by the titles of the linked records you may read, rollups by their result; \`name:*\` set, \`name:-\` empty). Tokens that name no tag or property are searched as words; with only tokens, the matching pages are listed by last change. Also \`OR\` (or \`|\`), \`AND\` (implicit), \`NOT\` or \`-\` before any term or group, parentheses (NOT binds tightest, then AND, then OR), \`created_by:\`/\`creator:\` and \`updated_by:\`/\`editor:\` (a name or \`me\`), \`created:\` and \`updated:\` (\`2026-03\`, \`>2026-01-01\`, \`a..b\`, \`-7d\`, \`-2w\`, \`-3m\`, \`-1y\`, \`today\`, \`yesterday\`, \`this-week\`, \`last-week\`, \`this-month\`, \`last-month\`, \`this-year\`, \`last-year\`), \`type:document|database|whiteboard|record\`, \`in:\"Space name\"\` and \`title:\`; such queries list the matching pages and records (without snippets) by last change. ${noStore}`, params: [workspace, q("q", "Search words", { type: "string" }, true), q("kind", "Only this kind", { type: "string", enum: ["all", "document", "database", "whiteboard", "row", "comment", "file"], default: "all" }), q("space", "Only in this space", { type: "string", format: "uuid" }), q("days", "0: leave out journal days (they are ranked after other pages otherwise)", { type: "string", enum: ["0", "1"] }), q("tz", "IANA time zone for relative dates such as created:today (default UTC)"), q("sort", "`relevance`: the best match – text relevance (exact and prefix title matches first) plus your own visits, recent edits and favourites; `edited`/`created`: newest first", { type: "string", enum: ["relevance", "edited", "created"], default: "relevance" }), q("archived", "1: include archived pages (left out by default)", { type: "string", enum: ["0", "1"] })], ok: { schema: { type: "array", items: ref("SearchResult") }, description: "Matches" }, errors: [400, 401, 403] } },
  { path: "/api/content", method: "get", op: { id: "contentManager", tag: "Workspace", summary: "Pages that need upkeep (content manager)", description: `One filter at a time: \`stale\` – not edited for \`months\` months; \`unowned\` – no owner, or the owner left the workspace or was disabled; \`overdue\` – the review date has come; \`archived\` – archived pages (each once, with \`subPages\` archived with it). Journal days are left out of \`stale\` and \`unowned\`. With \`space\` the list of one space: its managers (workspace owners, the space's owner) see every filter, every member its archive. Without \`space\` the whole workspace, for its owners. Lists only pages you may read; \`editable\` says whether you may change one. Bulk actions: \`pages.bulk\` with \`operation\` \`archive\`, \`unarchive\`, \`owner\` (\`ownerId\`) or \`review\` (\`reviewAt\`, \`everyDays\`) via POST /api/command – pages you may not change are skipped and counted. ${noStore}`, params: [workspace, q("space", "Only this space", { type: "string", format: "uuid" }), q("filter", "Which pages", { type: "string", enum: ["stale", "unowned", "overdue", "archived"], default: "stale" }), q("months", "For `stale`: not edited for this many months (1–120)", { type: "integer", default: 6 }), q("offset", "Skip this many (pagination)", { type: "integer", default: 0 }), q("limit", "At most this many (1–200)", { type: "integer", default: 50 })], ok: { schema: { type: "object", properties: { filter: { type: "string" }, items: { type: "array", items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, icon: { type: "string" }, kind: { type: "string" }, spaceId: { type: "string" }, path: { type: "array", items: { type: "string" } }, updatedAt: { type: "string" }, ownerId: { type: ["string", "null"] }, ownerName: { type: ["string", "null"] }, ownerGone: { type: "boolean" }, reviewAt: { type: ["string", "null"] }, reviewEveryDays: { type: ["integer", "null"] }, verifiedAt: { type: ["string", "null"] }, archivedAt: { type: ["string", "null"] }, archivedBy: { type: ["string", "null"] }, subPages: { type: "integer" }, editable: { type: "boolean" } }, required: ["id", "title", "spaceId", "editable"] } }, total: { type: "integer" }, next: { type: ["integer", "null"], description: "The offset of the next page, null at the end" }, capped: { type: "boolean", description: "More candidates than the 5000 looked at: total is a lower bound" } }, required: ["filter", "items", "total", "next"] }, description: "The pages of this filter" }, errors: [400, 401, 403, 404] } },
  { path: "/api/library", method: "get", op: { id: "library", tag: "Workspace", summary: "The workspace's library", description: `Every space shown as a library (“Show as library”, \`library\` of \`space.update\`) is a shelf; its top-level pages are the books. \`personal\` are your own private spaces, \`shared\` the team's spaces and private spaces shared with you, in the sidebar's order. A book lists its pages (its own page included), the number of chapters and its latest change; \`GET /api/spaces/{spaceId}/library\` has the chapters and pages. \`continueReading\`: per book the page you visited last, most recent first (at most 6). Only pages you may read – permissions are those of the spaces and pages (space access per person and group, “Share” of a page), there is no separate library permission; \`canManage\` says whether you may change who can see a shelf (\`space.update\`, \`grant.set\`). ${noStore}`, params: [workspace], ok: { schema: ref("LibraryOverview"), description: "Shelves with their books" }, errors: [401, 403] } },
  { path: "/api/library/search", method: "get", op: { id: "librarySearch", tag: "Workspace", summary: "Search the library", description: `Searches all shelves at once and groups the hits by level: \`shelves\` (space names), \`books\` and \`chapters\` (titles of top-level pages and their sub-pages) and \`pages\` – titles further down, then text, records, comments and files of any page of a book, with a snippet (matches between U+0002 and U+0003). Titles match the words of \`q\` (whole and leading matches first, then the tree's order); the content comes from the full-text search (\`GET /api/search\`, same query language, journal days left out) limited to the shelves. \`path\` leads from the shelf down to the hit's parent (for a record, comment or file: to its page). At most 50 hits per group; \`total\` counts them all. Same permissions as the search. ${noStore}`, params: [workspace, q("q", "Search words and filters", { type: "string" }, true), q("tz", "IANA time zone for relative dates such as created:today (default UTC)")], ok: { schema: ref("LibrarySearch"), description: "Hits grouped by level" }, errors: [400, 401, 403] } },
  { path: "/api/spaces/{spaceId}/library", method: "get", op: { id: "spaceLibrary", tag: "Workspace", summary: "A space as a library", description: `The space's top-level pages as books, their sub-pages as chapters and the chapters' sub-pages as pages, in the order of the page tree – only pages you may read (journals behind a PIN not entered, encrypted spaces and journal days left out). \`pages\` counts a book's pages including the book's own page, \`below\` the pages under a chapter or page, \`updatedAt\` of a book is the latest change in it. \`space.library\` says whether the space is shown as a library (“Show as library” in the space's settings; \`library\` of \`space.update\`); the answer is the same either way. ${noStore}`, params: [p("spaceId", "Space ID")], ok: { schema: ref("Library"), description: "Books with chapters and pages" }, errors: [401, 403, 404] } },
  { path: "/api/search/recent", method: "get", op: { id: "searchRecent", tag: "Workspace", summary: "Your recently visited pages and records", description: `The pages and records you opened last in the workspace, newest first – what the quick search shows with nothing typed. Only your own visits (never other people's), only what you may still read; visits through API tokens are not recorded. ${noStore}`, params: [workspace, q("kind", "Only this kind", { type: "string", enum: ["all", "document", "database", "whiteboard", "row"], default: "all" }), q("space", "Only in this space", { type: "string", format: "uuid" }), q("limit", "At most this many (1–50)", { type: "integer", default: 20 })], ok: { schema: { type: "array", items: ref("RecentVisit") }, description: "Visited pages and records" }, errors: [400, 401, 403] } },
  { path: "/api/notifications", method: "get", op: { id: "notifications", tag: "Workspace", summary: "My newest notifications", description: "What the inbox shows, in short: the line in the reader's language (`Accept-Language` or the language cookie), the record title as `detail`, where it leads and whether push is switched on for its kind (`push`, false for a page that is gone or no longer readable). Without `since` the latest 20; with `since` (server time, e.g. a previous `createdAt`) up to 50 from that second on, newest first. `unread` counts every unread notification. The desktop app polls this instead of Web Push. `subtype` names the notification's type within its kind (e.g. `assignment`, `task_due`, `comment_mention`, `chat_mention`), `actions` the buttons a client may offer for it with POST /api/notifications/action (`read` always; `done` and `tomorrow` on a task due, a reminder or a task given to you; `reply` on comments, thread mentions and chat messages; only `read` on a page or record gone, hidden or behind a journal PIN). Marked read with `notification.mark` or `notification.read` via POST /api/command, or with the action `read`.", params: [q("since", "Server time (ISO 8601 or milliseconds)")], ok: { schema: { type: "object", properties: { now: { type: "string", format: "date-time" }, unread: { type: "integer", minimum: 0 }, notifications: { type: "array", items: { type: "object", properties: { id: { type: "string" }, kind: { type: ["string", "null"] }, subtype: { type: ["string", "null"] }, text: { type: "string" }, detail: { type: "string" }, url: { type: "string", description: "Path on this instance, e.g. `/#page=…`" }, createdAt: { type: "string", format: "date-time" }, read: { type: "boolean" }, push: { type: "boolean" }, actions: { type: "array", items: { type: "string", enum: ["done", "tomorrow", "reply", "read"] } } }, required: ["id", "kind", "subtype", "text", "detail", "url", "createdAt", "read", "push", "actions"] } } }, required: ["now", "unread", "notifications"] }, description: "Notifications" }, errors: [400, 401] } },
  { path: "/api/notifications/action", method: "post", op: { id: "notificationAction", tag: "Workspace", summary: "Act on one of my notifications", description: "What a button on a notification does, without opening it (the desktop app's system notifications): `done` ticks off the task the notification is about, `tomorrow` moves its due date to the day after `today` (the client's day, `YYYY-MM-DD`; the server's otherwise) – never earlier than it was –, `reply` answers a comment thread, comment or chat message with `text` (as `thread.reply`, `comment.create` or `chat.send`), `read` only marks it read. The task or thread comes from the notification itself; every change goes through the same command, permission checks, locks and activity log as in the web app. Afterwards the notification is read. Which actions a notification takes: `actions` of GET /api/notifications. Workflow approvals are decided only on the phone. 30 actions per person and minute. 404 for a notification that is not yours; 409 when the task changed meanwhile.", write: true, body: { content: "application/json", required: true, schema: { type: "object", properties: { action: { type: "string", enum: ["done", "tomorrow", "reply", "read"] }, notificationId: { type: "string", maxLength: 100 }, today: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "Only for `tomorrow`" }, text: { type: "string", minLength: 1, maxLength: 5000, description: "Only for `reply`" } }, required: ["action", "notificationId"] } }, ok: { schema: { type: "object", properties: { ok: { type: "boolean", const: true }, action: { type: "string" }, due: { type: "string", description: "`tomorrow`: the new due date" }, unread: { type: "integer", minimum: 0 } }, required: ["ok", "action", "unread"] }, description: "Done; `unread` is the new count of unread notifications" }, errors: [400, 401, 403, 404, 409, 422, 429] } },
  { path: "/api/notifications/inbox", method: "get", op: { id: "inboxNotifications", tag: "Workspace", summary: "Older inbox notifications", description: "The inbox's rows after the newest 100 of the bootstrap, 50 at a time, newest first: `before` is the id of the last one you have. Each row has its German `body` and, where known, `actor_id`, `subtype`, `severity`, `params` (JSON) and `excerpt` the inbox builds its line from. `more` tells whether older ones follow. Several are marked read, unread or removed with `notification.bulk` via POST /api/command.", params: [q("before", "Id of the last notification you have")], ok: { schema: { type: "object", properties: { notifications: { type: "array", items: { type: "object", additionalProperties: true } }, more: { type: "boolean" } }, required: ["notifications", "more"] }, description: "Notifications" }, errors: [401] } },
  { path: "/api/tasks", method: "get", op: { id: "tasks", tag: "Workspace", summary: "My tasks", description: "Tasks in documents assigned to you, your own dated ones, those of your journals and of your own task page (`tasks`, command `task.add`), and yours in your other workspaces (`others`). `own` marks tasks of your own task page, `fromMyPages` unassigned tasks without a date from pages you created (listed only with command `tasks.unassigned` on, returned as `unassigned`), `fresh` tasks given to you by others since you last opened My tasks (command `tasks.seen`). `personal` says which page is your own task page (null until the first task), whether you may add tasks here and where `task.add` writes (`target`: `{ kind: \"page\" }`, `{ kind: \"database\", id, title, icon, problem }` or `{ kind: \"journal\", id, title, icon, problem }`, command `task.target`).", params: [workspace, q("done", "`1` for completed tasks", { type: "string", enum: ["0", "1"] })], ok: { schema: { type: "object", properties: { tasks: { type: "array", items: ref("Task") }, others: { type: "array", items: ref("Task") }, personal: { type: "object", properties: { pageId: { type: ["string", "null"], format: "uuid" }, canAdd: { type: "boolean" }, target: { type: "object", additionalProperties: true } } }, unassigned: { type: "boolean" } }, required: ["tasks", "others"] }, description: "Tasks" }, errors: [400, 401, 403] } },
  { path: "/api/tasks/targets", method: "get", op: { id: "taskTargets", tag: "Workspace", summary: "Task databases and journals for \"Add a task\"", description: "The databases `task.target` accepts: those you may add records to that count for My tasks (a status or done checkbox you can see), outside end-to-end encrypted spaces – `databases` (id, title, icon, space) –, the journals it accepts (you may write in them, not end-to-end encrypted, not behind a PIN still to be entered) – `journals` (id, title, icon, space) – and the current choice (`target`, as in GET /api/tasks). Full members with edit rights only.", params: [workspace], ok: { schema: { type: "object", properties: { databases: { type: "array", items: { type: "object", additionalProperties: true } }, journals: { type: "array", items: { type: "object", additionalProperties: true } }, target: { type: "object", additionalProperties: true } }, required: ["databases", "journals", "target"] }, description: "Targets" }, errors: [400, 401, 403] } },
  { path: "/api/tasks/all", method: "get", op: { id: "tasksAllWorkspaces", tag: "Workspace", summary: "My tasks of all workspaces", description: "Tasks (as `/api/tasks`, each with `workspaceId`) and task records (as `/api/records`, each with `workspaceId`) of all the workspaces you are a member of, in one answer – My tasks → “All workspaces”. `workspaces` (comma-separated ids) narrows to some of them; `records=0` leaves the records out; `filter` is the records' filter as for `/api/records`. At most 50 workspaces (`workspacesLimited`), 1000 tasks (`tasksLimited`) and 500 records (`limited`). The records carry `properties` and the answer lists `properties` per database, as `/api/records` (#820). `workspaces` lists all your workspaces (id, name), `shown` those collected. `personal` and `unassigned` as in `/api/tasks`, for the workspace `workspace`.", params: [workspace, q("done", "`1` for completed tasks", { type: "string", enum: ["0", "1"] }), q("workspaces", "Comma-separated workspace ids"), q("records", "`0` without records", { type: "string", enum: ["0", "1"] }), q("filter", "Records' filter as JSON")], ok: { schema: { type: "object", additionalProperties: true }, description: "Tasks and records of all workspaces" }, errors: [400, 401, 403] } },
  { path: "/api/records", method: "get", op: { id: "records", tag: "Workspace", summary: "Records across all databases", description: "With an optional filter (JSON, same shape as a view filter group; `today` and `zone` – an IANA name – are your day and time zone for the due dates, UTC without them) and the saved record views. Each record carries `dueField` (the due date property it is read from, null without one) and `version`, as `row.update` takes them, `dueAt` (the due date's value when it has a time of day, else null, #1028), `dueTimes` (whether the due date property takes a time of day, #1031), `doneState` (the status or checkbox property that says done and its value now, `{ field, value }`, null without one, #1026), and `statusColor` – the colour of its status option (`optionColors` of the status property), null when the option has none. `assignField` (#1089) is the property the record is given to someone through (the first person property, null when you do not see it), `assignMultiple` whether it takes several people and `assignEditable` whether you may set it (`tasks.batch` op `assign`). `properties` (#820) holds the values of the properties My tasks shows for its database, by property id – `{ kind: \"options\", values: [{ text, color }] }`, `{ kind: \"records\", values: [{ pageId, rowId, title, icon }] }` (related records you may see only), `{ kind: \"people\", values: [{ id, name }] }`, `{ kind: \"text\" | \"number\" | \"checkbox\", value }`; the answer's `properties` lists per database (`databaseId`, `title`, `icon`) the properties you may choose (`fields`: id, name, type and format), those shown (`shown`) and whether that is your own choice (`custom`, command `tasks.properties`) or the board view's.", params: [workspace, q("filter", "Filter as JSON")], ok: { schema: { type: "object", additionalProperties: true }, description: "Records with their databases and views" }, errors: [400, 401, 403] } },
  { path: "/api/export", method: "get", op: { id: "exportWorkspace", tag: "Workspace", summary: "Whole workspace as JSON", description: "Every readable page outside the trash with its content; records only as far as you may see them.", params: [workspace], ok: { schema: ref("WorkspaceExport"), description: "The export (Content-Disposition: attachment)" }, errors: [401, 403] } },
  { path: "/api/offline/changes", method: "get", op: { id: "offlineChanges", tag: "Workspace", summary: "What changed for an offline copy", description: "Every page you may read now (outside the trash, no journal behind a PIN) and, since `since`, the pages and visible records whose content changed. Without `since` (or one older than the change log) `full` is true and every page counts as changed. Pass `now` as the next `since`.", params: [workspace, q("since", "Server time of the previous answer (ISO 8601 or milliseconds)")], ok: { schema: { type: "object", properties: { now: { type: "string", format: "date-time" }, full: { type: "boolean" }, pages: { type: "array", items: { type: "string", format: "uuid" } }, changed: { type: "array", items: { type: "string", format: "uuid" } }, rows: { type: "object", additionalProperties: { type: "array", items: { type: "string", format: "uuid" } } }, files: { type: "array", items: { type: "string", format: "uuid" }, description: "Files with another content since then (a new version): fetch them again" } }, required: ["now", "full", "pages", "changed", "rows"] }, description: "Readable and changed pages" }, errors: [400, 401, 403] } },
  { path: "/api/offline/assets", method: "get", op: { id: "offlineAssets", tag: "Workspace", summary: "The app's files for an offline copy", description: "Every file of the running client build under `/_next/static` (scripts, styles, fonts, workers) with its size, followed by the fonts (`/fonts.css`, `/fonts/*.woff2`) and icons the app's page loads from `public`, the build id and the version. A device that keeps an offline copy stores them in a cache named after the build, so parts of the app never opened online load offline as well – also in the iPhone and iPad app, which has no service worker to catch the fonts as they load.", ok: { schema: { type: "object", properties: { build: { type: "string" }, version: { type: "string" }, bytes: { type: "integer" }, files: { type: "array", items: { type: "object", properties: { path: { type: "string" }, size: { type: "integer" } }, required: ["path", "size"] } } }, required: ["build", "version", "bytes", "files"] }, description: "Files of the client build" }, errors: [401] } },
  { path: "/api/graph", method: "get", op: { id: "graph", tag: "Workspace", summary: "Links between pages as a graph", params: [workspace, q("days", "Journal days: left out, one node per journal and month, or each day", { type: "string", enum: ["hide", "month", "show"], default: "hide" }), q("spaces", "Only these spaces with their sub-spaces: ids separated by commas, at most 50 (since 0.18.0)"), q("databases", "Only these databases with their records, also records without links: ids separated by commas, at most 50 (since 0.18.0)"), q("linked", "With `spaces` or `databases`: `1` adds what is directly linked with something in them (since 0.18.0)", { type: "string", enum: ["0", "1"], default: "0" }), q("relations", "`1` adds lines from relation properties between records (since 0.18.0)", { type: "string", enum: ["0", "1"], default: "0" })], ok: { schema: { type: "object", additionalProperties: true }, description: "Nodes and edges (`kind`: `link`, `relation` or `parent`), at most 2,000 nodes and 6,000 links and relations; `places`: the spaces and databases to choose from; `omitted`: how many nodes were left out. A chosen place you cannot read counts for nothing." }, errors: [400, 401, 403] } },
  { path: "/api/tags", method: "get", op: { id: "tags", tag: "Workspace", summary: "Tags and page properties of a workspace", description: `The tags (\`id\`, \`name\`, \`color\`, \`icon\` – only when it has one –, \`position\`, \`spaceId\` – null for the whole workspace, else the space it belongs to –, \`pages\`: how many readable pages carry it, \`records\`: how many readable database records carry it in a property with the tags as options, \`pagesWithin\` and \`recordsWithin\`: the same counting the tags below it too – each page or record once, #1045) and the property definitions (\`id\`, \`name\`, \`type\`, \`options\`, \`spaceId\`). A space's own tags and properties are listed for those who may open that space (or see a page carrying them) and for workspace owners. Guests see only the tags and properties of pages and records shared with them. A page's own tags and values come with GET /api/pages/{id} as \`properties\` (\`tags\`: tag IDs, \`values\`: by property ID, \`info\`: created and changed at and by). ${noStore}`, params: [workspace], ok: { schema: { type: "object", additionalProperties: true }, description: "Tags and properties" }, errors: [400, 401, 403] } },
  { path: "/api/page-list", method: "get", op: { id: "pageList", tag: "Workspace", summary: "Entries of a list block", description: `Needs read rights on \`page\`. \`kind=sub-pages\`: the sub-pages of the page (\`config\` JSON: \`depth\` 1–3, \`sort\` tree/title/updated, optional \`tag\` – only pages with that tag, as one flat list); \`kind=recent\`: the pages of its space (\`config.scope\` space or workspace) changed last, \`config.limit\` 5/10/20/50, journal days only with \`config.journal: true\`, each with \`editor\` (who changed it last). \`kind=library\`: a shelf (\`config.shelf\`, a space shown as a library), a book (\`config.book\`, its page) or, without either, the book the page is in: \`library\` with \`found\` (\`spaceId\`, \`title\`, \`of\` shelf/book, \`books\` with \`chapters\`, a book's with their \`pages\`; null when there is nothing for the reader), \`path\` (the ids from the book down to the page) and \`workspaceId\`; \`items\` is empty. \`kind=backlinks\` and \`kind=mentions\`: what links to or names the page (or its record \`row\`), as \`entries\`; \`items\` is empty. Each item has \`id\`, \`title\`, \`icon\`, \`kind\`, \`depth\` and \`updatedAt\`. Only pages the reader may open; no pages in the trash, archived pages, synced blocks' pages, template drafts, journals behind a PIN not entered or end-to-end encrypted pages. ${noStore}`, params: [q("page", "Page ID", { type: "string", format: "uuid" }, true), q("kind", "Which list", { type: "string", enum: ["sub-pages", "recent", "library", "backlinks", "mentions"] }, true), q("row", "Record ID (backlinks and mentions)", { type: "string", format: "uuid" }), q("config", "The block's settings as JSON")], ok: { schema: { type: "object", additionalProperties: true }, description: "`items`, `library` or `entries`" }, errors: [400, 401, 403, 404] } },
  { path: "/api/collections", method: "get", op: { id: "collections", tag: "Workspace", summary: "Collections of a workspace", description: `The person's own collections and those shared with the workspace (not for guests), in their order: \`id\`, \`name\`, \`icon\`, \`query\`, \`shared\`, \`mine\`, \`canEdit\`, \`ownerName\`. Change them with the command actions collection.*. ${noStore}`, params: [workspace], ok: { schema: { type: "array", items: { type: "object", additionalProperties: true } }, description: "Collections" }, errors: [400, 401, 403] } },
  { path: "/api/collections/{id}", method: "get", op: { id: "runCollection", tag: "Workspace", summary: "Run a collection", description: `The collection and its current results: \`items\` (pages and database records with \`pageId\`, \`rowId\`, \`type\`, \`title\`, \`icon\`, \`spaceId\`, \`database\`, \`tags\`, \`createdAt\`, \`updatedAt\`, \`createdBy\`, \`creatorName\`; latest change first, ties by ID), \`total\` (all matches the reader may read), \`offset\`, \`truncated\` (more follow), \`nextOffset\` (the \`offset\` of the next page, null on the last) and \`encryptedLeftOut\` (end-to-end encrypted spaces the reader may read are not searched). Paged: \`limit\` results (default 500) from \`offset\` on; the order is stable, so following \`nextOffset\` reaches every match once while nothing changes. Results follow the reader's own permissions, also for collections shared by others; \`total\` and the pages count only those. ${noStore}`, params: [p("id", "Collection ID"), q("tz", "IANA time zone for relative dates (default UTC)"), q("offset", "Skip this many results (default 0)", { type: "integer", minimum: 0, default: 0 }), q("limit", "Results per page (1–5000, default 500)", { type: "integer", minimum: 1, maximum: 5000, default: 500 })], ok: { schema: { type: "object", additionalProperties: true }, description: "The collection with its results" }, errors: [400, 401, 403, 404] } },
  { path: "/api/collections/preview", method: "get", op: { id: "previewCollection", tag: "Workspace", summary: "Results of a query", description: `Like GET /api/collections/{id} for a query that is not saved: \`query\` (its canonical form) and the first 50 results. ${noStore}`, params: [workspace, q("q", "The query", { type: "string" }, true), q("tz", "IANA time zone for relative dates (default UTC)")], ok: { schema: { type: "object", additionalProperties: true }, description: "Canonical query and results" }, errors: [400, 401, 403] } },
  { path: "/api/query-block", method: "get", op: { id: "queryBlock", tag: "Workspace", summary: "Results of a query block", description: `The current results of a query block (#808) in the page \`page\`, worked out for the person asking with their own rights: \`config\` is the block's configuration as stored in its \`data-query-block\` attribute (JSON with \`v\`; unknown fields are ignored, wrong values fall back to the defaults). Pages and records (\`mode: "items"\`): the query of a saved collection (\`source: "collection"\`, \`collection\`) or of \`query\` (the search language of GET /api/search) – \`items\` with \`pageId\`, \`rowId\`, \`type\`, \`title\`, \`icon\`, \`space\`, \`tags\` (names), \`createdAt\`, \`updatedAt\`, \`creatorName\`, \`values\` (the property columns as text) and \`group\`; archived pages are left out; \`missing\` when the collection is gone or not visible to you. Tasks (\`mode: "tasks"\`): open or done tasks of documents and records of task databases filtered by \`tasks\` (status, due, from, to, tag, assignee, scope, scopeId, priority, sources) – \`tasks\` with \`kind\` (doc or record), \`pageId\`, \`rowId\`, \`index\`, \`text\`, \`checked\`, \`due\`, \`assignees\`, \`where\`, \`priority\`, \`editable\` and \`group\` (tick them off with task.update or POST /api/home/action task.complete). Both: \`groups\` (\`key\`, \`count\`), \`total\`, \`more\` (more than \`limit\`) and \`capped\` (more matches than are sorted). ${noStore}`, params: [q("page", "The page the block is in", { type: "string", format: "uuid" }, true), q("config", "The block's configuration (JSON)", { type: "string" }), q("tz", "IANA time zone for relative dates (default UTC)"), q("today", "Your today (YYYY-MM-DD) for due dates (default the server's)"), q("limit", "Results at most (1–200, default the block's limit)", { type: "integer", minimum: 1, maximum: 200 })], ok: { schema: { type: "object", additionalProperties: true }, description: "The results" }, errors: [400, 401, 403, 404] } },
  { path: "/api/page-embed", method: "get", op: { id: "pageEmbed", tag: "Workspace", summary: "Content of a live page embed", description: `The page or section a live embed (#809, \`<div data-page-embed>\` in a document) shows, read for the person asking with their own rights: the document \`source\` whole, or the section under the heading with block id \`block\` (else the first heading with the text \`heading\`) up to the next heading of the same or a higher level; at most 300 top-level blocks (\`truncated\`). \`state\`: \`ok\` (with \`html\`, sanitized read-only HTML), \`empty\`, \`denied\` (no access – nothing else is said), \`missing\` (no such page, or in the trash), \`archived\`, \`locked\` (journal PIN), \`encrypted\` (end-to-end encrypted space), \`unsupported\` (not a document) or \`section-missing\`. Also \`page\` (\`id\`, \`title\`, \`icon\`, \`kind\`), \`section\` (\`id\`, \`text\`, \`level\`), \`updatedAt\` and, with \`outline=1\`, \`outline\` (the page's top-level headings). ${noStore}`, params: [q("source", "The embedded page", { type: "string", format: "uuid" }, true), q("block", "Block id of the section's heading"), q("heading", "Text of the section's heading (when the block id is gone)"), q("outline", "1: also the page's headings", { type: "string", enum: ["0", "1"] })], ok: { schema: { type: "object", additionalProperties: true }, description: "The embedded content" }, errors: [400, 401] } },
  { path: "/api/query-block/options", method: "get", op: { id: "queryBlockOptions", tag: "Workspace", summary: "Choices for a query block's settings", description: `What the settings of a query block in the page \`page\` offer you: your \`collections\`, the \`spaces\` and \`pages\` you may read, the \`taxonomy\` (tags and page properties you see) and the \`members\`. ${noStore}`, params: [q("page", "The page the block is in", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Choices" }, errors: [400, 401, 403, 404] } },
  { path: "/api/space-cards", method: "get", op: { id: "spaceCards", tag: "Workspace", summary: "Property values on the cards of a sub-space's overview", description: `The values of the page properties the sub-space's cards show (\`card_fields\` of the space, set with \`space.overview\` \`cards\`) – or of up to two properties named in \`properties\` – as \`values\`: by page ID, then by property ID; empty values are left out. Only properties of the workspace or of this space, and only the space's top-level pages the reader may open; no pages in the trash, archived pages, journals behind a PIN not entered or end-to-end encrypted pages. ${noStore}`, params: [q("space", "Space ID", { type: "string", format: "uuid" }, true), q("properties", "Up to two property IDs, comma-separated, instead of the stored choice")], ok: { schema: { type: "object", additionalProperties: true }, description: "`values`" }, errors: [400, 401, 403, 404] } },
  { path: "/api/tags/{id}", method: "get", op: { id: "tagPages", tag: "Workspace", summary: "Pages and records with a tag", description: `Like /api/tags, plus \`pages\`: the readable pages with this tag, and \`records\`: the readable database records carrying it in a property with the tags as options, latest change first – also those with a tag below it (a path such as \`Health/Skin\` below \`Health\`, #1045). A tag is one id; with \`sameName=1\` also the tags of the same name in other spaces. ${noStore}`, params: [p("id", "Tag ID"), workspace, q("sameName", "1: also the same-named tags of other spaces", { type: "string", enum: ["0", "1"] })], ok: { schema: { type: "object", additionalProperties: true }, description: "Tags, properties and pages" }, errors: [400, 401, 403, 404] } },
  { path: "/api/related", method: "get", op: { id: "related", tag: "Workspace", summary: "Related pages, or pages with a similar title", description: `With \`page\` (and \`row\`): related pages and records (\`items\` with their \`reasons\`) – by meaning when semantic search is on for you, else by links, backlinks, shared links, tags and title. With \`workspace\` and \`title\`: existing pages, or records of \`database\`, with a similar title (duplicate hint). Only what you may read. ${noStore}`, params: [q("page", "Page or database ID", { type: "string", format: "uuid" }), q("row", "Record ID", { type: "string", format: "uuid" }), q("workspace", "Workspace ID (with title)", { type: "string", format: "uuid" }), q("title", "Title to compare"), q("database", "Only records of this database (with title)", { type: "string", format: "uuid" }), q("exclude", "Page to leave out (with title)", { type: "string", format: "uuid" }), q("excludeRow", "Record to leave out (with title)", { type: "string", format: "uuid" })], ok: { schema: { type: "object", additionalProperties: true }, description: "Items" }, errors: [400, 401, 403, 404] } },
  { path: "/api/templates", method: "get", op: { id: "templates", tag: "Workspace", summary: "Saved page templates of a workspace", params: [workspace], ok: { schema: { type: "array", items: { type: "object", additionalProperties: true } }, description: "Templates" }, errors: [401, 403] } },
  { path: "/api/public-sharing", method: "get", op: { id: "publicSharing", tag: "Pages", summary: "May I share publicly now?", description: "Whether you may create a new publication, public share link or public form right now (#819). `allowed: false` with `reason`: `age` – the account is younger than the instance's minimum age for public sharing (`days`; allowed from `until`, ms), `email` – the e-mail address is not confirmed yet, `daily` – the daily limit of new public links (`daily`) is used up until `until`. Administrators are never limited. " + noStore, ok: { schema: { type: "object", properties: { allowed: { type: "boolean" }, reason: { type: "string", enum: ["age", "email", "daily"] }, until: { type: ["integer", "null"] }, days: { type: "integer" }, daily: { type: "integer" } }, required: ["allowed"] }, description: "Whether public sharing is allowed now" }, errors: [401] } },
  { path: "/api/media/duplicates", method: "get", op: { id: "mediaDuplicates", tag: "Workspace", summary: "Duplicate files in the media library", description: "Among the files you may read: groups of exact duplicates (same content hash, with whether you may merge them with `files.merge` and which pages block it; `keepId` the file that stays by default, `annotated` the files with annotations; with two or more annotated files `blocked: \"annotations\"` and the pages showing them in `annotationPages`, those you can't read counted in `annotationPagesHidden`) and groups that may be the same (same name and size, different or not yet known content). Missing content hashes are computed first for a moment; the rest follow in the background.", params: [workspace, q("kind", "Only this kind", { type: "string", enum: ["all", "image", "video", "audio", "pdf", "model", "other"], default: "all" }), q("q", "Name contains")], ok: { schema: { type: "object", additionalProperties: true }, description: "`exact` and `maybe` groups of files (oldest first), `duplicates` (files beyond the first of each exact group), `bytes` they take, `maybeCount`" }, errors: [401, 403] } },
  { path: "/api/media", method: "get", op: { id: "media", tag: "Workspace", summary: "Media library", description: "Files of the pages you may read, 60 per call.", params: [workspace, q("kind", "Only this kind; `document`: everything but images, videos and audio", { type: "string", enum: ["all", "image", "video", "audio", "pdf", "model", "document", "other"], default: "all" }), q("q", "Name contains"), q("page", "Only the files of this page (usage still counts the whole workspace)", { type: "string", format: "uuid" }), q("offset", "Paging offset", { type: "integer", minimum: 0 }), q("usage", "`unused`: only files no current content refers to", { type: "string", enum: ["all", "unused"], default: "all" })], ok: { schema: { type: "object", additionalProperties: true }, description: "Files with their pages, whether each is unused and may be deleted (`file.delete`), the counts of unused files and of files that look like duplicates (`duplicates`)" }, errors: [401, 403] } },
  { path: "/api/citations", method: "get", op: { id: "citations", tag: "Workspace", summary: "Bibliography of a workspace", params: [workspace], ok: { schema: { type: "object", properties: { items: { type: "array", items: { type: "object", additionalProperties: true } } }, required: ["items"] }, description: "Items" }, errors: [400, 401, 403] } },
  { path: "/api/capture", method: "get", op: { id: "captureTargets", tag: "Workspace", summary: "Databases to capture into, and your default", params: [workspace], ok: { schema: { type: "object", additionalProperties: true }, description: "Targets" }, errors: [400, 401, 403] } },
  { path: "/api/capture/sort", method: "get", op: { id: "captureSortQueue", tag: "Workspace", summary: "Your capture inbox to sort, with suggested destinations", description: `"Eingang sortieren" (#940): only for your own capture inbox (\`capture.target\`) while you may edit it. Up to 100 \`items\` (oldest first; \`total\` counts all) with \`title\`, a text \`preview\` (a voice note's transcript included), attached \`files\` (\`kind\` audio, image or file) and a \`suggestion\` (\`target\` and its \`tier\`: "rule" – your rules –, "learned" – where you moved similar items –, or "recent" – the destination used last; null without one). \`destinations\`: spaces, sub-spaces, pages and databases with their \`path\`, \`disabled\` where you may not write or the page is locked; end-to-end encrypted spaces and the inbox are left out. \`rules\`: your rules (\`inbox.rules\`). \`ai\`: whether POST /api/ai/inbox/suggest can add an AI suggestion (destination, title and cleaned-up text, in the browser only). Apply with the command \`inbox.apply\`. ${noStore}`, params: [q("page", "Your capture inbox (a database ID)", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", properties: { inbox: { type: "object" }, total: { type: "integer" }, items: { type: "array", items: { type: "object" } }, destinations: { type: "array", items: { type: "object" } }, rules: { type: "array", items: { type: "object" } }, titleText: { type: "boolean" }, ai: { type: "boolean" } }, required: ["inbox", "total", "items", "destinations", "rules", "ai"], additionalProperties: true }, description: "Items, destinations and rules" }, errors: [400, 401, 403, 404] } },
  { path: "/api/ai/quota", method: "get", op: { id: "aiQuota", tag: "Workspace", summary: "What is left of your AI quota", description: `The AI quota the administration set (#382) for AI through the instance's provider: per period (calendar day, week, month, year in the quota's time zone) your personal limit and the instance's ceiling, what is used and left, and when it resets. In tokens (input and output together) or, with \`unit: cost\`, in the instance's \`currency\`. \`applies: false\`: no quota applies to you (none set, or your AI uses your own provider). \`low\`: some period passed the warning threshold \`warnAt\` (per cent); \`blocked\`: one is used up – AI requests through the instance are refused (429) until it resets. \`after\`: the model your requests go on with once your personal limit is used up (null: they are refused), with the continuation's own limit – \`limit\`, \`used\` and \`left\` of its tightest period (\`limit: null\`: unlimited, only the instance's ceiling blocks), \`periods\` all of them; once that is used up too, AI through the instance is off until a period resets. Tokens need the permission “AI and transcription”. ${noStore}`, ok: { schema: { type: "object", properties: { applies: { type: "boolean" }, unit: { type: "string", enum: ["tokens", "cost"] }, currency: { type: "string" }, warnAt: { type: "integer" }, timeZone: { type: "string" }, exempt: { type: "boolean" }, low: { type: "boolean" }, blocked: { type: "boolean" }, after: { type: ["object", "null"], properties: { model: { type: "string" }, limit: { type: ["number", "null"] }, used: { type: "number" }, left: { type: ["number", "null"] }, period: { type: ["string", "null"], enum: ["day", "week", "month", "year", null] }, resetAt: { type: ["integer", "null"] }, periods: { type: "array", items: { type: "object" } } }, required: ["model", "limit", "used", "left", "periods"] }, periods: { type: "array", items: { type: "object", properties: { level: { type: "string", enum: ["person", "instance"] }, period: { type: "string", enum: ["day", "week", "month", "year"] }, limit: { type: "number" }, used: { type: "number" }, left: { type: "number" }, resetAt: { type: "integer", description: "When the period ends (ms)" } }, required: ["level", "period", "limit", "used", "left", "resetAt"] } } }, required: ["applies", "unit", "periods", "low", "blocked"], additionalProperties: true }, description: "Your quota" }, errors: [401, 403] } },
  { path: "/api/me/clock", method: "get", op: { id: "myClock", tag: "Workspace", security: "tokenOrDevice", summary: "Your time format and the clock it resolves to", description: `Since 0.16.0 (#1276). \`clock\`: your setting under Settings → Appearance & language → Time format (\`auto\`, \`24\` or \`12\`). \`hours24\`: the clock the server uses for you now – your setting; on \`auto\` the clock your devices last reported (PUT /api/me/device-clock), else the regional format of the request's Accept-Language, else what your language uses; \`null\` when none is known. With a personal API token, the session or an app's device token. ${noStore}`, ok: { schema: { type: "object", properties: { clock: { type: "string", enum: ["auto", "12", "24"] }, hours24: { type: ["boolean", "null"] } }, required: ["clock", "hours24"], additionalProperties: false }, description: "Your clock" }, errors: [401, 404] } },
  { path: "/api/me/device-clock", method: "put", op: { id: "reportDeviceClock", tag: "Workspace", security: "tokenOrDevice", summary: "Report the clock of your device", description: "Since 0.16.0 (#1276). `hours24`: whether the device shows times in 24 hours. `timeZone` (since 0.18.0): its IANA time zone, for reminders at a time of day (all-day meetings). Send one or both. The server keeps the last value reported per person and uses it on `auto` where no request says (push, e-mail, chat apps, Live Activities). The web app, the desktop app and the iPhone, iPad and Android app send it when it changes. With an app's device token, the session or a personal API token with write access. At most 30 per minute.", write: true, body: { content: "application/json", schema: { type: "object", properties: { hours24: { type: "boolean" }, timeZone: { type: "string" } }, minProperties: 1, additionalProperties: false }, required: true }, ok: { status: 204, description: "Stored" }, errors: [400, 401, 403, 404, 429] } },
  { path: "/api/transcribe/quota", method: "get", op: { id: "transcriptionQuota", tag: "Workspace", summary: "What is left of your transcription minutes", description: `Your transcription minutes (#817): voice notes, meeting recordings and live transcription count the seconds of audio sent to the transcription service, per calendar month in UTC. \`minutes\` is your limit per month (0: unlimited), \`usedSeconds\` what is used and reserved by running requests, \`leftSeconds\` what is left (null: unlimited), \`recordingMaxSeconds\` the longest single recording, \`live\` whether meetings are transcribed while recording, \`resetAt\` when the month ends (ms). Administrators are not limited. \`enabled: false\`: no transcription service on this instance. Tokens need the permission “AI and transcription”. ${noStore}`, ok: { schema: { type: "object", properties: { enabled: { type: "boolean" }, month: { type: "string", description: "YYYY-MM (UTC)" }, minutes: { type: "integer" }, usedSeconds: { type: "integer" }, leftSeconds: { type: ["integer", "null"] }, recordingMaxSeconds: { type: "integer" }, live: { type: "boolean" }, admin: { type: "boolean" }, resetAt: { type: "integer" } }, required: ["enabled", "month", "minutes", "usedSeconds", "leftSeconds", "recordingMaxSeconds", "live", "admin", "resetAt"] }, description: "Your transcription minutes" }, errors: [401, 403] } },
  { path: "/api/capture/targets", method: "get", op: { id: "desktopCaptureTargets", tag: "Workspace", summary: "Where quick capture can save", description: `For the desktop app's quick capture: the inbox (null when none is set), every database and document you may add to and the journals you may write in (today's entry), with what the shorthand fills in a database and its record templates. Pages of end-to-end encrypted spaces are never targets (\`encryptedExcluded\` counts them). \`voice\`: the instance transcribes voice notes; \`suggest\`: AI suggestions on the server and/or the device. ${noStore}`, ok: { schema: { type: "object", properties: { inbox: { type: ["object", "null"] }, targets: { type: "array", items: { type: "object" } }, encryptedExcluded: { type: "integer" }, voice: { type: "boolean" }, suggest: { type: ["object", "null"] }, maxFiles: { type: "integer" }, maxUploadMb: { type: "number" } }, required: ["inbox", "targets"], additionalProperties: true }, description: "Targets" }, errors: [401, 403] } },
  { path: "/api/capture/preview", method: "post", op: { id: "capturePreview", tag: "Workspace", summary: "Quick capture shorthand as chips", description: "Reads a text like `Angebot schreiben morgen 15 Uhr #kunde @anna !hoch >Website` (German, English, French, Korean) for a target: a due date with time, an end (`15:00-15:30`, `von 15 bis 16 Uhr`, `for 30m`, `für 2 Std.`, `pendant 1h`: chip kind `end`, into the end date property a calendar or timeline view pairs with the start property, else the only date property named like an end), tags, a person, a priority and linked records – each mapped to a property the target database has, or left as text. `>Title` links a record of a relation property's database you may read (`>Projekt: 094 - Højkant` names the property): the exact title first – the longest that follows `>` –, else a title starting with or containing the words; case and accents do not count. When it may mean more than one record the chip stays text and carries `candidates` (`field`, `id`, `title`). Chip ids in `literal` stay text. `task` in the answer says whether it is saved as a task: with `task`, and always into your own page \"Aufgaben\"/\"Tasks\" of My tasks. A task's first line also takes the reminder shorthand of \"Add a task\" in My tasks (flowplan#1116): `!` on its own reminds at the due time, `!30m`, `!1h`, `!1d` that long before – chip kind `reminder` with `at` (local wall time YYYY-MM-DDTHH:MM) and `offset` (minutes), id `reminder:<token>`; only with a date in the text (or, with `dueToday`, today), otherwise the `!` stays text. A note keeps it as text – except into a database (flowplan#1136): a record is the task with `task` or without, and when the offset is one of the date property's reminder choices (timed: 0, 5, 10, 15, 30, 60, 120 minutes, 1, 2 days, 1 week; a day without time: 0, 1, 2 days, 1 week) the chip's `field.name` names the date property the text's date went into (\"🔔 Reminder (Start)\"). `!` alone and `!<n>m|h|d` never collide with the priority shorthand (`!!`, `!!!`, `!1`–`!4`, `!p1`, `!high`). Every chip has `type` (flowplan#1121): the type of the property it fills (`date`, `select`, `multiselect`, `person`, `relation`, … as GET /api/capture/fields names them), else the type its kind would fill, `reminder` for a reminder – for the icon it shows. Into a page or today's journal entry (flowplan#1122) the first `#word` of the first line that names an existing heading of the page (h1–h3; case, accents and spaces typed as `-` or `_` do not count; the first in document order) is chip kind and type `heading` with `field` `{id: \"heading\", name: \"Under\"}` and the heading as `label`: the capture goes to the end of that heading's section. Without a match it stays text. For a page or journal the answer also lists `headings` (the page's headings in document order, for suggestions while typing `#`). A moment from now (flowplan#1266: `in 30 min`, `in 2 Stunden`, `in 1h30`, `in an hour`, `dans une demi-heure`) is the due date with its time, counted from now in `timeZone`; `for 30 min` stays a duration. Nothing is saved.", body: { content: "application/json", schema: { type: "object", properties: { targetId: { type: "string" }, rowId: { type: "string", format: "uuid", description: "Since 0.17.1 (flowplan#1930): a record of the database `targetId`, from GET /api/capture/entries. Read as for a page." }, text: { type: "string", maxLength: 20000 }, today: { type: "string", format: "date" }, literal: { type: "array", items: { type: "string" }, maxItems: 50 }, task: { type: "boolean" }, dueToday: { type: "boolean", default: false }, locale: { type: "string", enum: ["de", "en", "fr"] }, hours24: { type: "boolean", description: "The device's clock (true: 24 hours) for a person whose time format is automatic (flowplan#1134): the reminder chip's `label` follows the person's time format, else this, else the regional format the Accept-Language header names, else the language's." }, timeZone: { type: "string", description: "The computer's time zone (IANA). A moment from now (flowplan#1266: `in 30 min`, `in 2 Stunden`, `in an hour`, `dans 2 heures`) is a date with time that long from now in this zone; without it those words stay text." } }, required: ["text", "today"], additionalProperties: false }, required: true }, ok: { schema: { type: "object", properties: { title: { type: "string" }, text: { type: "string" }, task: { type: "boolean" }, chips: { type: "array", items: { type: "object" } }, headings: { type: "array", items: { type: "string" } } }, required: ["chips"], additionalProperties: true }, description: "Title, text and chips" }, errors: [400, 401, 403, 404, 409] } },
  { path: "/api/capture/save", method: "post", op: { id: "captureSave", tag: "Workspace", summary: "Save a quick capture", description: "JSON, or multipart/form-data with the fields and up to 10 `file` parts (images, PDFs, Markdown or text files – their text –, a voice note with `transcribe`). The shorthand is read again (`parse`, `literal`) with the capturing computer's `today` and `timeZone`. Into a database as a record (properties from the shorthand, `templateId` for a record template, accepted AI values in `cells`, values set with \"+ Property\" in `fields` – by property id, as `GET /api/capture/fields` lists them, each checked with your rights; one that does not fit is left out and named in `skipped`), appended to a page, or to today's journal entry (a journal's id). With `task` the first line becomes an open task – into a page or journal entry that ends with a task list as a new item of that list, else as a new task list at the end; into your own page \"Aufgaben\"/\"Tasks\" of My tasks it always does. Its due date is the one the text names (`heute`, `morgen 15 Uhr`, `today` …); without one it is due today unless `dueToday` is `false` (the desktop app's \"As a task\", flowplan#1032), then it has no date. `#Heading` (flowplan#1122, see POST /api/capture/preview) puts the task or note at the end of that heading's section instead of the page's end – joining the task list that ends the section; `undo` then carries `at`. A reminder token in a task's first line (`!`, `!30m`, `!1h`, `!1d`, as in My tasks, flowplan#1116) leaves the title and sets your reminder of the page or record, counted from the task's date in `timeZone`; `reminder` in the answer is its moment (null when it has passed). Into a database (flowplan#1136) it applies with `task` or without and sets your reminder of the date property the text's date went into – the one \"Reminder (Start)\" in the record's properties sets – when its offset is one of that property's reminder choices and `timeZone` is given; otherwise an ordinary reminder of the record. Send an `Idempotency-Key`: a retry saves nothing twice.", write: true, body: { content: "application/json", schema: { type: "object", properties: { targetId: { type: "string" }, rowId: { type: "string", format: "uuid", description: "Since 0.17.1 (flowplan#1930): a record of the database `targetId`, from GET /api/capture/entries. The capture is appended to its text as to a page; `kind` is then `append`." }, text: { type: "string", maxLength: 20000 }, parse: { type: "boolean" }, literal: { type: "array", items: { type: "string" } }, task: { type: "boolean" }, dueToday: { type: "boolean", default: true }, today: { type: "string", format: "date" }, timeZone: { type: "string" }, locale: { type: "string", enum: ["de", "en", "fr"] }, url: { type: "string", maxLength: 2000 }, linkTitle: { type: "string" }, linkDescription: { type: "string" }, linkProvider: { type: "string" }, linkImage: { type: "string" }, templateId: { type: "string" }, transcribe: { type: "boolean" }, cells: { type: "object", additionalProperties: true }, fields: { type: "object", additionalProperties: true } }, required: ["today"], additionalProperties: false }, required: true }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, kind: { type: "string", enum: ["record", "append"] }, pageId: { type: "string" }, rowId: { type: "string" }, url: { type: "string" }, title: { type: "string" }, undo: { type: "object" }, files: { type: "array", items: { type: "string" } }, skipped: { type: "array", items: { type: "string" } }, reminder: { type: ["string", "null"] } }, required: ["ok", "kind", "pageId", "url"], additionalProperties: true }, description: "Where it was saved" }, errors: [400, 401, 403, 404, 409, 413, 422, 423] } },
  { path: "/api/capture/fields", method: "get", op: { id: "captureFields", tag: "Workspace", summary: "Properties quick capture can set", description: `For \"+ Property\" in quick capture: the properties of the target database you may set in a capture – visible and writable for you, not the title, nothing computed (formula, rollup, created/changed, ID, progress, time), no AI properties, no files; a relation only to a database you may read. Per property \`options\` (select, multi-select), \`multiple\` (person, relation), \`noTime\` and \`timeFormat: "12"\` (date; times otherwise in 24 hours), \`relation.title\` (the linked database), \`shorthand\` (select, multi-select: what the shorthand in the text fills with it – \`"tag"\` for #tag, \`"priority"\` for !priority, null for neither); \`shorthandTags\` (the tag properties in the order a #tag is looked up) and \`shorthandOptions\` (a #tag or !priority matches only the first that many options of a property; \`options\` lists up to 500 for the picker); \`members\` for person properties; \`templates\` the database's record templates (since 0.17.1, flowplan#1937). A page or a journal has none. ${noStore}`, params: [q("target", "A target id from GET /api/capture/targets, or \"inbox\" (the default)", { type: "string" })], ok: { schema: { type: "object", properties: { target: { type: "object" }, templates: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, default: { type: "boolean" } }, required: ["id", "name"] } }, fields: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, type: { type: "string" }, options: { type: "array", items: { type: "string" } }, multiple: { type: "boolean" }, noTime: { type: "boolean" }, timeFormat: { type: "string", enum: ["12"] }, relation: { type: "object" }, shorthand: { type: ["string", "null"], enum: ["tag", "priority", null] } }, required: ["id", "name", "type"], additionalProperties: true } }, shorthandTags: { type: "array", items: { type: "string" } }, shorthandOptions: { type: "integer" }, members: { type: "array", items: { type: "object" } } }, required: ["fields"], additionalProperties: true }, description: "Properties" }, errors: [400, 401, 403, 404, 409, 423] } },
  { path: "/api/capture/records", method: "get", op: { id: "captureRecords", tag: "Workspace", summary: "Records for a relation in quick capture", description: `Up to 20 records of the database a relation property (\`field\`, from GET /api/capture/fields) links to, whose title contains every word of \`q\` (case and accents do not count) – the exact title first, then titles starting with it; without \`q\` the most recently changed. Only records you may read. ${noStore}`, params: [q("target", "A target id, or \"inbox\"", { type: "string" }), q("field", "The relation property's id", { type: "string" }), q("q", "Words of the title", { type: "string" })], ok: { schema: { type: "object", properties: { records: { type: "array", items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" } }, required: ["id", "title"] } } }, required: ["records"] }, description: "Records" }, errors: [400, 401, 403, 404, 409, 423] } },
  { path: "/api/capture/entries", method: "get", op: { id: "captureEntries", tag: "Workspace", summary: "Existing records quick capture can add to", description: `Since 0.17.1 (flowplan#1930). Up to 20 records whose title contains every word of \`q\` (at least two characters; case and accents do not count), the best match first, for the \`rowId\` of POST /api/capture/preview and /api/capture/save. Only records you may edit; none of end-to-end encrypted spaces, locked or archived databases or journals behind a PIN. ${noStore}`, params: [q("q", "Words of the title", { type: "string" }), q("workspace", "Only this workspace (all of yours without it)", { type: "string", format: "uuid" })], ok: { schema: { type: "object", properties: { entries: { type: "array", items: { type: "object", properties: { pageId: { type: "string" }, rowId: { type: "string" }, name: { type: "string" }, database: { type: "string" }, icon: { type: "string" }, space: { type: "string" }, workspace: { type: "string" } }, required: ["pageId", "rowId", "name", "database"] } } }, required: ["entries"] }, description: "Records" }, errors: [400, 401, 403] } },
  { path: "/api/capture/undo", method: "post", op: { id: "captureUndo", tag: "Workspace", summary: "Take a quick capture back", description: "A captured record goes to the trash (your own only); appended blocks are removed while they are still the last ones, unchanged, and a task that joined the task list the page ended with (`items`) while it is still that list's last item, unchanged (`undo` from the save's answer, sent back as it is). With `at` (a capture under a heading, flowplan#1122) the blocks are looked for there – or, after edits above them, at the one place they still are.", write: true, body: { content: "application/json", schema: { type: "object", properties: { kind: { type: "string", enum: ["record", "append"] }, pageId: { type: "string", format: "uuid" }, rowId: { type: "string", format: "uuid" }, blocks: { type: "integer" }, items: { type: "integer" }, at: { type: "integer" }, digest: { type: "string" } }, required: ["kind", "pageId"] }, required: true }, ok: { schema: { type: "object", properties: { undone: { type: "boolean" }, reason: { type: "string" } }, required: ["undone"] }, description: "Whether it was taken back" }, errors: [400, 401, 403, 404, 409] } },
  { path: "/api/synced", method: "get", op: { id: "syncedBlocks", tag: "Workspace", summary: "Synced blocks of a workspace", params: [workspace], ok: { schema: { type: "object", properties: { blocks: { type: "array", items: { type: "object", additionalProperties: true } } }, required: ["blocks"] }, description: "Blocks" }, errors: [400, 401, 403] } },
  { path: "/api/trash/summary", method: "get", op: { id: "trashSummary", tag: "Workspace", summary: "What emptying the trash would delete", params: [workspace], ok: { schema: { type: "object", properties: { pages: { type: "integer" }, spaces: { type: "integer" }, records: { type: "integer" }, files: { type: "integer" }, days: { type: "integer", description: "Days items stay in the trash before they are deleted permanently (0 = never)" } }, required: ["pages", "spaces", "records", "days"] }, description: "Counts of pages, spaces, records and files the caller may delete permanently (`trash.empty`)" }, errors: [400, 401, 403] } },
  { path: "/api/trash/files", method: "get", op: { id: "fileTrash", tag: "Workspace", summary: "Files in the trash", description: "Files the caller may restore (`file.restore`) or delete permanently (`file.purge`).", params: [workspace], ok: { schema: { type: "array", items: { type: "object", additionalProperties: true } }, description: "Trashed files with their pages" }, errors: [400, 401, 403] } },
  { path: "/api/trash/rows", method: "get", op: { id: "rowTrash", tag: "Workspace", summary: "Records in the trash", params: [workspace], ok: { schema: { type: "array", items: { type: "object", additionalProperties: true } }, description: "Trashed records with their databases" }, errors: [400, 401, 403] } },
  { path: "/api/settings", method: "get", op: { id: "workspaceSettings", tag: "Workspace", summary: "Invitations, invite links, groups and grants of a workspace", description: "Owners only. `inviteLinks`: the open invite links (neither revoked nor expired) with uses, limit, expiry, `groups` (the groups whoever joins is added to, `{ id, name }`) and `url` (null when the instance's secrets key changed since); `invites` carry their `groups` the same way.", params: [workspace], ok: { schema: { type: "object", additionalProperties: true }, description: "Settings" }, errors: [401, 403] } },
  { path: "/api/command", method: "post", op: { id: "command", tag: "Workspace", summary: "Change something", description: "The same actions the interface sends: one JSON object with `action` and its fields. Write tokens only; `admin.*`, `token.*`, `ai.*`, `emergency.*` (emergency access), `deadman.*` (inactivity message) and `protection.*` (protected pages) are refused for every token (session only). A protected page (marked \"Protected\" in a space with a protection password) and everything below it is never delivered to a token: reads and writes answer 423 with \"This page is protected\" – tokens cannot unlock it. Bodies up to 10 MB. Actions that send mail (`member.invite`, `page.share`, `share.request.decide`) and requests for someone (`share.request`, also at most 10 per hour) are limited to 40 per hour per person (429). The query `background=1` (since 0.18.0) is for copies (`page.duplicate`, `space.duplicate`, `pages.bulk` with `operation: \"duplicate\"`; 400 for anything else): one that is made within about a second is answered as usual, a longer one with 202 and `job` (an id), so it does not outlast a reverse proxy's timeout; `GET /api/import/source/job?id=<job>` then reports it (`POST` cancels it until it writes; nothing has been copied then).", write: true, params: [q("background", "1: answer a copy that takes longer with a job instead of the result", { type: "string", enum: ["0", "1"] })], body: { content: "application/json", schema: ref("Command"), required: true }, ok: { schema: ref("CommandResult"), description: "The result of the action" }, errors: [400, 401, 403, 404, 409, 413, 429] } },
  // Pages
  { path: "/api/pages/{pageId}", method: "get", op: { id: "getPage", tag: "Pages", summary: "A page with its content", description: "Documents with their HTML, databases with properties, views and the records you may see (`rows`, with `preview` instead of the full document), whiteboards with their elements. The header `X-Flowplan-Visit: 1` records a visit (read receipts, and your own quick-search history; not for API tokens).", params: [p("pageId", "Page ID"), q("rows", "Databases, since 0.14.1: `slim` sends the records without what each one repeats or leaves empty – no `page_id`; `content`, `icon`, `cover`, `recurrence`, `repeat` only when not empty; `number` only when set; `access` only when not `inherit`; `role` only when it differs from your role on the page; `preview` only with content; `updated_at`/`updated_by` only when they differ from `created_at`/`created_by` – and adds `rowsCursor`. `window` does the same, but for a database above the threshold sends no records (`rowsPaged`). `none`, since 0.18.0, sends only the page, your role and the properties (`rowsOmitted`). Without it, the records keep the full shape.", { type: "string", enum: ["slim", "window", "none"] }), q("rowsSince", "With `rows`: a `rowsCursor` of an earlier answer. The answer then carries `rowsDelta` instead of `rows` – or all records with a new cursor when the cursor is too old, unknown or what you may see changed."), q("relatedSince", "Since 0.18.0, with `rows`: the `relatedTags` of an earlier answer, separated by commas. The records of related databases that still have one of these tags are left out of `related`."), q("textSince", "Since 0.18.0, documents, with `rows`: the `textTag` of an earlier answer. While the text is still that one, `html` and `state` are left out.")], ok: { schema: ref("PageData"), description: "The page" }, errors: [401, 403, 404] } },
  { path: "/api/pages/{pageId}/folder", method: "get", op: { id: "folder", tag: "Files", summary: "Files of a folder", description: `A page of the kind \`folder\`: its files, sorted and paged, and with the first window the pages directly below it that you may read (folders first). Upload with POST /api/upload and \`pageId\`; move, copy, rename and delete with the commands \`file.move\`, \`file.copy\`, \`file.rename\` and \`file.delete\`. ${noStore}`, params: [p("pageId", "Folder ID"), q("sort", "Order of the files", { type: "string", enum: ["name", "date", "size", "kind", "person"], default: "name" }), q("dir", "Direction", { type: "string", enum: ["asc", "desc"], default: "asc" }), q("kind", "Only this kind", { type: "string", enum: ["all", "image", "video", "audio", "pdf", "model", "other"], default: "all" }), q("person", "Only files uploaded by this person (user ID); `sent`: those that came through a link to collect files"), q("q", "Name contains"), q("offset", "Paging offset", { type: "integer", minimum: 0, default: 0 }), q("limit", "Files per call", { type: "integer", minimum: 1, maximum: 500, default: 100 })], ok: { schema: ref("FolderListing"), description: "The folder's content" }, errors: [400, 401, 403, 404, 409] } },
  { path: "/api/pages/{pageId}/collect-links", method: "get", op: { id: "collectLinks", tag: "Files", summary: "Links to collect files in a folder", description: `Since 0.17.0. The links through which people without an account send files into this folder: how each stands (\`state\`; only \`open\` takes files), its options and how much has arrived. For those who may share the folder publicly. Made and changed with the commands \`collect.create\`, \`collect.update\`, \`collect.renew\` and \`collect.delete\`. ${noStore}`, params: [p("pageId", "Folder ID")], ok: { schema: jsonSchema(z.object({ links: z.array(collectLink) })), description: "The links" }, errors: [400, 401, 403, 404, 423] } },
  { path: "/api/pages/{pageId}/zip", method: "get", op: { id: "folderZip", tag: "Files", summary: "Download a folder as a ZIP", description: `A page of the kind \`folder\` with its subfolders, or with \`ids\` a selection of its files and subfolders, as one ZIP: only what you may read, only the current version of each file. Written while it is sent, so the length is not known beforehand. Other pages below the folder are left out. A file that is deleted or moved during the download is left out and named in a text file at the end. At most 20,000 files and 50 GB (413), two downloads at a time per person (429). ${noStore}`, params: [p("pageId", "Folder ID"), q("ids", "Only these files and subfolders of the folder: up to 500 IDs separated by commas (the first 13 characters of each are enough)"), q("info", "1: only what the download would hold, as JSON (`name`, `files`, `folders`, `bytes`, `otherPages` and `lockedFolders` left out)", { type: "string", enum: ["1"] })], ok: { content: "application/zip", description: "The ZIP" }, errors: [400, 401, 403, 404, 409, 413, 429] } },
  { path: "/api/pages/{pageId}/file-fields", method: "get", op: { id: "databaseFileFields", tag: "Records", summary: "Where files dropped on a database go", description: `The database's Files properties you may change (\`fileFields\`: \`id\`, \`name\`) and whether you may add one (\`canAddFileField\`: the right to change its properties, fewer than 80 properties). Used before POST /api/upload with \`purpose=record\` and by \`page.toRecord\` for a file page. ${noStore}`, params: [p("pageId", "Database ID")], ok: { schema: { type: "object", properties: { fileFields: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } }, required: ["id", "name"] } }, canAddFileField: { type: "boolean" } }, required: ["fileFields", "canAddFileField"] }, description: "Files properties" }, errors: [400, 401, 403, 404] } },
  { path: "/api/pages/{pageId}/study", method: "get", op: { id: "studyQueue", tag: "Records", summary: "Your flashcards of a deck", description: `The same as the command study.queue, for read tokens too: counts, limits and your next cards. With \`offline=1\` the whole deck for studying offline instead (every card you may study – up to 5000 –, with content and your state, today's ratings and studied records, \`limits\` and \`baseLimits\` of another day, \`params\`, and per study view with filters the records it selects); a device builds its queue from it and sends its ratings later with study.reviews. ${noStore}`, params: [p("pageId", "Database ID"), q("view", "A study view whose filters select the cards"), q("zone", "IANA time zone of the study day"), q("limit", "Cards, 0–50 (default 50)", { type: "integer" }), q("ahead", "1: also learning cards due later today", { type: "string", enum: ["1"] }), q("offline", "1: the whole deck for studying offline", { type: "string", enum: ["1"] })], ok: { schema: { type: "object", additionalProperties: true }, description: "Counts and cards" }, errors: [400, 401, 403, 404, 429] } },
  { path: "/api/pages/{pageId}/study/export", method: "get", op: { id: "studyExport", tag: "Records", summary: "A deck's cards as CSV or Anki package", description: `One line per card you may study: front, back, hint, extra, tags, type and card (\`sub\`); document sides as Markdown, clozes as {{c1::…}}. With \`state=1\` your own learning state too (state, due, stability, difficulty, reviews, lapses) – never anyone else's. With \`format=apkg\` an Anki package instead (the legacy collection.anki2 every Anki version imports): one note per record (Basic, Basic and reversed, type in the answer, Cloze; multiple choice as Basic with the options on the front; image occlusion as Anki's Image Occlusion, one note per picture, Anki ≥ 23.10), tags, the select "Deck" as sub-decks, pictures and sounds of the database as media; cards as new, without learning state. ${noStore}`, params: [p("pageId", "Database ID"), q("format", "apkg: an Anki package instead of CSV", { type: "string", enum: ["csv", "apkg"] }), q("state", "1: add your learning state (CSV)", { type: "string", enum: ["1"] }), q("zone", "IANA time zone for the due dates"), q("view", "View ID (its filters)")], ok: { content: "text/csv", schema: { type: "string" }, description: "CSV (UTF-8 with BOM), or the .apkg (application/octet-stream)" }, errors: [400, 401, 403, 404, 409] } },
  { path: "/api/study/due", method: "get", op: { id: "studyDue", tag: "Records", summary: "What is due in all your decks", description: `The same as the command study.due, for read tokens too. ${noStore}`, params: [workspace, q("zone", "IANA time zone of the study day")], ok: { schema: { type: "object", additionalProperties: true }, description: "Decks with counts and your streak" }, errors: [400, 401, 403] } },
  { path: "/api/study/stats", method: "get", op: { id: "studyStats", tag: "Records", summary: "Your flashcard statistics", description: `The same as the command study.stats, for read tokens too. ${noStore}`, params: [q("workspace", "Workspace ID (all decks)", { type: "string", format: "uuid" }), q("page", "Deck (database) ID", { type: "string", format: "uuid" }), q("zone", "IANA time zone of the study day")], ok: { schema: { type: "object", additionalProperties: true }, description: "Statistics" }, errors: [400, 401, 403, 404] } },
  { path: "/api/pages/{pageId}/blocks/{blockId}", method: "get", op: { id: "blockPreview", tag: "Pages", summary: "Preview of a block link", description: `What a pasted block link shows: the page's (or with \`row\` the record's) title and the start of the block's text, as \`Page › text\` (#88). A block link is the page address with the block: \`/#page=<page>&block=<blockId>\` (records: \`/#page=<database>&row=<record>&block=<blockId>\`). \`found\` is false for a block that no longer exists. End-to-end encrypted pages have no text on the server: \`encrypted\` is true and title and text stay empty. ${noStore}`, params: [p("pageId", "Page ID (the database for a record)"), p("blockId", "Block ID", { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" }), q("row", "Record ID, for a block of a record's document", { type: "string", format: "uuid" })], ok: { schema: { type: "object", properties: { pageId: { type: "string", format: "uuid" }, rowId: { type: "string", format: "uuid" }, workspaceId: { type: "string", format: "uuid" }, blockId: { type: "string" }, title: { type: "string" }, text: { type: "string" }, found: { type: "boolean" }, encrypted: { type: "boolean" } }, required: ["pageId", "workspaceId", "blockId", "title", "text", "found", "encrypted"] }, description: "Title and text" }, errors: [400, 401, 403, 404] } },
  { path: "/api/blocks", method: "get", op: { id: "blockSearch", tag: "Workspace", summary: "Headings and blocks of documents", description: `For links to a block: headings and blocks of the documents a person may read whose text matches \`q\` (at least two characters). \`Page › Heading\` (or \`Page#Heading\`) lists the headings of the pages whose title matches the first part. A hit without \`blockId\` has no id yet; \`block.ids\` (POST /api/command with \`pageId\`, \`index\` and \`text\`) gives it one. ${noStore}`, params: [workspace, q("q", "Search words", { type: "string" }, true), q("exclude", "Leave out this page", { type: "string", format: "uuid" })], ok: { schema: { type: "array", items: { type: "object", properties: { pageId: { type: "string", format: "uuid" }, pageTitle: { type: "string" }, blockId: { type: ["string", "null"] }, index: { type: "integer", minimum: 0 }, text: { type: "string" }, level: { type: ["integer", "null"], description: "Heading level, null for other blocks" } }, required: ["pageId", "pageTitle", "blockId", "index", "text", "level"] } }, description: "Matches" }, errors: [400, 401, 403] } },
  { path: "/api/page-excerpts", method: "get", op: { id: "pageExcerpts", tag: "Pages", summary: "Start of the text of documents", description: `For the document list: one line of plain text from the start of each document the caller may read. Pages of encrypted spaces, pages behind a PIN journal or a protected page and anything but documents are left out. At most 100 IDs. ${noStore}`, params: [q("ids", "Comma-separated page IDs", { type: "string" }, true)], ok: { schema: { type: "object", properties: { excerpts: { type: "object", additionalProperties: { type: "string" } } } }, description: "Text by page ID" }, errors: [401] } },
  { path: "/api/link-targets", method: "get", op: { id: "linkTargets", tag: "Pages", summary: "Icons of linked pages and records", description: `For links in documents: the icon (emoji, \`icon:<name>:<colour>\`, \`/api/files/<id>\` or empty for the default) and kind of each page (\`<pageId>\`) or record (\`<pageId>:<rowId>\`) the caller may read; others are left out. A record of a database whose mentions are coloured by a select property also has \`color\`, its option's colour, when the caller may read that property. At most 100 IDs. ${noStore}`, params: [q("ids", "Comma-separated `<pageId>` or `<pageId>:<rowId>`", { type: "string" }, true), q("titles", "`1`: with the current title of each", { type: "string", enum: ["1"] })], ok: { schema: { type: "object", properties: { targets: { type: "object", additionalProperties: { type: "object", properties: { icon: { type: "string" }, kind: { type: "string" }, title: { type: "string" }, linked: { type: "boolean", description: "The title is made of linked records, as the caller may read them" }, color: { type: "string" } } } } } }, description: "Icon and kind by ID" }, errors: [401] } },
  { path: "/api/record-values", method: "get", op: { id: "recordProperties", tag: "Pages", summary: "The properties of a record with their current values", description: `Since 0.17.1. What the text of a document can show of a record: every property the caller may read, except files, with its current value as one line (\`text\`, empty for none), \`chips\` for select options and \`raw\` with \`format\` for dates, times and numbers. 404 for a record the caller may not read. ${noStore}`, params: [q("page", "Page ID of the database", { type: "string", format: "uuid" }, true), q("row", "Record ID", { type: "string", format: "uuid" }, true), q("zone", "IANA time zone for dates in text values"), q("hours", "The clock: 12 or 24", { type: "string", enum: ["12", "24"] })], ok: { schema: { type: "object", properties: { record: { type: "string" }, properties: { type: "array", items: { type: "object", properties: { id: { type: "string" }, property: { type: "string" }, type: { type: "string" }, record: { type: "string" }, text: { type: "string" }, chips: { type: "array", items: { type: "object", properties: { text: { type: "string" }, color: { type: "string" } } } }, raw: { type: ["string", "number"] }, format: { type: "object", additionalProperties: true } } } } }, required: ["record", "properties"] }, description: "Title and properties" }, errors: [400, 401, 404] } },
  { path: "/api/record-values", method: "post", op: { id: "recordValues", tag: "Pages", summary: "Current values of properties shown in a text", description: `Since 0.17.1. Changes nothing (read tokens too). For the properties of records a document shows (\`<span data-record-value="/#page=<database>&row=<record>" data-record-field="<property>">\`): one answer per entry, in order. \`null\` for whatever the caller is not shown – no access, deleted, hidden or unknown are not told apart. At most 100. ${noStore}`, body: { content: "application/json", required: true, schema: { type: "object", properties: { values: { type: "array", maxItems: 100, items: { type: "object", properties: { page: { type: "string", format: "uuid" }, row: { type: "string", format: "uuid" }, field: { type: "string" } }, required: ["page", "row", "field"] } }, zone: { type: "string", description: "IANA time zone for dates in text values" }, hours: { type: "integer", enum: [12, 24] } }, required: ["values"] } }, ok: { schema: { type: "object", properties: { values: { type: "array", items: { anyOf: [{ type: "object", properties: { property: { type: "string" }, type: { type: "string" }, record: { type: "string" }, text: { type: "string" }, chips: { type: "array", items: { type: "object", properties: { text: { type: "string" }, color: { type: "string" } } } }, raw: { type: ["string", "number"] }, format: { type: "object", additionalProperties: true } } }, { type: "null" }] } } }, required: ["values"] }, description: "The values" }, errors: [400, 401] } },
  { path: "/api/vocabulary", method: "get", op: { id: "vocabulary", tag: "Workspace", summary: "The terms of the workspace's vocabularies", description: `The databases that are a vocabulary (\`database.settings\` \`vocabulary\`) and that the caller may read, each with its look, the title property (\`field\`), whether the caller may add terms (\`add\`) and its terms: record id and names (title and aliases of 2 to 100 characters), with \`color\` when a select property gives the term one. Records and properties the caller may not read are left out. At most ${VOCABULARY_LIMITS.terms} terms per workspace (\`truncated\` when there are more). With an ETag: 304 while unchanged. ${noStore}`, params: [workspace], ok: { schema: { type: "object", properties: { vocabularies: { type: "array", items: { type: "object", properties: { id: { type: "string", format: "uuid" }, title: { type: "string" }, style: { type: "string", enum: [...VOCABULARY_STYLES] }, color: { type: "string" }, plural: { type: "boolean", description: "Each name is also marked with an `s` at the end; a term that has this very name comes first" }, add: { type: "boolean" }, field: { type: "string" }, text: { type: "string", description: "The first text property without read restrictions that the caller may write, for an explanation (only with `add`)" }, spaces: { type: "array", items: { type: "string", format: "uuid" }, description: "Only marked in texts of these spaces, sub-spaces included, as far as the caller can see them; absent: in the whole workspace" }, terms: { type: "array", items: { type: "object", properties: { id: { type: "string", format: "uuid" }, names: { type: "array", items: { type: "string" } }, untitled: { type: "boolean", description: "The title is not among the names (too short or too long): all of them are aliases" }, color: { type: "string" } }, required: ["id", "names"] } } }, required: ["id", "title", "style", "field", "terms"] } }, truncated: { type: "boolean" } }, required: ["vocabularies"] }, description: "Vocabularies and terms" }, errors: [400, 401, 403] } },
  { path: "/api/vocabulary/{pageId}/{rowId}", method: "get", op: { id: "vocabularyTerm", tag: "Workspace", summary: "The explanation of a vocabulary term", description: `The term's title, aliases and the vocabulary's title, with the explanation: \`html\`, the first ${VOCABULARY_LIMITS.blocks} blocks of the record's content as sanitized read-only HTML (\`truncated\` when there is more), or – where the content is empty – \`text\`, the first text property as inline Markdown. 404 for a term the caller may not read. ${noStore}`, params: [p("pageId", "Database ID"), p("rowId", "Record ID")], ok: { schema: { type: "object", properties: { pageId: { type: "string", format: "uuid" }, rowId: { type: "string", format: "uuid" }, title: { type: "string" }, aliases: { type: "array", items: { type: "string" } }, vocabulary: { type: "string" }, html: { type: "string" }, text: { type: "string" }, truncated: { type: "boolean" } }, required: ["pageId", "rowId", "title", "aliases", "vocabulary"] }, description: "The explanation" }, errors: [400, 401, 404] } },
  { path: "/api/pages/{pageId}/recordings", method: "get", op: { id: "notebookRecordings", tag: "Pages", summary: "Audio recordings of a notebook", description: `The recordings (\`fileId\` is served by GET /api/files/{fileId} with range requests), whether you may add some, the storage left for them (\`room\`, bytes; null: no limit) and the limits (three hours, size, chunk size). With \`upload\`: how much of an unfinished upload the server has. Ink written during a recording carries \`rec: {id, t}\` (lib/ink/README.md). Journals behind a PIN: 423 until unlocked. ${noStore}`, params: [p("pageId", "Page ID of the notebook"), q("upload", "Recording ID of an upload in progress", { type: "string", format: "uuid" })], ok: { schema: { type: "object", additionalProperties: true }, description: "Recordings, or the upload's size" }, errors: [400, 401, 403, 404, 423] } },
  { path: "/api/pages/{pageId}/recordings", method: "post", op: { id: "notebookRecordingAction", tag: "Pages", summary: "Upload, finish, rename or delete a notebook recording", description: "Upload: `?upload=<recording id>&offset=<bytes the server has>&type=<audio/webm|audio/ogg|audio/mp4>` with the raw bytes as `application/octet-stream` (at most 4 MiB per request; a repeated chunk is ignored, a gap answers 409). Then JSON `{action: \"finish\", recId, name, durationMs}` stores it as a file of the notebook (counted against the quota; at most three hours; 413 when too long, too large for its length or over the quota; 415 for other content). Also `{action: \"rename\", recId, name}`, `{action: \"delete\", recId}` (into the trash with its file) and `{action: \"discard\", recId}` (drops an unfinished upload). Needs editor rights; not on locked pages or in encrypted spaces.", write: true, params: [p("pageId", "Page ID of the notebook")], body: { content: "application/json", schema: { type: "object", properties: { action: { type: "string", enum: ["finish", "rename", "delete", "discard"] }, recId: { type: "string", format: "uuid" }, name: { type: "string", maxLength: 120 }, durationMs: { type: "integer", minimum: 0 } }, required: ["action", "recId"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "The recording, the upload's size, or ok" }, errors: [400, 401, 403, 404, 409, 413, 415, 423] } },
  { path: "/api/pages/{pageId}/preview", method: "get", op: { id: "pagePreview", tag: "Pages", summary: "Short preview of a page", description: `With \`full=1\`, documents also carry their whole content as sanitized read-only \`html\` (empty with \`encrypted\` for end-to-end encrypted spaces, \`locked\` behind a journal PIN), with an ETag (304 while unchanged). ${noStore}`, params: [p("pageId", "Page ID"), q("full", "1: the whole document as HTML", { type: "string", enum: ["1"] }), q("row", "Since 0.18.0: a record of this database; answers with its title and the beginning of its text", { type: "string", format: "uuid" })], ok: { schema: { type: "object", additionalProperties: true }, description: "Title, icon and the first lines" }, errors: [401, 403, 404] } },
  { path: "/api/pages/{pageId}/shares", method: "get", op: { id: "pageShares", tag: "Pages", summary: "Who has access to exactly this page", description: "`requests`: open requests for someone (`share.request`), grouped by address – for those who may add people; `mayRequest` and `mine`: whether you may ask, and your own open requests. `pending`: invited addresses without an account; with `inviteToken` (the invitation link is `/?invite=<token>`) for owners of the workspace while the instance sends no e-mail.", params: [p("pageId", "Page ID")], ok: { schema: { type: "object", additionalProperties: true }, description: "People, groups and links" }, errors: [401, 403, 404] } },
  { path: "/api/pages/{pageId}/unlinked", method: "get", op: { id: "unlinkedMentions", tag: "Pages", summary: "Texts naming this page without a link", params: [p("pageId", "Page ID")], ok: { schema: { type: "object", properties: { mentions: { type: "array", items: { type: "object", additionalProperties: true } } }, required: ["mentions"] }, description: "Mentions" }, errors: [401, 403, 404] } },
  { path: "/api/pages/{pageId}/snapshots/{snapshotId}/changes", method: "get", op: { id: "snapshotChanges", tag: "Pages", summary: "What a version changed", params: [p("pageId", "Page ID"), p("snapshotId", "Version ID"), q("against", "Compare with this version instead of the current content", { type: "string", format: "uuid" })], ok: { schema: { type: "object", additionalProperties: true }, description: "The differences" }, errors: [401, 403, 404] } },
  { path: "/api/pages/{pageId}/linked/{databaseId}", method: "get", op: { id: "linkedDatabase", tag: "Pages", summary: "A database embedded in a page (linked view)", params: [p("pageId", "Page ID"), p("databaseId", "Page ID of the database")], ok: { schema: { type: "object", additionalProperties: true }, description: "Database and rows" }, errors: [401, 403, 404] } },
  { path: "/api/import/sheet-database", method: "post", op: { id: "importSheetDatabase", tag: "Pages", summary: "Make a new database from a CSV file, Excel workbook or Numbers file", description: "A `.csv`, `.xlsx` or `.numbers` (Apple Numbers) file (up to 20 MB) as a new database in space `spaceId`, below page `parentId` if given – as \"Upload file…\" in the new page dialog does with the kind Database. The first row names the properties, the first column is the title, the other columns are typed by their values (number, date, checkbox, URL, else text); at most 5,000 rows and 200 columns are read. A workbook with several sheets and no `sheet` (from 0) answers with the names of its visible sheets (`sheets`) and makes nothing. Needs the right to create pages there; not in encrypted spaces and not with an API token. Nothing of the file is kept.", write: true, body: { content: "multipart/form-data", schema: { type: "object", properties: { file: { type: "string", format: "binary" }, spaceId: { type: "string", format: "uuid" }, parentId: { type: "string", format: "uuid" }, sheet: { type: "string" } }, required: ["file", "spaceId"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "The new database ({ id, title, rows, fields, truncated, spaceId, parentId }) or the workbook's sheets ({ sheets })" }, errors: [400, 401, 403, 404, 409, 413, 415, 422] } },
  { path: "/api/pages/{pageId}/import-sheet", method: "post", op: { id: "importSheetCells", tag: "Pages", summary: "Read an Excel workbook or Numbers file for a database's import", description: "An `.xlsx` or `.numbers` (Apple Numbers) file (up to 20 MB) for the database the person may change: the names of its visible sheets and, of sheet `sheet` (from 0), the first 100,000 rows and 200 columns as text. Nothing is kept; the records are then imported with `rows.import`, the first row naming the properties.", write: true, params: [p("pageId", "Page ID of the database")], body: { content: "multipart/form-data", schema: { type: "object", properties: { file: { type: "string", format: "binary" }, sheet: { type: "string" } }, required: ["file"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "The sheet's cells" }, errors: [400, 401, 403, 404, 409, 413, 415, 422] } },
  { path: "/api/pages/{pageId}/import-markdown", method: "post", op: { id: "importMarkdownRecords", tag: "Pages", summary: "Markdown files as records of a database", description: "One or more `.md` files or a ZIP (100 MB together); frontmatter becomes properties. `dryRun=1` only reports what would change.", write: true, params: [p("pageId", "Page ID of the database")], body: { content: "multipart/form-data", schema: { type: "object", properties: { file: { type: "array", items: { type: "string", format: "binary" } }, dryRun: { type: "string", enum: ["0", "1"] }, createMissing: { type: "string", enum: ["0", "1"], description: "Add properties the files use" }, updateExisting: { type: "string", enum: ["0", "1"], description: "Update records with the same ID" } }, required: ["file"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "What was (or would be) imported" }, errors: [400, 401, 403, 404, 413] } },
  // Records
  { path: "/api/pages/{pageId}/rows", method: "get", op: { id: "listRows", tag: "Records", summary: "Records of a database view, in windows", description: "Since 0.14.1. The records a view shows – its filters, sorts and saved order and the search `q` applied on the server, exactly as the view does – from `offset`, at most `limit` (up to 1,000) at a time, slim as with `GET /api/pages/{pageId}?rows=slim` (computed properties such as formulas and rollups are not sent: compute them or read them through `getPage`). `total` counts every record of the view. The first window of a table view also carries `summaries`: the footer's calculations over every record of the view (a table view with `pageSize`, since 0.14.4: every window). `all=1` gives every record you may see (no view needed), since 0.18.0 with `limit` (up to 10,000) in parts: each answer but the last has `next`, sent as `after` for the following one; `select=ids` the IDs and versions of the view's records (at most 501 – one more than a bulk change takes); `row` that one record (if you may see it); `format=csv` the view's records as CSV, with the columns `columns` (property IDs, comma-separated; hidden properties are left out). Records and properties hidden from you are never part of any answer. " + noStore, params: [p("pageId", "Page ID of the database"), q("view", "View ID (not with `all=1`)"), q("q", "Search text, as the view's search box"), q("in", "Since 0.14.4: search `q` only in this property (its ID), as the search box's column choice"), q("offset", "First record, from 0", { type: "integer", minimum: 0 }), q("limit", "Records per window (default 200, at most 1,000; with `all=1` per part, at most 10,000)", { type: "integer", minimum: 1, maximum: 10000 }), q("all", "1: every record you may see", { type: "string", enum: ["1"] }), q("after", "Since 0.18.0, with `all=1` and `limit`: the `next` of the part before"), q("select", "ids: only the IDs and versions", { type: "string", enum: ["ids"] }), q("row", "Only this record", { type: "string", format: "uuid" }), q("format", "csv: the records as a CSV file", { type: "string", enum: ["csv"] }), q("columns", "With `format=csv`: property IDs, comma-separated")], ok: { schema: { type: "object", properties: { total: { type: "integer" }, offset: { type: "integer" }, rows: { type: "array", items: { type: "object", additionalProperties: true } }, cursor: { type: "string", description: "The records' state, as `rowsCursor` of getPage" }, next: { type: "string", description: "With `all=1` and `limit`: where the next part starts" }, summaries: { type: "object", additionalProperties: true }, ids: { type: "array", items: { type: "object", properties: { id: { type: "string", format: "uuid" }, version: { type: "integer" } }, required: ["id", "version"] } } }, required: ["total", "cursor"] }, description: "A window of records, the IDs, or a CSV file" }, errors: [400, 401, 403, 404, 423] } },
  { path: "/api/pages/{pageId}/rows/{rowId}", method: "get", op: { id: "getRow", tag: "Records", summary: "A record with its document", description: "The header `X-Flowplan-Visit: 1` records the opening in your own quick-search history (not for API tokens).", params: [p("pageId", "Page ID of the database"), p("rowId", "Record ID")], ok: { schema: ref("RowDocument"), description: "The record" }, errors: [401, 403, 404] } },
  { path: "/api/pages/{pageId}/rows/{rowId}/backlinks", method: "get", op: { id: "rowBacklinks", tag: "Records", summary: "Records relating to this one", params: [p("pageId", "Page ID of the database"), p("rowId", "Record ID")], ok: { schema: { type: "object", additionalProperties: true }, description: "Backlinks by database" }, errors: [401, 403, 404] } },
  { path: "/api/pages/{pageId}/rows/{rowId}/requester", method: "get", op: { id: "rowRequester", tag: "Records", summary: "Whether the record can reply to its requester by e-mail", description: "Since 0.14.3 (#1093). `enabled`: an inbound e-mail address into the database has replies on; `requesters` the addresses in its requester property (empty when you may not read it); `recipients` those a reply goes to (known addresses, or all with the inbound address's `repliesUnknown`); `mayReply` whether you may send `comment.create` with `kind: \"external_reply\"` (edit rights on the record and read access to the property); `mail` whether the instance has outgoing mail and an inbound domain; `field` the property's name.", params: [p("pageId", "Page ID of the database"), p("rowId", "Record ID")], ok: { schema: { type: "object", properties: { enabled: { type: "boolean" }, requesters: { type: "array", items: { type: "string" } }, recipients: { type: "array", items: { type: "string" } }, mayReply: { type: "boolean" }, mail: { type: "boolean" }, field: { type: ["string", "null"] } }, required: ["enabled", "requesters", "recipients", "mayReply", "mail"] }, description: "The reply status" }, errors: [400, 401, 403, 404] } },
  { path: "/api/pages/{pageId}/rows/{rowId}/activity", method: "get", op: { id: "rowActivity", tag: "Records", summary: "Who changed what in a record, and when", description: "Since 0.14.3. The record's activity, newest first: changed properties (`field`, `from` → `to` as readable values – option names with their colours, people's names, record titles, dates as stored, long texts shortened), and when it was created, duplicated, moved, imported, deleted and restored. Edits of one property by one person within two minutes are one entry; `automation` names the rule or workflow that acted as its owner. Only properties you may read; kept as long as the database's versions. `next` is the `before` of the next page (null: no more).", params: [p("pageId", "Page ID of the database"), p("rowId", "Record ID"), q("before", "The `next` of the previous page"), q("limit", "Entries per page (1–200, default 50)", { type: "integer", minimum: 1, maximum: 200 })], ok: { schema: { type: "object", properties: { entries: { type: "array", items: { type: "object", additionalProperties: true, properties: { id: { type: "string" }, kind: { type: "string", enum: ["change", "created", "duplicated", "moved", "imported", "deleted", "restored", "tickets", "reply_sent", "reply_received", "pressed"] }, at: { type: "string", format: "date-time" }, actor: { type: "object", additionalProperties: true }, automation: { type: "string" }, field: { type: "object", additionalProperties: true }, from: { type: "object", additionalProperties: true }, to: { type: "object", additionalProperties: true } }, required: ["id", "kind", "at", "actor"] } }, next: { type: ["string", "null"] } }, required: ["entries", "next"] }, description: "A page of the activity" }, errors: [400, 401, 403, 404] } },
  { path: "/api/pages/{pageId}/rows/{rowId}/sla", method: "get", op: { id: "rowSla", tag: "Records", summary: "The SLA of a record", description: "Since 0.16.0 (#1264). For whoever may read the record and the database's SLA property. `enabled`: the database tracks SLA; `tracked`: the record has a clock (records created before SLA was switched on have none). `state` (`ok`, `risk`, `missed`, `paused`, `met`; null without a target), `active` the target that counts now (`response` until the first response, then `resolution`), `left` its working time left in ms (negative: overdue by), `running` whether it counts down (not paused or finished), `due` the moment it runs out if nothing pauses it, the times the clock `startedAt`, was answered (`respondedAt`), resolved (`resolvedAt`) and is paused since (`pausedSince`), and per target (`targets.response`, `targets.resolution`) the `target` and `left` in ms and whether it is `done`, `met`, `missed` or at `risk`.", params: [p("pageId", "Page ID of the database"), p("rowId", "Record ID")], ok: { schema: { type: "object", properties: { enabled: { type: "boolean" }, tracked: { type: "boolean" }, state: { type: ["string", "null"], enum: ["ok", "risk", "missed", "paused", "met", null] }, active: { type: ["string", "null"], enum: ["response", "resolution", null] }, left: { type: ["number", "null"] }, running: { type: "boolean" }, due: { type: ["string", "null"], format: "date-time" }, startedAt: { type: ["string", "null"], format: "date-time" }, respondedAt: { type: ["string", "null"], format: "date-time" }, resolvedAt: { type: ["string", "null"], format: "date-time" }, pausedSince: { type: ["string", "null"], format: "date-time" }, targets: { type: "object", additionalProperties: true } }, required: ["enabled"] }, description: "The record's SLA" }, errors: [401, 403, 404] } },
  { path: "/api/pages/{pageId}/rows/{rowId}/unlinked", method: "get", op: { id: "rowUnlinkedMentions", tag: "Records", summary: "Texts naming this record without a link", params: [p("pageId", "Page ID of the database"), p("rowId", "Record ID")], ok: { schema: { type: "object", properties: { mentions: { type: "array", items: { type: "object", additionalProperties: true } } }, required: ["mentions"] }, description: "Mentions" }, errors: [401, 403, 404] } },
  { path: "/api/pages/{pageId}/rows/{rowId}/snapshots/{snapshotId}/changes", method: "get", op: { id: "rowSnapshotChanges", tag: "Records", summary: "What a version of a record changed", params: [p("pageId", "Page ID of the database"), p("rowId", "Record ID"), p("snapshotId", "Version ID"), q("against", "Compare with this version instead", { type: "string", format: "uuid" })], ok: { schema: { type: "object", additionalProperties: true }, description: "The differences" }, errors: [401, 403, 404] } },
  { path: "/api/threads/pages", method: "get", op: { id: "commentPageMentions", tag: "Records", summary: "Pages and records to mention in a comment", description: `For "@" in comments: up to 8 pages and records of the comment's workspace the caller may read that match \`q\` (with an empty \`q\`: recently visited ones). ${noStore}`, params: [q("page", "Page ID of the comment", { type: "string", format: "uuid" }, true), q("row", "Record ID of the comment", { type: "string", format: "uuid" }), q("q", "Search text", { type: "string", maxLength: 100 })], ok: { schema: { type: "array", items: { type: "object", properties: { pageId: { type: "string", format: "uuid" }, rowId: { type: "string", format: "uuid" }, title: { type: "string" }, icon: { type: "string" }, kind: { type: "string" }, pageTitle: { type: "string" } } } }, description: "Pages and records" }, errors: [400, 401, 403, 404] } },
  { path: "/api/threads", method: "get", op: { id: "threads", tag: "Records", summary: "Inline comment threads of a page or record", params: [q("page", "Page ID", { type: "string", format: "uuid" }, true), q("row", "Record ID", { type: "string", format: "uuid" }), q("thread", "Only this thread", { type: "string", format: "uuid" })], ok: { schema: { type: "object", additionalProperties: true }, description: "Threads" }, errors: [400, 401, 403, 404] } },
  { path: "/api/document-authors", method: "get", op: { id: "documentAuthors", tag: "Pages", summary: "Who wrote what in a document", params: [q("page", "Page ID", { type: "string", format: "uuid" }, true), q("row", "Record ID", { type: "string", format: "uuid" })], ok: { schema: { type: "object", additionalProperties: true }, description: "Authors" }, errors: [400, 401, 403, 404] } },
  { path: "/api/time-entries/running", method: "get", op: { id: "runningTimer", tag: "Records", summary: "My running timer (record, time property and start), or null", ok: { schema: { type: "object", additionalProperties: true }, description: "Running timer" }, errors: [401] } },
  { path: "/api/time-entries", method: "get", op: { id: "timeEntries", tag: "Records", summary: "Time worked on a record", params: [q("page", "Page ID", { type: "string", format: "uuid" }, true), q("row", "Record ID", { type: "string", format: "uuid" }, true), q("field", "ID of the time property", { type: "string" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Entries" }, errors: [400, 401, 403, 404] } },
  { path: "/api/time-report", method: "get", op: { id: "timeReport", tag: "Records", summary: "Time report of a database", params: [q("page", "Page ID", { type: "string", format: "uuid" }, true), q("weeks", "1 to 26, default 8", { type: "integer", minimum: 1, maximum: 26 })], ok: { schema: { type: "object", additionalProperties: true }, description: "Hours per week and person" }, errors: [400, 401, 403, 404] } },
  { path: "/api/time-reports", method: "get", op: { id: "timeReports", tag: "Records", summary: "Time report of a database or a workspace", description: "Your own entries and those of records you may read (field permissions apply). Periods use the server's time zone, weeks start on Monday. `format=csv` returns comma-separated values, `format=excel` semicolons, decimal commas and a byte order mark. Amounts only for workspace members with edit rights. " + noStore, params: [q("page", "Page ID of a database (or `workspace`)", { type: "string", format: "uuid" }), q("workspace", "Workspace ID (or `page`)", { type: "string", format: "uuid" }), q("period", "Period", { type: "string", enum: ["this-week", "this-month", "last-month", "custom"], default: "this-month" }), q("from", "First day for `custom` (YYYY-MM-DD)", { type: "string", format: "date" }), q("to", "Last day for `custom` (YYYY-MM-DD)", { type: "string", format: "date" }), q("person", "Only this person", { type: "string", format: "uuid" }), q("database", "Only this database", { type: "string", format: "uuid" }), q("project", "Only this related record, or `none`"), q("status", "Billing status", { type: "string", enum: ["open", "billed", "unbillable"] }), q("billable", "Billable (`yes`: open or billed) or not", { type: "string", enum: ["yes", "no"] }), q("group", "Grouping", { type: "string", enum: ["person", "project", "record", "database", "day", "week"], default: "person" }), q("format", "Answer format", { type: "string", enum: ["json", "csv", "excel"], default: "json" })], ok: { schema: { type: "object", additionalProperties: true }, description: "Totals, groups and entries (or a CSV file)" }, errors: [400, 401, 403, 404] } },
  { path: "/api/time-reports", method: "post", op: { id: "timeReportAction", tag: "Records", summary: "Billing status of time entries, hourly rates and currency", description: "`{ action: \"billing\", status: open|billed|unbillable, ids, workspace }` or with `filter` (the GET parameters) for the whole filtered set – marking it billed leaves entries that are not billable as they are. Needs edit rights on the record and its time property; audit-logged. `{ action: \"rate\", workspace, kind: person|project, targetId, rate | null }` and `{ action: \"currency\", workspace, currency }` are for workspace owners.", write: true, body: { content: "application/json", schema: { type: "object", properties: { action: { type: "string", enum: ["billing", "rate", "currency"] }, status: { type: "string", enum: ["open", "billed", "unbillable"] }, ids: { type: "array", items: { type: "string", format: "uuid" } }, filter: { type: "object", additionalProperties: true }, workspace: { type: "string", format: "uuid" }, kind: { type: "string", enum: ["person", "project"] }, targetId: { type: "string", format: "uuid" }, rate: { type: ["number", "null"] }, currency: { type: "string", pattern: "^[A-Z]{3}$" } }, required: ["action"], additionalProperties: false }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "`{ changed, skipped }`, the rates or the currency" }, errors: [400, 401, 403, 404, 413] } },
  { path: "/api/banners", method: "get", op: { id: "listBanners", tag: "Workspace", summary: "Banners of the administration for the signed-in person", description: "Banners each person sees until they close them (Settings → Instance → Maintenance & notices). Not with API tokens: the answer is empty. " + noStore, ok: { schema: { type: "object", properties: { banners: { type: "array", items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, message: { type: "string" }, linkUrl: { type: ["string", "null"] }, linkLabel: { type: ["string", "null"] }, tone: { type: "string", enum: ["info", "promo", "success", "warning"] }, surface: { type: "string", enum: ["everywhere", "browser"] } } } } }, required: ["banners"] }, description: "The banners" }, errors: [401] } },
  { path: "/api/maintenance", method: "get", op: { id: "maintenanceNotice", tag: "Workspace", summary: "Scheduled maintenance announced by the administration", description: "`notice` is null when none is announced or it has ended. " + noStore, ok: { schema: { type: "object", properties: { notice: { type: ["object", "null"], properties: { message: { type: "string" }, start: { type: "integer", description: "Unix time in ms" }, end: { type: "integer", description: "Unix time in ms" } } }, move: { type: "object", description: "Instance move: read-only (changes are refused with 423) and, once moved, the new address", properties: { readOnly: { type: "boolean" }, movedTo: { type: ["string", "null"] }, redirect: { type: "boolean" } } } }, required: ["notice"] }, description: "The notice" }, errors: [401] } },
  { path: "/api/sprint-charts", method: "get", op: { id: "sprintCharts", tag: "Records", summary: "Burndown of a sprint", params: [q("page", "Page ID", { type: "string", format: "uuid" }, true), q("sprint", "Sprint ID", { type: "string" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Chart data" }, errors: [400, 401, 403, 404] } },
  { path: "/api/ticket-refs", method: "get", op: { id: "ticketPrefixes", tag: "Records", summary: "Ticket prefixes (WEB-123) readable in the workspace of a page", params: [q("page", "Page ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "array", items: { type: "object", additionalProperties: true } }, description: "Prefixes" }, errors: [400, 401, 403, 404] } },
  { path: "/api/ticket-ref", method: "get", op: { id: "ticketByKey", tag: "Records", summary: "The record behind a ticket number", params: [q("page", "Page ID (names the workspace)", { type: "string", format: "uuid" }, true), q("key", "e.g. WEB-123", { type: "string" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "The record" }, errors: [400, 401, 403, 404] } },
  { path: "/api/ticket-thread", method: "get", op: { id: "ticketThread", tag: "Records", summary: "Customer conversation of a service desk record", params: [q("page", "Page ID", { type: "string", format: "uuid" }, true), q("row", "Record ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Messages" }, errors: [400, 401, 403, 404] } },
  { path: "/api/transfer-targets", method: "get", op: { id: "transferTargets", tag: "Records", summary: "Databases a record can move to", params: [q("page", "Page ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Targets" }, errors: [400, 401, 403, 404] } },
  { path: "/api/dashboard-metric", method: "get", op: { id: "dashboardMetric", tag: "Records", summary: "One number from a database", params: [q("source", "Page ID of the database", { type: "string", format: "uuid" }, true), q("view", "View ID (its filters)"), q("aggregate", "How to combine", { type: "string", enum: ["count", "sum", "average", "min", "max"], default: "count" }), q("field", "Property ID for sum, average, min, max")], ok: { schema: { type: "object", additionalProperties: true }, description: "The value" }, errors: [400, 401, 403, 404] } },
  { path: "/api/dashboard-sources", method: "get", op: { id: "dashboardSources", tag: "Records", summary: "Databases a dashboard may count", params: [q("page", "Page ID of the dashboard", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Sources" }, errors: [400, 401, 403, 404] } },
  { path: "/api/git-config", method: "get", op: { id: "gitConfig", tag: "Records", summary: "Git integration of a database", params: [q("page", "Page ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Settings" }, errors: [400, 401, 403, 404, 423] } },
  { path: "/api/git-links", method: "get", op: { id: "gitLinks", tag: "Records", summary: "Branches and pull requests linked to a record", params: [q("page", "Page ID", { type: "string", format: "uuid" }, true), q("row", "Record ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Links" }, errors: [400, 401, 403, 404] } },
  { path: "/api/whiteboards/{pageId}/cards", method: "get", op: { id: "whiteboardCards", tag: "Pages", summary: "Live data of records shown as cards on a whiteboard", params: [p("pageId", "Page ID of the whiteboard"), q("rows", "Comma-separated `pageId:rowId` pairs, at most 200", { type: "string" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Cards" }, errors: [400, 401, 403, 404] } },
  { path: "/api/whiteboards/{pageId}/relation-graph", method: "get", op: { id: "whiteboardRelationGraph", tag: "Pages", summary: "Records along relation properties, for a diagram on a whiteboard", description: "Since 0.14.2 (\"Relations as diagram\"). Without `follow`: the start record (`start` with `title`, `frame`, the title for the frame on the board – of linked records only those everybody with the board may read –, and `database`) and the relation `properties` to offer – those of the start record's database and of the databases they lead to, each with `pageId`, `database`, `fieldId`, `name`, `targetPageId` and, for a two-way relation, `inverse` ({pageId, fieldId}). With `follow`: `start`, `nodes` ({pageId, rowId, key, layer, title}; layer 0 is the start record, negative above, positive below), `edges` ({from, to, pageId, fieldId, role}; from is the record holding the property) and `truncated` (more records than `limit`). From the start record the walk goes `up` and `down` (0–5 levels each): a property with role `up` (e.g. Parents) leads a level up, `down` a level down – followed backwards it leads the other way, so one-way relations work in both directions – and `beside` (e.g. Partner) stays on the level; those records are not followed further. Each record appears once; a link of a two-way pair whose both sides are followed counts once. Only databases, records and properties the caller may read: a hidden property is not followed, a hidden record not shown.", params: [p("pageId", "Page ID of the whiteboard"), q("page", "Database of the start record", { type: "string", format: "uuid" }, true), q("row", "Start record", { type: "string", format: "uuid" }, true), q("follow", "JSON array of `{pageId, fieldId, role}` (role `up`, `down` or `beside`), at most 20", { type: "string" }), q("up", "Levels up, 0–5", { type: "integer", minimum: 0, maximum: 5 }), q("down", "Levels down, 0–5", { type: "integer", minimum: 0, maximum: 5 }), q("limit", "Most records, 1–200 (default 200)", { type: "integer", minimum: 1, maximum: 200 })], ok: { schema: { type: "object", additionalProperties: true }, description: "Properties, or the graph" }, errors: [400, 401, 403, 404] } },
  // Meeting notes (#199): the /meet block, its recording, transcript and summary
  { path: "/api/meetings", method: "post", op: { id: "createMeeting", tag: "Meetings", summary: "Create a meeting note from audio or a transcript", description: "Creates a meeting block (title, date, attendees, summary, agenda, transcript) at the end of the document `pageId`, or a new record in the database `databaseId` with the block as its document (its date, attendees (person), duration (number, minutes) and status properties are filled when present). `audio` is one file with everyone; `me` and `others` are the microphone and the call as separate tracks (with loudspeakers, echoes of the call in `me` are dropped). M4A, MP3, WAV, AAC, OGG and WebM; each track at most WHISPER_MAX_MB (default 200 MB). Alternatively `transcript` as text (one passage per line, optionally `Name: text`). Transcription (the instance's Whisper service) and the summary (the instance's AI: action items with owner and due date as tasks – owners who are members become mentions and see them in My tasks –, topics and open points, each with numbered citations of transcript segments; at least one minute of audio) run in the background: answers 202 with the meeting's id; poll `statusUrl`. Needs a write token with the permission “AI and transcription”; `consent: true` when the workspace requires consent (428 otherwise). The audio is deleted after the transcript unless the workspace keeps it. The audio counts against your transcription minutes per calendar month (UTC) and your longest recording (GET /api/transcribe/quota): 429 when the minutes are used up, 413 when a recording is longer than allowed.", write: true, body: { content: "multipart/form-data", schema: { type: "object", properties: { pageId: { type: "string", format: "uuid" }, databaseId: { type: "string", format: "uuid" }, title: { type: "string", maxLength: 300 }, date: { type: "string", format: "date" }, attendees: { type: "string", description: "JSON array or comma-separated names or e-mail addresses" }, instructions: { type: "string", enum: ["auto", "status", "oneonone", "workshop", "customer", "custom"] }, prompt: { type: "string", maxLength: 4000 }, audio: { type: "string", format: "binary" }, me: { type: "string", format: "binary" }, others: { type: "string", format: "binary" }, transcript: { type: "string" }, consent: { type: "boolean" }, language: { type: "string", enum: [...MEETING_LANGUAGES] } } }, required: true }, ok: { status: 202, schema: { type: "object", properties: { id: { type: "string", format: "uuid" }, pageId: { type: "string" }, rowId: { type: ["string", "null"] }, status: { type: "string" }, statusUrl: { type: "string" } }, required: ["id", "status", "statusUrl"] }, description: "The meeting, processing in the background" }, errors: [400, 401, 403, 404, 409, 413, 415, 428, 429, 501] } },
  { path: "/api/meetings/{meetingId}", method: "get", op: { id: "getMeeting", tag: "Meetings", summary: "Status of a meeting note", description: "`status`: new, recording, transcribing, summarizing, done or failed (`error` says why; `done` with an `error` means the transcript is there but no summary; `errorDetail` – for instance administrators only – what went wrong, e.g. a timeout or the transcription service's answer). While transcribing, `progress` says how long it has been running (`elapsedMs`) on how much audio (`audioMs`, 0 when unknown), with the `share` (0 to 1) of a recording sent to the service in several parts, else null. With `content=1` also `title`, `summary` and `agenda` (the participants' notes) as Markdown and the `transcript` segments (time in seconds, speaker, track `me`/`others`/`mixed`, session, `hallucination`: no speech – silence phrases or repetitions the recogniser made up, left out of the summary –, `edited`: corrected by a person). `pendingAssignees`: the people the AI summary gave a task to who are not notified yet – a person confirms that in the block, never a token. Needs read access to the page; kept audio is listed as file URLs. " + noStore, params: [p("meetingId", "Meeting ID"), q("content", "1: with summary, agenda and transcript")], ok: { schema: { type: "object", additionalProperties: true }, description: "The meeting" }, errors: [401, 403, 404] } },
  { path: "/api/meetings/{meetingId}/summarize", method: "post", op: { id: "regenerateMeetingSummary", tag: "Meetings", summary: "Write the summary again", description: "With other instructions, without transcribing again. Needs edit rights and “AI and transcription” for tokens.", write: true, params: [p("meetingId", "Meeting ID")], body: { content: "application/json", schema: { type: "object", properties: { instructions: { type: "string", enum: ["auto", "status", "oneonone", "workshop", "customer", "custom"] }, prompt: { type: "string", maxLength: 4000 }, language: { type: "string", enum: [...MEETING_LANGUAGES] } } }, required: false }, ok: { schema: { type: "object", additionalProperties: true }, description: "The meeting" }, errors: [400, 401, 403, 404, 409] } },
  { path: "/api/meetings/{meetingId}/retranscribe", method: "post", op: { id: "retranscribeMeeting", tag: "Meetings", summary: "Transcribe the kept audio again", description: "Counts against your transcription minutes (429 when they are used up, GET /api/transcribe/quota). For sessions whose audio the workspace keeps: transcribes it again (e.g. with a better glossary or model) and writes the summary anew; the earlier summary stays in the page's versions. Transcript passages people corrected stay and new segments at their time are left out, unless `force: true`. `dryRun: true` changes nothing and only answers how many corrected passages there are (`edited`). Answers the meeting with `edited`, `keepsEdited` and `started`; poll the status. 409 when no audio is kept or the meeting is being processed. Needs edit rights and “AI and transcription” for tokens.", write: true, params: [p("meetingId", "Meeting ID")], body: { content: "application/json", schema: { type: "object", properties: { force: { type: "boolean", description: "Replace corrected passages too" }, dryRun: { type: "boolean", description: "Only count the corrected passages" }, language: { type: "string", enum: [...MEETING_LANGUAGES] } } }, required: false }, ok: { schema: { type: "object", properties: { edited: { type: "integer" }, keepsEdited: { type: "boolean" }, started: { type: "boolean" } }, additionalProperties: true }, description: "The meeting" }, errors: [400, 401, 403, 404, 409, 429, 501] } },
  { path: "/api/meetings/{meetingId}/ask", method: "post", op: { id: "askMeeting", tag: "Meetings", summary: "Ask a question about one meeting", description: "Answered from the meeting's transcript and agenda only, as a text stream; `[S12]` names the transcript segment (header `X-Flowplan-Segments`: base64 JSON list of segment ids, S1 first).", write: true, params: [p("meetingId", "Meeting ID")], body: { content: "application/json", schema: { type: "object", properties: { question: { type: "string", maxLength: 2000 } }, required: ["question"] }, required: true }, ok: { content: "text/plain", description: "The answer" }, errors: [400, 401, 403, 404, 409, 429] } },
  // Journal
  { path: "/api/journals/{journalId}/review", method: "get", op: { id: "journalReview", tag: "Journal", summary: "Review of a period", params: [p("journalId", "Page ID of the journal"), q("from", "YYYY-MM-DD", { type: "string", format: "date" }, true), q("to", "YYYY-MM-DD", { type: "string", format: "date" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Days, trackers and entries" }, errors: [400, 401, 403, 404] } },
  { path: "/api/journals/{dayId}/events", method: "get", op: { id: "journalEvents", tag: "Journal", summary: "Appointments of a journal day", description: "Dated records of the databases you may read and the journal's iCal calendar, without the sources the journal leaves out (journal option `eventsOff`: database ids and `ics` for the calendar; `eventDates`: the date property chosen per database id). A database created later counts until it is left out.", params: [p("dayId", "Page ID of the day page"), q("zone", "IANA time zone, default UTC")], ok: { schema: { type: "object", additionalProperties: true }, description: "Events" }, errors: [400, 401, 403, 404] } },
  { path: "/api/journals/{journalId}/event-sources", method: "get", op: { id: "journalEventSources", tag: "Journal", summary: "Databases that can give a journal's appointments", description: `For "Appointments from" in the journal's settings: the databases of the journal's workspace with a date property that you may read, with their space, date properties and the date property that counts without a choice. Only for people who may change the journal's settings. ${noStore}`, params: [p("journalId", "Page ID of the journal")], ok: { schema: { type: "object", properties: { databases: { type: "array", items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, icon: { type: "string" }, space: { type: "string" }, dateFields: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } }, required: ["id", "name"] } }, dateField: { type: "string" } }, required: ["id", "title", "icon", "space", "dateFields", "dateField"] } } }, required: ["databases"] }, description: "Databases" }, errors: [400, 401, 403, 404, 423] } },
  { path: "/api/journals/{dayId}/completed", method: "get", op: { id: "journalCompleted", tag: "Journal", summary: "Records and tasks completed on a journal day", description: "Tasks ticked off in documents that day (`kind: \"task\"`; any page you may read, your own task page included, not the day page itself; while still done; with `mine=1` those you ticked off or that are given to you) and database records whose latest change to done (by their database's done rule) falls on the day in the given time zone and that are still done; only records the caller may read. With `mine=1` (\"Only mine\") only the caller's: records they made done themselves (an automation counts for the person who set it up) and records a person property assigns to them, whoever completed them; changes recorded before Flowplan knew who made them count only by the assignment. Without `mine` the caller's choice for the journal (command `journal.completedMine`), `1` until they made one. Empty when the journal switched the list off (option `completed`).", params: [p("dayId", "Page ID of the day page"), q("zone", "IANA time zone, default UTC"), q("mine", "1: only mine, 0: all; default: your choice for the journal, else 1", { type: "string", enum: ["0", "1"] })], ok: { schema: { type: "object", additionalProperties: true }, description: "items (kind record or task, pageId, rowId (\"\" for a task in a page), title (a task: its text), database (a task: its page title), icon, at in ms), more (how many beyond the first 100), mine (whether the list is only mine) and all (how many the list would have with mine=0)" }, errors: [400, 401, 403, 404, 423] } },
  // End-to-end encrypted spaces: ciphertext only
  { path: "/api/e2ee/identity", method: "get", op: { id: "e2eeIdentity", tag: "Encryption", summary: "My key pair as stored on the server", description: "The public key and the private key wrapped with the passphrase and with the recovery key (opaque to the server); null before setup.", ok: { schema: { type: "object", additionalProperties: true }, description: "Identity" }, errors: [401] } },
  { path: "/api/e2ee/spaces/{spaceId}", method: "get", op: { id: "e2eeSpaceKeys", tag: "Encryption", summary: "Sealed keys and key holders of an encrypted space", params: [p("spaceId", "Space ID")], ok: { schema: { type: "object", additionalProperties: true }, description: "Key version, my sealed keys, members holding the key" }, errors: [401, 403, 404] } },
  { path: "/api/e2ee/spaces/{spaceId}/archive", method: "get", op: { id: "e2eeArchive", tag: "Encryption", summary: "Encrypted archive of a space", description: "Every document as encrypted snapshot and updates, encrypted titles, my sealed space keys and my wrapped private key. Decryptable with the passphrase or the recovery key only.", params: [p("spaceId", "Space ID")], ok: { schema: { type: "object", additionalProperties: true }, description: "The archive (Content-Disposition: attachment)" }, errors: [401, 403, 404] } },
  { path: "/api/e2ee/pages/{pageId}/folder", method: "get", op: { id: "e2eeFolder", tag: "Encryption", summary: "Files of a folder in an encrypted space", description: "The newest 5,000 files with their encrypted name, type and size (`cipher`); the client decrypts, sorts and filters. Upload with POST /api/upload, `purpose=e2ee`, `fileId` and `cipher`.", params: [p("pageId", "Page ID of the folder")], ok: { schema: { type: "object", additionalProperties: true }, description: "Files, their number and whether you may change them" }, errors: [400, 401, 403, 404, 409] } },
  { path: "/api/e2ee/pages/{pageId}/thumbs", method: "get", op: { id: "e2eeThumbs", tag: "Encryption", summary: "Encrypted small pictures of a folder's files", params: [p("pageId", "Page ID of the folder"), q("ids", "File IDs, separated by commas, at most 60")], ok: { schema: { type: "object", additionalProperties: true }, description: "Ciphertexts by file" }, errors: [400, 401, 403, 404] } },
  { path: "/api/e2ee/pages/{pageId}/log", method: "get", op: { id: "e2eeLog", tag: "Encryption", summary: "Encrypted updates of a document", description: "The encrypted snapshot (when `after` is before it) and every encrypted update after `after`.", params: [p("pageId", "Page ID"), q("after", "Last sequence number already known", { type: "integer", minimum: 0 })], ok: { schema: { type: "object", additionalProperties: true }, description: "Snapshot and updates" }, errors: [400, 401, 403, 404] } },
  // Files
  { path: "/api/files/{fileId}", method: "get", op: { id: "getFile", tag: "Files", summary: "Download a file", description: "Needs read access to the page the file belongs to. Supports `Range` requests. The address always gives the current version; it is answered with a tag (`ETag`), so a copy is asked for again after a change.", params: [p("fileId", "File ID"), q("fileVersion", "An earlier version of the file (`id` of GET /api/files/{fileId}/versions) instead of the current one; only for those who may see the versions", { type: "string", format: "uuid" })], ok: { content: "application/octet-stream", description: "The file with its own content type" }, errors: [401, 403, 404] } },
  { path: "/api/file-names", method: "get", op: { id: "fileNames", tag: "Files", summary: "Current and earlier names of renamed files", description: `For documents: a block that names an uploaded file with one of its earlier names (a file card's title, an image's alternative text, a link's text) shows its current \`name\` instead; any other label is the block's own. \`content\` is there once the file has another content than its first one (a new version) and changes with it, for loading the file again. Only renamed files and files with a new version the caller may read (the same access as the download) are listed; others, files in the trash and files of end-to-end encrypted spaces are left out. At most 200 IDs. ${noStore}`, params: [q("ids", "Comma-separated file IDs", { type: "string" }, true)], ok: { schema: { type: "object", properties: { files: { type: "array", items: { type: "object", properties: { id: { type: "string", format: "uuid" }, name: { type: "string" }, former: { type: "array", items: { type: "string" }, description: "Earlier names, oldest first" }, content: { type: "string", description: "Changes with the content of the file" } }, required: ["id", "name", "former"] } } }, required: ["files"] }, description: "Names of the renamed files" }, errors: [400, 401] } },
  { path: "/api/files/{fileId}/name", method: "get", op: { id: "fileName", tag: "Files", summary: "Stored name of a file and what the caller may do with it", description: "The same access as the download. `name` is the stored name (with its extension), `canRename` whether the caller may rename it with the command `file.rename`; otherwise `blocked` says why: `read-only` (no edit rights on the file's page, or the file is only seen through another page), `locked`, `encrypted` (end-to-end encrypted space) or `chat` (a file of a chat message). `canVersion`: whether a new version may be uploaded; for those who may change the file also its current `version` and whether it has handwriting or highlights (`annotated`), which a new version starts without.", params: [p("fileId", "File ID")], ok: { schema: { type: "object", properties: { id: { type: "string", format: "uuid" }, name: { type: "string" }, canRename: { type: "boolean" }, mime: { type: "string" }, blocked: { type: "string", enum: ["read-only", "locked", "encrypted", "chat"] }, canVersion: { type: "boolean" }, version: { type: "integer" }, annotated: { type: "boolean" } }, required: ["id", "name", "canRename"] }, description: "Name and rename right" }, errors: [401, 404] } },
  { path: "/api/files/{fileId}/versions", method: "get", op: { id: "fileVersions", tag: "Files", summary: "Versions of a file", description: "The current version (`id` null) and the earlier ones, newest first: who uploaded each, when, its size, and whether it has annotations. Download an earlier one with GET /api/files/{fileId}?fileVersion=<id>. For those who may change the file, also while its page is locked; readers and share links only ever get the current version. A new version is uploaded with POST /api/upload and `purpose=version`. `limits`: how many earlier versions are kept (`max`, 0: none) and for how many days (`days`, 0: no limit). `linkedPages`: other pages that show the same file. `canChange`: whether a new version, restoring and deleting are possible now.", params: [p("fileId", "File ID")], ok: { schema: { type: "object", properties: { id: { type: "string", format: "uuid" }, name: { type: "string" }, mime: { type: "string" }, version: { type: "integer" }, canChange: { type: "boolean" }, linkedPages: { type: "integer" }, limits: { type: "object", properties: { max: { type: "integer" }, days: { type: "integer" } }, required: ["max", "days"] }, versions: { type: "array", items: { type: "object", properties: { id: { type: "string", format: "uuid", nullable: true, description: "null: the current version" }, version: { type: "integer" }, name: { type: "string" }, mime: { type: "string" }, size: { type: "integer" }, createdAt: { type: "string" }, createdBy: { type: "object", nullable: true, properties: { id: { type: "string" }, name: { type: "string" } } }, sentBy: { type: "string", description: "Sent through a link to collect files: the name given there (may be empty); `createdBy` is null" }, annotated: { type: "boolean", description: "Has handwriting or highlights of its own" }, url: { type: "string", description: "Address of this version's content" } }, required: ["id", "version", "name", "mime", "size", "createdAt", "createdBy", "annotated", "url"] } } }, required: ["id", "name", "mime", "version", "canChange", "linkedPages", "limits", "versions"] }, description: "The versions" }, errors: [401, 403, 404, 409, 423] } },
  { path: "/api/files/{fileId}/versions/{versionId}", method: "delete", op: { id: "deleteFileVersion", tag: "Files", summary: "Delete an earlier version of a file", description: "For good, with its annotations; frees its storage. The current version cannot be deleted. The same right as changing the file.", write: true, params: [p("fileId", "File ID"), p("versionId", "Version ID")], ok: { schema: ref("Ok"), description: "Deleted" }, errors: [401, 403, 404, 409, 423] } },
  { path: "/api/files/{fileId}/versions/{versionId}/restore", method: "post", op: { id: "restoreFileVersion", tag: "Files", summary: "Restore an earlier version of a file", description: "Its content becomes a new version, with the annotations it had; the version current until now joins the list, so nothing is lost. Counts towards the storage. `expectedVersion` refuses (409) when the file has another version by now.", write: true, params: [p("fileId", "File ID"), p("versionId", "Version ID")], body: { content: "application/json", schema: { type: "object", properties: { expectedVersion: { type: "integer", minimum: 1 } } } }, ok: { schema: { type: "object", properties: { id: { type: "string", format: "uuid" }, url: { type: "string" }, name: { type: "string" }, mime: { type: "string" }, size: { type: "integer" }, version: { type: "integer" } }, required: ["id", "url", "name", "mime", "size", "version"] }, description: "The file with its new version" }, errors: [400, 401, 403, 404, 409, 413, 423] } },
  { path: "/api/files/{fileId}/html", method: "get", op: { id: "htmlPreview", tag: "Files", summary: "Sandboxed preview of an HTML file", description: "The same access as the download. Only files named `.html` or `.htm`, up to 5 MB (larger: 413, other files: 415). The bytes unchanged as `text/html` (character set from a byte order mark or `<meta charset>`, else UTF-8) with a policy that sandboxes the page and loads nothing: no scripts, forms or external resources, pictures and fonts only as `data:`.", params: [p("fileId", "File ID"), q("fileVersion", "An earlier version of the file (`id` of GET /api/files/{fileId}/versions) instead of the current one; only for those who may see the versions", { type: "string", format: "uuid" })], ok: { content: "text/html", description: "The file as a sandboxed page" }, errors: [401, 403, 404, 413, 415, 423] } },
  { path: "/api/files/{fileId}/sheet", method: "get", op: { id: "sheetPreview", tag: "Files", summary: "Cells of a spreadsheet file", description: "The same access as the download. Only files named `.csv`, `.xlsx` or `.numbers` (Apple Numbers), up to 20 MB (larger: 413; `.xls` and other files: 415; an unreadable file: 422). The names of the workbook's visible sheets and, of sheet `sheet` (from 0), the first 5,000 rows and 200 columns as the text the spreadsheet shows: numbers as stored, numbers with a date format as ISO dates, booleans as TRUE/FALSE, formulas as their saved value (in a Numbers file each table is a sheet of its own, dates are ISO dates); `truncated` says more was left out. A CSV's delimiter is guessed; its encoding is UTF-8 (with or without byte order mark), UTF-16 with one, else Windows-1252.", params: [p("fileId", "File ID"), q("fileVersion", "An earlier version of the file (`id` of GET /api/files/{fileId}/versions) instead of the current one; only for those who may see the versions", { type: "string", format: "uuid" }), q("sheet", "Sheet number, from 0 (default 0)", { type: "integer", minimum: 0 })], ok: { schema: { type: "object", properties: { kind: { type: "string", enum: ["csv", "xlsx", "numbers"] }, sheets: { type: "array", items: { type: "string" } }, sheet: { type: "integer" }, rows: { type: "array", items: { type: "array", items: { type: "string" } } }, columns: { type: "integer" }, truncated: { type: "boolean" }, limits: { type: "object", properties: { rows: { type: "integer" }, columns: { type: "integer" } }, required: ["rows", "columns"] }, delimiter: { type: "string" }, encoding: { type: "string" }, asDatabase: { type: "boolean", description: "Whether this person may make a database of the sheet next to the file's page (POST)" } }, required: ["kind", "sheets", "sheet", "rows", "columns", "truncated", "limits"] }, description: "The sheet's cells" }, errors: [401, 403, 404, 413, 415, 422, 423] } },
  { path: "/api/files/{fileId}/sheet", method: "post", op: { id: "sheetToDatabase", tag: "Files", summary: "A sheet of a spreadsheet file as a new database", description: "In the browser (API tokens are refused). The sheet `sheet` (from 0) of a `.csv`, `.xlsx` or `.numbers` file, read like the preview (the first 5,000 rows and 200 columns), becomes a database beside the page the file is in (a journal day's file: at the top of its space), with the rights of creating a page there. With `parentId` (\"Convert to table\" on the file's card) it becomes a sub-page of that document instead (a journal day's: at the top of its space), with the rights of changing the document and of creating a page in its space; the browser then embeds it in the document. The first row names the properties unless `header` is false; the first column is the title, the others are typed by their values (number, date, checkbox, URL, else text). The file stays unchanged.", write: true, params: [p("fileId", "File ID")], body: { content: "application/json", schema: { type: "object", properties: { sheet: { type: "integer", minimum: 0 }, header: { type: "boolean" }, parentId: { type: "string", format: "uuid", description: "The document to put the database below (\"Convert to table\")" } } } }, ok: { schema: { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, rows: { type: "integer" }, fields: { type: "integer" }, truncated: { type: "boolean" }, view: { type: "object", additionalProperties: true, description: "The database's table view, for an embed" } }, required: ["id", "title", "rows", "fields", "truncated", "view"] }, description: "The new database" }, errors: [400, 401, 403, 404, 409, 413, 415, 422] } },
  { path: "/api/files/{fileId}/office", method: "get", op: { id: "officePreview", tag: "Files", summary: "Content of a presentation or text document", description: "The same access as the download. Only files named `.pptx`, `.odp`, `.docx`, `.odt` or `.pages` (Apple Pages), up to 20 MB (larger: 413; `.ppt`, `.doc`, a password-protected or iWork '09 Pages file and other files: 415; an unreadable file: 422). Not the layout: a presentation's visible slides in their order, each with its title, its paragraphs with list levels, tables (cell text), pictures and speaker notes; a text document's headings, paragraphs, bulleted and numbered list items with their levels, tables and pictures, in order (of a Pages file only the body text's paragraphs, headings – from the paragraph styles' names –, list items and the pictures placed in the text: no tables, text boxes beside the body, headers, footers or footnotes; a document laid out by pages shows its text boxes; when the text cannot be read, the thumbnail Pages saved). At most 500 slides, 10,000 blocks, 500,000 characters and 500 pictures, tables up to 500 rows × 50 columns; `truncated` says more was left out. Pictures are listed only as PNG, JPEG, GIF or WebP.", params: [p("fileId", "File ID"), q("fileVersion", "An earlier version of the file (`id` of GET /api/files/{fileId}/versions) instead of the current one; only for those who may see the versions", { type: "string", format: "uuid" })], ok: { schema: { type: "object", properties: { kind: { type: "string", enum: ["pptx", "odp", "docx", "odt", "pages"] }, slides: { type: "array", items: { type: "object", properties: { title: { type: "string" }, blocks: { type: "array", items: { type: "object", properties: { type: { type: "string", enum: ["heading", "paragraph", "table", "image"] }, text: { type: "string" }, level: { type: "integer", description: "Heading level 1–6, or list level from 0" }, list: { type: "string", enum: ["bullet", "number"] }, rows: { type: "array", items: { type: "array", items: { type: "string" } } }, image: { type: "string", description: "The picture's part name, for `GET /api/files/{fileId}/office/image?name=`" } }, required: ["type"] } }, notes: { type: "array", items: { type: "string" } } }, required: ["title", "blocks", "notes"] } }, blocks: { type: "array", items: { type: "object", properties: { type: { type: "string", enum: ["heading", "paragraph", "table", "image"] }, text: { type: "string" }, level: { type: "integer", description: "Heading level 1–6, or list level from 0" }, list: { type: "string", enum: ["bullet", "number"] }, rows: { type: "array", items: { type: "array", items: { type: "string" } } }, image: { type: "string", description: "The picture's part name, for `GET /api/files/{fileId}/office/image?name=`" } }, required: ["type"] } }, truncated: { type: "boolean" }, limits: { type: "object", additionalProperties: { type: "integer" } } }, required: ["kind", "truncated", "limits"] }, description: "The content: `slides` for a presentation, `blocks` for a text document" }, errors: [401, 403, 404, 413, 415, 422, 423] } },
  { path: "/api/files/{fileId}/office/image", method: "get", op: { id: "officePreviewImage", tag: "Files", summary: "A picture of a presentation or text document", description: "The same access as the download. Only a picture that `GET /api/files/{fileId}/office` lists (others: 404), with its type taken from its bytes: PNG, JPEG, GIF or WebP (anything else: 415), at most 20 MB.", params: [p("fileId", "File ID"), q("fileVersion", "An earlier version of the file (`id` of GET /api/files/{fileId}/versions) instead of the current one; only for those who may see the versions", { type: "string", format: "uuid" }), q("name", "The picture's part name from the preview", { type: "string" }, true)], ok: { content: "image/*", description: "The picture" }, errors: [401, 403, 404, 413, 415, 422, 423] } },
  { path: "/api/upload", method: "post", op: { id: "uploadFile", tag: "Files", summary: "Upload a file to a page", description: "The size limit is the person's upload limit (set by the administration, at most 10 GB). The body is streamed to disk, so large files need no memory on the server; send `pageId` before `file` to get a refusal (no access, encrypted page) before the file is sent. Photos lose their location data. On a page of the kind `folder` (without `purpose`) the file becomes an entry of the folder: a taken name gets a number, and the answer adds `folder` (`id`, `title`). `purpose=cover` requires an image. Pages of encrypted spaces take only client-encrypted files with `purpose=e2ee`. `purpose=comment` uploads an attachment for a comment (`comment.create`, `thread.*`): read access to the page is enough (and to the record with `rowId`), also for locked pages; not in encrypted spaces. `purpose=record` makes a new record of the database `pageId` for the file (files dropped on a database view): titled with the file name (without its extension), the file in a Files property (`fileField`; without it the only Files property you may change; with `createFileField=1` and none there, a new one, which needs the right to change the database's properties, and the next upload with `createFileField=1` takes the same one), and the database's default record template; it needs the right to create records there, and the answer adds `record` (`pageId`, `rowId`, `fileField`). GET /api/pages/{pageId}/file-fields tells the Files properties beforehand. `purpose=page` makes a new page for the file instead (no `pageId`): a document titled with the file name (without its extension) that holds the file's block, at the top level of the space `spaceId` or below the page `parentId`; the answer adds `page` (`id`, `title`, `spaceId`, `parentId`). It needs the right to create pages there; not in encrypted spaces. Send `purpose` and `spaceId` before `file`. `purpose=version` uploads a new version of the file `fileId` (no `pageId`): its address stays, every page shows the new content, and the earlier one joins GET /api/files/{fileId}/versions. The same right as renaming the file; the kind must stay (a PDF for a PDF, any picture for a picture, otherwise 409), its name stays except for the extension. Handwriting and highlights stay with the earlier version. With `expectedVersion` a file that has another version by now is refused (409). The answer adds `version` and, when the content is what the file already has, `unchanged`. Not for files of chat messages, comments, recordings, notebooks and end-to-end encrypted spaces (409).", write: true, body: { content: "multipart/form-data", schema: { type: "object", properties: { pageId: { type: "string", format: "uuid" }, rowId: { type: "string", format: "uuid", description: "With purpose=comment: the record whose comment gets the file" }, spaceId: { type: "string", format: "uuid", description: "With purpose=page: the space of the new page" }, parentId: { type: "string", format: "uuid", description: "With purpose=page: the page the new page goes below (optional)" }, file: { type: "string", format: "binary" }, purpose: { type: "string", enum: ["cover", "e2ee", "comment", "page", "record", "version"] }, fileField: { type: "string", description: "With purpose=record: the Files property the file goes into" }, createFileField: { type: "string", enum: ["1"], description: "With purpose=record: add a Files property when the database has none you may change" }, fileId: { type: "string", format: "uuid", description: "The file's id, chosen by the client (uploads made offline): a UUID nobody uses yet; sent again by the same person for the same page, the stored file answers. With purpose=version: the file that gets the new version" }, expectedVersion: { type: "integer", minimum: 1, description: "With purpose=version: the version the new one is based on" } }, required: ["file"] }, required: true }, ok: { schema: ref("FileInfo"), description: "The stored file" }, errors: [400, 401, 403, 404, 409, 413] } },
  // The image library for covers (#831, #1128, lib/image-library.ts): Pexels, Pixabay or Openverse through the server.
  { path: "/api/image-library/status", method: "get", op: { id: "imageLibraryStatus", tag: "Files", summary: "Whether the image library is available", description: "`enabled` is true when the administration switched the image library on and its provider can be used (never in the demo); `provider` then names it: `pexels` or `pixabay` (each with an API key the administration set) or `openverse` (no key needed). The default is Pexels while a Pexels key is set, else Openverse. Keys are never sent. " + noStore, ok: { schema: { type: "object", properties: { enabled: { type: "boolean" }, provider: { type: "string", enum: ["pexels", "pixabay", "openverse"] } }, required: ["enabled"] }, description: "Availability" }, errors: [401] } },
  { path: "/api/image-library/search", method: "get", op: { id: "imageLibrarySearch", tag: "Files", summary: "Search pictures for a cover", description: "Pictures from the instance's provider for the cover of page `pageId` (needs editor rights; not in encrypted spaces or locked pages). Without `q` the provider's selection (Pexels' curated photos, Pixabay's Editor's Choice, Openverse landscapes). Openverse returns only works under CC0, the Public Domain Mark, CC BY or CC BY-SA. 24 per page (Openverse 20); `more` says whether another page follows. Each picture carries its attribution (`credit`: author and links; for Openverse also `title`, `license` and `licenseUrl`) and `thumbnail`, this server's address of a small picture (`GET /api/image-library/thumb`) – clients never contact the provider. Answers are cached on the server (Pixabay 24 hours). Answers 404 when the image library is off or its provider has no key. 30 requests per person and minute, 300 per hour (429). " + noStore, params: [q("pageId", "Page ID (a database for record covers)", { type: "string", format: "uuid" }, true), q("q", "Search words (at most 100 characters)"), q("resultPage", "Page of results, from 1", { type: "integer", minimum: 1, maximum: 50, default: 1 })], ok: { schema: { type: "object", properties: { provider: { type: "string", enum: ["pexels", "pixabay", "openverse"] }, photos: { type: "array", items: { type: "object", additionalProperties: true } }, page: { type: "integer" }, more: { type: "boolean" } }, required: ["photos", "page", "more"] }, description: "Pictures" }, errors: [400, 401, 403, 404, 409, 429, 503] } },
  { path: "/api/image-library/random", method: "get", op: { id: "imageLibraryRandom", tag: "Files", summary: "One picture at random", description: "A random picture among the first results for `q` (e.g. the page title); with no `q` or nothing found, a random one of the provider's selection (`matched: false`). Rights, limits and 404 as for the search. " + noStore, params: [q("pageId", "Page ID", { type: "string", format: "uuid" }, true), q("q", "Words the picture should match (at most 100 characters)")], ok: { schema: { type: "object", properties: { photo: { type: "object", additionalProperties: true }, matched: { type: "boolean" } }, required: ["photo", "matched"] }, description: "One picture" }, errors: [400, 401, 403, 404, 409, 429, 503] } },
  { path: "/api/image-library/thumb", method: "get", op: { id: "imageLibraryThumbnail", tag: "Files", summary: "Thumbnail of a picture, through this server", description: "The address a search result gives as `thumbnail`. `src` depends on the provider: for Pexels the photo's path on images.pexels.com (`/photos/<id>/<file>.jpeg|jpg|png|webp`), for Pixabay the picture's address on pixabay.com/get/ or cdn.pixabay.com/photo/, for Openverse the work's id (its thumbnail comes from api.openverse.org). Any other value is refused (400) before a request is made. Rights and 404 as for the search; 400 thumbnails per person in 10 minutes.", params: [q("pageId", "Page ID", { type: "string", format: "uuid" }, true), q("src", "The picture, as the search result's `thumbnail` names it", { type: "string" }, true)], ok: { content: "image/*", description: "The picture (JPEG, PNG or WebP)" }, errors: [400, 401, 403, 404, 409, 429, 503] } },
  { path: "/api/image-library/import", method: "post", op: { id: "imageLibraryImport", tag: "Files", summary: "Take a picture into the page as a file", description: "Downloads picture `photoId` (Pexels and Pixabay: a number, Openverse: a work's UUID) from the provider in a cover size (Pexels about 1920 px wide, Pixabay up to 1280 px; Openverse the original from Flickr or Wikimedia Commons, else Openverse's own thumbnail of it) and stores it as a file of page `pageId`, like an upload: workspace quota and your storage, your upload limit (at most 15 MB), the type checked by its bytes, metadata removed, a placeholder. The attribution is stored with the file and returned as `credit`; set the file as cover with `page.update` (`cover`) or, for a record (`rowId`, whose rights are checked), `row.appearance`. Rights and 404 as for the search; 20 pictures per person in 10 minutes.", write: true, body: { content: "application/json", schema: { type: "object", properties: { pageId: { type: "string", format: "uuid" }, rowId: { type: "string", format: "uuid", description: "A record of the database `pageId` whose cover it becomes" }, photoId: { oneOf: [{ type: "integer", minimum: 1 }, { type: "string", format: "uuid" }] } }, required: ["pageId", "photoId"] }, required: true }, ok: { schema: { allOf: [ref("FileInfo"), { type: "object", properties: { credit: { type: "object", properties: { provider: { type: "string", enum: ["pexels", "pixabay", "openverse"] }, author: { type: "string" }, authorUrl: { type: "string" }, sourceUrl: { type: "string" }, title: { type: "string" }, license: { type: "string" }, licenseUrl: { type: "string" } } } } }] }, description: "The stored file with its attribution" }, errors: [400, 401, 403, 404, 409, 413, 429, 503] } },
  { path: "/api/files/placeholders", method: "get", op: { id: "imagePlaceholders", tag: "Files", summary: "Placeholders of images", description: "Size and ThumbHash of uploaded images, for showing a blurred preview in the right proportions while the image loads. `ids` lists up to 100 file IDs and `avatar:<user ID>` entries. Only files you may download and profile pictures you may see are answered; anything else is left out, as are files without a placeholder. Placeholders of older files are computed on the first request.", params: [q("ids", "Comma-separated file IDs and `avatar:<user ID>` entries", { type: "string" }, true)], ok: { schema: { type: "object", properties: { placeholders: { type: "object", additionalProperties: ref("ImagePlaceholder") } }, required: ["placeholders"] }, description: "Placeholders by ID" }, errors: [400, 401] } },
  { path: "/api/notebook-library", method: "post", op: { id: "createNotebookTemplate", tag: "Files", summary: "Add an own paper template for notebooks", description: "Needs editor rights in the workspace of the notebook page `pageId` (not guests). `file` is a picture (PNG, JPEG, WebP) or a PDF; of a PDF only page `pdfPage` (default 1) is kept. `fit` is stretch (default) or tile. Checked like uploads (type from the content, no photo location) and counted against the workspace quota and the person's storage; at most 20 MB and 200 templates per workspace. Choose it for sheets with `paper.image = {template, fit?}` in notebook.paper, notebook.sheet.paper or notebook.sheet.add: the template is copied onto the page. Listed with notebook.templates, changed with notebook.template.update and notebook.template.delete.", write: true, body: { content: "multipart/form-data", schema: { type: "object", properties: { pageId: { type: "string", format: "uuid" }, file: { type: "string", format: "binary" }, name: { type: "string", maxLength: 120 }, fit: { type: "string", enum: ["stretch", "tile"] }, pdfPage: { type: "integer", minimum: 1 } }, required: ["pageId", "file"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "The new template" }, errors: [400, 401, 403, 404, 409, 413] } },
  { path: "/api/workspace-fonts", method: "post", op: { id: "uploadWorkspaceFont", tag: "Files", summary: "Upload a font for the workspace's appearance", description: "Needs the owner role in `workspaceId`. `file` is WOFF2, WOFF, TrueType or OpenType (checked by its content), at most 5 MB and 20 per workspace, counted against the workspace quota and the caller's storage. Choose it with `custom:<id>` in workspace.theme; delete it with workspace.font.delete.", write: true, body: { content: "multipart/form-data", schema: { type: "object", properties: { workspaceId: { type: "string", format: "uuid" }, file: { type: "string", format: "binary" }, name: { type: "string", maxLength: 60 } }, required: ["workspaceId", "file"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "The new font" }, errors: [400, 401, 403, 409, 413] } },
  { path: "/api/branding/upload", method: "post", op: { id: "uploadBranding", tag: "Files", summary: "Upload a workspace's own logo or icon", description: "Needs the owner role in `workspaceId` (#1127). `slot` is `logo` (SVG, PNG or WebP, at most 1 MB) or `icon` (SVG, or PNG/WebP of at least 512 × 512 px, at most 2 MB); the type is checked by the content, an SVG is cleaned (no scripts, no external references, no foreignObject) and pictures are encoded anew without metadata. The icon is drawn in every size the browser and installed apps need (32, 180, 192, 512 and maskable 512 px). Replaces what the slot had. The instance's own branding and the domain profiles (`brandingId`) are changed by administrators in the browser only; API tokens are refused there.", write: true, body: { content: "multipart/form-data", schema: { type: "object", properties: { workspaceId: { type: "string", format: "uuid" }, slot: { type: "string", enum: ["logo", "icon"] }, file: { type: "string", format: "binary" } }, required: ["workspaceId", "slot", "file"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "The workspace's logo and icon, as workspace.branding answers" }, errors: [400, 401, 403, 404, 411, 413, 503] } },
  { path: "/api/branding/{brandingId}/{slot}", method: "get", op: { id: "brandingImage", tag: "Files", summary: "A picture of a branding", description: "Without sign-in: the pictures show before signing in and on public pages. `brandingId` is `instance`, a domain profile's or a workspace's branding id (the addresses come from workspace.branding and the pages themselves). `slot`: logo, icon, icon-32, icon-180, icon-192, icon-512, icon-maskable or background. With the current `v` the answer is kept for a year.", security: "none", params: [p("brandingId", "Branding ID", { type: "string" }), p("slot", "Picture", { type: "string", enum: ["logo", "icon", "icon-32", "icon-180", "icon-192", "icon-512", "icon-maskable", "background"] })], ok: { content: "image/*", description: "The picture (image/svg+xml, image/png, image/webp or image/jpeg)" }, errors: [404] } },
  { path: "/api/workspace-fonts/{fontId}", method: "get", op: { id: "workspaceFontFile", tag: "Files", summary: "A font uploaded for a workspace's appearance", description: "For members and guests of its workspace (publications and forms serve it under their own token).", params: [p("fontId", "Font ID")], ok: { content: "application/octet-stream", description: "The font file (font/woff2, font/woff, font/ttf or font/otf)" }, errors: [401, 404] } },
  { path: "/api/notebook-library/{assetId}", method: "get", op: { id: "notebookLibraryFile", tag: "Files", summary: "Picture of an own sticker or paper template", description: "Stickers only for the person they belong to, paper templates for members of their workspace.", params: [p("assetId", "Sticker or template ID")], ok: { content: "application/octet-stream", description: "The picture or PDF page" }, errors: [401, 403, 404] } },
  { path: "/api/workspace-icon/{workspaceId}", method: "get", op: { id: "workspaceIconImage", tag: "Files", summary: "A workspace's uploaded symbol as an image", description: "For members and guests of the workspace. Only for a symbol that is an uploaded image (PNG, JPEG or WebP); emoji and library symbols answer 404. The optional `v` is a version the desktop app's instance rail adds so its copy can be kept.", params: [p("workspaceId", "Workspace ID")], ok: { content: "image/*", description: "The image" }, errors: [401, 404] } },
  { path: "/api/avatars/{userId}", method: "get", op: { id: "avatar", tag: "Files", summary: "Profile picture of a person you share a workspace with", params: [p("userId", "User ID")], ok: { content: "image/*", description: "The picture" }, errors: [401, 404] } },
  // Import and export
  { path: "/api/export/docx", method: "get", op: { id: "exportDocx", tag: "Import and export", summary: "A page or record as a Word file", description: "Reads only, so read tokens may use it. `row` picks one record of the database `page`.", params: [q("page", "Page ID", { type: "string", format: "uuid" }, true), q("row", "Record ID (one record of the database)", { type: "string", format: "uuid" })], ok: { content: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", description: "The DOCX file (Content-Disposition: attachment)" }, errors: [400, 401, 403, 404, 413] } },
  { path: "/api/export/jira", method: "get", op: { id: "exportJira", tag: "Import and export", summary: "A page or record as Jira wiki markup", description: "Reads only, so read tokens may use it. `row` picks one record of the database `page`. One page without sub-pages, like the single Markdown file: headings `h1.`–`h6.`, `*bold*`, `_italic_`, `-strike-`, `+underline+`, `{{monospace}}`, `{code:language}`/`{noformat}`, `{quote}`, `*`/`#` lists, tasks as `[ ]`/`[x]`, tables, `[text|url]` links, `!url!` pictures, `{info}`/`{tip}`/`{note}`/`{warning}` callouts, `{panel}` toggles. Links and pictures keep absolute addresses of the instance.", params: [q("page", "Page ID", { type: "string", format: "uuid" }, true), q("row", "Record ID (one record of the database)", { type: "string", format: "uuid" })], ok: { content: "text/plain", description: "The markup as UTF-8 text (Content-Disposition: attachment, `.jira.txt`)" }, errors: [400, 401, 403, 404, 413] } },
  { path: "/api/export/confluence", method: "get", op: { id: "exportConfluence", tag: "Import and export", summary: "A page or record in Confluence's storage format", description: "Reads only, so read tokens may use it. `row` picks one record of the database `page`. One page without sub-pages, as Confluence storage-format XHTML (the body of a page for the REST API's `storage` representation or the source editor): code macro with language and CDATA body, info/tip/note/warning macros for callouts, expand for toggles, `<ac:task-list>` for tasks, `<ac:image><ri:url/></ac:image>` for pictures. Links and pictures keep absolute addresses of the instance.", params: [q("page", "Page ID", { type: "string", format: "uuid" }, true), q("row", "Record ID (one record of the database)", { type: "string", format: "uuid" })], ok: { content: "text/plain", description: "The XHTML as UTF-8 text (Content-Disposition: attachment, `.confluence.xhtml`)" }, errors: [400, 401, 403, 404, 413] } },
  { path: "/api/export/pdf", method: "get", op: { id: "exportPrintView", tag: "Import and export", summary: "A page with sub-pages or a whole space as one print view", description: "Reads only. Either `page` (with `children=1` its sub-pages) or `space`. Answers with an HTML print view (cover, table of contents, one chapter per page) that a browser turns into a PDF; at most 200 pages. A space comes with every sub-space you may read, each as a part of its own.", params: [q("page", "Page ID", { type: "string", format: "uuid" }), q("children", "`1` includes the sub-pages", { type: "string", enum: ["0", "1"] }), q("space", "Space ID", { type: "string", format: "uuid" })], ok: { content: "text/html", description: "The print view" }, errors: [400, 401, 403, 404, 413] } },
  // The server-side PDF (#1205, lib/export-native-pdf.ts).
  { path: "/api/export/pdf-file", method: "get", op: { id: "exportPdfFile", tag: "Import and export", summary: "A page, record, view or space as a PDF file", description: "Reads only, so read tokens may use it. A real PDF made on the server (Typst) in the standard layout – no browser needed. Either `page` (with `children=1` its sub-pages, as a book with title page and contents; for a database `row` picks one record and `view` the records a view shows, with its filters and sorts, searched with `q`) or `space`. `template` names a PDF template (`pdfTemplate.list`) to use instead of the standard layout – for a page, a record or records, not with `children` or `space`; it gets the data as `/data.json` (schema 1: page, database, records with every readable property's text and value, relations, files, content). `print` holds the print options as JSON, as for `/api/export/pdf` (`paper`, `pageNumbers`, `titlePage`, `toc`, `cover`, `tags`, `properties`, `titleSize`, `bodyFont`, `headingFont`, `links`). Only what you may read goes in: pages, records, properties and pictures; a space comes with its sub-spaces, each as a part of its own. At most 200 pages, 1000 records and 2500 PDF pages; 413 beyond, or when the PDF takes too long.", params: [q("page", "Page ID", { type: "string", format: "uuid" }), q("children", "`1` includes the sub-pages", { type: "string", enum: ["0", "1"] }), q("space", "Space ID", { type: "string", format: "uuid" }), q("row", "Record ID (one record of the database `page`)", { type: "string", format: "uuid" }), q("view", "View ID (the records of this view of the database `page`)", { type: "string", maxLength: 64 }), q("q", "Search within the view", { type: "string", maxLength: 200 }), q("print", "Print options as JSON", { type: "string", maxLength: 2000 }), q("template", "PDF template ID", { type: "string", format: "uuid" })], ok: { content: "application/pdf", description: "The PDF file (Content-Disposition: attachment)" }, errors: [400, 401, 403, 404, 413, 503] } },
  { path: "/api/export/pdf-file", method: "post", op: { id: "exportPdfFilePost", tag: "Import and export", summary: "Chosen records (or any PDF selection) as a PDF file", description: "As GET /api/export/pdf-file, with the selection as JSON – for chosen records (`rowIds`, in this order, up to 1000) that do not fit in an address. Reads only, so read tokens may use it.", body: { content: "application/json", required: true, schema: { type: "object", properties: { pageId: { type: "string", format: "uuid" }, spaceId: { type: "string", format: "uuid" }, children: { type: "boolean" }, rowId: { type: "string", format: "uuid" }, rowIds: { type: "array", items: { type: "string", format: "uuid" }, minItems: 1, maxItems: 1000 }, viewId: { type: "string", maxLength: 64 }, query: { type: "string", maxLength: 200 }, print: { type: "object", additionalProperties: true, description: "Print options, as `print` of the GET" }, templateId: { type: "string", format: "uuid", description: "A PDF template instead of the standard layout" } }, additionalProperties: false }, example: { pageId: "3f1c2a9e-6b1d-4c7e-9a52-0d4b8e7f1a23", rowIds: ["7d0e5c41-2f8a-4b39-8c16-5e9a1b3d7f02", "b2a94e17-0c6d-4f85-a3e1-9d7c2b5f8e60"], print: { paper: "a4", toc: false } } }, ok: { content: "application/pdf", description: "The PDF file (Content-Disposition: attachment)" }, errors: [400, 401, 403, 404, 413, 503] } },
  // The PDF stored as a file (#1207, lib/pdf-files.ts).
  { path: "/api/pdf-files", method: "post", op: { id: "savePdfFile", tag: "Import and export", summary: "Make a PDF and store it as a file", description: "The PDF of POST /api/export/pdf-file – the same selection (`pageId`, `spaceId`, `children`, `rowId`, `rowIds`, `viewId`, `query`), print options (`print`) and PDF templates (`templateId`), with what you may read – stored in Flowplan instead of downloaded. `saveTo.pageId` with `saveTo.rowId`: into a Files property of that record (`saveTo.fieldId`, else the only Files property you may change; `replace: true` replaces its files instead of adding); `saveTo.pageId` alone: as a file block at the end of that document. Written as you, through the same checks as the app (row and property rights, locks, upload quota and your storage); encrypted spaces are refused. `fileName` names the file (`.pdf` is added); default: the title. Write tokens only. Send an `Idempotency-Key`: a retry stores nothing twice. The limits of the PDF export apply (413, 429 while two of your exports run, 503 when the server is busy).", write: true, body: { content: "application/json", required: true, schema: { type: "object", properties: { pageId: { type: "string", format: "uuid" }, spaceId: { type: "string", format: "uuid" }, children: { type: "boolean" }, rowId: { type: "string", format: "uuid" }, rowIds: { type: "array", items: { type: "string", format: "uuid" }, minItems: 1, maxItems: 1000 }, viewId: { type: "string", maxLength: 64 }, query: { type: "string", maxLength: 200 }, print: { type: "object", additionalProperties: true, description: "Print options, as `print` of GET /api/export/pdf-file" }, templateId: { type: "string", format: "uuid", description: "A PDF template instead of the standard layout" }, saveTo: { type: "object", properties: { pageId: { type: "string", format: "uuid", description: "The database of the record, or a document" }, rowId: { type: "string", format: "uuid" }, fieldId: { type: "string", maxLength: 100, description: "A Files property of the database" }, replace: { type: "boolean", default: false } }, required: ["pageId"], additionalProperties: false }, fileName: { type: "string", maxLength: 200 } }, required: ["saveTo"], additionalProperties: false }, example: { pageId: "3f1c2a9e-6b1d-4c7e-9a52-0d4b8e7f1a23", rowId: "7d0e5c41-2f8a-4b39-8c16-5e9a1b3d7f02", templateId: "c81d4e2f-5a3b-4f6c-9e8d-1b2a3c4d5e6f", saveTo: { pageId: "3f1c2a9e-6b1d-4c7e-9a52-0d4b8e7f1a23", rowId: "7d0e5c41-2f8a-4b39-8c16-5e9a1b3d7f02", fieldId: "invoice" }, fileName: "Invoice 2026-042" } }, ok: { status: 201, schema: { type: "object", properties: { file: { type: "object", properties: { id: { type: "string", format: "uuid" }, url: { type: "string", description: "`/api/files/{id}`" }, name: { type: "string" }, size: { type: "integer" }, pages: { type: "integer" } }, required: ["id", "url", "name", "size", "pages"] }, pageId: { type: "string" }, rowId: { type: ["string", "null"] }, fieldId: { type: ["string", "null"] } }, required: ["file", "pageId", "rowId", "fieldId"] }, description: "The stored file and where it went" }, errors: [400, 401, 403, 404, 409, 413, 429, 503] } },
  { path: "/api/pdf-templates/preview", method: "post", op: { id: "pdfTemplatePreview", tag: "Import and export", summary: "Preview a PDF template", description: "Compiles a draft Typst source (`source`) with sample data made from the database's properties (or the workspace's), or with a real page (`pageId`) or record (`rowId`) read with your rights. Only for people who may change templates there (owners for the workspace, editors of the database). 10 seconds, 30 previews per minute, one PDF at a time per person (a second one while yours is made or waiting answers 429). A source that does not compile answers 422 with `diagnostics`: line and column in the template, the message.", body: { content: "application/json", required: true, schema: { type: "object", properties: { workspaceId: { type: "string", format: "uuid" }, databaseId: { type: ["string", "null"], format: "uuid" }, source: { type: "string", maxLength: 200000 }, logo: { type: "string" }, pageId: { type: "string", format: "uuid" }, rowId: { type: "string", format: "uuid" } }, required: ["source"], additionalProperties: false } }, ok: { content: "application/pdf", description: "The preview PDF (`X-Pdf-Pages`: its pages)" }, errors: [400, 401, 403, 404, 413, 422, 429, 503] } },
  { path: "/api/export/epub", method: "get", op: { id: "exportEpub", tag: "Import and export", summary: "A page tree or a whole space as an e-book", description: "Reads only. Either `page` (with `children=1` its sub-pages) or `space`; EPUB 3 with one chapter per page, at most 200 pages. A space comes with every sub-space you may read, each as a part of its own.", params: [q("page", "Page ID", { type: "string", format: "uuid" }), q("children", "`1` includes the sub-pages", { type: "string", enum: ["0", "1"] }), q("space", "Space ID", { type: "string", format: "uuid" })], ok: { content: "application/epub+zip", description: "The EPUB file (Content-Disposition: attachment)" }, errors: [400, 401, 403, 404, 413] } },
  { path: "/api/markdown-export", method: "post", op: { id: "markdownExport", tag: "Import and export", summary: "Export a page, record or space as Markdown", description: "Reads only, so read tokens may use it. `markdown` answers with one file, `zip` with an archive (files, sub-pages, history). With `spaceId` the archive holds the whole space with every sub-space you may read, as nested folders; end-to-end encrypted ones are only named. Code blocks are fenced with their language id as in VS Code/Shiki (```typescript, ```python, ```terraform …); the Markdown import also understands older ids and aliases (js, ts, py, sh, yml). A block's options follow the language: ```ts {3-5} showLineNumbers startLine=10, view=preview|split|code, collapsed, collapsedLines=15.", body: { content: "application/json", schema: ref("MarkdownExportOptions"), required: true }, ok: { content: "application/octet-stream", description: "`text/markdown` or `application/zip` (Content-Disposition: attachment)" }, errors: [400, 401, 403, 404, 413] } },
  { path: "/api/backup", method: "get", op: { id: "exportBackup", tag: "Import and export", summary: "Workspace backup as ZIP", description: "Streams everything you may read, with files.", params: [workspace], ok: { content: "application/zip", description: "The archive" }, errors: [400, 401, 403] } },
  { path: "/api/backup", method: "post", op: { id: "importBackup", tag: "Import and export", summary: "Restore a workspace backup", description: "Write tokens of an editor. The body is the ZIP itself, up to 2 GB, or `upload` names one sent in parts (POST /api/uploads, purpose `import`, target `archive`). `background=1` (since 0.18.0) answers at once with 202 and `job` (an id) and restores afterwards; `GET /api/import/source/job?id=<job>` then reports it (`POST` cancels it while it only reads). One such restore per person at a time (409).", write: true, params: [workspace, q("upload", "The id of an archive sent in parts, instead of the body", { type: "string", format: "uuid" }), q("background", "1: answer with a job instead of the result", { type: "string", enum: ["0", "1"] })], body: { content: "application/zip", schema: { type: "string", format: "binary" }, required: false }, ok: { schema: { type: "object", additionalProperties: true }, description: "What was imported" }, errors: [400, 401, 403, 409, 410, 413] } },
  // Uploads in parts (#862, lib/chunked-upload.ts)
  { path: "/api/uploads", method: "post", op: { id: "startChunkedUpload", tag: "Files", summary: "Start an upload in parts", description: "For files too large for one request behind a proxy's body limit (Cloudflare: 100 MB); the web app sends every file above 64 MB this way. `purpose: \"upload\"` takes in `fields` the form fields of POST /api/upload (`pageId`, `purpose`, `spaceId`, `parentId`, `rowId`, `fileId`, `expectedVersion`) and answers at the end like it; `purpose: \"import\"` takes `workspaceId`, `spaceId` and `target` (`source` or `zip`) and answers at the end with an `upload` id for POST /api/import/source (`upload=<id>`) or POST /api/import/zip (field `upload` instead of `file`); with `target: \"archive\"` (and `workspaceId`, since 0.18.0) the `upload` id is for POST /api/backup. The limits are checked now, before anything is sent: the person's largest upload (or the import limit), the rights on the target, the workspace's and the person's storage – with the same refusals as the single request. At most three unfinished uploads per person, together at most twice the largest file; unfinished uploads are removed after six hours. `partSize` (bytes, 1 MiB–50 MiB, default 50 MiB) asks for smaller parts.", write: true, body: { content: "application/json", schema: { type: "object", properties: { purpose: { type: "string", enum: ["upload", "import"] }, name: { type: "string", maxLength: 1000 }, size: { type: "integer", minimum: 1 }, type: { type: "string", maxLength: 200 }, fields: { type: "object", additionalProperties: { type: "string", maxLength: 300 } }, partSize: { type: "integer", minimum: 1 } }, required: ["purpose", "name", "size"] }, required: true }, ok: { schema: { type: "object", properties: { id: { type: "string", format: "uuid" }, partSize: { type: "integer" }, received: { type: "integer" }, size: { type: "integer" } }, required: ["id", "partSize", "received", "size"] }, description: "The upload's id and part size" }, errors: [400, 401, 403, 404, 409, 413, 429] } },
  { path: "/api/uploads/{uploadId}", method: "get", op: { id: "chunkedUploadStatus", tag: "Files", summary: "How much of an upload in parts has arrived", description: `\`received\`: the bytes the server has – the offset of the next part, also to resume after a dropped connection. Only for the person who started it. ${noStore}`, params: [p("uploadId", "Upload ID")], ok: { schema: { type: "object", properties: { id: { type: "string", format: "uuid" }, name: { type: "string" }, size: { type: "integer" }, received: { type: "integer" }, partSize: { type: "integer" }, purpose: { type: "string", enum: ["upload", "import"] } }, required: ["id", "name", "size", "received", "partSize", "purpose"] }, description: "The upload's state" }, errors: [401, 404] } },
  { path: "/api/uploads/{uploadId}", method: "put", op: { id: "sendUploadPart", tag: "Files", summary: "Send one part of an upload", description: "The part as the raw body with its `Content-Length`, at `offset`: the bytes received so far (a new part) or an earlier part's offset (a part whose answer was lost: what came after it is dropped and sent again). Every part but the last has exactly the part size. 409 for a part out of order, 400 for one of the wrong size or cut off on the way (nothing of it counts), 413 beyond the part or the file.", write: true, params: [p("uploadId", "Upload ID"), q("offset", "Where the part starts in the file (bytes)", { type: "integer", minimum: 0 }, true)], body: { content: "application/octet-stream", schema: { type: "string", format: "binary" }, required: true }, ok: { schema: { type: "object", properties: { received: { type: "integer" }, size: { type: "integer" } }, required: ["received", "size"] }, description: "The bytes received so far" }, errors: [400, 401, 403, 404, 409, 411, 413] } },
  { path: "/api/uploads/{uploadId}", method: "delete", op: { id: "cancelChunkedUpload", tag: "Files", summary: "Cancel an upload in parts", description: "Removes what has arrived.", write: true, params: [p("uploadId", "Upload ID")], ok: { schema: { type: "object", properties: { ok: { type: "boolean" } } }, description: "Cancelled" }, errors: [401, 403] } },
  { path: "/api/uploads/{uploadId}/complete", method: "post", op: { id: "completeChunkedUpload", tag: "Files", summary: "Complete an upload in parts", description: "Checks that every part has arrived and that `size` matches, then hands the file on: `purpose: \"upload\"` answers as POST /api/upload (the limits are checked again), `purpose: \"import\"` with `upload` – the id to name in the import, kept for six hours. The parts are removed either way.", write: true, params: [p("uploadId", "Upload ID")], body: { content: "application/json", schema: { type: "object", properties: { size: { type: "integer", minimum: 1 } }, required: ["size"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "The stored file (as POST /api/upload) or `{upload, name, size}` for an import" }, errors: [400, 401, 403, 404, 409, 410, 413] } },
  { path: "/api/import/zip", method: "post", op: { id: "importZip", tag: "Import and export", summary: "Import a ZIP of Markdown, HTML or Notion pages into a space", description: "The form is streamed and the file saved to disk (send `workspaceId` and `spaceId` before `file`: the rights are checked before the file is read), then read from there – also the part ZIPs of a large Notion export – with attachments only when they are written; unpacked at most 2 GB or twice the ZIP, whichever is more. The file may be as large as the import limit: the person's largest upload, at least 100 MB, or `FLOWPLAN_IMPORT_MAX_MB`; the request must state its `Content-Length`. `background=1` (since 0.18.0) answers at once with 202 and `job` (an id) and imports afterwards, so a large file does not outlast a reverse proxy's timeout; `GET /api/import/source/job?id=<job>` then reports it (`POST` cancels it while it only reads). Only one such import per person runs at a time (409).", write: true, body: { content: "multipart/form-data", schema: { type: "object", properties: { workspaceId: { type: "string", format: "uuid" }, spaceId: { type: "string", format: "uuid" }, file: { type: "string", format: "binary", description: "Up to the import limit (at least 100 MB)" }, upload: { type: "string", format: "uuid", description: "Instead of `file`: the id of a file sent in parts (POST /api/uploads, purpose `import`, target `zip`)" }, name: { type: "string", description: "With `upload`: the file's name" }, background: { type: "string", enum: ["0", "1"], description: "1: answer with a job instead of the result; send it before `file`" } }, required: ["workspaceId", "spaceId"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "The pages created" }, errors: [400, 401, 403, 409, 413] } },
  { path: "/api/import/slack", method: "post", op: { id: "importSlack", tag: "Import and export", summary: "Import a Slack export into the chat (workspace owners)", description: "Two steps. First the standard Slack export ZIP (users.json, channels.json, a folder of daily JSON files per channel; groups.json, dms.json and mpims.json when present) as the raw request body (`Content-Type: application/zip` with `Content-Length`, at most `FLOWPLAN_SLACK_IMPORT_MAX_MB`, 500 MB by default; query `workspaceId`): it is checked like every ZIP import (entries, sizes, compression ratio, a total for everything unpacked) and answered with `upload` (its id), `conversations` (`id`, `name`, `kind` public/private/dm/mpim, Slack `members`, `days`, `archived`) and `users` (`id`, `name`, `bot`, `deleted`, `email` – whether it has one –, `match`: the member with that e-mail address, or null). Then JSON `{action: \"import\", upload, workspaceId, spaceId, users?, conversations?}` starts the import as a background job (202 with `job`, its state at `GET /api/import/source/job`; one import per person at a time, 409): public channels become public channels of the space, private ones private channels with their matched members, direct and group messages direct conversations when every member is matched (else skipped). `users` maps a Slack id to a member (null: none – the messages show \"Name (Slack)\", no account is made); unnamed ones are matched by e-mail. Threads, reactions of matched people, Slack's time and order stay; mrkdwn becomes the chat's Markdown, files links (or files of the conversation when the ZIP carries them). Messages the workspace's retention would delete are skipped; a second import adds only what is new. The result counts `conversations` (created, existing, skipped), `messages`, `replies`, `reactions`, `files`, `again` (already imported) and `skipped`. `{action: \"discard\", upload}` drops the upload. Owners of the workspace only, with chat on; not into end-to-end encrypted spaces (409).", write: true, body: { content: "application/json", schema: { type: "object", properties: { action: { type: "string", enum: ["import", "discard"] }, upload: { type: "string", format: "uuid" }, workspaceId: { type: "string", format: "uuid" }, spaceId: { type: "string", format: "uuid" }, users: { type: "object", additionalProperties: { type: ["string", "null"], format: "uuid" } }, conversations: { type: "array", items: { type: "string" }, maxItems: 5000 } }, required: ["action", "upload"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "The preview, the job (202) or ok" }, errors: [400, 401, 403, 404, 409, 413] } },
  { path: "/api/import/source", method: "post", op: { id: "importSource", tag: "Import and export", summary: "Import from AFFiNE, Anki, Anytype, Confluence, Evernote, Google Docs, GoodNotes, Microsoft Word or Obsidian", description: "AFFiNE workspace file (`.affine`) or snapshot ZIP, Anki deck or collection (`.apkg`, `.colpkg`, legacy and Anki ≥ 2.1.50 format): one flashcard database per top-level deck with sub-decks in the select \"Deck\" – or, with `subdecks: \"databases\"`, every sub-deck with notes a database of its own below the page of the deck above it (at most 200; a deck without notes of its own becomes a plain page) –, media as uploads; the preview's `anki` lists decks and note types with the suggested mapping, which `anki` (JSON: `{notetypes: {<id>: {type: \"basic\"|\"typed\"|\"cloze\"|\"occlusion\", reverse, roles: [\"front\"|\"back\"|\"hint\"|\"extra\"|\"skip\", …]}}, state, subdecks: \"property\"|\"databases\"}`) changes (the preview's `databases` counts the databases with sub-decks of their own); `state: true` replays Anki's review log through FSRS as the importing person's own learning state (`zone`: their IANA time zone) – suspended cards stay suspended, ones never studied as suspended new cards (`suspendedNew`),Confluence space export (HTML or XML ZIP), Evernote `.enex` (several in a ZIP), Google Takeout ZIP or a single `.html`/`.docx`, GoodNotes PDF export (several in a ZIP, folders become parent pages): with `source: \"goodnotes\"` each PDF becomes a notebook whose sheets have the PDF pages as background (at most 500 pages per PDF); a PDF (or a ZIP of PDFs) only recognised with `source: \"auto\"` becomes one file page per PDF with the PDF viewer, like an upload into the sidebar (each PDF within the person's largest upload, larger ones skipped and listed in `warnings`), unless `pdfAs: \"notebook\"` asks for notebooks – the preview then has `pdfAs` (the way used), Microsoft Word `.docx` and Apple Pages `.pages` (several in a ZIP, folders become parent pages; of a Pages file its text, headings, lists and pictures, no tables or layout; a password-protected or iWork '09 Pages file is refused with 400), Obsidian vault ZIP, Anytype space export (\"Any-Block\" in its JSON form, ZIP of `*.pb.json` snapshots: pages with their blocks and relations as properties, sets and collections as databases with their views, objects of other types one database per type; the protobuf form and AnyBlock 2.0 are refused with 400). Older Word files (`.doc`), OneNote files (`.one`, `.onetoc2`, `.onepkg`) and GoodNotes files (`.goodnotes`) are refused with 400 and what to do instead (save as `.docx`; export from OneNote as a Word document; export from GoodNotes as PDF); inside a ZIP they are skipped and listed in `warnings`. `source` defaults to `auto` (recognised from the file). `mode=database` creates one new database (tags, dates, folder, source as properties) instead of a page tree. `dryRun=1` only answers with the preview (counts and warnings). As a form the file may be up to 100 MB. Larger AFFiNE workspace files (up to the import limit: the person's largest upload, at least 100 MB, or `FLOWPLAN_IMPORT_MAX_MB`) go as the raw request body (`Content-Type: application/octet-stream` with `Content-Length`) with the fields and `name` (the file name) as query parameters; the server streams it to disk. A raw dry run answers with `upload` (an id): the import then passes `upload=<id>` without a body instead of sending the file again, `upload=<id>&discard=1` drops it (otherwise it is deleted after six hours). Obsidian, Confluence and Anytype ZIPs are read from disk too (attachments only when they are written; unpacked at most 2 GB or twice the ZIP, whichever is more); other ZIP-based exports stay within 100 MB (Markdown and Notion ZIPs: `POST /api/import/zip`, up to the import limit). `background=1` answers at once with 202 and `job` (an id) and runs the preview or import afterwards, so a large file does not outlast a reverse proxy's timeout; `GET /api/import/source/job?id=<job>` then reports it. Only one such import per person runs at a time (409).", write: true, body: { content: "multipart/form-data", schema: { type: "object", properties: { workspaceId: { type: "string", format: "uuid" }, spaceId: { type: "string", format: "uuid" }, file: { type: "string", format: "binary", description: "Up to 100 MB" }, source: { type: "string", enum: ["auto", "affine", "anki", "anytype", "confluence", "evernote", "gdocs", "goodnotes", "obsidian", "word"] }, anki: { type: "string", description: "Anki: the mapping as JSON" }, zone: { type: "string", description: "Anki: IANA time zone for the learning state" }, pdfAs: { type: "string", enum: ["file", "notebook"], description: "PDFs recognised with source auto: file pages (default) or notebooks" }, mode: { type: "string", enum: ["pages", "database"] }, dryRun: { type: "string", enum: ["0", "1"] }, background: { type: "string", enum: ["0", "1"] } }, required: ["workspaceId", "spaceId", "file"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "Preview (source, title, pages, folders, files, bytes, tags, warnings; for GoodNotes also notebooks and sheets, and `pdfAs` when the PDFs were only recognised; for AFFiNE also whiteboards, databases, journalDays, collections, properties, icons, rowDocuments (documents made from database rows that become their record's content), templates and templateVisibility (documents AFFiNE marks as templates, saved as templates of the workspace – or only for the importing person when they may not create workspace templates); `tooMany` when the file brings more pages than the instance allows per import, `FLOWPLAN_IMPORT_MAX_DOCS`, default 10,000) or, without dryRun, also rootIds, rows and databaseId" }, errors: [400, 401, 403, 409, 413] } },
  { path: "/api/import/bookstack", method: "post", op: { id: "importBookStack", tag: "Import and export", summary: "Import shelves, books, chapters and pages from BookStack through its API", description: "A one-time import from a BookStack instance (`url`, its address; a path such as `/wiki` stays) with a BookStack API token (`tokenId`, `tokenSecret`: BookStack profile → API Tokens; the role needs \"Access system API\"). The token is sent only to that address as `Authorization: Token <id>:<secret>`, used for this request or its job only and never stored or logged. Internal addresses (a BookStack in the LAN) and `http://` only with `FLOWPLAN_IMPORT_ALLOW_PRIVATE=true`. `action: \"list\"` answers at once with `shelves` (each with its `books`) and the `books` on no shelf the token sees. `preview` (the counts – `shelves`, `books`, `chapters`, `pages`, `images`, `attachments`, `links`, `tags` – with `warnings` and `tooMany`, nothing downloaded) and `import` run as a background job: 202 with `job`, its state at `GET /api/import/source/job` (`background: false` answers when done instead). Without `shelves` and `books` everything is imported; `shelves` alone takes those shelves with all their books; `books` takes exactly those books, each below the first of the chosen `shelves` it is on (else at the top). A shelf becomes a page with its books below it, a book a page with its chapters and pages, a chapter a sub-page with its pages, in BookStack's order; descriptions become the text of their page, tags `name: value` tags, images of the instance and file attachments files of the page (within the person's upload limit), links between imported pages links to the new pages. Drafts and revisions are left out. One import per person at a time (409); the page limit `FLOWPLAN_IMPORT_MAX_DOCS` applies (the preview says `tooMany`, the import answers 413).", write: true, body: { content: "application/json", schema: { type: "object", properties: { action: { type: "string", enum: ["list", "preview", "import"] }, workspaceId: { type: "string", format: "uuid" }, spaceId: { type: "string", format: "uuid" }, url: { type: "string", maxLength: 500, description: "The BookStack instance, e.g. https://wiki.example.org" }, tokenId: { type: "string", maxLength: 200 }, tokenSecret: { type: "string", maxLength: 200 }, shelves: { type: "array", items: { type: "integer" }, maxItems: 5000 }, books: { type: "array", items: { type: "integer" }, maxItems: 20000 }, background: { type: "boolean", description: "false: answer with the preview or result instead of a job" } }, required: ["action", "workspaceId", "spaceId", "url", "tokenId", "tokenSecret"], additionalProperties: false }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "The listing, the job (202), or the preview or result" }, errors: [400, 401, 403, 409, 413, 429, 502] } },
  { path: "/api/import/source/job", method: "get", op: { id: "importSourceJob", tag: "Import and export", summary: "State of an import, restore, export or copy started with background=1", description: "`status` is `running` (with `progress`, 0–1 or null, and while a large import is prepared and written `step`: `{phase: \"prepare\"|\"create\"|\"write\"|\"files\", done, total}`, the page it is at, or with `files` (since 0.18.0) the file; `cancellable: true` while it can be cancelled, `cancelling: true` once that was asked for), `done` (with `result`: the preview or the result the import would have answered) or `failed` (with `error` and `code`, the status the import would have answered). 410 when the job is unknown: started by someone else, interrupted by a restart of the server, or finished more than an hour ago.", params: [q("id", "The `job` of the import", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "The job's state" }, errors: [400, 401, 410] } },
  { path: "/api/import/source/job", method: "post", op: { id: "cancelImportJob", tag: "Import and export", summary: "Cancel a running import", description: "Since 0.17.0. Only while the import still reads (`cancellable` in its state): nothing has been created then. `cancelled` is false when it already writes, has ended or is not yours. The job ends as `failed` with `code` 499.", body: { content: "application/json", required: true, schema: { type: "object", required: ["id", "action"], properties: { id: { type: "string", format: "uuid" }, action: { type: "string", enum: ["cancel"] } } } }, ok: { schema: { type: "object", required: ["cancelled"], properties: { cancelled: { type: "boolean" } } }, description: "Whether the import is being cancelled" }, errors: [400, 401] } },
  { path: "/api/import/tracker", method: "post", op: { id: "importTracker", tag: "Import and export", summary: "Jira (CSV) or Trello (JSON) into a new database", write: true, body: { content: "multipart/form-data", schema: { type: "object", properties: { workspaceId: { type: "string", format: "uuid" }, spaceId: { type: "string", format: "uuid" }, file: { type: "string", format: "binary", description: "Up to 30 MB" } }, required: ["workspaceId", "spaceId", "file"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "The database created" }, errors: [400, 401, 403, 413] } },
  { path: "/api/templates/import", method: "post", op: { id: "importTemplate", tag: "Import and export", summary: "Import a template archive", write: true, body: { content: "multipart/form-data", schema: { type: "object", properties: { workspaceId: { type: "string", format: "uuid" }, file: { type: "string", format: "binary", description: "`.flowplan-template.zip`, up to 100 MB; a marketplace package (`.flowplan-template`, document or database) is imported as such" }, private: { type: "string", enum: ["true", "false"] } }, required: ["workspaceId", "file"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "The template" }, errors: [400, 401, 403, 413] } },
  { path: "/api/marketplace/draft", method: "get", op: { id: "marketplaceDraft", tag: "Import and export", summary: "What a marketplace package would carry", description: "Defaults for the publish dialog (title, category, minVersion) and notes on what stays on this instance. Checked like building the package: own document and database templates (creator or owner), workflows (editors), own whiteboard templates, the appearance and the link rules (owners), Flowlets (whoever manages them); never guests. 404 when the marketplace is switched off (`FLOWPLAN_MARKETPLACE_URL=off` or Administration).", params: [q("kind", "What to publish", { type: "string", enum: ["document", "database", "workflow", "whiteboard", "appearance", "link-rules", "theme", "flowlet"] }, true), workspace, q("id", "Template, workflow page or whiteboard template (not for appearance and link-rules)", { type: "string", format: "uuid" })], ok: { schema: { type: "object", additionalProperties: true }, description: "kind, title, category, minVersion, notes, bytes" }, errors: [400, 401, 403, 404] } },
  { path: "/api/marketplace/package", method: "post", op: { id: "marketplacePackage", tag: "Import and export", summary: "Build a marketplace package (.flowplan-template)", description: "A ZIP in the `flowplan-marketplace-1` format: template.json, the kind's own exchange format under payload/ and up to four preview pictures (`preview`, PNG/JPEG/WebP, 1 MB each). Secrets, the instance address and names of people are never included. Nothing is sent anywhere – the browser hands the file to the marketplace.", write: true, body: { content: "multipart/form-data", schema: { type: "object", properties: { kind: { type: "string", enum: ["document", "database", "workflow", "whiteboard", "appearance", "link-rules", "theme", "flowlet"] }, workspaceId: { type: "string", format: "uuid" }, id: { type: "string", format: "uuid" }, meta: { type: "string", description: "JSON: {titles: {de?, en}, summary: {de, en}, category, tags, language}. The English title is required (400 otherwise; the marketplace refuses packages without it), the German one optional; template.json `title` becomes the German one for German content, else the English one." }, preview: { type: "array", items: { type: "string", format: "binary" } } }, required: ["kind", "workspaceId", "meta"] }, required: true }, ok: { content: "application/zip", description: "The package (Content-Disposition: attachment)" }, errors: [400, 401, 403, 404, 413] } },
  { path: "/api/marketplace/check", method: "post", op: { id: "marketplaceCheck", tag: "Import and export", summary: "Check whether a marketplace package would import", description: "Reads the package exactly like the import (`/api/marketplace/import`) and then imports it in the target workspace inside a database transaction that is always rolled back: the template and a page made from it (fields, views, records, attachments), the whiteboard template, the look with its typefaces, the link rules – so errors that only show on insert are caught. Workflows are read, matched against the workspace and validated, not inserted. Nothing is kept, no webhooks or events are sent. `workspaceId`: the workspace for the dry run (member, not a guest); without it the first one the caller owns or edits. `dryRun=0` only reads. Answers 200 with `ok: false` and `errors` when the package would not import. API tokens need the permission “Marketplace check” (also read tokens; it never allows a real import). At most 30 checks in 10 minutes per person; 25 MB per package. 404 when the marketplace is switched off.", body: { content: "multipart/form-data", schema: { type: "object", properties: { file: { type: "string", format: "binary", description: "`.flowplan-template`, up to 25 MB" }, workspaceId: { type: "string", format: "uuid" }, dryRun: { type: "string", enum: ["0", "1"] } }, required: ["file"] }, required: true }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, kind: { type: ["string", "null"] }, title: { type: ["string", "null"] }, minVersion: { type: ["string", "null"] }, version: { type: "string", description: "This instance's version" }, sha256: { type: "string" }, size: { type: "integer" }, creates: { type: "object", description: "What the import would create: templates, pages, fields, views, records, files, nodes, items, fonts, rules, theme", additionalProperties: true }, errors: { type: "array", items: { type: "object", properties: { code: { type: "string" }, de: { type: "string" }, en: { type: "string" }, at: { type: "string" } }, required: ["code", "de", "en"] } }, warnings: { type: "array", items: { type: "object", properties: { code: { type: "string" }, de: { type: "string" }, en: { type: "string" }, at: { type: "string" } }, required: ["code", "de", "en"] } }, dryRun: { type: "object", properties: { ran: { type: "boolean" }, rolledBack: { type: "boolean" }, workspace: { type: "boolean" }, ms: { type: "integer" }, reason: { type: "string", enum: ["off", "no_workspace", "errors"] } } }, checkedAt: { type: "string", format: "date-time" } }, required: ["ok", "kind", "creates", "errors", "warnings", "dryRun"] }, description: "The check's result" }, errors: [400, 401, 403, 404, 413, 429] } },
  { path: "/api/marketplace/import", method: "post", op: { id: "marketplaceImport", tag: "Import and export", summary: "Check or import a marketplace package", description: "Every check runs again here (size ≤ 25 MB, ZIP safety, template.json, the kind's schema). `preview=1` only answers what would be created (for workflows: nodes, external hosts, AI and e-mail steps). Otherwise imported with the kind's own import: templates and whiteboard templates (editors; `spaceId`, `private`), a workflow as a paused draft on a new page (`spaceId` required, `parentId`), the appearance (replaces the current one) and link rules (owners). A Flowlet only with the marketplace's signature (`FLOWPLAN_MARKETPLACE_KEYS`): 403 without one that fits the files, address, version and publisher, 409 when that or a newer version is installed; answers `flowletId`, `updated` and `active` (an update waits for `flowlet.activate`).", write: true, body: { content: "multipart/form-data", schema: { type: "object", properties: { file: { type: "string", format: "binary", description: "`.flowplan-template`, up to 25 MB" }, preview: { type: "string", enum: ["1"] }, workspaceId: { type: "string", format: "uuid" }, spaceId: { type: "string", format: "uuid" }, parentId: { type: "string", format: "uuid" }, private: { type: "string", enum: ["true", "false"] } }, required: ["file"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "The preview, or what was created" }, errors: [400, 401, 403, 404, 409, 413] } },
  { path: "/api/templates/{templateId}/export", method: "get", op: { id: "exportTemplate", tag: "Import and export", summary: "Export a saved template as archive", params: [p("templateId", "Template ID"), workspace], ok: { content: "application/zip", description: "The archive" }, errors: [401, 403, 404] } },
  { path: "/api/clip", method: "post", op: { id: "clipArticle", tag: "Import and export", summary: "Readable text of a web article", description: "Fetched by the server (internal addresses are refused).", write: true, body: { content: "application/json", schema: { type: "object", properties: { url: { type: "string", maxLength: 2000 } }, required: ["url"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "Title, text and images" }, errors: [400, 401, 403] } },
  { path: "/api/clipper/targets", method: "get", op: { id: "clipperTargets", tag: "Import and export", summary: "Where the browser extension may save", description: "For `clipper` (or write) tokens: workspaces with the spaces and the documents and databases you may write to. Answers carry CORS headers for browser-extension origins only, without credentials.", ok: { schema: { type: "object", additionalProperties: true }, description: "User name and workspaces with spaces and pages" }, errors: [401, 403] } },
  { path: "/api/clipper/save", method: "post", op: { id: "clipperSave", tag: "Import and export", summary: "Save a clip from the browser extension", description: "For `clipper` (or write) tokens. `mode`: `page` or `selection` (HTML, sanitised on the server) as a new page in a space, a sub-page of a document or a record of a database; `bookmark` into the space's bookmarks database (title, URL, description, favicon, tags); `highlight` as a quote with a link to the source, appended to the target document (into a space: a new page for the source). Tags go into a property named Tags if the database has one.", write: true, body: { content: "application/json", schema: { type: "object", properties: { mode: { type: "string", enum: ["page", "selection", "bookmark", "highlight"] }, target: { type: "object", properties: { workspaceId: { type: "string", format: "uuid" }, spaceId: { type: "string", format: "uuid" }, pageId: { type: "string", format: "uuid" } }, required: ["workspaceId"] }, url: { type: "string", maxLength: 2000 }, title: { type: "string", maxLength: 300 }, description: { type: "string", maxLength: 2000 }, favicon: { type: "string", maxLength: 2000 }, html: { type: "string" }, text: { type: "string", maxLength: 20000 }, tags: { type: "array", items: { type: "string", maxLength: 60 }, maxItems: 20 } }, required: ["mode", "target", "url"] }, required: true }, ok: { schema: { type: "object", properties: { pageId: { type: "string" }, rowId: { type: "string" }, url: { type: "string" } }, required: ["pageId", "url"] }, description: "The page (and record) saved to" }, errors: [400, 401, 403, 404, 409, 413] } },
  { path: "/api/embed", method: "get", op: { id: "embed", tag: "Import and export", summary: "Link preview or player for a URL", params: [q("url", "The address", { type: "string", minLength: 8, maxLength: 2000 }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Card or player data" }, errors: [400, 401, 403] } },
  { path: "/api/spaces/{spaceId}/git-export", method: "get", op: { id: "spaceGitExport", tag: "Import and export", summary: "Git export settings of a space", description: "Space owners only.", params: [p("spaceId", "Space ID")], ok: { schema: { type: "object", additionalProperties: true }, description: "Status" }, errors: [401, 403, 404] } },
  { path: "/api/spaces/{spaceId}/git-export/run", method: "post", op: { id: "runSpaceGitExport", tag: "Import and export", summary: "Run the Git export of a space now", write: true, params: [p("spaceId", "Space ID")], ok: { schema: { type: "object", additionalProperties: true }, description: "The result" }, errors: [401, 403, 404] } },
  // Tokens and webhooks
  { path: "/api/tokens", method: "get", op: { id: "listTokens", tag: "Tokens and webhooks", summary: "Your API tokens", description: "Tokens cannot create or revoke tokens (the settings do).", ok: { schema: { type: "array", items: ref("ApiToken") }, description: "Tokens, newest first" }, errors: [401] } },
  { path: "/api/webhooks", method: "get", op: { id: "listWebhooks", tag: "Tokens and webhooks", summary: "Webhooks of a workspace", description: "Owners only.", params: [workspace], ok: { schema: { type: "object", properties: { webhooks: { type: "array", items: ref("Webhook") }, events: { type: "object", additionalProperties: { type: "string" }, description: "Event IDs with their German labels" } }, required: ["webhooks", "events"] }, description: "Webhooks" }, errors: [400, 401, 403] } },
  { path: "/api/webhooks", method: "post", op: { id: "createWebhook", tag: "Tokens and webhooks", summary: "Register a webhook", description: "Owners with a write token. At most 20 per workspace. Deliveries are signed and retried up to six times; see the WebhookDelivery schema. Removing: `webhook.delete` via POST /api/command.", write: true, body: { content: "application/json", schema: ref("WebhookCreate"), required: true }, ok: { schema: ref("WebhookCreated"), description: "ID and secret" }, errors: [400, 401, 403, 409] } },
  { path: "/api/inbound-mail", method: "get", op: { id: "listInboundMail", tag: "Tokens and webhooks", summary: "Inbound e-mail addresses of a workspace", description: "Owners only. Each address with its target, allowed senders (`everyone` for `*`), webhook URL, e-mail address (IMAP mode, when INBOUND_MAIL_DOMAIN is set), the last delivery, `replies` and the requester property (#1093) and the `review` list of held-back mail (sender, subject, reason `auth` or `requester`, kind `new` or `answer`). Created, rotated and removed with `inbound.save`, `inbound.rotate` and `inbound.delete`.", params: [workspace], ok: { schema: { type: "object", additionalProperties: true }, description: "Addresses" }, errors: [400, 401, 403] } },
  { path: "/api/workflow-hooks/{token}", method: "post", op: { id: "receiveWorkflowHook", tag: "Tokens and webhooks", summary: "Start a workflow through its inbound webhook", description: "External: the secret token of the webhook trigger is the address; no bearer token. Signed mode (the default) needs `X-Flowplan-Timestamp: <unix seconds>` (at most 5 minutes off) and `X-Flowplan-Signature: sha256=<hex HMAC-SHA256(secret, timestamp + \".\" + body)>`; each signature counts once (a repeat with the same body answers 200 with the first run, another body 409). Token-only mode (chosen deliberately in the trigger) skips the signature and allows 10 calls a minute. `Idempotency-Key` or `X-Delivery-Id` makes a delivery count once. Body up to 256 KB, JSON, a form or text. Answers 202 with the run's id; 409 while the workflow is paused.", security: "none", params: [p("token", "Token of the webhook trigger", { type: "string" })], body: { content: "application/json", schema: { type: "object", additionalProperties: true }, required: false }, ok: { schema: { type: "object", properties: { runId: { type: "string", nullable: true }, duplicate: { type: "boolean" } } }, description: "The run (202), or the earlier run of a repeated delivery (200)" }, errors: [400, 401, 404, 409, 413, 429] } },
  { path: "/api/chat/webhooks/{token}", method: "post", op: { id: "receiveChatWebhook", tag: "Tokens and webhooks", summary: "Post to a chat channel through its incoming webhook (Slack-compatible)", description: "Since 0.15.0 (#1234). External: the secret token of the webhook is the address; no bearer token, no session. The body is Slack's incoming-webhook payload – `application/json`, or `application/x-www-form-urlencoded` with the JSON in the field `payload` – at most 128 KB (413). `text` in Slack's mrkdwn (`*bold*`, `_italic_`, `~strike~`, `` `code` ``, ``` blocks, `<url|label>`, `<url>`, `:emoji:`); `blocks` as text (section, header, context, divider, rich_text – then `text` is only the notification's fallback); legacy `attachments` as cards (`fallback`, `pretext`, `author_name`, `title`, `title_link`, `text`, `color` – good, warning, danger or a hex colour –, `fields` with `title`/`value`/`short`, `footer`); `username` and `icon_emoji` instead of the webhook's name and symbol (`icon_url` is not shown). The author is the webhook, never a person: `<@U…>`, `<!channel>`, `<!here>` and Flowplan's own references stay plain text and notify nobody; links only to http(s) and mailto. 60 deliveries a minute and 1000 an hour per webhook (429 `rate_limited` with `Retry-After`). Answers plain text like Slack: `ok`; `invalid_payload` or `no_text` (400), `invalid_token` (403: unknown, regenerated or revoked), `no_service` (404: chat is off for the instance or the workspace, or not the app's own address – the address for public pages and custom domains take no deliveries), `channel_not_found` or `channel_is_archived` (404).", security: "none", params: [p("token", "Token of the incoming webhook (fpcw_…)", { type: "string" })], body: { content: "application/json", schema: { type: "object", properties: { text: { type: "string" }, blocks: { type: "array", items: { type: "object", additionalProperties: true } }, attachments: { type: "array", items: { type: "object", additionalProperties: true } }, username: { type: "string" }, icon_emoji: { type: "string" }, mrkdwn: { type: "boolean" } }, additionalProperties: true }, required: true, example: { text: "*Deploy* finished: <https://ci.example.org/runs/42|run 42>" } }, ok: { content: "text/plain", description: "`ok`" }, errors: [400, 403, 404, 413, 423, 429] } },
  { path: "/api/inbound-mail/{token}", method: "post", op: { id: "receiveInboundMail", tag: "Tokens and webhooks", summary: "Receive an e-mail (for mail providers)", description: "External: the secret token of the address is the authorization; no bearer token. Accepts the generic JSON format (`from`, `to`, `subject`, `text`, `html`, `messageId`, `date`, `attachments[]` with base64 `content`, or `raw` for a whole message), multipart/form-data with the same fields, Mailgun, Postmark and SendGrid Inbound Parse posts, and raw `message/rfc822`. With a signing key the request needs `X-Flowplan-Signature: sha256=<HMAC of the body>` or Mailgun's signature fields. 60 mails per address and hour (429). Answers 200 for stored, duplicate (same Message-ID) and rejected (sender not allowed) mail.", security: "none", params: [p("token", "Token of the inbound address", { type: "string" })], body: { content: "application/json", schema: { type: "object", additionalProperties: true }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "Result: stored, duplicate or rejected" }, errors: [400, 401, 404, 409, 413, 415, 429] } },
  { path: "/api/issue-sync", method: "get", op: { id: "issueSync", tag: "Records", summary: "GitHub/GitLab/Forgejo issue sync: connections, a database's mapping or a record's issue", description: "`workspace` lists the connections (owners and administrators); `page` the mapping and status of a database (`map.repos` all of its repositories, `map.repo` the first; `map.state.repos` the last pull and error of each); `page` with `row` the linked issue or null.", params: [q("workspace", "Workspace ID", { type: "string", format: "uuid" }), q("page", "Page ID of the database", { type: "string", format: "uuid" }), q("row", "Record ID", { type: "string", format: "uuid" })], ok: { schema: { type: "object", additionalProperties: true }, description: "Status" }, errors: [400, 401, 403, 404, 423] } },
  { path: "/api/issue-sync", method: "post", op: { id: "issueSyncAction", tag: "Records", summary: "Test a GitHub/GitLab/Forgejo connection or sync a database now", description: "`{ op: \"test\", workspaceId, provider, baseUrl, repo, token | id }` makes one API call with the token; `{ op: \"run\", pageId }` pulls and pushes now; `{ op: \"labels\", pageId, connectionId, repo? | repos? }` lists the labels of the repositories; `{ op: \"createFields\", pageId, connectionId?, repo? | repos?, fields: [title|body|status|labels|assignee|milestone|number|url|repository], names?, states?: { open, closed } }` creates a property of the fitting type for each field (a status select with open and closed, a multi-select with the repository's labels, several people for assignees, a select with the repositories) through the same checks as `database.update`, maps them when the database is already mapped and returns `{ fields, status }`. Rate limits of the provider (403/429) pause the connection until `Retry-After`.", write: true, body: { content: "application/json", schema: { type: "object", properties: { op: { type: "string", enum: ["test", "run", "labels", "createFields"] }, pageId: { type: "string", format: "uuid" }, workspaceId: { type: "string", format: "uuid" } }, required: ["op"], additionalProperties: true }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "The result" }, errors: [400, 401, 403, 404, 423, 429] } },
  { path: "/api/webhooks/update", method: "post", op: { id: "updateWebhook", tag: "Tokens and webhooks", summary: "Change a webhook", description: "Owners with a write token: events, database, format, templates, settings, credentials and (checked again) the address. The secret stays.", write: true, body: { content: "application/json", schema: ref("WebhookUpdate"), required: true }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] }, description: "Changed" }, errors: [400, 401, 403, 404] } },
  { path: "/api/webhooks/test", method: "post", op: { id: "testWebhook", tag: "Tokens and webhooks", summary: "Send a test message", description: "Owners with a write token. Sends a sample message (event `test`) right away, without retries, and answers with the result.", write: true, body: { content: "application/json", schema: { type: "object", properties: { workspaceId: { type: "string", format: "uuid" }, id: { type: "string" } }, required: ["workspaceId", "id"] }, required: true }, ok: { schema: ref("WebhookTestResult"), description: "Result of the delivery" }, errors: [400, 401, 403, 404] } },
  { path: "/api/calendar-feed", method: "get", op: { id: "calendarFeedStatus", tag: "Tokens and webhooks", summary: "Whether a calendar view has an iCalendar link or CalDAV access", params: [q("page", "Page ID of the database", { type: "string", format: "uuid" }, true), q("view", "View ID", { type: "string" }, true)], ok: { schema: { type: "object", properties: { active: { type: "boolean" }, caldav: { type: "boolean" } }, required: ["active", "caldav"] }, description: "Status" }, errors: [400, 401, 403, 404] } },
  { path: "/api/calendar/{token}.ics", method: "get", op: { id: "calendarFeed", tag: "Calendar", summary: "iCalendar feed of a calendar view", description: "External: the secret link (from `calendar.feed`) is the authorization; no bearer token. Subscribe to it in a calendar program.", security: "none", params: [p("token", "Feed token", { type: "string" })], ok: { content: "text/calendar", description: "The feed" }, errors: [404] } },
  // Block extensions (lib/plugins.ts)
  { path: "/api/plugins", method: "get", op: { id: "listPlugins", tag: "Extensions", summary: "Block extensions of a workspace or of a page's workspace", description: "With `workspace`: every member sees the enabled plugins, owners also switched-off ones. With `page`: the enabled plugins of that page's workspace. With `home`: the Flowlets of that workspace's start page. Each plugin with its blocks (absolute frame addresses), granted and requested permissions, frame size and settings. Changed with `plugin.update` and removed with `plugin.delete` via POST /api/command.", params: [q("workspace", "Workspace ID", { type: "string", format: "uuid" }), q("page", "Page ID", { type: "string", format: "uuid" }), q("home", "Workspace ID", { type: "string", format: "uuid" })], ok: { schema: { type: "object", properties: { plugins: { type: "array", items: { type: "object", additionalProperties: true } }, canManage: { type: "boolean" } }, required: ["plugins"] }, description: "Plugins" }, errors: [400, 401, 403, 404] } },
  { path: "/api/flowlets", method: "post", op: { id: "uploadFlowlet", tag: "Extensions", summary: "Upload a Flowlet bundle (a ZIP)", description: "Workspace owners and members of a group with the permission `flowlets.create`. A ZIP of at most 5 MB with `flowplan-plugin.json` (`manifestVersion: 2`) and the files it serves (at most 200 files, 2 MB each, 10 MB unpacked, known types only). Without `flowletId` a new Flowlet whose version is active at once; with it a new version, activated with `flowlet.activate`. Versions are immutable and named by the SHA-256 of their files.", write: true, body: { content: "multipart/form-data", schema: { type: "object", properties: { workspaceId: { type: "string", format: "uuid" }, flowletId: { type: "string", format: "uuid" }, file: { type: "string", format: "binary" } }, required: ["workspaceId", "file"] }, required: true }, ok: { schema: { type: "object", properties: { id: { type: "string", format: "uuid" }, hash: { type: "string" }, created: { type: "boolean" }, existed: { type: "boolean" } }, required: ["id", "hash"] }, description: "The Flowlet and its version" }, errors: [400, 401, 403, 404, 409, 413] } },
  { path: "/api/flowlets/updates", method: "get", op: { id: "flowletUpdates", tag: "Extensions", summary: "Newer versions of Flowlets, as last asked", description: "Since 0.18.0. For members; asks nobody. `null` while the Marketplace or Flowlets are off.", params: [q("workspace", "Workspace ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: ["object", "null"], additionalProperties: true }, description: "`updates` by Flowlet ID, `checkedAt`, `daily`" }, errors: [400, 401, 403, 404] } },
  { path: "/api/flowlets/updates", method: "post", op: { id: "checkFlowletUpdates", tag: "Extensions", summary: "Ask the Marketplace for newer versions of Flowlets", description: "Since 0.18.0. For whoever may create Flowlets; at most once a minute per instance. With `daily` it sets the daily check instead (owners only). Installs nothing.", write: true, body: { content: "application/json", schema: { type: "object", properties: { workspaceId: { type: "string", format: "uuid" }, daily: { type: "boolean" } }, required: ["workspaceId"] }, required: true }, ok: { schema: { type: ["object", "null"], additionalProperties: true }, description: "As the GET, with `reached`" }, errors: [400, 401, 403, 404] } },
  { path: "/api/flowlets/snapshots", method: "get", op: { id: "flowletSnapshots", tag: "Extensions", summary: "Still pictures of a page's Flowlets", description: "What published pages, exports and print show in place of each Flowlet's block: when it was taken and its HTML. For whoever may read the page (with `row`: the record).", params: [q("page", "Page ID (of a record: its database)", { type: "string", format: "uuid" }, true), q("row", "Record whose document has the blocks", { type: "string", format: "uuid" })], ok: { schema: { type: "object", properties: { snapshots: { type: "array", items: { type: "object", additionalProperties: true } } } }, description: "Still pictures" }, errors: [400, 401, 403, 404, 409] } },
  { path: "/api/flowlets/snapshot", method: "post", op: { id: "saveFlowletSnapshot", tag: "Extensions", summary: "Store or remove the still picture of a Flowlet's block", description: "In the browser only (API tokens are refused), by someone who may edit the page, after the notice that visitors will see it. Needs the approved grant `snapshot`. `snapshot`: `{ parts: [...] }` of at most 100 KB (`text`, `heading`, `list`, `table`, `bars`, `image` as a PNG, JPEG or WebP data URI), or null to remove it.", write: true, body: { content: "application/json", schema: { type: "object", properties: { pluginId: { type: "string", format: "uuid" }, pageId: { type: "string", format: "uuid" }, rowId: { type: "string", format: "uuid" }, blockId: { type: "string" }, blockType: { type: "string" }, snapshot: { type: ["object", "null"], additionalProperties: true } }, required: ["pluginId", "pageId", "blockId", "blockType", "snapshot"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "When it was taken" }, errors: [400, 401, 403, 404, 409, 413] } },
  { path: "/api/flowlets/records", method: "post", op: { id: "flowletRecords", tag: "Extensions", summary: "A Flowlet's record request", description: "What a Flowlet's frame asks for through its block: `query`, `update` or `create` (never delete) in the database bound to a data source, with the caller's own rights and only the mapped properties. Needs the approved grant `records.read`, `records.update` or `records.create` of the active version. Host: `pageId`, or `workspaceId` on the start page. A binding with a `view` applies its filter and sort; `view` in a query is what the reader searches and filters by in that view (`search`, `searchIn`, `filters`).", write: true, body: { content: "application/json", schema: { type: "object", properties: { pluginId: { type: "string", format: "uuid" }, pageId: { type: "string", format: "uuid" }, workspaceId: { type: "string", format: "uuid" }, source: { type: "string" }, binding: { type: "object", additionalProperties: true }, op: { type: "string", enum: ["query", "update", "create"] }, query: { type: "object", additionalProperties: true }, view: { type: "object", additionalProperties: true }, recordId: { type: "string", format: "uuid" }, values: { type: "object", additionalProperties: true } }, required: ["pluginId", "source", "binding", "op"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "Records, or the changed record" }, errors: [400, 401, 403, 404] } },
  { path: "/api/flowlets/events", method: "post", op: { id: "flowletEvent", tag: "Extensions", summary: "Report a Flowlet's event to workflows", description: "What a Flowlet's frame sends with `flowlet.emit`: an event its manifest declares, with values of the declared types (at most 10 KB). Starts the active workflows with the trigger `trigger.flowlet.event` on it. Needs the approved grant `workflow.trigger` of the active version and edit rights on the host page (`pageId`) or, on the start page, in the workspace (`workspaceId`); never guests or encrypted spaces. At most 10 per minute, person, Flowlet and page.", write: true, body: { content: "application/json", schema: { type: "object", properties: { pluginId: { type: "string", format: "uuid" }, pageId: { type: "string", format: "uuid" }, workspaceId: { type: "string", format: "uuid" }, event: { type: "string" }, values: { type: "object", additionalProperties: true } }, required: ["pluginId", "event"] }, required: true }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] }, description: "Taken (whether or not a workflow listens)" }, errors: [400, 401, 403, 404, 409, 413, 429] } },
  { path: "/api/flowlets/live", method: "post", op: { id: "flowletLive", tag: "Extensions", summary: "Live messages of a Flowlet's block", description: "Since 0.16.0. Only signed in in the browser (API tokens are refused with 403). `join` and `leave` say that a frame shows the block `block` of the page, `send` passes `data` (at most 2 KB of JSON, 10 per second) to the others who have the same block open and may read the page. Nothing is stored. Needs the approved grant `live`; not in end-to-end encrypted spaces.", write: true, body: { content: "application/json", schema: { type: "object", properties: { op: { type: "string", enum: ["join", "send", "leave"] }, pluginId: { type: "string", format: "uuid" }, pageId: { type: "string", format: "uuid" }, rowId: { type: "string", format: "uuid", description: "The record whose content holds the block; only people who may read the record are let in" }, block: { type: "string", maxLength: 100 }, client: { type: "string", description: "A random id of the frame, 22 to 64 characters" }, data: {} }, required: ["op", "pluginId", "pageId", "block", "client"] }, required: true }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, id: { type: "string", description: "`join`: the id the others see as the sender" } } }, description: "Done" }, errors: [400, 401, 403, 404, 409, 413, 429] } },
  { path: "/api/plugins", method: "post", op: { id: "registerPlugin", tag: "Extensions", summary: "Register a block extension by its manifest address", description: "Workspace owners, in the browser (API tokens are refused). The server fetches `flowplan-plugin.json` (HTTPS, an origin on PLUGIN_ALLOWED_ORIGINS unless the administration allows any), validates it and grants the permissions it requests; `databases` picks the databases for a bare `read:database`. Registering the same address again refreshes the manifest.", write: true, body: { content: "application/json", schema: { type: "object", properties: { workspaceId: { type: "string", format: "uuid" }, url: { type: "string", maxLength: 2000 }, databases: { type: "array", items: { type: "string", format: "uuid" }, maxItems: 20 } }, required: ["workspaceId", "url"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "The plugin" }, errors: [400, 401, 403, 409] } },
  { path: "/api/plugins/{pluginId}/query", method: "get", op: { id: "queryPluginDatabase", tag: "Extensions", summary: "Records of a database a plugin was granted", description: "What a plugin frame's `query` message returns: at most `limit` (default 50, max 200) records with the caller's own rights – hidden records and properties stay hidden.", params: [p("pluginId", "Plugin ID"), q("page", "Page with the plugin block", { type: "string", format: "uuid" }, true), q("database", "Page ID of the granted database", { type: "string", format: "uuid" }, true), q("limit", "Number of records", { type: "integer", minimum: 1, maximum: 200 })], ok: { schema: { type: "object", additionalProperties: true }, description: "Fields and records" }, errors: [400, 401, 403, 404] } },
  // Custom domains for publications (lib/custom-domains.ts)
  { path: "/api/domains", method: "get", op: { id: "publicationDomain", tag: "Extensions", summary: "Custom domain and look of a publication", description: "The domain with its verification record (TXT `_flowplan-verify.<host>`) and the publication's theme. Set with `domain.add`, `domain.remove` and `publication.theme` via POST /api/command.", params: [q("page", "Page ID of the publication", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", additionalProperties: true }, description: "Domain and theme" }, errors: [400, 401, 403, 404] } },
  { path: "/api/domains/verify", method: "post", op: { id: "verifyPublicationDomain", tag: "Extensions", summary: "Verify a publication's custom domain", description: "Checks the DNS TXT record `_flowplan-verify.<host>`, the only accepted proof. Needs edit rights on the page.", write: true, body: { content: "application/json", schema: { type: "object", properties: { pageId: { type: "string", format: "uuid" } }, required: ["pageId"] }, required: true }, ok: { schema: { type: "object", additionalProperties: true }, description: "Domain status and the method that matched (or null)" }, errors: [400, 401, 403, 404] } },
  { path: "/api/domains/allowed", method: "get", op: { id: "customDomainAllowed", tag: "Extensions", summary: "Whether a host is a verified custom domain", description: "For the `ask` endpoint of Caddy's on-demand TLS: 200 for verified domains of active publications, 404 otherwise. No authentication.", security: "none", params: [q("domain", "Host name", { type: "string" }, true)], ok: { content: "text/plain", description: "Verified" }, errors: [404] } },
  // Mobile widgets (lib/mobile-widgets.ts)
  { path: "/api/mobile/widgets/options", method: "get", op: { id: "widgetOptions", tag: "Mobile widgets", security: "device", summary: "What a widget instance can be configured to", description: `The choices for the configuration screen of one widget kind (targets, databases, views, calendars, journals, forms …), only what the person may see; with \`pageId\` also the views and properties of that database. 60 requests per person and minute. ${noStore}`, params: [q("kind", "Widget kind", { type: "string", enum: [...widgetKinds] }, true), q("pageId", "A database for its views and properties", { type: "string", format: "uuid" }), q("lang", "Language of the titles (de, en, fr); the profile's language wins", { type: "string" })], ok: { schema: { type: "object", properties: { kind: { type: "string" } }, required: ["kind"], additionalProperties: true }, description: "Options" }, errors: [400, 401, 404, 429] } },
  { path: "/api/mobile/widgets/data", method: "post", op: { id: "widgetData", tag: "Mobile widgets", security: "device", summary: "The data of all configured widgets in one request", description: `Each widget answers on its own (\`ok\`, \`data\` or \`status\` and \`error\`), so one widget whose page is gone does not fail the others. Counters keep one value per configuration and day for their 14-day history. 60 requests per person and minute. ${noStore}`, body: { content: "application/json", schema: ref("WidgetDataRequest"), required: true }, ok: { schema: ref("WidgetDataResponse"), description: "The widgets" }, errors: [400, 401, 413, 429] } },
  { path: "/api/mobile/widgets/action", method: "post", op: { id: "widgetAction", tag: "Mobile widgets", security: "device", summary: "What a widget, Live Activity or Shortcut does", description: "Capture a note or task (since 0.17.1 into a database with `fields`: values by property id; `skipped` in the answer names those not taken; `templateId`: a record template, null for none), upload a photo or voice memo (`capture.upload` as multipart/form-data with the fields and `file`), save what was shared from another app (`capture.share`: title, text and link, with up to 10 photos or PDFs as repeated `file` parts), tick off a task or habit, track the journal, start and stop the timer (`timer.start` answers the new time entry's `entryId`, which the command time.undoStart takes back within two minutes) or a focus session, mark mentions or inbox notifications read (`inbox.read`, `inbox.readAll`), mark a deadline's record or task done (`deadline.done`), create a meeting note. Goes through the same permission checks, versions and activity log as the web app. 30 actions per person and minute, 20 uploads per hour.", write: true, body: { content: "application/json", schema: ref("WidgetAction"), required: true }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, action: { type: "string" } }, required: ["ok", "action"], additionalProperties: true }, description: "The result" }, errors: [400, 401, 403, 404, 409, 413, 429] } },
  // The Apple Watch (#1471, lib/watch-*.ts, docs/specs/watch.md)
  { path: "/api/watch/token", method: "post", op: { id: "watchTokenCreate", tag: "Watch", security: "device", summary: "Issue a token for a watch", description: "Since 0.16.0. From the phone app (session or device token). Shown once; reaches only the watch endpoints; ends with the phone's session, on revocation or after 90 idle days. 10 watches per account, 10 requests per hour.", write: true, body: { content: "application/json", required: true, schema: { type: "object", properties: { watchId: { type: "string", format: "uuid" }, name: { type: "string", maxLength: 80 }, model: { type: "string", maxLength: 80 }, platform: { type: "string", enum: ["watchos", "wearos"] }, appVersion: { type: "string", maxLength: 40 }, approvalKey: { type: ["string", "null"], pattern: "^[A-Za-z0-9_-]{43}$", description: "base64url of SHA-256 of the watch's confirmation secret (approving workflow approvals)" } }, required: ["watchId"], additionalProperties: false } }, ok: { schema: { type: "object", properties: { id: { type: "string" }, token: { type: "string" }, scopes: { type: "array", items: { type: "string" } }, approvals: { type: "boolean" }, createdAt: { type: "integer" } }, required: ["id", "token", "scopes"] }, description: "The watch token" }, errors: [400, 401, 403, 409, 429] } },
  { path: "/api/watch/token", method: "delete", op: { id: "watchTokenRevoke", tag: "Watch", security: "watch", summary: "Sign a watch out", description: "Since 0.16.0. The watch itself, or the phone with `id`.", write: true, params: [q("id", "The watch entry to revoke (phone or settings)", { type: "string" })], ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, removed: { type: "boolean" } }, required: ["ok"] }, description: "Done" }, errors: [401, 403] } },
  { path: "/api/watch/devices", method: "get", op: { id: "watchDevices", tag: "Watch", security: "device", summary: "The person's watches", description: "Since 0.16.0.", ok: { schema: { type: "object", properties: { watches: { type: "array", items: { type: "object", additionalProperties: true } } }, required: ["watches"] }, description: "Watches" }, errors: [401, 403] } },
  { path: "/api/watch/pins", method: "get", op: { id: "watchPins", tag: "Watch", security: "device", summary: "The quick actions pinned for the watch", description: "Since 0.16.0.", ok: { schema: { type: "object", properties: { pins: { type: "array", items: { type: "object", additionalProperties: true } } }, required: ["pins"] }, description: "Pins" }, errors: [401, 403] } },
  { path: "/api/watch/pins", method: "post", op: { id: "watchPinCreate", tag: "Watch", security: "device", summary: "Pin a database property for the watch", description: "Since 0.16.0. A record's property (`rowId`), a view's first 8 records (`viewId`) or a habit database (`kind: \"habits\"`); checkbox, select, number or text the person may change. At most 20.", write: true, body: { content: "application/json", required: true, schema: { type: "object", properties: { kind: { type: "string", enum: ["field", "view", "habits"] }, pageId: { type: "string", format: "uuid" }, rowId: { type: "string", format: "uuid" }, viewId: { type: "string" }, fieldId: { type: "string" }, label: { type: "string", maxLength: 60 } }, required: ["pageId"] } }, ok: { schema: { type: "object", properties: { pin: { type: "object", additionalProperties: true } }, required: ["pin"] }, description: "The pin" }, errors: [400, 401, 403, 404, 409] } },
  { path: "/api/watch/pins", method: "delete", op: { id: "watchPinRemove", tag: "Watch", security: "device", summary: "Remove a pinned quick action", description: "Since 0.16.0.", write: true, params: [q("id", "The pin", { type: "string" }, true)], ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, removed: { type: "boolean" } }, required: ["ok"] }, description: "Done" }, errors: [401, 403] } },
  { path: "/api/watch/snapshot", method: "get", op: { id: "watchSnapshot", tag: "Watch", security: "watch", summary: "Everything the watch shows", description: "Since 0.16.0. Tasks, events, timer, focus, unread chat and mentions, approvals, journal, habits and quick actions the person may see; end-to-end encrypted spaces left out. `ETag`/304. 60 per minute.", params: [q("today", "The watch's day (YYYY-MM-DD)", { type: "string" }), q("zone", "IANA time zone", { type: "string" }), q("lang", "Language (de, en, fr); the profile's language wins", { type: "string" })], ok: { schema: { type: "object", properties: { version: { type: "integer" }, at: { type: "integer" }, today: { type: "string" }, tasks: { type: "object", additionalProperties: true }, agenda: { type: "array", items: { type: "object", additionalProperties: true } }, chat: { type: "object", additionalProperties: true }, quick: { type: "array", items: { type: "object", additionalProperties: true } } }, required: ["version", "at", "today", "tasks"], additionalProperties: true }, description: "The snapshot" }, errors: [401, 403, 429] } },
  { path: "/api/watch/actions", method: "post", op: { id: "watchActions", tag: "Watch", security: "watch", summary: "What the watch does, as a batch", description: "Since 0.16.0. Up to 25 actions with a `clientId` each, run on their own with the person's rights; one result per action. A repeated `clientId` (7 days) answers the stored result with `replayed: true`, another action under it 422. 30 per minute.", write: true, body: { content: "application/json", required: true, schema: { type: "object", properties: { today: { type: "string" }, zone: { type: "string" }, actions: { type: "array", minItems: 1, maxItems: 25, items: { type: "object", properties: { clientId: { type: "string", pattern: "^[A-Za-z0-9_-]{8,128}$" }, type: { type: "string", enum: ["task.done", "task.postpone", "capture", "timer.start", "timer.stop", "focus.start", "focus.stop", "chat.reply", "mention.reply", "mention.read", "approval.answer", "journal.answer", "habit.tick", "quick.set"] } }, required: ["clientId", "type"], additionalProperties: true } } }, required: ["actions"] } }, ok: { schema: { type: "object", properties: { results: { type: "array", items: { type: "object", properties: { clientId: { type: "string" }, type: { type: "string" }, ok: { type: "boolean" }, replayed: { type: "boolean" }, status: { type: "integer" }, error: { type: "string" } }, required: ["clientId", "type", "ok"], additionalProperties: true } } }, required: ["results"] }, description: "One result per action" }, errors: [400, 401, 429] } },
  { path: "/api/watch/audio", method: "post", op: { id: "watchAudio", tag: "Watch", security: "watch", summary: "Upload a voice note before its capture", description: "Since 0.16.0. One audio `file` (25 MB); its `audioId` goes into a `capture` action within a day.", write: true, body: { content: "multipart/form-data", required: true, schema: { type: "object", properties: { file: { type: "string", format: "binary" } }, required: ["file"] } }, ok: { schema: { type: "object", properties: { audioId: { type: "string", format: "uuid" } }, required: ["audioId"] }, description: "Stored" }, errors: [400, 401, 413] } },
  // Siri, Shortcuts and Focus filters of the apps (lib/mobile-intents.ts)
  { path: "/api/mobile/intents/pages", method: "get", op: { id: "intentPages", tag: "Mobile widgets", security: "device", summary: "Pages to open from Siri and Shortcuts", description: `At most 20 readable pages across the person's workspaces: whose title contains \`q\`, the ones listed in \`ids\`, or – without either – favorites and recently opened pages. Nothing of end-to-end encrypted spaces. 60 requests per person and minute. ${noStore}`, params: [q("q", "Part of the title"), q("ids", "Comma-separated page IDs"), q("lang", "Language of the titles (de, en, fr); the profile's language wins")], ok: { schema: { type: "object", properties: { pages: { type: "array", items: { type: "object", additionalProperties: true } } }, required: ["pages"] }, description: "Pages" }, errors: [400, 401, 429] } },
  { path: "/api/mobile/intents/search", method: "get", op: { id: "intentSearch", tag: "Mobile widgets", security: "device", summary: "Full-text search for Siri and Shortcuts", description: `The web app's search in every workspace of the person, at most 10 hits with plain-text snippets. 60 requests per person and minute. ${noStore}`, params: [q("q", "Search text", { type: "string" }, true), q("lang", "Language of the titles (de, en, fr)")], ok: { schema: { type: "object", properties: { query: { type: "string" }, results: { type: "array", items: { type: "object", additionalProperties: true } } }, required: ["query", "results"] }, description: "Hits" }, errors: [400, 401, 429] } },
  { path: "/api/mobile/intents/workspaces", method: "get", op: { id: "intentWorkspaces", tag: "Mobile widgets", security: "device", summary: "Workspaces for a Focus filter", description: `The person's workspaces by name. ${noStore}`, params: [q("lang", "Language (de, en, fr)")], ok: { schema: { type: "object", properties: { workspaces: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } } } } }, required: ["workspaces"] }, description: "Workspaces" }, errors: [401, 429] } },
  { path: "/api/mobile/intents/focus", method: "post", op: { id: "intentFocus", tag: "Mobile widgets", security: "device", summary: "Hold back push notifications during a Focus", description: "While `hide` is true, push notifications to this device that belong to another workspace than `workspaceId` (all of them when it is null) are left out; they stay in the inbox. Ends after `hours` (default 24) or with `hide: false`. 30 requests per person and minute.", write: true, body: { content: "application/json", schema: { type: "object", properties: { workspaceId: { type: ["string", "null"], format: "uuid" }, hide: { type: "boolean" }, hours: { type: "integer", minimum: 1, maximum: 48 } } }, required: true }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, focus: { type: ["object", "null"], additionalProperties: true } }, required: ["ok"] }, description: "The rule now" }, errors: [400, 401, 404, 413, 429] } },
  // Share extension, document scanner and Spotlight (lib/mobile-capture.ts)
  { path: "/api/mobile/capture/targets", method: "get", op: { id: "mobileCaptureTargets", tag: "Mobile widgets", security: "device", summary: "Where the share extension can save", description: `The inbox (the person's capture database, null when none is set) and every database and document the person may add to, with the upload limits. 60 requests per person and minute. ${noStore}`, params: [q("lang", "Language of the titles (de, en, fr); the profile's language wins", { type: "string" })], ok: { schema: { type: "object", properties: { inbox: { type: ["object", "null"] }, targets: { type: "array", items: { type: "object" } }, maxFiles: { type: "integer" }, maxUploadMb: { type: "number" } }, required: ["inbox", "targets"], additionalProperties: true }, description: "Targets" }, errors: [401, 429] } },
  { path: "/api/mobile/capture/entries", method: "get", op: { id: "mobileCaptureEntries", tag: "Mobile widgets", security: "device", summary: "Existing records a capture can be added to", description: `Since 0.17.1 (flowplan#1930). Up to 20 records whose title contains every word of \`q\` (at least two characters; case and accents do not count), the best match first, for the \`rowId\` of \`capture.note\`, \`capture.task\`, \`capture.upload\` and POST /api/mobile/capture/parse. Only records you may edit; none of end-to-end encrypted spaces, locked or archived databases or journals behind a PIN. 120 requests per person and minute. ${noStore}`, params: [q("q", "Words of the title", { type: "string" })], ok: { schema: { type: "object", properties: { entries: { type: "array", items: { type: "object", properties: { pageId: { type: "string" }, rowId: { type: "string" }, name: { type: "string" }, database: { type: "string" }, icon: { type: "string" }, space: { type: "string" }, workspace: { type: "string" } }, required: ["pageId", "rowId", "name", "database"] } } }, required: ["entries"] }, description: "Records" }, errors: [400, 401, 429] } },
  { path: "/api/mobile/capture/fields", method: "get", op: { id: "mobileCaptureFields", tag: "Mobile widgets", security: "device", summary: "Properties quick capture can set", description: `Since 0.17.1 (flowplan#1936), as the same address without \`mobile\`, for the \`fields\` of \`capture.note\` and \`capture.task\`. For \"+ Property\" in quick capture: the properties of the target database you may set in a capture – visible and writable for you, not the title, nothing computed (formula, rollup, created/changed, ID, progress, time), no AI properties, no files; a relation only to a database you may read. Per property \`options\` (select, multi-select), \`multiple\` (person, relation), \`noTime\` and \`timeFormat: "12"\` (date; times otherwise in 24 hours), \`relation.title\` (the linked database), \`shorthand\` (select, multi-select: what the shorthand in the text fills with it – \`"tag"\` for #tag, \`"priority"\` for !priority, null for neither); \`shorthandTags\` (the tag properties in the order a #tag is looked up) and \`shorthandOptions\` (a #tag or !priority matches only the first that many options of a property; \`options\` lists up to 500 for the picker); \`members\` for person properties; \`templates\` the database's record templates (since 0.17.1, flowplan#1937). A page or a journal has none. ${noStore}`, params: [q("target", "A target id from GET /api/capture/targets, or \"inbox\" (the default)", { type: "string" })], ok: { schema: { type: "object", properties: { target: { type: "object" }, templates: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, default: { type: "boolean" } }, required: ["id", "name"] } }, fields: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, type: { type: "string" }, options: { type: "array", items: { type: "string" } }, multiple: { type: "boolean" }, noTime: { type: "boolean" }, timeFormat: { type: "string", enum: ["12"] }, relation: { type: "object" }, shorthand: { type: ["string", "null"], enum: ["tag", "priority", null] } }, required: ["id", "name", "type"], additionalProperties: true } }, shorthandTags: { type: "array", items: { type: "string" } }, shorthandOptions: { type: "integer" }, members: { type: "array", items: { type: "object" } } }, required: ["fields"], additionalProperties: true }, description: "Properties" }, errors: [400, 401, 403, 404, 409, 423] } },
  { path: "/api/mobile/capture/records", method: "get", op: { id: "mobileCaptureRecords", tag: "Mobile widgets", security: "device", summary: "Records for a relation in quick capture", description: `Since 0.17.1 (flowplan#1936), as the same address without \`mobile\`, for the \`fields\` of \`capture.note\` and \`capture.task\`. Up to 20 records of the database a relation property (\`field\`, from GET /api/capture/fields) links to, whose title contains every word of \`q\` (case and accents do not count) – the exact title first, then titles starting with it; without \`q\` the most recently changed. Only records you may read. ${noStore}`, params: [q("target", "A target id, or \"inbox\"", { type: "string" }), q("field", "The relation property's id", { type: "string" }), q("q", "Words of the title", { type: "string" })], ok: { schema: { type: "object", properties: { records: { type: "array", items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" } }, required: ["id", "title"] } } }, required: ["records"] }, description: "Records" }, errors: [400, 401, 403, 404, 409, 423] } },
  { path: "/api/mobile/capture/save", method: "post", op: { id: "mobileCaptureSave", tag: "Mobile widgets", security: "device", summary: "Save shared text, a link, images or PDFs", description: "From the share extension and the document scanner: JSON, or multipart/form-data with the fields and up to 10 `file` parts (images and PDFs). Into a database as a record (files in its first files property), into a document as a sub page (`place: subpage`) or at its end (`place: append`; also a record's document with `rowId`). `targetId: inbox` uses the capture database. `recognized` is the text the phone read in a scanned PDF, stored as its search text. 30 saves per person and minute, 20 with files per hour.", write: true, body: { content: "application/json", schema: { type: "object", properties: { targetId: { type: "string" }, rowId: { type: "string", format: "uuid" }, place: { type: "string", enum: ["subpage", "append"] }, title: { type: "string", maxLength: 300 }, text: { type: "string", maxLength: 20000 }, url: { type: "string", maxLength: 2000 }, recognized: { type: "string" }, scan: { type: "boolean" } }, additionalProperties: false }, required: true }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, pageId: { type: "string" }, rowId: { type: "string" }, url: { type: "string" }, files: { type: "array", items: { type: "string" } } }, required: ["ok", "pageId", "url"], additionalProperties: true }, description: "Where it was saved" }, errors: [400, 401, 403, 404, 409, 413, 429] } },
  { path: "/api/mobile/capture/parse", method: "post", op: { id: "mobileCaptureParse", tag: "Mobile widgets", security: "device", summary: "Read the shorthand of a capture title", description: `For the capture sheet of the mobile apps (flowplan#1042): the due date (📅), repeat (🔁) and reminder (🔔) a title names – "Call Anna tomorrow 3pm every Friday !1h" – read as "Add task …" in My tasks and \`capture.note\` / \`capture.task\` with \`parse: true\` read it, and the title without that shorthand. \`today\` is the device's day; German, English and French are understood. Values, not labels: the app words the chips itself. With \`targetId\` (flowplan#1034) also what the target takes of quick capture's shorthand, as the save applies it: into a database \`#tag\`, \`@person\`, \`!priority\` and \`>record\` (\`>Property: Title\` names the relation; only records you may read, not when the title may mean several), into a document a task's \`@person\` – \`@name\` only for someone who may open the target – and \`#Heading\` (flowplan#1122: an existing heading of the document the task goes under, chip kind \`heading\` with the heading as \`label\`). These chips carry \`label\` (the option, the person's name, the record's title) and \`field\` (the property's name); clients skip chip kinds they do not know. A target you cannot capture into gives the 📅/🔁/🔔 chips alone. Nothing is saved. 120 requests per person and minute. ${noStore}`, body: { content: "application/json", schema: { type: "object", properties: { text: { type: "string", maxLength: 300 }, today: { type: "string", format: "date" }, locale: { type: "string", maxLength: 20 }, targetId: { type: "string", format: "uuid" }, rowId: { type: "string", format: "uuid", description: "Since 0.17.1 (flowplan#1930): a record of the database `targetId`, from GET /api/mobile/capture/entries. Read as for a document." }, zone: { type: "string", description: "The device's time zone (IANA): a moment from now (flowplan#1266, `in 2 hours`) is the due date with its time that long from now there, as the save reads it; without it those words stay text." } }, required: ["text", "today"], additionalProperties: false }, required: true }, ok: { schema: { type: "object", properties: { title: { type: "string" }, due: { type: ["object", "null"], properties: { date: { type: "string", format: "date" }, time: { type: ["string", "null"] }, fromRepeat: { type: "boolean" } } }, repeat: { type: ["object", "null"], properties: { rule: { type: "string" }, freq: { type: "string", enum: ["daily", "weekly", "monthly", "yearly"] }, interval: { type: "integer" }, weekdays: { type: "array", items: { type: "integer" } }, day: { type: "integer" }, done: { type: "boolean" } } }, reminder: { type: ["object", "null"], properties: { at: { type: "string", description: "Local wall time YYYY-MM-DDTHH:MM" }, offset: { type: "integer", description: "Minutes before the due time" } } }, chips: { type: "array", items: { type: "object", properties: { kind: { type: "string", enum: ["date", "repeat", "reminder", "tag", "person", "priority", "relation", "heading"] }, raw: { type: "string" }, label: { type: "string" }, field: { type: "string" } }, required: ["kind", "raw"] } } }, required: ["title", "due", "repeat", "reminder", "chips"], additionalProperties: false }, description: "The shorthand" }, errors: [400, 401, 429] } },
  { path: "/api/mobile/capture/spotlight", method: "get", op: { id: "mobileSpotlight", tag: "Mobile widgets", security: "device", summary: "Pages and open tasks for the phone's search", description: `The 500 most recently changed pages the person may read (title, place, a short excerpt) and up to 200 open tasks, for the on-device search index (iOS Spotlight). Nothing of end-to-end encrypted spaces, pages behind a journal PIN or journal days. ${noStore}`, ok: { schema: { type: "object", properties: { pages: { type: "array", items: { type: "object" } }, tasks: { type: "array", items: { type: "object" } }, at: { type: "integer" } }, required: ["pages", "tasks"], additionalProperties: true }, description: "Index entries" }, errors: [401, 429] } },
  // Workflows (#168, lib/workflows/commands.ts, rest.ts, portable.ts)
  { path: "/api/workflows", method: "get", op: { id: "listWorkflows", tag: "Workflows", summary: "Workflows of a workspace", description: `The workflow pages you can see (none for guests): \`pageId\`, \`title\`, \`status\` (draft, active, paused, auto_paused), \`runner\` (who it runs as), \`manual\` (has an active manual trigger) and \`lastRun\`. ${noStore}`, params: [q("workspaceId", "Workspace ID", { type: "string", format: "uuid" }, true)], ok: { schema: { type: "object", properties: { workflows: { type: "array", items: ref("WorkflowSummary") } }, required: ["workflows"] }, description: "Workflows" } } },
  { path: "/api/workflows/catalog", method: "get", op: { id: "workflowCatalog", tag: "Workflows", summary: "The node catalogue", description: "Every node type with names [de, en], category, symbol, whether it runs inside the writing transaction (`inline`), its trigger event, ports, output fields (for placeholders) and configuration as JSON Schema.", params: [q("workspaceId", "Optional: checks membership of this workspace", { type: "string", format: "uuid" })], ok: { schema: { type: "object", properties: { nodes: { type: "array", items: ref("WorkflowCatalogNode") } }, required: ["nodes"] }, description: "Catalogue" } } },
  { path: "/api/workflows/{pageId}", method: "get", op: { id: "getWorkflow", tag: "Workflows", summary: "State, active version and draft of a workflow", description: `\`active\` is the running version (graph, number, who activated it); \`draft\` (editors only, never for read tokens) holds the draft graph, whether it differs from the active version and its check (\`issues\`: errors keep it from being activated, warnings not). ${noStore}`, params: [p("pageId", "Page ID of the workflow")], ok: { schema: ref("WorkflowState"), description: "The workflow" } } },
  { path: "/api/workflows/{pageId}/runs", method: "get", op: { id: "listWorkflowRuns", tag: "Workflows", summary: "Runs of a workflow", description: `Newest first. ${noStore}`, params: [p("pageId", "Page ID of the workflow"), q("status", "Only these", { type: "string", enum: ["failed", "succeeded", "cancelled", "open", "waiting"] }), q("mode", "Live runs or tests", { type: "string", enum: ["live", "test"] }), q("q", "Search in the run id and errors"), q("limit", "1–200, default 50", { type: "integer", minimum: 1, maximum: 200 }), q("before", "Only runs created before this time (ms)", { type: "integer" })], ok: { schema: { type: "object", properties: { runs: { type: "array", items: ref("WorkflowRun") } }, required: ["runs"] }, description: "Runs" } } },
  { path: "/api/workflows/{pageId}/versions", method: "get", op: { id: "listWorkflowVersions", tag: "Workflows", summary: "Activated versions and draft snapshots", params: [p("pageId", "Page ID of the workflow")], ok: { schema: { type: "object", properties: { versions: { type: "array", items: { type: "object", additionalProperties: true } }, drafts: { type: "array", items: { type: "object", additionalProperties: true } } }, required: ["versions", "drafts"] }, description: "Timeline" } } },
  { path: "/api/workflows/{pageId}/versions/{versionId}", method: "get", op: { id: "getWorkflowVersion", tag: "Workflows", summary: "One version (or draft snapshot) with its graph", params: [p("pageId", "Page ID of the workflow"), p("versionId", "Version or snapshot ID")], ok: { schema: { type: "object", properties: { id: { type: "string" }, number: { type: "integer" }, draft: { type: "boolean" }, graph: ref("WorkflowGraph") }, required: ["id", "graph"], additionalProperties: true }, description: "Version" } } },
  { path: "/api/workflows/{pageId}/approvals", method: "get", op: { id: "listWorkflowApprovals", tag: "Workflows", summary: "Approvals of a workflow", description: "Decided only signed in, never with a token.", params: [p("pageId", "Page ID of the workflow")], ok: { schema: { type: "object", additionalProperties: true }, description: "Approvals" } } },
  { path: "/api/workflows/{pageId}/start", method: "get", op: { id: "workflowStartInfo", tag: "Workflows", summary: "What a workflow button may start", description: "The manual trigger's inputs and whether you may start it: editors of the workflow by default; with the trigger's `who: members` every full member who reads the workflow – or `host`, a page carrying its button. Never guests.", params: [p("pageId", "Page ID of the workflow"), q("host", "The page with the button", { type: "string", format: "uuid" })], ok: { schema: { type: "object", properties: { may: { type: "boolean" }, inputs: { type: "array", items: { type: "object", additionalProperties: true } }, title: { type: ["string", "null"] }, status: { type: "string" } }, additionalProperties: true }, description: "Start information" } } },
  { path: "/api/workflows/{pageId}/export", method: "get", op: { id: "exportWorkflow", tag: "Workflows", summary: "Export a workflow as JSON", description: "The draft (editors) or the active version (readers) with its references (`references`: kind and title of every page, database with its properties, person, chat webhook, address and credential the graph names). Never runs, secrets, webhook addresses or inbound tokens: a credential is only its name, kind and host, to link again after an import.", params: [p("pageId", "Page ID of the workflow")], ok: { schema: ref("WorkflowExport"), description: "The file" } } },
  { path: "/api/workflows/import", method: "post", op: { id: "importWorkflow", tag: "Workflows", summary: "Import a workflow as a new draft", description: "Creates a workflow page from an export (or a bare graph) – always a draft, never active. References are matched by id in this workspace, by title (databases, pages), name (people, properties of a matched database) or `mapping` (`{\"<id in the file>\": \"<id here>\"}`, properties as `\"<database id>:<property id>\"`); what stays unmatched is cleared and listed in `unresolved`. `preview: true` only answers `unresolved`. Credentials are never imported: link them again.", write: true, body: { content: "application/json", schema: { type: "object", properties: { workspaceId: { type: "string", format: "uuid" }, spaceId: { type: "string", format: "uuid" }, parentId: { type: "string", format: "uuid" }, title: { type: "string", maxLength: 200 }, data: ref("WorkflowExport"), mapping: { type: "object", additionalProperties: { type: "string" } }, preview: { type: "boolean" } }, required: ["workspaceId", "spaceId", "data"] }, required: true }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, id: { type: "string", format: "uuid" }, unresolved: { type: "array", items: ref("WorkflowUnresolved") }, issues: { type: "array", items: ref("WorkflowIssue") } }, required: ["ok"], additionalProperties: true }, description: "The new workflow page" }, errors: [400, 401, 403, 404, 409, 413] } },
  { path: "/api/workflows/{pageId}/draft", method: "post", op: { id: "saveWorkflowDraft", tag: "Workflows", summary: "Replace the draft by a graph", description: "Merges into the live draft like an edit in the browser (people editing see it at once). Answers the check. Never activates. Same as the action `workflow.draft`.", write: true, params: [p("pageId", "Page ID of the workflow")], body: { content: "application/json", schema: { type: "object", properties: { graph: ref("WorkflowGraph") }, required: ["graph"] }, required: true }, ok: { schema: ref("WorkflowCheckResult"), description: "Saved, with the check" }, errors: [400, 401, 403, 404, 409, 413] } },
  { path: "/api/workflows/{pageId}/validate", method: "post", op: { id: "validateWorkflow", tag: "Workflows", summary: "Check a graph or the draft", description: "As the caller would run it: structure, references and rights.", write: true, params: [p("pageId", "Page ID of the workflow")], body: { content: "application/json", schema: { type: "object", properties: { graph: ref("WorkflowGraph") } }, required: false }, ok: { schema: { type: "object", properties: { issues: { type: "array", items: ref("WorkflowIssue") } }, required: ["issues"] }, description: "Issues" } } },
  { path: "/api/workflows/{pageId}/activate", method: "post", op: { id: "activateWorkflow", tag: "Workflows", summary: "Activate the draft", description: "The draft becomes the next version and the caller the person it runs as (it never does more than they may). A draft with errors is not activated: `{ ok: false, issues }`. Write tokens may (for deployments); the MCP server may not.", write: true, params: [p("pageId", "Page ID of the workflow")], body: { content: "application/json", schema: { type: "object", properties: { note: { type: "string", maxLength: 500 } } }, required: false }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, versionId: { type: "string" }, number: { type: "integer" }, issues: { type: "array", items: ref("WorkflowIssue") } }, required: ["ok", "issues"] }, description: "Activated, or why not" }, errors: [400, 401, 403, 404, 409] } },
  { path: "/api/workflows/{pageId}/pause", method: "post", op: { id: "pauseWorkflow", tag: "Workflows", summary: "Pause a workflow", description: "No new runs; open runs are held (or cancelled with `cancelRuns`).", write: true, params: [p("pageId", "Page ID of the workflow")], body: { content: "application/json", schema: { type: "object", properties: { cancelRuns: { type: "boolean" }, reason: { type: "string", maxLength: 300 } } }, required: false }, ok: { schema: okSchema(), description: "Paused" } } },
  { path: "/api/workflows/{pageId}/run", method: "post", op: { id: "runWorkflow", tag: "Workflows", summary: "Start a workflow with a manual trigger", description: "`live` (default) starts the active version as the person it runs as (you are `startedBy`, source `api`) and answers the event; `test`/`dry` run the draft as you (editors) and answer the run. Who may start live runs: the trigger decides (editors, or all members who see it).", write: true, params: [p("pageId", "Page ID of the workflow")], body: { content: "application/json", schema: { type: "object", properties: { nodeId: { type: "string" }, inputs: { type: "object", additionalProperties: true }, mode: { type: "string", enum: ["live", "test", "dry"] } } }, required: false }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, eventId: { type: ["string", "null"] }, runId: { type: ["string", "null"] } }, required: ["ok"], additionalProperties: true }, description: "Started" }, errors: [400, 401, 403, 404, 409, 429] } },
  { path: "/api/workflows/{pageId}/test", method: "post", op: { id: "testWorkflow", tag: "Workflows", summary: "Test or dry-run the draft", description: "`dry` reports what every node would do; `test` really acts, as you. Data of the trigger: `sample`, `last` (the last real event), `record`, `page` or `custom`. 10 per person and minute. A draft with errors answers `{ ok: false, issues }`.", write: true, params: [p("pageId", "Page ID of the workflow")], body: { content: "application/json", schema: { type: "object", properties: { mode: { type: "string", enum: ["test", "dry"] }, nodeId: { type: "string" }, data: { type: "object", additionalProperties: true }, assume: { type: "string", enum: ["approved", "rejected"] } } }, required: false }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, runId: { type: ["string", "null"] }, issues: { type: "array", items: ref("WorkflowIssue") } }, required: ["ok"] }, description: "The run" }, errors: [400, 401, 403, 404, 409, 429] } },
  { path: "/api/workflows/{pageId}/restore", method: "post", op: { id: "restoreWorkflowVersion", tag: "Workflows", summary: "A version or snapshot becomes the draft", description: "Never the active version directly.", write: true, params: [p("pageId", "Page ID of the workflow")], body: { content: "application/json", schema: { type: "object", properties: { versionId: { type: "string", format: "uuid" } }, required: ["versionId"] }, required: true }, ok: { schema: ref("WorkflowCheckResult"), description: "Restored into the draft" } } },
  { path: "/api/workflow-runs/{runId}", method: "get", op: { id: "getWorkflowRun", tag: "Workflows", summary: "A run with its steps", description: `\`timeline\` lists every step (attempts, ports, errors). Inputs and outputs only for the person the run ran as (\`contentsVisible\`). ${noStore}`, params: [p("runId", "Run ID")], ok: { schema: ref("WorkflowRunDetail"), description: "The run" } } },
  { path: "/api/workflow-runs/{runId}/retry", method: "post", op: { id: "retryWorkflowRun", tag: "Workflows", summary: "Retry a failed run from its failed node", write: true, params: [p("runId", "Run ID")], body: { content: "application/json", schema: { type: "object", properties: { fromNode: { type: "string" } } }, required: false }, ok: { schema: { type: "object", additionalProperties: true }, description: "Retried" }, errors: [400, 401, 403, 404, 409] } },
  { path: "/api/workflow-runs/{runId}/cancel", method: "post", op: { id: "cancelWorkflowRun", tag: "Workflows", summary: "Cancel an open run", write: true, params: [p("runId", "Run ID")], ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, cancelled: { type: "boolean" } }, required: ["ok"] }, description: "Cancelled" } } },
  { path: "/api/workflow-approvals", method: "get", op: { id: "myWorkflowApprovals", tag: "Workflows", summary: "Approvals waiting for me", params: [q("workspaceId", "Only this workspace", { type: "string", format: "uuid" })], ok: { schema: { type: "object", additionalProperties: true }, description: "Approvals" } } },
  { path: "/api/workflow-approvals/{approvalId}", method: "get", op: { id: "getWorkflowApproval", tag: "Workflows", summary: "One approval with its message and context", params: [p("approvalId", "Approval ID")], ok: { schema: { type: "object", additionalProperties: true }, description: "Approval" } } },
  { path: "/api/workflow-approvals/{approvalId}", method: "post", op: { id: "decideWorkflowApproval", tag: "Workflows", summary: "Approve or reject (signed in only)", description: "A person's decision: refused for every API token (403) and not offered over MCP. The first decision wins (409 afterwards).", write: true, params: [p("approvalId", "Approval ID")], body: { content: "application/json", schema: { type: "object", properties: { decision: { type: "string", enum: ["approved", "rejected"] }, comment: { type: "string", maxLength: 2000 } }, required: ["decision"] }, required: true }, ok: { schema: okSchema(), description: "Decided" }, errors: [400, 401, 403, 404, 409] } },
  // Displays (#1473, docs/specs/displays.md): the shapes are described there.
  { path: "/api/display/pair", method: "post", op: { id: "displayPair", tag: "Displays", security: "none", summary: "Ask for a pairing code", description: "Since 0.16.0. 403 `displays_off` while displays are switched off; 10 per address and hour.", write: true, body: { content: "application/json", required: true, schema: displaySchema }, ok: { schema: displaySchema, status: 201, description: "Code, secret and address for the QR code" }, errors: [400, 403, 423, 429] } },
  { path: "/api/display/pair/poll", method: "post", op: { id: "displayPairPoll", tag: "Displays", security: "none", summary: "Wait for the token", write: true, body: { content: "application/json", required: true, schema: displaySchema }, ok: { schema: displaySchema, description: "`waiting`, or `paired` with the token" }, errors: [400, 403, 410] } },
  { path: "/api/display/token", method: "delete", op: { id: "displaySignOut", tag: "Displays", security: "display", summary: "The display signs itself out", write: true, ok: { schema: displaySchema, description: "Done" }, errors: [401, 403] } },
  { path: "/api/display/state", method: "get", op: { id: "displayState", tag: "Displays", security: "display", summary: "What the display shows now", description: "Since 0.16.0. `ETag`/304.", ok: { schema: displaySchema, description: "The state document" }, errors: [401, 403, 429] } },
  { path: "/api/display/events", method: "get", op: { id: "displayEvents", tag: "Displays", security: "display", summary: "Server-sent events: read again", ok: { schema: { type: "string" }, content: "text/event-stream", description: "The stream" }, errors: [401, 403, 429] } },
  { path: "/api/display/heartbeat", method: "post", op: { id: "displayHeartbeat", tag: "Displays", security: "display", summary: "A sign of life, once a minute", write: true, body: { content: "application/json", required: true, schema: displaySchema }, ok: { schema: displaySchema, description: "Done" }, errors: [401, 403, 429] } },
  { path: "/api/display/content/{id}", method: "get", op: { id: "displayContent", tag: "Displays", security: "display", summary: "The render model of a playlist item", params: [p("id", "The item")], ok: { schema: displaySchema, description: "The content, or `type: \"unavailable\"`" }, errors: [401, 403, 429] } },
  { path: "/api/display/media/{id}", method: "get", op: { id: "displayMedia", tag: "Displays", security: "display", summary: "A picture a model names", params: [p("id", "The picture", { type: "string" }), q("w", "Width", { type: "integer", enum: [480, 960, 1920, 3840] })], ok: { schema: { type: "string", format: "binary" }, content: "image/png", description: "PNG or JPEG" }, errors: [401, 403, 404, 429] } },
  { path: "/api/display/room/{action}", method: "post", op: { id: "displayRoomAction", tag: "Displays", security: "display", summary: "Book, check in, extend or end", description: "Needs an `Idempotency-Key`. 409 carries the fresh `state`.", write: true, params: [p("action", "What to do", { type: "string", enum: ["book", "checkin", "extend", "end"] })], body: { content: "application/json", required: true, schema: displaySchema }, ok: { schema: displaySchema, description: "Done, with the fresh `state`" }, errors: [400, 401, 403, 409, 429] } },
  { path: "/api/display/call/{action}", method: "post", op: { id: "displayCall", tag: "Displays", security: "display", summary: "The room in its booking's call", description: "`join` answers with a media token (428 `consent` while the call is recorded), `token` with a new one; `alive` every 15 s (410 `ended`: leave).", write: true, params: [p("action", "What to do", { type: "string", enum: ["join", "token", "media", "alive", "leave"] })], body: { content: "application/json", required: true, schema: displaySchema }, ok: { schema: displaySchema, description: "Done" }, errors: [400, 401, 403, 409, 410, 428, 429] } },
  { path: "/api/display/share/stop", method: "post", op: { id: "displayShareStop", tag: "Displays", security: "display", summary: "End the laptop screen on the display", write: true, body: { content: "application/json", required: false, schema: displaySchema }, ok: { schema: displaySchema, description: "Done" }, errors: [401, 403, 429] } },
  { path: "/api/display/present/{id}/slides/{index}", method: "get", op: { id: "displaySlide", tag: "Displays", security: "display", summary: "A slide of the running presentation", description: "Since 0.16.0. `ETag`/304; 410 `ended`.", params: [p("id", "The presentation"), p("index", "From 0", { type: "integer" })], ok: { schema: displaySchema, description: "Blocks or a picture, never speaker notes" }, errors: [401, 403, 404, 410, 429] } },
  { path: "/api/display/present/{id}", method: "post", op: { id: "displayPresentMove", tag: "Displays", security: "display", summary: "Go to a slide from the display's remote", write: true, params: [p("id", "The presentation")], body: { content: "application/json", required: true, schema: displaySchema }, ok: { schema: displaySchema, description: "Done" }, errors: [400, 401, 403, 410, 423, 429] } },
  { path: "/api/display/notes", method: "get", op: { id: "displayNotes", tag: "Displays", security: "display", summary: "Live notes of the running booking", description: "Since 0.16.0. `ETag`/304; 404 `no_notes`. Never the transcript.", ok: { schema: displaySchema, description: "The notes" }, errors: [401, 403, 404, 429] } },
  // MCP
  // Device calendars (lib/device-calendars.ts)
  { path: "/api/device-calendars/sync", method: "post", op: { id: "deviceCalendarSync", tag: "Calendar", security: "tokenOrDevice", summary: "Bring a calendar of a phone or Mac into a database", description: "Since 0.16.0. For the apps (device token `fpd_…`) and the desktop app (its session); a write token works too. One calendar of one device per request with the events of `range` (at most 5000; split a longer list by range). The first sync of a device and calendar makes the calendar database \"<title> (<deviceName>)\" in `spaceId`, or else in the caller\'s first private space of the workspace; later ones update its records by `uid` and remove those whose uid is missing – only those that start within `range` (split a long list into adjacent parts `[start, end)`, each with the events starting in it). The device keeps title, date, end, location, notes and URL of those records (read-only in Flowplan, 409 on a change). 410 once the calendar was disconnected in Flowplan or its database deleted, until a request with `restart: true` connects it again (a new database). 60 requests per person and minute, 1200 per hour; the body at most 12 MB.", write: true, body: { content: "application/json", schema: { type: "object", properties: { workspaceId: { type: "string", format: "uuid" }, source: { type: "object", properties: { deviceId: { type: "string", minLength: 8, maxLength: 100, pattern: "^[A-Za-z0-9._:-]+$", description: "A stable random id the app keeps per installation" }, deviceName: { type: "string", maxLength: 100 }, platform: { type: "string", enum: ["ios", "android", "macos"] }, calendarId: { type: "string", maxLength: 300, description: "The device's calendar identifier" }, title: { type: "string", maxLength: 200 }, color: { type: ["string", "null"], pattern: "^#[0-9a-fA-F]{6}$" }, account: { type: ["string", "null"], maxLength: 100 } }, required: ["deviceId", "platform", "calendarId"] }, range: { type: "object", properties: { start: { type: "string" }, end: { type: "string" } }, required: ["start", "end"] }, events: { type: "array", maxItems: 5000, items: { type: "object", properties: { uid: { type: "string", maxLength: 400, description: "Stable per event and occurrence: the device's event id with the occurrence's start" }, title: { type: "string", maxLength: 500 }, start: { type: "string", description: "ISO 8601; all-day as YYYY-MM-DD" }, end: { type: "string", description: "ISO 8601; all-day as YYYY-MM-DD, exclusive" }, allDay: { type: "boolean" }, location: { type: ["string", "null"], description: "Cut at 500 characters" }, notes: { type: ["string", "null"], description: "Cut at 10,000 characters" }, url: { type: ["string", "null"], description: "Only http(s), at most 2000 characters; anything else is dropped" }, timeZone: { type: ["string", "null"], description: "IANA zone of a start or end without an offset" } }, required: ["uid", "start", "end"] } }, restart: { type: "boolean" }, spaceId: { type: ["string", "null"], format: "uuid", description: "Since 0.17.1. The space the first sync (or one with `restart`) makes the database in; without one, the first private space. Later syncs ignore it" } }, required: ["workspaceId", "source", "range", "events"] }, required: true }, ok: { schema: { type: "object", properties: { databaseId: { type: "string", format: "uuid" }, created: { type: "integer" }, updated: { type: "integer" }, removed: { type: "integer" }, unchanged: { type: "integer" }, databaseCreated: { type: "boolean" } }, required: ["databaseId", "created", "updated", "removed"] }, description: "What changed" }, errors: [400, 401, 403, 404, 409, 410, 413, 429] } },
  { path: "/api/device-calendars", method: "get", op: { id: "deviceCalendarLinks", tag: "Calendar", security: "tokenOrDevice", summary: "The caller\'s device calendars", description: `Since 0.16.0. Every calendar of the caller\'s devices that is brought into a database, with the last sync and the number of events. ${noStore}`, ok: { schema: { type: "array", items: { type: "object", properties: { deviceId: { type: "string" }, deviceName: { type: "string" }, platform: { type: "string" }, calendarId: { type: "string" }, title: { type: "string" }, color: { type: ["string", "null"], description: "The device's colour, as #rrggbb" }, customColor: { type: ["string", "null"], description: "Since 0.17.0. The colour chosen in Flowplan, shown instead of the device's" }, account: { type: ["string", "null"] }, workspaceId: { type: "string", format: "uuid" }, databaseId: { type: "string", format: "uuid" }, databaseTitle: { type: "string" }, lastSync: { type: ["integer", "null"], description: "Milliseconds since 1970" }, count: { type: "integer" }, standby: { type: "boolean", description: "Since 0.17.0. Merged: another device brings the events, this one steps in" } }, required: ["deviceId", "deviceName", "platform", "calendarId", "title", "databaseId", "lastSync", "count"] } }, description: "Links" }, errors: [401] } },
  { path: "/api/device-calendars", method: "delete", op: { id: "deviceCalendarUnlink", tag: "Calendar", security: "tokenOrDevice", summary: "Disconnect a device calendar", description: "Since 0.16.0. The database stays, as a normal database (its records become editable); further syncs of that calendar answer 410 until the app connects it again. `POST /api/device-calendars/unlink` does the same.", write: true, body: { content: "application/json", schema: { type: "object", properties: { deviceId: { type: "string" }, calendarId: { type: "string" } }, required: ["deviceId", "calendarId"], additionalProperties: false }, required: true }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, databaseId: { type: ["string", "null"] }, databaseKept: { type: "boolean" } }, required: ["ok", "databaseId", "databaseKept"] }, description: "Disconnected; the database stays as a normal database" }, errors: [400, 401, 403, 404] } },
  { path: "/api/device-calendars/spaces", method: "get", op: { id: "deviceCalendarSpaces", tag: "Calendar", security: "tokenOrDevice", summary: "Spaces a device calendar can go into", description: `Since 0.17.1. The spaces of the workspace the caller may write in, without encrypted ones, for \`spaceId\` of the sync. ${noStore}`, params: [q("workspaceId", "The workspace", { type: "string", format: "uuid" })], ok: { schema: { type: "object", properties: { spaces: { type: "array", items: { type: "object", properties: { id: { type: "string", format: "uuid" }, name: { type: "string", description: "With the names of the spaces above it" }, private: { type: "boolean" } }, required: ["id", "name", "private"] } } }, required: ["spaces"] }, description: "The spaces" }, errors: [400, 401, 403, 404] } },
  { path: "/api/device-calendars/color", method: "post", op: { id: "deviceCalendarColor", tag: "Calendar", security: "tokenOrDevice", summary: "Choose a device calendar's colour", description: "Since 0.17.0. The colour the calendar's events have in Flowplan, for the caller's own calendars only. `color: null` goes back to the device's colour (`source.color` of the sync). Later syncs never change a chosen colour.", write: true, body: { content: "application/json", schema: { type: "object", properties: { deviceId: { type: "string" }, calendarId: { type: "string" }, color: { type: ["string", "null"], pattern: "^#[0-9a-fA-F]{6}$" } }, required: ["deviceId", "calendarId", "color"], additionalProperties: false }, required: true }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, customColor: { type: ["string", "null"] } }, required: ["ok", "customColor"] }, description: "The chosen colour" }, errors: [400, 401, 403, 404, 429] } },
  { path: "/api/device-calendars/merge", method: "post", op: { id: "deviceCalendarMerge", tag: "Calendar", security: "tokenOrDevice", summary: "Merge the same calendar of two devices", description: "Since 0.17.0. For two of the caller's own calendars in one workspace. The database of `into` stays, the other one goes to the trash. One device then brings the events; syncs of the other are answered without changing anything until the first has not synced for a day or is disconnected.", write: true, body: { content: "application/json", schema: { type: "object", properties: { deviceId: { type: "string" }, calendarId: { type: "string" }, into: { type: "object", properties: { deviceId: { type: "string" }, calendarId: { type: "string" } }, required: ["deviceId", "calendarId"] } }, required: ["deviceId", "calendarId", "into"], additionalProperties: false }, required: true }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, databaseId: { type: "string", format: "uuid" }, trashedDatabaseId: { type: "string", format: "uuid" } }, required: ["ok", "databaseId", "trashedDatabaseId"] }, description: "The database that stays" }, errors: [400, 401, 403, 404, 409, 423, 429] } },
  { path: "/api/device-calendars/unlink", method: "post", op: { id: "deviceCalendarUnlinkPost", tag: "Calendar", security: "tokenOrDevice", summary: "Disconnect a device calendar (POST)", description: "Since 0.16.0. The same as `DELETE /api/device-calendars`.", write: true, body: { content: "application/json", schema: { type: "object", properties: { deviceId: { type: "string" }, calendarId: { type: "string" } }, required: ["deviceId", "calendarId"], additionalProperties: false }, required: true }, ok: { schema: { type: "object", properties: { ok: { type: "boolean" }, databaseId: { type: ["string", "null"] }, databaseKept: { type: "boolean" } }, required: ["ok", "databaseId", "databaseKept"] }, description: "Disconnected; the database stays as a normal database" }, errors: [400, 401, 403, 404] } },
  { path: "/api/mcp", method: "post", op: { id: "mcp", tag: "MCP", summary: "MCP server (Streamable HTTP, JSON answers)", description: "For AI assistants. API tokens sign in, and since 0.17.1 apps a person connected by signing in (a 401 names `resource_metadata` in `WWW-Authenticate`); read tokens get the reading tools, write tokens all. 120 calls per person and minute, then 429 with `Retry-After`. Tools: list_workspaces, list_pages, search, list_tags, list_collections, run_collection, read_page, query_database, get_record, record_activity, my_tasks, get_meeting_note, read_whiteboard, render_whiteboard, get_diagnostics, list_features, propose_instance_features (reading; a proposal is only a setup link an administrator confirms in the browser); create_page, append_to_page, update_page, set_page_properties, manage_tags, move_page, duplicate_page, trash_page, set_task, create_record, update_record, trash_record, add_property, update_property, delete_property, set_view, create_space, update_space, duplicate_space, upload_file, create_upload_link, save_collection, delete_collection, create_meeting_note, add_whiteboard_items, update_whiteboard_items, remove_whiteboard_items, set_my_features (writing; nothing is deleted permanently – trash_page and trash_record move to the trash, delete_property keeps the database before as a version, set_view deletes only views, manage_tags deletes tags for good); and the workflow tools.", body: { content: "application/json", schema: ref("McpRequest"), required: true }, ok: { schema: ref("McpResponse"), description: "The JSON-RPC answer (202 without a body for notifications)" }, errors: [400, 401, 403, 413, 429] } },
];

// Route handlers under app/api that the specification leaves out on purpose:
// they are not for API tokens. tests/openapi.test.ts checks that every
// other handler has at least one path here.
export const routesOutsideSpec: Record<string, string> = {
  "app/api/pages/[id]/link-check/handler.ts": "“Check links” of a database (#1176): the server asks foreign addresses, a few at a time for the dialog that shows them; internal to the browser app",
  "app/api/export/file/handler.ts": "The file of an export the browser app made in the background, fetched once by whoever exported it; a token gets the file from the export itself",
  "app/api/health/live/handler.ts": "Liveness probe for orchestrators (Kubernetes, load balancers); /api/health is the documented check",
  "app/api/health/ready/handler.ts": "Readiness probe for orchestrators (database, and in cluster mode Redis and object storage); /api/health is the documented check",
  "app/api/office/[action]/handler.ts": "The office editor of the browser app (#1664): its tokens are tied to a browser session, never to an API token; the connection test is administration",
  "app/api/office/files/[id]/[action]/handler.ts": "Flowplan's own office editors: the live channel of the browser app, only with a session, never with an API token",
  "app/api/mcp/upload/[token]/handler.ts": "One file through a link of the MCP tool create_upload_link (#1751): the single-use link is the key, never an API token; with a token use POST /api/upload",
  "app/api/oauth/[action]/handler.ts": "Connecting apps by signing in (#1862): OAuth 2.1 for MCP clients, described by /.well-known/oauth-authorization-server; the consent and the list of connected apps are the browser's session only. Its tokens work at /api/mcp alone, never at the REST API",
  "app/api/webdav/[[...path]]/handler.ts": "WebDAV (#1663): folders as a network drive, with app passwords of its own; never API tokens",
  "app/api/wopi/files/[id]/[[...path]]/handler.ts": "WOPI (#1664): the instance's office server only, with a token for one file and its signature; never API tokens",
  "app/api/issue-sync/hook/[token]/handler.ts": "GitHub/GitLab/Forgejo issue webhooks, verified by their own token and signature",
  "app/api/issue-sync/preview/handler.ts": "Hover cards of issue links in the browser app; signed-in browser sessions only, never API tokens (no proxy to the providers' APIs)",
  "app/api/admin/instance-backup/handler.ts": "Administration only; tokens never administer",
  "app/api/admin/instance-move/handler.ts": "Administration only; tokens never administer",
  "app/api/admin/sftp-backup/handler.ts": "Administration only; tokens never administer",
  "app/api/admin/backups/handler.ts": "Administration only; tokens never administer",
  "app/api/setup/restore/handler.ts": "Restore on a new instance before its first account, only with the setup link; never API tokens",
  "app/api/move/[...path]/handler.ts": "Instance move between two servers: only the one-time move token of the old instance (fpmove_…), never API tokens",
  "app/api/admin/directory/handler.ts": "Administration only; tokens never administer",
  "app/api/admin/operations/handler.ts": "Administration only; tokens never administer",
  "app/api/admin/summary/handler.ts": "Administration only; tokens never administer",
  "app/api/admin/monitoring/handler.ts": "Administration only; tokens never administer",
  "app/api/admin/security/handler.ts": "Administration only; tokens never administer",
  "app/api/admin/push/handler.ts": "Administration only; tokens never administer",
  "app/api/admin/displays/handler.ts": "Administration only; tokens never administer",
  "app/api/displays/[[...path]]/handler.ts": "Presenting on a display (#1479) and the displays members pair themselves (#1516) from the browser app: signed-in sessions only, never API tokens",
  "app/api/admin/messengers/handler.ts": "Administration only; tokens never administer",
  "app/api/admin/reports/handler.ts": "Administration only; tokens never administer",
  "app/api/clips/[...path]/handler.ts": "Video clips of the browser app (registering a recorded upload, its transcript for the player); signed-in browser sessions only, never API tokens",
  "app/api/report/handler.ts": "\"Report content\" form of public pages, for visitors without an account; internal to the report page",
  "app/api/messengers/handler.ts": "Chat-app connections with their credentials: the browser's settings only, never API tokens",
  "app/api/scim/v2/[...path]/handler.ts": "SCIM 2.0 (RFC 7643/7644) is its own standard with its own bearer tokens; discovery at /api/scim/v2/ServiceProviderConfig",
  "app/api/ai/[...path]/handler.ts": "AI features of the browser app (settings and actions refuse API tokens; run, ask, write and summarize accept tokens with the permission “AI and transcription”); GET /api/ai/quota is described",
  "app/api/auth/[action]/handler.ts": "Browser sign-in and account settings",
  "app/api/calendar-sync/[...path]/handler.ts": "Browser connection to Google, Microsoft 365 and CalDAV calendars (OAuth, app password)",
  "app/api/forms/[token]/handler.ts": "Public forms with their own link token; anonymous ones take an answer only with the form page's solved proof-of-work challenge (#847)",
  "app/api/forms/[token]/challenge/handler.ts": "Proof-of-work challenge of an anonymous form (#847); internal to the form page",
  "app/api/forms/[token]/fonts/[fontId]/handler.ts": "Public forms with their own link token",
  "app/api/forms/[token]/suggestions/handler.ts": "Earlier answers while typing in a members-only form; internal to the form page",
  "app/api/git/[token]/handler.ts": "Git integration callbacks with their own token",
  "app/api/mobile/[action]/handler.ts": "The mobile apps (session cookie or device token: registration with push relay token and encryption key, Live Activity and widget push relay tokens, notifications on or off per installation (app profiles); the administrators' widget summary only for instance administrators)",
  "app/api/mobile/notifications/handler.ts": "Buttons on the mobile apps' push notifications, only with the device token",
  "app/api/mobile/share/[action]/handler.ts": "Sharing into the chat from the apps' share extensions (#955), only with the installation's share token: recent conversations and one message with files",
  "app/api/mail/shares/handler.ts": "Shared mailboxes of the mail client (docs/specs/mail.md): encrypted accounts, sealed mailbox keys and the encrypted team inbox (?inbox=, inbox.save) only, access by owner, people and workspace; signed-in browser sessions only, never API tokens; 404 while the mail client is off",
  "app/api/mail/card/handler.ts": "A mail card block appended to a page from the mail client (docs/specs/mail.md): only what the person chose to show (subject, sender, date, optional excerpt) and a hashed reference; signed-in browser sessions only; 404 while the mail client is off",
  "app/api/mail/vault/handler.ts": "The mail client's encrypted vault (docs/specs/mail.md): ciphertext only, signed-in browser sessions only, never API tokens; 404 while the mail client is off",
  "app/api/mail/serial/handler.ts": "Serial mail to a database view (#1441, docs/specs/mail.md): the view's recipients, one unsubscribe link per mail and what was sent per record; the mails go from the browser and never reach the server; signed-in browser sessions only; refused while the mail client or serial mail is off",
  "app/api/mail/unsubscribe/handler.ts": "The unsubscribe link of a serial mail (#1441): the token is the key, no sign-in; ticks the record's unsubscribe checkbox (also the RFC 8058 one-click POST)",
  "app/api/mail/icons/handler.ts": "Website icons beside the mail client's messages (#1903, docs/specs/mail.md): the server fetches a domain's icon, never the browser; signed-in browser sessions only, never API tokens; 404 while the mail client is off, 403 while icons are switched off for the instance",
  "app/api/mail/fetch/handler.ts": "Mail checked by the server (#1981, docs/specs/mail.md): a person switches it on for one of their own accounts, the browser hands over its sign-in, which no answer ever carries; signed-in browser sessions only, never API tokens; 404 while the mail client is off",
  "app/api/mail/ai/handler.ts": "The mail client's AI on a click (docs/specs/mail.md): the one mail the person sends, nothing stored; signed-in browser sessions only, never API tokens; 404 while the mail client or its AI is off",
  "app/api/record-history/handler.ts": "A record's history in the browser app (#1439, #1440): its calls, meetings, notes and mails attached on purpose, with the linked appointments and tasks the caller may read; never the mails of a mailbox. Not stable for API tokens yet",
  "app/api/calendar-profile/handler.ts": "Apple configuration profile with CalDAV accounts: created from the browser's account settings, downloaded once by its link",
  "app/api/contacts/handler.ts": "Contacts databases of the browser app: LDAP directory import and sync, vCard import/export, CardDAV accesses and their Apple configuration profile (CardDAV itself is /api/carddav/…, basic auth with such an access)",
  "app/api/collect/[token]/[[...path]]/handler.ts": "The upload page of a link to collect files (#1661), for people without an account and never with an API token; make and change the links with the commands collect.*",
  "app/api/book/[...path]/handler.ts": "The public booking pages (#1655): free times, requests and the visitor's signed link, for people without an account and never with an API token; manage your own page with the commands appointments.*",
  "app/api/print/[token]/handler.ts": "Print views of the browser app",
  "app/api/print/handler.ts": "Print views of the browser app",
  "app/api/public-templates/[id]/files/[fileId]/handler.ts": "Public template gallery",
  "app/api/share-screen/[action]/handler.ts": "The page a laptop shares its screen to a room's display from (#1477): opened with the display's code, never API tokens",
  "app/api/share/[token]/handler.ts": "Share links with their own token",
  "app/api/share/[token]/files/handler.ts": "Share links with their own token",
  "app/api/share/[token]/files/[fileId]/handler.ts": "Share links with their own token",
  "app/api/share/[token]/files/[fileId]/html/handler.ts": "Share links with their own token",
  "app/api/share/[token]/files/[fileId]/sheet/handler.ts": "Share links with their own token",
  "app/api/share/[token]/files/[fileId]/office/handler.ts": "Share links with their own token",
  "app/api/share/[token]/files/[fileId]/office/image/handler.ts": "Share links with their own token",
  "app/api/share/[token]/files/[fileId]/ink/handler.ts": "Share links with their own token",
  "app/api/share/[token]/ink/handler.ts": "Share links with their own token",
  "app/api/share/[token]/live/handler.ts": "Share links with their own token",
  "app/api/share/[token]/board/handler.ts": "Share links with their own token (guests editing a whiteboard)",
  "app/api/share/[token]/notebook/handler.ts": "Share links with their own token (guests editing a notebook)",
  "app/api/share/[token]/fonts/[fontId]/handler.ts": "Share links with their own token",
  "app/api/share/[token]/search/handler.ts": "Share links with their own token",
  "app/api/share/[token]/share-image/[pageId]/handler.ts": "Share links with their own token (the preview image messengers fetch)",
  "app/api/share/[token]/unlock/handler.ts": "Share links with their own token",
  "app/api/share/[token]/nextcloud/[[...path]]/handler.ts": "Share links with their own token (loading a Nextcloud embed of the link's pages for the viewers, #1274)",
  "app/api/nextcloud/[[...path]]/handler.ts": "Nextcloud embeds of the browser app (#1274): a share link on a page the caller may read, loaded through this server for the viewers, kept for a few minutes",
  "app/api/tickets/[token]/handler.ts": "Service desk links for customers",
  "app/api/transcribe/[...path]/handler.ts": "Voice notes of the browser app (chunked upload to the transcription service; tokens need “AI and transcription”); GET /api/transcribe/quota is described",
  "app/api/whiteboards/[id]/comments/handler.ts": "Comment pins on whiteboards (titles of mentioned pages, mention notifications, trash for attachments) of the browser app",
  "app/api/calls/[...path]/handler.ts": "Calls (#952, with the optional media server #954) of the browser app: browser sessions only, API tokens are refused",
  "app/api/meet/[...path]/handler.ts": "Scheduled meetings for people without an account (#953): answer links of invitations and guest links, each a signed token – no session, no API token",
  "app/api/whiteboards/[id]/facilitation/handler.ts": "Workshop facilitation on whiteboards (private mode, planning poker, gathering everyone) of the browser app",
  "app/api/whiteboards/[id]/links/handler.ts": "Link cards on whiteboards of the browser app (the preview with its pictures stored as files of the board)",
  "app/api/webhooks/livekit/handler.ts": "LiveKit's webhooks for calls with the media server (#954), signed with LIVEKIT_API_SECRET",
  "app/api/webhooks/slack/[id]/handler.ts": "Slack Event Subscriptions of a Slack webhook, signed with its signing secret",
};

const appBase = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

// Operations that take an Idempotency-Key (lib/idempotency.ts): applied once
// per key, retries answered from the store. The SDKs send one per call and
// keep it when they retry.
export const idempotentOperations = new Set([
  "displayRoomAction",
  "command",
  "savePdfFile",
  "activateWorkflow",
  "runWorkflow",
  "importWorkflow",
  "importMarkdownRecords",
  "timeReportAction",
  "uploadFile",
  "importZip",
  "importSource",
  "importTracker",
  "importTemplate",
  "clipperSave",
  "runSpaceGitExport",
  "createWebhook",
  "issueSyncAction",
  "updateWebhook",
  "testWebhook",
  "registerPlugin",
  "verifyPublicationDomain",
  "widgetAction",
  "notificationAction",
  "intentFocus",
  "mobileCaptureSave",
  "startChunkedUpload",
  "completeChunkedUpload",
]);
const idempotencyKeyParam: Param = {
  name: "Idempotency-Key",
  in: "header",
  description:
    "Optional. One key per logical action (e.g. a UUID v4), 8–128 characters of `A–Z a–z 0–9 _ -`; send the same key again when retrying the same request. The first request is applied; a repeat with the same key and the same request (method, path, body) gets the stored status and body with `Idempotent-Replayed: true`, a repeat with another request 422, a repeat while the first still runs 409 with `Retry-After`. Answers that held a secret (a new token, a feed address) or were larger than 64 KB are not kept: a repeat gets 409 `idempotency_already_applied`. Keys belong to the token (or device) that sent them and expire after 24 hours.",
  schema: { type: "string", pattern: "^[A-Za-z0-9_-]{8,128}$" },
};

// Every change may meet an instance that is read-only for a move (423).
const errorStatuses = (o: Op) => [...new Set([...(o.errors ?? [400, 401, 403, 404]), ...(idempotentOperations.has(o.id) ? [409, 422] : []), ...(o.write ? [423] : [])])];

function operation(o: Op): Json {
  const responses: Json = {};
  const ok = o.ok || { description: "OK" };
  const idempotent = idempotentOperations.has(o.id);
  responses[String(ok.status || 200)] = {
    description: ok.description,
    ...(ok.schema || ok.content ? { content: { [ok.content || "application/json"]: ok.schema ? { schema: ok.schema } : {} } } : {}),
    ...(idempotent ? { headers: { "Idempotent-Replayed": { $ref: "#/components/headers/IdempotentReplayed" } } } : {}),
  };
  const errors = errorStatuses(o);
  // Error answers and the Idempotency-Key header are shared components
  // (`#/components/responses/Error<status>`, `#/components/parameters/IdempotencyKey`):
  // one copy each instead of one per operation keeps the document small.
  for (const status of [...errors].sort()) responses[String(status)] = { $ref: `#/components/responses/Error${status}` };
  return {
    operationId: o.id,
    tags: [o.tag],
    summary: o.summary,
    ...(o.description ? { description: o.description } : {}),
    ...(o.params?.length || idempotent
      ? {
          parameters: [
            ...(o.params || []).map((prm) => ({ name: prm.name, in: prm.in, required: !!prm.required, ...(prm.description ? { description: prm.description } : {}), schema: prm.schema })),
            ...(idempotent ? [{ $ref: "#/components/parameters/IdempotencyKey" }] : []),
          ],
        }
      : {}),
    ...(o.body ? { requestBody: { required: o.body.required !== false, ...(o.body.description ? { description: o.body.description } : {}), content: { [o.body.content]: { schema: o.body.schema, ...(o.body.example ? { example: o.body.example } : {}) } } } } : {}),
    responses,
    security: o.security === "none" ? [] : o.security === "metrics" ? [{ metricsToken: [] }] : o.security === "device" ? [{ deviceToken: [] }] : o.security === "tokenOrDevice" ? [{ bearerAuth: [] }, { deviceToken: [] }] : o.security === "display" ? [{ displayToken: [] }] : o.security === "watch" ? [{ watchToken: [] }, { deviceToken: [] }] : [{ bearerAuth: [] }],
    ...(o.write ? { "x-write-token": true } : {}),
    ...(idempotent ? { "x-idempotent": true } : {}),
  };
}

// `exactVersion: false` for readers without a session (lib/instance-disclosure.ts).
export function openApiDocument(options: { exactVersion?: boolean } = {}): Json {
  const paths: Record<string, Json> = {};
  for (const { path, method, op } of operations) (paths[path] ||= {})[method] = operation(op);
  const tags = [
    { name: "Instance", description: "Facts about this installation, without a token." },
    { name: "Workspace", description: "Workspaces, search, tasks and the command endpoint that changes things." },
    { name: "Pages", description: "Documents, databases, whiteboards and journals." },
    { name: "Records", description: "Records of databases and what belongs to them." },
    { name: "Journal", description: "Journals and their days." },
    { name: "Meetings", description: "Meeting notes: recording, transcript and AI summary of the /meet block. Tokens need the permission “AI and transcription”." },
    { name: "Files", description: "Uploads and downloads." },
    { name: "Encryption", description: "End-to-end encrypted spaces: keys and ciphertext, never content." },
    { name: "Import and export", description: "Markdown, ZIP archives, backups and the Git export." },
    { name: "Tokens and webhooks", description: "Your tokens, and webhooks that tell other services about changes." },
    { name: "Calendar", description: "iCalendar feeds. CalDAV (`/api/caldav/…`, PROPFIND and REPORT, basic auth with the access created by `calendar.caldav`) is served outside this document." },
    { name: "MCP", description: "The Model Context Protocol server for AI assistants." },
    { name: "Extensions", description: "Block extensions (plugins rendered in sandboxed frames) and custom domains for publications." },
    { name: "Workflows", description: "Workflow pages: their graphs, drafts, versions, runs, approvals, export and import. A draft never runs until a person (or a write token) activates it." },
    { name: "Watch", description: "The Apple Watch (#1471): a narrow token of its own (`fpw_…`) issued by the phone app, one compact snapshot and an idempotent batch of actions. The phone app relays the same requests with its device token when the watch is near it. Never with a personal API token." },
    { name: "Displays", description: "TVs and tablets paired as devices (#1473), with a token of their own (`fpt_…`). Every shape, event and error `code`: docs/specs/displays.md in the repository." },
    { name: "Mobile widgets", description: "Widgets, Live Activities and Shortcuts of the mobile apps: configurable per widget instance, signed in with the app's device token (`fpd_…`), never with a personal API token." },
  ];
  return {
    openapi: "3.1.0",
    info: {
      title: "Flowplan API",
      version: disclosedVersion(buildInfo().version, options.exactVersion !== false),
      summary: "The HTTP API of a Flowplan instance for scripts, integrations and the generated SDKs.",
      description: [
        "Every request carries a personal API token (`Authorization: Bearer fp_…`, created under Settings → API & AI assistants) and acts with the rights of the person who created it. Read tokens may only call GET endpoints and the Markdown export; write tokens also `POST /api/command`, uploads, imports and webhooks. Tokens never get administration rights and cannot create further tokens.",
        "",
        "Errors answer with JSON `{ \"error\": \"…\" }` and the status: 400 invalid input (with `details`), 401 no valid token, 403 not allowed, 404 not found, 409 conflict (locked page, stale version, a limit reached), 413 too large, 429 too many requests, 500 unexpected. Messages follow `Accept-Language` (German by default).",
        "",
        "Idempotency: changes (`POST /api/command`, uploads, imports, webhooks, widget actions) take an optional `Idempotency-Key` header – one key per logical action, sent again unchanged on every retry. The change is applied once; retries with the same key and request get the stored answer (`Idempotent-Replayed: true`), with another request 422, while the first still runs 409 with `Retry-After`. Keys belong to the token or device and expire after 24 hours. The generated SDKs send a key with every such call and keep it when they retry.",
        "",
        "Rate limits: the MCP endpoint allows 120 calls per person and minute (429 with `Retry-After: 60`); invitations and shares that send mail are limited to 40 per person and hour, each address to 5 mails per hour (429). Request bodies are limited (12 MB for JSON, more for archives; 413 beyond).",
        "",
        "Generated clients: `sdk/typescript` and `sdk/python` in the source repository are built from this document (`npm run sdk`).",
      ].join("\n"),
      license: { name: "AGPL-3.0-only", url: "https://www.gnu.org/licenses/agpl-3.0.html" },
      contact: { name: "Flowplan", url: "https://flowplan.org" },
    },
    externalDocs: { description: "API and webhooks", url: "https://docs.flowplan.org/api-and-webhooks" },
    servers: [{ url: appBase(), description: "This instance" }],
    tags,
    paths: shareSchemas(paths) as Json,
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "fp_…", description: "A personal API token with read, write or clipper scope. AI features, transcription and meeting notes additionally need the token permission “AI and transcription” (chosen when the token is created, off by default; the administration can switch it off for the instance). Such requests count against the same AI limits as the interface. The import check of marketplace packages (POST /api/marketplace/check) needs the token permission “Marketplace check” (off by default; also for read tokens – it never imports)." },
        metricsToken: { type: "http", scheme: "bearer", description: "`FLOWPLAN_METRICS_TOKEN` of the instance (Prometheus, and the details of the health check)." },
        watchToken: { type: "http", scheme: "bearer", bearerFormat: "fpw_…", description: "The Apple Watch's own token (POST /api/watch/token from the phone app). Reaches only the watch endpoints (snapshot, actions, voice notes, signing out); every other endpoint answers it as no token. Bound to the phone app's session it was issued from; revocable under Settings → Account." },
        displayToken: { type: "http", scheme: "bearer", bearerFormat: "fpt_…", description: "A paired display's own token (POST /api/display/pair/poll). Reaches only `/api/display`; ends when the display is removed or after 90 days without contact." },
        deviceToken: { type: "http", scheme: "bearer", bearerFormat: "fpd_…", description: "The device token of a mobile app installation (POST /api/mobile/register from the signed-in app). Lives as long as the session it was registered with; using it keeps a remembered session alive, and signing in again in the app moves it to the new session." },
      },
      schemas: { ...(shareSchemas(schemas) as Json), ...sharedSchemas },
      responses: Object.fromEntries(
        [...new Set(operations.flatMap(({ op }) => errorStatuses(op)))]
          .sort()
          .map((status) => [`Error${status}`, { description: errorText[status] || "Error", content: { "application/json": { schema: ref("ErrorResponse") } } }]),
      ),
      parameters: { IdempotencyKey: { name: idempotencyKeyParam.name, in: idempotencyKeyParam.in, required: false, description: idempotencyKeyParam.description, schema: idempotencyKeyParam.schema } },
      headers: {
        IdempotentReplayed: { description: "`true` when the answer is the stored one of an earlier request with the same Idempotency-Key.", schema: { type: "string", enum: ["true"] } },
      },
    },
    webhooks: {
      delivery: {
        post: {
          summary: "A webhook delivery",
          description: "Flowplan posts this to the registered address; answer with 2xx. Retried up to six times with growing delays.",
          requestBody: { required: true, content: { "application/json": { schema: ref("WebhookDelivery") } } },
          responses: { "2XX": { description: "Received" } },
        },
      },
    },
  };
}

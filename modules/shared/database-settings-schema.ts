import { doneSchema, dueSchema } from "@/modules/shared/done-rule";
import { studySettingsSchema } from "@/modules/shared/study-schema";
import { cleanNotifyMessage } from "@/modules/shared/notify-template";
import { filterSchema } from "@/modules/shared/filter-schema";
import { z } from "zod";
import { APPLY_MODES } from "./apply-modes";
import { slaSchema } from "./sla-schema";
import { vocabularySchema } from "./vocabulary-schema";

const fid = z.string().min(1).max(500);

const optionValue = z.string().max(100);

// Allowed status changes and what a status needs.
export const workflowSchema = z.object({
  field: fid,
  // from → allowed targets; a status without an entry may change freely.
  transitions: z.record(optionValue, z.array(optionValue).max(50)).default({}),
  // status → properties that must be filled to set it.
  required: z.record(optionValue, z.array(fid).max(20)).default({}),
  // Statuses only owners of the database may set.
  ownersOnly: z.array(optionValue).max(50).default([]),
});

export const automationTrigger = z.discriminatedUnion("type", [
  z.object({ type: z.literal("created") }),
  z.object({ type: z.literal("form") }),
  // A property changed; with `to` only when it changed to that value.
  z.object({ type: z.literal("changed"), field: fid, to: z.string().max(500).optional() }),
  // A date property is in the past and the record is not done.
  z.object({ type: z.literal("overdue"), field: fid }),
  // On a schedule, in the given time zone: every `interval` days, every
  // `interval` weeks on `weekday` (ISO, 1 = Monday) or every `interval`
  // months on `day` (clamped to the month's last day), at `time`.
  z.object({
    type: z.literal("schedule"),
    freq: z.enum(["daily", "weekly", "monthly"]),
    interval: z.number().int().min(1).max(365).default(1),
    weekday: z.number().int().min(1).max(7).default(1),
    day: z.number().int().min(1).max(31).default(1),
    time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).default("09:00"),
    timeZone: z.string().min(1).max(100).default("UTC"),
  }),
  // SLA tracking (#1264, modules/sla/sla.ts): a record's target is at risk or was
  // missed – once per record, target and level (modules/sla/sla-server.ts).
  z.object({ type: z.literal("sla"), level: z.enum(["risk", "missed"]).default("missed"), target: z.enum(["any", "response", "resolution"]).default("any") }),
]);

export const automationAction = z.discriminatedUnion("type", [
  // A fixed value; "@today" / "@now" for dates, "@actor" / "@creator" for people.
  z.object({ type: z.literal("set"), field: fid, value: z.unknown() }),
  // The message is formatted (#330, modules/notifications/notify-text.ts), cleaned here.
  z.object({ type: z.literal("notify"), to: z.string().max(600), message: z.string().trim().max(300).default("").transform((m) => cleanNotifyMessage(m, { template: false })) }),
  // Scheduled rules only: a new record from a record template (empty: none)
  // plus fixed values; `dates` sets date properties to the run's day plus
  // the given number of days ("Fällig: +3 Tage").
  z.object({
    type: z.literal("create"),
    template: z.string().max(60).default(""),
    cells: z.record(fid, z.unknown()).default({}),
    dates: z.record(fid, z.number().int().min(-3650).max(3650)).default({}),
  }),
  // A record template on the triggering record, once per record and rule:
  // empty properties get its values, an empty document its text ("empty")
  // or the text goes below the existing one ("append"); placeholders are
  // filled (modules/databases/record-template-apply.ts).
  z.object({
    type: z.literal("template"),
    template: z.string().min(1).max(60),
    mode: z.enum(APPLY_MODES).default("empty"),
  }),
  // "Aufgabe erstellen" (#380), as the person who set the rule up
  // (modules/workflows/automation-task.ts): a task item in the triggering record's
  // document ("document", below `heading` if given – it takes the same
  // placeholders as `text`, #413) or a new record in a
  // task database ("database"). Once per record and rule; scheduled rules
  // once per date, into a database only. `text` takes the placeholders of
  // record templates ("{{Titel}} nachfassen"); `assignee`: "" (nobody), a
  // member id, "@actor", "@creator" or "field:<id>" (a person property of
  // the triggering record); `due`: days after the day it runs (null: none).
  // Into a database: the person goes into `personField`, the due date into
  // `dueField` (empty: the first person property, the due date property),
  // `values` sets select properties (priority, status), `relation` is a
  // relation property of the task database that gets the triggering record.
  z.object({
    type: z.literal("task"),
    target: z.enum(["document", "database"]).default("document"),
    text: z.string().trim().max(300).default(""),
    assignee: z.string().max(600).default(""),
    due: z.number().int().min(-3650).max(3650).nullable().default(null),
    heading: z.string().trim().max(200).default(""),
    database: z.string().max(60).default(""),
    personField: z.string().max(500).default(""),
    dueField: z.string().max(500).default(""),
    values: z.record(fid, optionValue).default({}),
    relation: z.string().max(500).default(""),
  }),
]);

export const automationSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().trim().max(120).default(""),
  enabled: z.boolean().default(true),
  trigger: automationTrigger,
  conditions: z.array(filterSchema).max(10).default([]),
  actions: z.array(automationAction).min(1).max(10),
  // Set by the server: who last set the rule up (scheduled rules create
  // records as this person) and since when it applies (ISO time).
  createdBy: z.string().max(60).optional(),
  since: z.string().max(40).optional(),
  // Set by the server: the rule was extended into this workflow page and
  // replaced by it when it was activated (modules/workflows/store.ts); it stays
  // switched off and is shown as a link (docs/specs/workflows.md §2).
  workflow: z.string().max(60).optional(),
});

export const sprintSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().trim().min(1).max(120),
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  goal: z.string().trim().max(500).default(""),
  state: z.enum(["planned", "active", "closed"]).default("planned"),
  // Filled when the sprint is closed (velocity).
  completed: z.number().min(0).optional(),
  committed: z.number().min(0).optional(),
  closedAt: z.string().max(40).optional(),
});

export const settingsSchema = z.object({
  done: doneSchema.optional(),
  due: dueSchema.optional(),
  workflow: workflowSchema.optional(),
  automations: z.array(automationSchema).max(50).optional(),
  sprints: z.array(sprintSchema).max(200).optional(),
  // SLA tracking (#1264, modules/sla/sla.ts): working hours, targets, pauses.
  sla: slaSchema.optional(),
  // A number property with story points or hours; empty counts records.
  pointsField: fid.optional(),
  // "Erwähnungen färben nach …" (#1066, modules/document-model/mention-colors.ts): a select
  // property whose option colour every mention of a record shows.
  mentionColor: fid.optional(),
  // The database is a vocabulary (#1799, modules/document-model/vocabulary.ts): its records are
  // terms, marked wherever they stand in the workspace. Off: absent.
  vocabulary: vocabularySchema.optional(),
  // Flashcards (docs/specs/flashcards.md §3.1): how records become cards.
  // Changed through study.settings only (it checks the properties).
  study: studySettingsSchema.optional(),
  // "Kompakter Kopf" (#1078, modules/database-model/compact-header.ts): the title small in the
  // row of the view tabs; cover, icon and properties hidden. Off: absent.
  compactHeader: z.boolean().optional(),
  // "Kommentare nach dem Absenden nicht mehr änderbar" (#1090,
  // modules/databases/comment-lock.ts): the comments of this database's records can't be
  // edited or deleted once sent; workspace owners may still remove one
  // (logged, a marker stays). Off: absent.
  lockComments: z.boolean().optional(),
  // "Adressen von Anfragenden löschen" (#1093, modules/capture/requester-mail.ts): the
  // requester addresses of records solved (the done rule) for this many
  // days are cleared with their reply tokens. Off: absent.
  requesterRetentionDays: z.number().int().min(1).max(3650).optional(),
  // Sealed (modules/platform/sealed-values.ts): token and secret empty, both in
  // `sealed`, the token's hash in `tokenHash`; older ones in plain text.
  git: z
    .object({
      token: z.string().max(80),
      secret: z.string().max(120),
      createdAt: z.string().max(40),
      sealed: z.string().max(600).optional(),
      tokenHash: z.string().max(64).optional(),
      // Optional access token for the back-link comments on pull/merge
      // requests (#184, modules/issues/git-backlinks.ts): sealed, bound to the
      // provider's address it was entered for.
      access: z
        .object({
          provider: z.enum(["github", "gitlab", "forgejo"]),
          web: z.string().max(500),
          sealed: z.string().max(4000),
          setAt: z.string().max(40),
        })
        .optional(),
    })
    .optional(),
});

export type DatabaseSettings = z.infer<typeof settingsSchema>;

export function parseDatabaseSettings(raw: string | null | undefined): DatabaseSettings {
  try {
    return settingsSchema.parse(JSON.parse(raw || "{}"));
  } catch {
    return {};
  }
}

// Results ("Ergebnisse", #1317): what a transcript or a text leads to –
// tasks, decisions, records, follow-up meetings, pages – as suggestions a
// person reviews before anything is written (modules/meetings/results.ts, the panel
// in modules/ai/ui/ai-results.tsx). This part is shared by the server and the
// browser: the shapes, the groups and the plain helpers (dates, field
// guesses, timestamps). No imports of server code.
import { z } from "zod";
import type { JsonMembers } from "@/modules/shared/json-value";
import type { ActionResult, actionCatalog } from "./actions";
import type { DatabaseProposal } from "./database-fields";

export const RESULT_TYPES = ["task", "decision", "record", "followup", "page", "database"] as const;
export type ResultType = (typeof RESULT_TYPES)[number];
export const isResultType = (value: string | null | undefined): value is ResultType => RESULT_TYPES.some((type) => type === value);

// The cards of the panel, in this order.
export const RESULT_GROUPS = ["tasks", "decisions", "records", "followups", "pages"] as const;
export type ResultGroup = (typeof RESULT_GROUPS)[number];
export function groupOf(type: ResultType): ResultGroup {
  switch (type) {
    case "task":
      return "tasks";
    case "decision":
      return "decisions";
    case "record":
      return "records";
    case "followup":
      return "followups";
    default:
      return "pages";
  }
}

// Where in the source an item comes from: a transcript segment (its id
// and time) or a time in a transcript of lines "[03:21] …".
export type ResultSourceRef = { sid?: string; start?: number };

export type ResultItem = {
  // The item's identity: a hash of its type and its text (re-running finds
  // what was added before by it).
  id: string;
  type: ResultType;
  // A task's or decision's text, a page's, database's or meeting's title,
  // a record's title (shown; its cells say what is written).
  text: string;
  // Task: a member's id (unknown people stay unassigned) and the due day.
  assignee?: string | null;
  due?: string | null;
  // Decision: why, when it was said.
  reason?: string | null;
  // Record: the database and its values by property id.
  databaseId?: string;
  cells?: JsonMembers;
  // Page: its Markdown.
  markdown?: string;
  // New database: what the AI proposed (modules/ai/database.ts proposeDatabase).
  proposal?: DatabaseProposal;
  // Follow-up meeting: local start "YYYY-MM-DDTHH:mm", minutes, members, agenda.
  start?: string | null;
  duration?: number;
  attendees?: string[];
  agenda?: string;
  source?: ResultSourceRef | null;
  // Added from this source before: shown, not offered again.
  done?: boolean;
  // Taken from the meeting's summary (its tasks and decisions are there already).
  fromSummary?: boolean;
  // Why it cannot be added as proposed (German, localized by the browser).
  problem?: string;
};

// Where tasks and decisions go. "summary": they stay in the meeting
// block's summary (tasks: their people are told on accepting).
export type ResultFieldMap = { title?: string; assignee?: string; due?: string; reason?: string; date?: string };
export type ResultTarget = { kind: "summary" } | { kind: "page"; pageId: string } | { kind: "database"; databaseId: string; fields: ResultFieldMap };
export type ResultTargets = { tasks: ResultTarget | null; decisions: ResultTarget | null };

// The workspace's choice (Settings → Meetings → Results), off by default.
export const RESULT_MODES = ["off", "button", "auto"] as const;
export type ResultMode = (typeof RESULT_MODES)[number];
export type ResultSettings = { mode: ResultMode; types: ResultType[]; taskDatabaseId: string | null };
export const DEFAULT_RESULT_SETTINGS: ResultSettings = { mode: "off", types: [...RESULT_TYPES], taskDatabaseId: null };

// ---- Dates ----

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const day = (date: Date) => date.toISOString().slice(0, 10);
const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
const plus = (iso: string, days: number) => {
  const d = utc(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return day(d);
};
export function isDay(value: string | null | undefined): value is string {
  return typeof value === "string" && ISO.test(value) && !Number.isNaN(utc(value).getTime()) && day(utc(value)) === value;
}
const WEEKDAYS = new Map(Object.entries({
  sunday: 0, sonntag: 0, monday: 1, montag: 1, tuesday: 2, dienstag: 2, wednesday: 3, mittwoch: 3,
  thursday: 4, donnerstag: 4, friday: 5, freitag: 5, saturday: 6, samstag: 6, sonnabend: 6,
}));
const NUMBERS = new Map(Object.entries({ ein: 1, eine: 1, einem: 1, einer: 1, one: 1, a: 1, zwei: 2, two: 2, drei: 3, three: 3, vier: 4, four: 4, fünf: 5, five: 5, sechs: 6, six: 6 }));

// A due date as the model or a person wrote it, resolved against the day
// the meeting or recording took place (never today): "2026-11-20",
// "20.11.", "morgen", "next Friday", "in 2 Wochen", "Ende der Woche" …
// Undefined when it cannot be read – the task then has no due date.
export function resolveRelativeDate(value: string | null | undefined, reference: string): string | undefined {
  if (!value || !isDay(reference)) return undefined;
  const text = value.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.,!]+$/, "");
  if (!text) return undefined;
  if (isDay(text)) return text;
  // 20.11. / 20.11.2026 / 20.11.26
  const dotted = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4})?)?$/.exec(text);
  if (dotted) {
    const year = dotted[3] ? (dotted[3].length === 2 ? 2000 + Number(dotted[3]) : Number(dotted[3])) : Number(reference.slice(0, 4));
    const candidate = `${year}-${dotted[2].padStart(2, "0")}-${dotted[1].padStart(2, "0")}`;
    if (!isDay(candidate)) return undefined;
    // Without a year: the next such day from the reference on.
    return !dotted[3] && candidate < reference ? `${year + 1}${candidate.slice(4)}` : candidate;
  }
  if (/^(today|heute)$/.test(text)) return reference;
  if (/^(tomorrow|morgen)$/.test(text)) return plus(reference, 1);
  if (/^(the day after tomorrow|day after tomorrow|übermorgen)$/.test(text)) return plus(reference, 2);
  const weekday = utc(reference).getUTCDay();
  const amount = /^in (\d{1,3}|[a-zäöü]+) (days?|tagen?|weeks?|wochen?|months?|monaten?)$/.exec(text);
  if (amount) {
    const n = /^\d+$/.test(amount[1]) ? Number(amount[1]) : (NUMBERS.get(amount[1]) ?? Number.NaN);
    if (!n) return undefined;
    if (/^(day|tag)/.test(amount[2])) return plus(reference, n);
    if (/^(week|woche)/.test(amount[2])) return plus(reference, 7 * n);
    const d = utc(reference);
    d.setUTCMonth(d.getUTCMonth() + n);
    return day(d);
  }
  if (/^(next week|nächste woche|kommende woche)$/.test(text)) return plus(reference, ((8 - weekday) % 7) || 7);
  if (/^(end of (the )?week|ende der woche|bis ende der woche|wochenende|this week|diese woche)$/.test(text)) return plus(reference, (5 - weekday + 7) % 7);
  if (/^(end of (the )?month|ende des monats|monatsende|ende monat)$/.test(text)) {
    const d = utc(reference);
    return day(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
  }
  const named = /^(?:(next|nächsten|nächster|nächste|kommenden|kommender|this|diesen|am|on|by|bis) )?([a-zäöü]+)$/.exec(text);
  if (named && WEEKDAYS.has(named[2])) {
    let delta = (WEEKDAYS.get(named[2])! - weekday + 7) % 7;
    if (delta === 0) delta = 7;
    return plus(reference, delta);
  }
  return undefined;
}

// ---- Transcript times ----

// "[03:21]" or "[1:02:03]" at the start of a line (the transcript of a
// call recording, modules/calls/recording.ts), in seconds.
export function lineSeconds(line: string): number | null {
  const m = /^\s*\[(?:(\d{1,2}):)?(\d{1,3}):(\d{2})\]/.exec(line);
  return m ? Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}
export function timestampLabel(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const hh = Math.floor(s / 3600),
    mm = Math.floor((s % 3600) / 60),
    ss = s % 60;
  return `${hh ? `${hh}:` : ""}${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

// ---- Fields of a target database ----

type FieldLite = { id: string; name: string; type: string };
const pick = (fields: FieldLite[], type: string, name: RegExp) => fields.find((f) => f.type === type && name.test(f.name)) || fields.find((f) => f.type === type);
// Which properties of a database a task or decision fills, guessed from
// their types and names; the person can change each in the panel.
export function guessFieldMap(fields: FieldLite[], group: "tasks" | "decisions"): ResultFieldMap {
  const title = fields.find((f) => f.id === "title") || fields.find((f) => f.type === "text");
  if (group === "tasks")
    return {
      ...(!!title && { title: title.id }),
      ...withId("assignee", pick(fields, "person", /(zuständig|verantwortlich|assignee|owner|person|wer)/i)),
      ...withId("due", pick(fields, "date", /(fällig|due|deadline|frist|termin|bis)/i)),
    };
  const reason = fields.find((f) => f.type === "text" && f.id !== title?.id && /(grund|begründung|reason|why|rationale|kontext|context|warum)/i.test(f.name));
  return {
    ...(!!title && { title: title.id }),
    ...withId("reason", reason),
    ...withId("date", pick(fields, "date", /(datum|date|entschieden|decided|wann|when)/i)),
  };
}
const withId = (key: keyof ResultFieldMap, field: FieldLite | undefined) => (field ? { [key]: field.id } : {});

const text = z.string();
const optionalText = text.optional();
const resultType = z.enum(RESULT_TYPES);
const resultTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("summary") }),
  z.object({ kind: z.literal("page"), pageId: text }),
  z.object({ kind: z.literal("database"), databaseId: text, fields: z.record(text, text) }),
]).nullable();
const namedMember = z.object({ id: text, name: text });
export const proposalAnswer = z.object({
  source: z.object({ key: text, kind: z.enum(["meeting", "recording", "page"]), title: text, date: text, pageId: text, meetingId: optionalText, summarized: z.boolean(), pendingAssignees: z.boolean() }),
  items: z.array(z.looseObject({ id: text, type: resultType, text })),
  targets: z.object({ tasks: resultTarget, decisions: resultTarget }),
  remembered: z.object({ tasks: z.boolean(), decisions: z.boolean() }),
  catalog: z.object({
    spaces: z.array(namedMember), members: z.array(namedMember),
    currentPage: z.object({ id: text, title: text }).nullable(),
    records: z.array(z.object({ databaseId: text, recordId: text, title: text, database: text })),
    databases: z.array(z.object({ id: text, title: text, fields: z.array(z.object({ id: text, name: text, type: text, options: z.array(text).optional() })) })),
  }),
  spaceId: text.nullable(), types: z.array(resultType), prepared: z.number().optional(),
});

// ---- What the panel sends and gets ----

export const RESULT_LIMITS = {
  items: 40,
  text: 500,
  context: 120_000,
  // What of a long transcript or page goes into the prompt.
  prompt: 100_000,
  markdown: 60_000,
  // New databases proposed per run (each is a call of its own).
  databases: 1,
} as const;
export const resultSourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("meeting"), meetingId: z.uuid() }),
  // A page or record; with `text` only that (a selection, a voice note's
  // transcript) and `date` the day it was said.
  z.object({ kind: z.literal("page"), pageId: z.uuid(), rowId: z.uuid().nullish(), text: z.string().max(RESULT_LIMITS.context).optional(), date: z.string().regex(ISO).optional() }),
]);
export type ResultSourceInput = z.infer<typeof resultSourceSchema>;
export type ResultsProposal = {
  source: { key: string; kind: "meeting" | "recording" | "page"; title: string; date: string; pageId: string; meetingId?: string; summarized: boolean; pendingAssignees: boolean };
  items: ResultItem[];
  targets: ResultTargets;
  remembered: { tasks: boolean; decisions: boolean };
  catalog: Awaited<ReturnType<typeof actionCatalog>>;
  spaceId: string | null;
  types: ResultType[];
  // When it was prepared after processing (automatic mode).
  prepared?: number;
};
export type ResultRunItem = { id: string; type: ResultType; ok: boolean; error?: string; pageId?: string; rowId?: string; title?: string; undo?: ActionResult["undo"] };

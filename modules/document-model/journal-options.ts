// A journal's settings row: its template, trackers and options (the day
// bar's switches, the day titles, which calendars leave out). Cut out of
// ./journal-extras.ts so a reader of the settings alone (the AI's journal
// completed list, modules/ai/journal-completed.ts) need not load the
// journal's PIN, template and calendar machinery; journal-extras imports
// the block back and re-exports it for its other callers.
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { journalSettingsTable } from "@/modules/platform/db-schema/journal-settings";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { ct } from "@/modules/platform/content-locale";
import { settingsRow } from "@/modules/workspaces/page-lock-check";
import { DEFAULT_SIDEBAR_MODE, SIDEBAR_MODES, sidebarMode, type SidebarMode } from "@/modules/shared/journal-nav";
import { DAY_TITLE_FORMATS, MAX_DAY_TITLE_PATTERN, type DayTitleFormat } from "./journal-title";
import type { Page } from "@/modules/shared/types";

export const trackerSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  name: z.string().trim().min(1).max(40),
  // mood: 1–5 faces; scale: 1–5 points; number: a value with unit; check: yes/no
  kind: z.enum(["mood", "scale", "number", "check"]),
  unit: z.string().trim().max(12).optional(),
});
export type Tracker = z.infer<typeof trackerSchema>;
// The default tracker, named in the language of the request (#308).
export const defaultTrackers = (): Tracker[] => [{ id: "mood", name: ct("Stimmung", "Mood"), kind: "mood" }];
// The default tracker as stored before #308 – German whatever the language;
// shown in the reader's language until someone renames it.
const localizedTracker = (tracker: Tracker): Tracker =>
  tracker.id === "mood" && tracker.kind === "mood" && tracker.name === "Stimmung" ? { ...tracker, name: ct("Stimmung", "Mood") } : tracker;
export const TEMPLATE_LIMIT = 50_000;

// What the bar above each day shows.
export const journalOptionsSchema = z.object({
  place: z.boolean().default(true),
  events: z.boolean().default(true),
  // "An diesem Tag erledigt" below each day (modules/journal/journal-completed.ts).
  completed: z.boolean().default(true),
  // "Tage mit erledigten Aufgaben behalten" (#547): a day that holds nothing
  // of its own but its "An diesem Tag erledigt" list stays (a log of done
  // work, #169). Off: such a day counts as empty (modules/journal/journal-days.ts
  // emptyJournalDay), for the automatic tidying and "Leere Tage suchen".
  keepCompleted: z.boolean().default(false),
  // "Seite des Tages erstellen": when the day starts (auto) or with the first
  // keystroke, ticked task, tracker value or file (write; modules/journal/journal-days.ts).
  create: z.enum(["auto", "write"]).default("auto"),
  // How the days appear in the page tree (modules/shared/journal-nav.ts).
  sidebar: z.enum(SIDEBAR_MODES).default(DEFAULT_SIDEBAR_MODE),
  // "Übernommene Aufgaben" (#247): where the open tasks of the day before go
  // in a new day – at the top, after the template, or directly below the
  // template's heading `carriedHeading` (after the template without it).
  carried: z.enum(["top", "end", "heading"]).default("top"),
  carriedHeading: z.string().trim().max(200).default(""),
  // "Offene Aufgaben" (#469): the open tasks of the day before move to the
  // new day (move, the default) or are copied there, the originals staying
  // on their day marked as carried over (copy; modules/journal/journal.ts).
  carry: z.enum(["move", "copy"]).default("move"),
  // "Titel des Tages" (#560, #571): the automatic title of new days, a
  // preset or the custom pattern `dayTitleCustom` (modules/journal/journal-title.ts).
  // Existing days keep theirs. The pattern stays stored when another form
  // is picked, so its days still count as untouched.
  dayTitleFormat: z.enum(DAY_TITLE_FORMATS).default("long"),
  dayTitleCustom: z.string().trim().max(MAX_DAY_TITLE_PATTERN).default(""),
  // "Termine aus" (#830): the sources the day's appointments leave out –
  // database ids and EVENTS_ICS for the journal's iCal calendar. The
  // excluded ones are stored, so a database created later counts at once.
  eventsOff: z.array(z.string().min(1).max(80)).max(1000).default([]),
  // A database's date property chosen for its appointments when it has
  // several (database id → field id); without one the rule of
  // eventSchedule applies (calendar view, timeline view, first date).
  eventDates: z
    .record(z.string().min(1).max(80), z.string().min(1).max(80))
    .refine((value) => Object.keys(value).length <= 1000)
    .default({}),
});
// The id of the journal's iCal calendar in `eventsOff`.
export const EVENTS_ICS = "ics";
export type JournalOptions = z.infer<typeof journalOptionsSchema>;
export async function journalSettings(journalId: string) {
  const row = await settingsRow(journalId);
  let trackers = defaultTrackers();
  try {
    if (row) trackers = z.array(trackerSchema).parse(JSON.parse(row.trackers)).map(localizedTracker);
  } catch {}
  let options: JournalOptions;
  try {
    options = journalOptionsSchema.parse(JSON.parse(row?.options || "{}"));
  } catch {
    options = journalOptionsSchema.parse({});
  }
  return {
    template: row?.template || "",
    trackers,
    locked: !!row?.lock_hash,
    icsUrl: row?.ics_url || "",
    options,
  };
}
export async function setJournalOptions(journal: Page, input: Parameters<typeof journalOptionsSchema.parse>[0]) {
  await ensureSettings(journal.id);
  const changes = z.util.isObject(input) ? input : {};
  const options = journalOptionsSchema.parse({ ...(await journalSettings(journal.id)).options, ...changes });
  await orm.update(journalSettingsTable).set({ options: JSON.stringify(options) }).where(eq(journalSettingsTable.page_id, journal.id));
}
export async function ensureSettings(journalId: string) {
  await orm.insert(journalSettingsTable).values({ page_id: journalId, trackers: JSON.stringify(defaultTrackers()) }).onConflictDoNothing();
}
// The stored options of every journal of a workspace.
const journalOptionRows = async (workspaceId: string) =>
  await orm
    .select({ page_id: journalSettingsTable.page_id, options: journalSettingsTable.options })
    .from(journalSettingsTable)
    .innerJoin(pagesTable, eq(pagesTable.id, journalSettingsTable.page_id))
    .where(and(eq(pagesTable.workspace_id, workspaceId), eq(pagesTable.kind, "journal")));
// "Tage in der Seitenleiste" of every journal of a workspace, for the page
// tree (sent with the bootstrap). Journals without settings use the default.
export async function journalSidebarModes(workspaceId: string): Promise<Record<string, SidebarMode>> {
  const modes: Record<string, SidebarMode> = {};
  for (const row of await journalOptionRows(workspaceId)) {
    try {
      const mode = sidebarMode(JSON.parse(row.options || "{}").sidebar);
      if (mode !== DEFAULT_SIDEBAR_MODE) modes[row.page_id] = mode;
    } catch {}
  }
  return modes;
}
// "Titel des Tages" of the journals of a workspace whose new days get
// another form than the long one, and their custom patterns (sent with the
// bootstrap, for the title of a day written offline).
export async function journalDayTitleFormats(workspaceId: string) {
  const formats: Record<string, DayTitleFormat> = {};
  const patterns: Record<string, string> = {};
  for (const row of await journalOptionRows(workspaceId)) {
    // Only these two fields: another option a different version stored
    // does not drop the journal's day title.
    let raw: z.JSONType;
    try {
      raw = JSON.parse(row.options || "{}");
    } catch {
      continue;
    }
    const options = journalOptionsSchema.pick({ dayTitleFormat: true, dayTitleCustom: true }).safeParse(raw);
    if (!options.success) continue;
    if (options.data.dayTitleFormat !== "long") formats[row.page_id] = options.data.dayTitleFormat;
    if (options.data.dayTitleCustom) patterns[row.page_id] = options.data.dayTitleCustom;
  }
  return { formats, patterns };
}
// The custom pattern of a journal's day titles ("" without one), for
// recognising its untouched days.
export const journalDayTitlePattern = async (journalId: string) => (await journalSettings(journalId)).options.dayTitleCustom;

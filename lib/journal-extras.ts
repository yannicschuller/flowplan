// Everything a journal offers beyond one page per day: a template for new
// days, trackers per day (mood, sleep, sport …), place and photos, reviews
// of a week or month, the day's appointments and a PIN lock.
import * as Y from "yjs";
import { Node as PMNode } from "@tiptap/pm/model";
import { prosemirrorJSONToYDoc, yDocToProsemirrorJSON } from "y-prosemirror";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { recordTitle } from "./record-title";
import { all, audit, id, lockFor, one, refuseKeeping, run, nowText, sql } from "./db";
import { documentSchema } from "./document-schema";
import { isContinuedTask, taskStatusOf } from "./task-status";
import { ct } from "./content-locale";
import { failuresSince } from "./local-auth";
import { htmlState, stateHtml } from "./document-server";
import { HttpError } from "./auth";
import { appUnlockInfo, dropAppUnlockTarget } from "./app-unlock";
import { isGuest, memberRole, pageRole, requirePage } from "./permissions";
import { encryptedPageIds } from "./e2ee-server";
import { calendarRange } from "./database-calendar";
import { visibleRows } from "./row-access";
import {
  occurrenceDates,
  parseRecurrence,
  recurrenceSchema,
  type Recurrence,
} from "./recurrence";
import { Temporal, validZone } from "./date-values";
import { safeFetch } from "./safe-fetch";
import type { Field, Identity, Page, Row, View } from "./types";
import { DEFAULT_SIDEBAR_MODE, SIDEBAR_MODES, sidebarMode, type SidebarMode } from "./journal-nav";
import { MAX_LIST_PROPERTIES } from "./journal-overview";
import { DAY_TITLE_FORMATS, MAX_DAY_TITLE_PATTERN, type DayTitleFormat } from "./journal-title";
import { someAsync } from "./each-async";
import { keepUntil } from "./read-memo";
import { dropLiveProjections } from "./shared-live";
import { anyProtected, lockedProtectedRoots, PROTECTED_LOCKED, PROTECTED_TOKEN, protectedRoots, spaceUnlocked, withDescendants } from "./protected-pages";
import { excerpt } from "./excerpt";
import { mapAsync } from "./each-async";

let cachedSchema: Awaited<ReturnType<typeof documentSchema>> | undefined;
const schema = () => (cachedSchema ??= documentSchema());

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

type SettingsRow = {
  page_id: string;
  template: string;
  trackers: string;
  lock_hash: string | null;
  // Who set the PIN (NULL for PINs set before it was stored).
  lock_set_by: string | null;
  ics_url: string | null;
  options: string;
};
// What the bar above each day shows.
export const journalOptionsSchema = z.object({
  place: z.boolean().default(true),
  events: z.boolean().default(true),
  // "An diesem Tag erledigt" below each day (lib/journal-completed.ts).
  completed: z.boolean().default(true),
  // "Tage mit erledigten Aufgaben behalten" (#547): a day that holds nothing
  // of its own but its "An diesem Tag erledigt" list stays (a log of done
  // work, #169). Off: such a day counts as empty (lib/journal-days.ts
  // emptyJournalDay), for the automatic tidying and "Leere Tage suchen".
  keepCompleted: z.boolean().default(false),
  // "Seite des Tages erstellen": when the day starts (auto) or with the first
  // keystroke, ticked task, tracker value or file (write; lib/journal-days.ts).
  create: z.enum(["auto", "write"]).default("auto"),
  // How the days appear in the page tree (lib/journal-nav.ts).
  sidebar: z.enum(SIDEBAR_MODES).default(DEFAULT_SIDEBAR_MODE),
  // "Übernommene Aufgaben" (#247): where the open tasks of the day before go
  // in a new day – at the top, after the template, or directly below the
  // template's heading `carriedHeading` (after the template without it).
  carried: z.enum(["top", "end", "heading"]).default("top"),
  carriedHeading: z.string().trim().max(200).default(""),
  // "Offene Aufgaben" (#469): the open tasks of the day before move to the
  // new day (move, the default) or are copied there, the originals staying
  // on their day marked as carried over (copy; lib/journal.ts).
  carry: z.enum(["move", "copy"]).default("move"),
  // "Titel des Tages" (#560, #571): the automatic title of new days, a
  // preset or the custom pattern `dayTitleCustom` (lib/journal-title.ts).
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
  // "Übersicht" (#2015, lib/journal-overview.ts): the parts of the journal's
  // own page …
  showStreak: z.boolean().default(true),
  showCounts: z.boolean().default(true),
  showHeatmap: z.boolean().default(true),
  showMemories: z.boolean().default(true),
  showTrends: z.boolean().default(true),
  // … what each day shows in the list, with trackers and page properties
  // (ids) on top …
  listExcerpt: z.boolean().default(true),
  listPlace: z.boolean().default(true),
  listMood: z.boolean().default(true),
  listPhoto: z.boolean().default(true),
  listTrackers: z.array(z.string().regex(/^[a-z0-9-]{1,40}$/)).max(12).default([]),
  listProperties: z.array(z.string().min(1).max(80)).max(MAX_LIST_PROPERTIES).default([]),
  // … and the heatmap above each day, folded.
  dayOverview: z.boolean().default(false),
});
// The id of the journal's iCal calendar in `eventsOff`.
export const EVENTS_ICS = "ics";
export type JournalOptions = z.infer<typeof journalOptionsSchema>;
async function settingsRow(journalId: string) {
  return await one<SettingsRow>(
    "SELECT * FROM journal_settings WHERE page_id=?",
    journalId,
  );
}
export async function journalSettings(journalId: string) {
  const row = await settingsRow(journalId);
  let trackers = defaultTrackers();
  try {
    if (row) trackers = z.array(trackerSchema).parse(JSON.parse(row.trackers)).map(localizedTracker);
  } catch {}
  let options: JournalOptions = journalOptionsSchema.parse({});
  try {
    options = journalOptionsSchema.parse(JSON.parse(row?.options || "{}"));
  } catch {}
  return {
    template: row?.template || "",
    trackers,
    locked: !!row?.lock_hash,
    icsUrl: row?.ics_url || "",
    options,
  };
}
export async function setJournalOptions(journal: Page, input: unknown) {
  await ensureSettings(journal.id);
  const options = journalOptionsSchema.parse({ ...(await journalSettings(journal.id)).options, ...(input as object) });
  // Only what the days can have; a deleted property leaves with the next change.
  if (options.listProperties.length)
    options.listProperties = (await (await import("./journal-day-properties")).listableProperties(journal, options.listProperties)).map((d) => d.id);
  await run("UPDATE journal_settings SET options=? WHERE page_id=?", JSON.stringify(options), journal.id);
}
async function ensureSettings(journalId: string) {
  await run(
    "INSERT INTO journal_settings(page_id,trackers) VALUES(?,?) ON CONFLICT DO NOTHING",
    journalId,
    JSON.stringify(defaultTrackers()),
  );
}
// "Tage in der Seitenleiste" of every journal of a workspace, for the page
// tree (sent with the bootstrap). Journals without settings use the default.
export async function journalSidebarModes(workspaceId: string): Promise<Record<string, SidebarMode>> {
  const modes: Record<string, SidebarMode> = {};
  for (const row of await all<{ page_id: string; options: string }>(
    "SELECT s.page_id,s.options FROM journal_settings s JOIN pages p ON p.id=s.page_id WHERE p.workspace_id=? AND p.kind='journal'",
    workspaceId,
  )) {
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
  for (const row of await all<{ page_id: string; options: string }>(
    "SELECT s.page_id,s.options FROM journal_settings s JOIN pages p ON p.id=s.page_id WHERE p.workspace_id=? AND p.kind='journal'",
    workspaceId,
  )) {
    // Only these two fields: another option a different version stored
    // does not drop the journal's day title.
    let raw: unknown = {};
    try {
      raw = JSON.parse(row.options || "{}");
    } catch {}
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
// The journal a page belongs to: the journal itself or the one of a day.
export async function journalOf(page: Page) {
  if (page.kind === "journal") return page;
  if (!page.journal_date || !page.parent_id) return null;
  return await one<Page>(
    "SELECT * FROM pages WHERE id=? AND kind='journal'",
    page.parent_id,
  ) || null;
}

// ---- Template ----

// Template HTML goes through the document schema, so it is as safe as any
// stored document. Tasks start unchecked and without a day of origin.
export function normalizeTemplate(html: string) {
  if (html.length > TEMPLATE_LIMIT)
    throw new HttpError(413, "Die Vorlage ist zu lang.");
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, htmlState(html));
  const doc = PMNode.fromJSON(schema(), yDocToProsemirrorJSON(ydoc, "default"));
  ydoc.destroy();
  const fresh = resetTasks(doc);
  if (!fresh.textContent.trim() && !hasAtoms(fresh)) return "";
  const built = prosemirrorJSONToYDoc(schema(), fresh.toJSON(), "default");
  const result = stateHtml(built);
  built.destroy();
  return result;
}
function hasAtoms(doc: PMNode) {
  let found = false;
  doc.descendants((node) => {
    if (node.isAtom && node.type.name !== "hardBreak") found = true;
    return !found;
  });
  return found;
}
function resetTasks(doc: PMNode): PMNode {
  const walk = (node: PMNode): PMNode => {
    if (node.isText || node.isLeaf) return node;
    const children: PMNode[] = [];
    node.forEach((child) => children.push(walk(child)));
    const attrs =
      node.type.name === "taskItem"
        ? { ...node.attrs, checked: false, status: null, symbol: null, journalSince: null, journalContinued: null, journalWas: null }
        : node.attrs;
    return node.type.create(attrs, children, node.marks);
  };
  return walk(doc);
}
// The template as document nodes, for a new day.
export async function templateNodes(
  journalId: string,
  target: Awaited<ReturnType<typeof documentSchema>> = schema(),
): Promise<PMNode[]> {
  return templateNodesOf((await journalSettings(journalId)).template, target);
}
// The nodes of one version of a template (stored HTML).
export function templateNodesOf(
  html: string,
  target: Awaited<ReturnType<typeof documentSchema>> = schema(),
): PMNode[] {
  if (!html) return [];
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, htmlState(html));
  const doc = PMNode.fromJSON(target, yDocToProsemirrorJSON(ydoc, "default"));
  ydoc.destroy();
  const nodes: PMNode[] = [];
  doc.forEach((node) => nodes.push(node));
  return nodes;
}
// Texts of the template's tasks: they come back every day by themselves and
// are not carried over as well.
export async function templateTaskTexts(journalId: string, nodes?: Awaited<ReturnType<typeof templateNodes>>) {
  if (nodes === undefined) nodes = await templateNodes(journalId);
  const texts = new Set<string>();
  for (const node of nodes)
    node.descendants((child) => {
      if (child.type.name === "taskItem") texts.add(child.textContent.trim());
      return true;
    });
  return texts;
}
// Text as a person reads it (#547): spaces of any kind (no-break, the
// editor's, several in a row) count as one, invisible ones as none, and
// none at the ends of a line.
export const readableText = (text: string) =>
  text.normalize("NFKC").replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, "").replace(/\s+/g, " ").trim();
// What a day holds of its own, as a list of lines: the text of every line
// and block (marks, attributes like block ids, headings or lists around it
// do not matter), atoms such as images or dividers, and tasks with their
// state. Left out: empty lines and line breaks, tasks carried over from an
// earlier day and still open – or copied on from there (#469) –, empty
// open tasks, and open tasks whose text is in `daily` (the template's own,
// which come back every day). Empty: nothing of its own.
export function contentLines(doc: PMNode, date: string, daily: Set<string> = new Set()) {
  const lines: string[] = [];
  const atomsIn = (node: PMNode) => {
    const atoms: string[] = [];
    node.descendants((child) => {
      if (child.isAtom && !child.isText && child.type.name !== "hardBreak") atoms.push(child.type.name);
      return true;
    });
    return atoms;
  };
  const visit = (node: PMNode) => {
    if (node.type.name === "taskItem") {
      const text = readableText(node.textContent);
      const carried = typeof node.attrs.journalSince === "string" && node.attrs.journalSince < date;
      const open = !node.attrs.checked;
      if ((open || isContinuedTask(node.attrs)) && carried) return;
      const atoms = atomsIn(node);
      if (open && (daily.has(text) || (!text && !atoms.length))) return;
      lines.push(`task:${taskStatusOf(node.attrs)}:${text}:${atoms.join(",")}`);
      return;
    }
    if (node.isTextblock) {
      const text = readableText(node.textContent);
      const atoms = atomsIn(node);
      if (text || atoms.length) lines.push(`${text}:${atoms.join(",")}`);
      return;
    }
    if (node.isAtom && !node.isText) {
      if (node.type.name !== "hardBreak") lines.push(`atom:${node.type.name}`);
      return;
    }
    node.forEach(visit);
  };
  doc.forEach(visit);
  return lines;
}
// A day that still reads exactly like the template (plus carried tasks,
// open or copied on to a later day): the current one, or the version the
// day was created from. Line by line (contentLines): what the editor does
// to a day when it merely opens it – joining two lists, giving blocks ids,
// an empty line at the end – and spaces or empty lines added do not count
// as written (#547).
export async function onlyTemplate(
  journalId: string,
  doc: PMNode,
  date: string,
  nodes?: PMNode[],
) {
  if (nodes === undefined) nodes = await templateNodes(journalId);
  if (!nodes.length) return false;
  const tasks = new Set([...(await templateTaskTexts(journalId, nodes))].map(readableText));
  const template = schema().node("doc", null, nodes);
  return JSON.stringify(contentLines(doc, date, tasks)) === JSON.stringify(contentLines(template, date, tasks));
}
export async function setJournalTemplate(journal: Page, html: string) {
  await ensureSettings(journal.id);
  await run(
    "UPDATE journal_settings SET template=? WHERE page_id=?",
    html ? normalizeTemplate(html) : "",
    journal.id,
  );
}
// The template from an existing day: its content with unchecked tasks.
export async function templateFromDay(journal: Page, dayId: string) {
  const day = await one<Page>(
    "SELECT * FROM pages WHERE id=? AND parent_id=? AND journal_date IS NOT NULL",
    dayId,
    journal.id,
  );
  if (!day) throw new HttpError(404, "Tag nicht gefunden.");
  const html = String(
    (await one("SELECT html FROM documents WHERE page_id=?", day.id))?.html || "",
  );
  await setJournalTemplate(journal, html);
}

// ---- Trackers, place ----

export async function setJournalTrackers(journal: Page, trackers: Tracker[]) {
  const list = z.array(trackerSchema).max(12).parse(trackers);
  if (new Set(list.map((t) => t.id)).size !== list.length)
    throw new HttpError(400, "Tracker doppelt.");
  await ensureSettings(journal.id);
  await run(
    "UPDATE journal_settings SET trackers=? WHERE page_id=?",
    JSON.stringify(list),
    journal.id,
  );
}
export const entrySchema = z.object({
  values: z
    .record(
      z.string().regex(/^[a-z0-9-]{1,40}$/),
      z.union([z.number().min(-1e6).max(1e6), z.boolean(), z.null()]),
    )
    .optional(),
  place: z.string().trim().max(120).optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lon: z.number().min(-180).max(180).nullable().optional(),
});
export type EntryData = {
  values: Record<string, number | boolean>;
  place: string;
  lat: number | null;
  lon: number | null;
};
export async function dayEntry(dayId: string): Promise<EntryData> {
  const row = await one<{ data: string; place: string; lat: number | null; lon: number | null }>(
    "SELECT data,place,lat,lon FROM journal_entries WHERE page_id=?",
    dayId,
  );
  let values: Record<string, number | boolean> = {};
  try {
    values = row ? JSON.parse(row.data) : {};
  } catch {}
  return { values, place: row?.place || "", lat: row?.lat ?? null, lon: row?.lon ?? null };
}
export async function hasEntryData(dayId: string) {
  const entry = await dayEntry(dayId);
  return !!(Object.keys(entry.values).length || entry.place || entry.lat !== null);
}
export async function saveDayEntry(journal: Page, day: Page, input: unknown) {
  const patch = entrySchema.parse(input);
  const current = await dayEntry(day.id);
  const trackers = new Map((await journalSettings(journal.id)).trackers.map((t) => [t.id, t]));
  const values = { ...current.values };
  for (const [key, value] of Object.entries(patch.values || {})) {
    const tracker = trackers.get(key);
    if (!tracker) throw new HttpError(400, "Unbekannter Tracker.");
    if (value === null) {
      delete values[key];
      continue;
    }
    if (tracker.kind === "check" ? typeof value !== "boolean" : typeof value !== "number")
      throw new HttpError(400, `Ungültiger Wert für „${tracker.name}“.`);
    if ((tracker.kind === "mood" || tracker.kind === "scale") && ![1, 2, 3, 4, 5].includes(value as number))
      throw new HttpError(400, `„${tracker.name}“ geht von 1 bis 5.`);
    values[key] = value;
  }
  const next = {
    values,
    place: patch.place ?? current.place,
    lat: patch.lat === undefined ? current.lat : patch.lat,
    lon: patch.lon === undefined ? current.lon : patch.lon,
  };
  if ((next.lat === null) !== (next.lon === null))
    throw new HttpError(400, "Breite und Länge gehören zusammen.");
  await run(
    "INSERT INTO journal_entries(page_id,data,place,lat,lon,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(page_id) DO UPDATE SET data=excluded.data,place=excluded.place,lat=excluded.lat,lon=excluded.lon,updated_at=excluded.updated_at",
    day.id,
    JSON.stringify(next.values),
    next.place,
    next.lat,
    next.lon,
    Date.now(),
  );
  await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), day.id);
  return next;
}

// ---- Overview ----

const imagePattern = /<img[^>]*\ssrc="(\/api\/files\/[0-9a-f-]{36})"/i;
export function plainText(html: string) {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&amp;|&lt;|&gt;|&quot;|&#39;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
// The number of words of plainText(html), counted in one pass without
// building it: the journal page counts those of every day.
const ENTITIES = ["nbsp;", "amp;", "lt;", "gt;", "quot;", "#39;"];
const SPACE = 1,
  TAG = 2,
  ENTITY = 3;
// What the first 128 characters may start; 0: part of a word.
const STARTS = Uint8Array.from({ length: 128 }, (_, code) => (code === 60 ? TAG : code === 38 ? ENTITY : code === 32 || (code >= 9 && code <= 13) ? SPACE : 0));
export function words(html: string) {
  let count = 0,
    inWord = false,
    // The next ">", looked up once per tag (-1: no more, "<" is text).
    close = 0;
  for (let i = 0; i < html.length; ) {
    const code = html.charCodeAt(i);
    const start = code < 128 ? STARTS[code] : code === 160 || (code >= 0x1680 && /\s/.test(html[i])) ? SPACE : 0;
    let gap = start === SPACE ? 1 : 0;
    if (start === TAG) {
      if (close !== -1 && close <= i) close = html.indexOf(">", i + 1);
      if (close > i + 1) gap = close - i + 1;
    } else if (start === ENTITY) {
      const entity = ENTITIES.find((e) => html.startsWith(e, i + 1));
      if (entity) gap = entity.length + 1;
    }
    if (gap) inWord = false;
    else if (!inWord) {
      count++;
      inWord = true;
    }
    i += gap || 1;
  }
  return count;
}
// The first words of a day with its page links as a reader sees them
// (`label`): only a beginning of the text long enough for them is labelled.
const DAY_EXCERPT = 160;
export async function dayExcerpt(html: string, label: (html: string) => Promise<string>) {
  for (let length = 500; ; length *= 4) {
    // Cut after a paragraph: never within a tag or a link.
    const end = length < html.length ? html.indexOf("</p>", length) : -1;
    const text = plainText(await label(end < 0 ? html : html.slice(0, end + 4)));
    if (end < 0 || text.length > DAY_EXCERPT) return excerpt(text, DAY_EXCERPT);
  }
}
// The days with what the journal page shows about them: trackers, place,
// first photo, number of words. `limit`: only the latest ones.
export async function journalDayDetails(user: Identity, journalId: string, limit?: number) {
  // One reader for all days: a page linked on many of them is asked for once.
  const { memberLabels, withLinkLabels } = await import("./link-labels-server");
  const read = memberLabels(user);
  return await mapAsync(await all<{
    id: string;
    title: string;
    icon: string;
    journal_date: string;
    updated_at: string;
    html: string | null;
    data: string | null;
    place: string | null;
  }>(
    `SELECT p.id,p.title,p.icon,p.journal_date,p.updated_at,d.html,e.data,e.place
     FROM pages p LEFT JOIN documents d ON d.page_id=p.id LEFT JOIN journal_entries e ON e.page_id=p.id
     WHERE p.parent_id=? AND p.journal_date IS NOT NULL AND p.deleted_at IS NULL ORDER BY p.journal_date DESC${limit === undefined ? "" : " LIMIT ?"}`,
    journalId,
    ...(limit === undefined ? [] : [limit]),
  ), async ({ html, data, place, ...day }) => {
    let values: Record<string, number | boolean> = {};
    try {
      values = data ? JSON.parse(data) : {};
    } catch {}
    return {
      ...day,
      values,
      place: place || "",
      image: (html?.includes("<img") && html.match(imagePattern)?.[1]) || null,
      words: words(html || ""),
      excerpt: await dayExcerpt(html || "", (part) => withLinkLabels(part, read)),
    };
  });
}

// ---- Review of a week or month ----

async function loadDoc(pageId: string) {
  const row = await one<{ state: Uint8Array | null; html: string }>(
    "SELECT state,html FROM documents WHERE page_id=?",
    pageId,
  );
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, row?.state || htmlState(row?.html || ""));
  const doc = PMNode.fromJSON(schema(), yDocToProsemirrorJSON(ydoc, "default"));
  ydoc.destroy();
  return { doc, html: row?.html || "" };
}
export async function journalReview(journal: Page, from: string, to: string) {
  if (from > to) throw new HttpError(400, "Der Zeitraum ist ungültig.");
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5;
  if (span > 92) throw new HttpError(400, "Höchstens drei Monate auf einmal.");
  const settings = await journalSettings(journal.id);
  const days = await all<Page>(
    "SELECT * FROM pages WHERE parent_id=? AND journal_date BETWEEN ? AND ? AND deleted_at IS NULL ORDER BY journal_date",
    journal.id,
    from,
    to,
  );
  const done: { text: string; date: string; dayId: string }[] = [];
  const images: { src: string; date: string; dayId: string }[] = [];
  const places = new Set<string>();
  let wordCount = 0;
  let open = 0;
  const trackerValues = new Map<string, { date: string; value: number | boolean }[]>();
  for (const day of days) {
    const date = day.journal_date!;
    const { doc, html } = await loadDoc(day.id);
    wordCount += words(html);
    doc.descendants((node) => {
      if (node.type.name !== "taskItem") return true;
      const text = node.firstChild?.textContent.trim() || node.textContent.trim();
      // Done, not cancelled (#201): cancelled tasks are closed without being done.
      if (taskStatusOf(node.attrs) === "done" && text) done.push({ text, date, dayId: day.id });
      return !node.attrs.checked;
    });
    if (date === days.at(-1)?.journal_date)
      doc.descendants((node) => {
        if (node.type.name === "taskItem" && !node.attrs.checked) open++;
        return true;
      });
    for (const match of html.matchAll(new RegExp(imagePattern, "gi")))
      if (images.length < 24) images.push({ src: match[1], date, dayId: day.id });
    const entry = await dayEntry(day.id);
    if (entry.place) places.add(entry.place);
    for (const [key, value] of Object.entries(entry.values))
      trackerValues.set(key, [...(trackerValues.get(key) || []), { date, value }]);
  }
  return {
    from,
    to,
    days: days.map((d) => ({ id: d.id, date: d.journal_date!, title: d.title })),
    words: wordCount,
    done,
    open,
    images,
    places: [...places],
    trackers: settings.trackers.map((tracker) => {
      const values = trackerValues.get(tracker.id) || [];
      const numbers = values.map((v) => (typeof v.value === "boolean" ? (v.value ? 1 : 0) : v.value));
      return {
        ...tracker,
        count: values.length,
        average: numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : null,
        values,
      };
    }),
  };
}

// ---- PIN lock ----

const UNLOCK_MS = 15 * 60_000;
// Wrong PINs are counted in the database (lib/local-auth.ts login_failures),
// so a restart does not hand out fresh attempts: 5 per 5 minutes and 20 per
// day for each person and journal. A million six-digit PINs at 20 a day are
// out of reach; the owner hears about it after the fifth wrong attempt.
const PIN_BURST = 5,
  PIN_BURST_MS = 5 * 60_000,
  PIN_PER_DAY = 20,
  DAY_MS = 86_400_000;
// "salt:hash:digits": the number of digits goes along, so the lock screen
// shows that many boxes and opens once the last one is typed (like a phone's
// lock screen, which shows the length too). checkPin reads only salt and
// hash; PINs set before this have no length (null).
function pinHash(pin: string, salt = randomBytes(16).toString("hex")) {
  return `${salt}:${scryptSync(pin, salt, 32).toString("hex")}:${pin.length}`;
}
export function pinDigits(stored: string | null | undefined) {
  const digits = Number((stored || "").split(":")[2]);
  return Number.isInteger(digits) && digits >= 4 && digits <= 8 ? digits : null;
}
// The length of a journal's PIN for its lock screen (null: unknown).
export async function journalPinDigits(journalId: string) {
  return pinDigits((await settingsRow(journalId))?.lock_hash);
}
// New PINs have six to eight digits; shorter ones set earlier keep working.
export const pinSchema = z.string().regex(/^\d{6,8}$/, "Die PIN hat 6 bis 8 Ziffern.");
// Who sets, changes or removes a journal's PIN: whoever created the journal
// and the workspace's owners – not every editor, who could otherwise lock
// everybody else out of a shared journal.
const workspaceOwner = async (user: Identity, workspaceId: string) =>
  (await memberRole(user, workspaceId)) === "owner" && !(await isGuest(user, workspaceId));
export async function mayManageJournalLock(user: Identity, journal: Page) {
  return journal.created_by === user.id || await workspaceOwner(user, journal.workspace_id);
}
// Owners remove a PIN they do not know (a reset); the creator hears of it.
export async function mayResetJournalLock(user: Identity, journal: Page) {
  return await workspaceOwner(user, journal.workspace_id);
}
export async function setJournalLock(user: Identity, journal: Page, pin: string | null, current?: string) {
  if (!(await mayManageJournalLock(user, journal)))
    throw new HttpError(403, "Die PIN setzen nur, wer das Journal erstellt hat, und Eigentümer des Arbeitsbereichs.");
  await ensureSettings(journal.id);
  const row = await settingsRow(journal.id);
  // Changing or removing an existing lock needs the PIN – except for an
  // owner removing it without one.
  const reset = !!row?.lock_hash && pin === null && !current && await mayResetJournalLock(user, journal);
  // The current PIN counts like one entered to open the journal: the same
  // limits, the same alert to whoever created it.
  if (row?.lock_hash && !reset) await checkPinAttempt(user, journal, row.lock_hash, current || "", "Die bisherige PIN stimmt nicht.");
  // Removing a PIN one does not know opens the journal to everyone with
  // access: the owner confirms it once more, like other sensitive steps
  // (lib/step-up.ts; POST /api/auth/journal-pin-reset sets stepUp).
  if (reset && !user.stepUp) throw new HttpError(403, JOURNAL_RESET_STEP_UP);
  if (reset) {
    await audit(user.id, "journal.lock.reset", journal.id, (journal.title || "").slice(0, 200));
    if (journal.created_by && journal.created_by !== user.id && await one("SELECT 1 FROM users WHERE id=? AND disabled=0", journal.created_by))
      await run(
        "INSERT INTO notifications(id,user_id,body,page_id,kind) VALUES(?,?,?,?,'security')",
        id(),
        journal.created_by,
        `${user.name} hat die PIN von „${journal.title || "Ohne Titel"}“ zurückgesetzt`,
        journal.id,
      );
  }
  // Whoever sets the PIN may later unlock with their passkey.
  await run(
    "UPDATE journal_settings SET lock_hash=?,lock_set_by=? WHERE page_id=?",
    pin ? pinHash(pinSchema.parse(pin)) : null,
    pin ? user.id : null,
    journal.id,
  );
  await run("DELETE FROM journal_unlocks WHERE page_id=?", journal.id);
  // Face ID in the app (lib/app-unlock.ts) was set up with the old PIN.
  await dropAppUnlockTarget({ kind: "journal", id: journal.id });
  if (pin) await unlockUntil(user, journal);
  return { revoked: pin ? (await revokePublicAccess(user, journal)) : 0 };
}
export const JOURNAL_RESET_STEP_UP = "Bitte bestätige das Zurücksetzen der PIN zur Sicherheit noch einmal.";

// The journal, its days and every page below it – trashed ones too, which
// could be restored with their links.
const JOURNAL_TREE = `WITH RECURSIVE tree(id) AS (SELECT ? UNION SELECT p.id FROM pages p JOIN tree t ON p.parent_id=t.id)`;
// A PIN keeps a journal private: setting one ends every public way in –
// share links and publications of the journal or a page below, the
// journal's pages in links and publications of pages above it, and public
// forms of its databases. Returns how many were revoked; the security log
// records it (lib/security-events.ts, "share.revoked").
// Marking a page "Geschützt" ends them the same way (#950,
// lib/protected-pages.ts; `action` "protection.revoke").
export async function revokePublicAccess(user: Identity, journal: Page, action = "journal.lock.revoke") {
  const links = await all<{ token: string }>(`${JOURNAL_TREE} SELECT token FROM share_links WHERE root_id IN (SELECT id FROM tree)`, journal.id);
  for (const link of links) await run("DELETE FROM share_links WHERE token=?", link.token);
  await dropLiveProjections(links.map((l) => l.token));
  const widerLinks = await all<{ token: string }>(`${JOURNAL_TREE} SELECT DISTINCT token FROM share_link_pages WHERE page_id IN (SELECT id FROM tree)`, journal.id);
  await run(`${JOURNAL_TREE} DELETE FROM share_link_pages WHERE page_id IN (SELECT id FROM tree)`, journal.id);
  const published = await all<{ id: string }>(
    `${JOURNAL_TREE} SELECT p.id FROM pages p WHERE p.id IN (SELECT id FROM tree) AND (p.public_token IS NOT NULL OR EXISTS(SELECT 1 FROM publications u WHERE u.page_id=p.id))`,
    journal.id,
  );
  // A publication switched off earlier does not come back either (#1413).
  await run(`${JOURNAL_TREE} DELETE FROM publication_parked WHERE page_id IN (SELECT id FROM tree)`, journal.id);
  for (const page of published) {
    await run("DELETE FROM publication_pages WHERE root_id=?", page.id);
    await run("DELETE FROM publications WHERE page_id=?", page.id);
    await run("UPDATE pages SET public_token=NULL WHERE id=?", page.id);
  }
  const widerPublications = await all<{ root_id: string }>(
    `${JOURNAL_TREE} SELECT DISTINCT root_id FROM publication_pages WHERE page_id IN (SELECT id FROM tree)`,
    journal.id,
  );
  await run(`${JOURNAL_TREE} DELETE FROM publication_pages WHERE page_id IN (SELECT id FROM tree)`, journal.id);
  const forms = (await run(`${JOURNAL_TREE} UPDATE forms SET enabled=0 WHERE enabled=1 AND internal=0 AND page_id IN (SELECT id FROM tree)`, journal.id)).changes;
  // Links to collect files (#1661) into a folder below it.
  const collecting = Number((await run(`${JOURNAL_TREE} DELETE FROM collect_links WHERE page_id IN (SELECT id FROM tree)`, journal.id)).changes);
  const revoked = collecting + links.length + widerLinks.length + published.length + widerPublications.length + Number(forms);
  if (revoked)
    await audit(
      user.id,
      action,
      journal.id,
      `${revoked}: ${links.length + widerLinks.length + collecting} links, ${published.length + widerPublications.length} publications, ${forms} forms`,
    );
  return revoked;
}
// Whether the page is a journal with a PIN, one of its days or a page
// below it – or a protected page (#950) or one below it. Such pages are not
// shared or published (lib/share-links.ts, lib/publication.ts) – whether or
// not the person has entered the PIN or unlocked the space.
export async function inPinJournal(page: Pick<Page, "id">) {
  return await someAsync(await enclosingLocks(page as Page), async (lock) => !!lock.protected_at || !!(await settingsRow(lock.id))?.lock_hash);
}
// Ids of every page in a journal with a PIN in the workspace, and of every
// protected page and the pages below it (#950).
export async function pinJournalPageIds(workspaceId: string) {
  const journals = await all<{ id: string }>(
    "SELECT p.id FROM pages p JOIN journal_settings s ON s.page_id=p.id WHERE p.workspace_id=? AND s.lock_hash IS NOT NULL",
    workspaceId,
  );
  const ids = new Set<string>();
  for (const journal of journals)
    for (const page of await all<{ id: string }>(`${JOURNAL_TREE} SELECT id FROM tree`, journal.id)) ids.add(page.id);
  const roots = (await protectedRoots(workspaceId)).map((r) => r.id);
  if (roots.length) for (const page of await withDescendants(roots)) ids.add(page);
  return ids;
}
export const PIN_JOURNAL_NOT_SHARED = "Ein Journal mit PIN oder eine geschützte Seite lässt sich nicht freigeben oder veröffentlichen.";
function checkPin(stored: string, pin: string) {
  const [salt, expected] = stored.split(":");
  if (!salt || !expected) return false;
  const actual = scryptSync(pin, salt, 32);
  return timingSafeEqual(actual, Buffer.from(expected, "hex"));
}
async function unlockUntil(user: Identity, journal: Page) {
  await run(
    "INSERT INTO journal_unlocks(user_id,page_id,until) VALUES(?,?,?) ON CONFLICT(user_id,page_id) DO UPDATE SET until=excluded.until",
    user.id,
    journal.id,
    Date.now() + UNLOCK_MS,
  );
}
export async function unlockJournal(user: Identity, journal: Page, pin: string, now = Date.now()) {
  const row = await settingsRow(journal.id);
  if (!row?.lock_hash) return;
  await checkPinAttempt(user, journal, row.lock_hash, pin, "Die PIN stimmt nicht.", now);
  await unlockUntil(user, journal);
}
// A PIN entered for a journal, under the limits. Runs inside the command's
// transaction: parallel attempts of the same person take turns (lockFor),
// and a wrong PIN is refused with refuseKeeping, so its failure row and
// the alert stay although the command rolls back (lib/db.ts).
// The counter of a person's attempts at a journal's PIN; also the lock the
// command takes for them (lib/api.ts KEEPS_REFUSALS).
export const pinAttemptKey = (user: Pick<Identity, "id">, journalId: string) => `pin:${user.id}:${journalId}`;
async function checkPinAttempt(user: Identity, journal: Page, stored: string, pin: string, wrong: string, now = Date.now()) {
  const key = pinAttemptKey(user, journal.id);
  await lockFor(key);
  await run("DELETE FROM login_failures WHERE key=? AND at<?", key, now - DAY_MS);
  if ((await failuresSince(key, DAY_MS, now)) >= PIN_PER_DAY)
    throw new HttpError(429, "Zu viele Versuche für heute. Bitte morgen erneut versuchen.");
  const burst = await failuresSince(key, PIN_BURST_MS, now);
  if (burst >= PIN_BURST) throw new HttpError(429, "Zu viele Versuche. Warte ein paar Minuten.");
  if (checkPin(stored, pin)) {
    await run("DELETE FROM login_failures WHERE key=?", key);
    return;
  }
  await refuseKeeping(
    new HttpError(403, wrong),
    ["INSERT INTO login_failures(key,at) VALUES(?,?)", key, now],
    ...(burst + 1 === PIN_BURST ? await pinAttemptsAlert(user, journal) : []),
  );
}
// The person who created the journal learns when somebody else keeps
// guessing its PIN (once per burst; their own typos stay quiet): the
// notification to write.
async function pinAttemptsAlert(user: Identity, journal: Page): Promise<[string, ...string[]][]> {
  if (!journal.created_by || journal.created_by === user.id) return [];
  if (!(await one("SELECT 1 FROM users WHERE id=? AND disabled=0", journal.created_by))) return [];
  return [
    [
      "INSERT INTO notifications(id,user_id,body,page_id,kind) VALUES(?,?,?,?,'security')",
      id(),
      journal.created_by,
      `${user.name} hat mehrmals eine falsche PIN für „${journal.title || "Ohne Titel"}“ eingegeben`,
      journal.id,
    ],
  ];
}
// Unlocking with a passkey instead of the PIN: only the person who set
// the PIN – for a PIN set before that was stored, whoever created the
// journal. Everybody else still enters the PIN. The device verifies the
// person (Face ID, Touch ID, Windows Hello, device PIN), checked in
// lib/local-auth.ts passkeyUnlock like the unlock of protected pages
// (lib/protected-pages.ts). Without a PIN there is nothing to unlock.
export const JOURNAL_NO_PIN = "Dieses Journal hat keine PIN.";
export const JOURNAL_PASSKEY_SETTER_ONLY = "Mit einem Passkey entsperrt nur, wer die PIN gesetzt hat.";
function pinSetter(journal: Page, row?: SettingsRow) {
  if (!row?.lock_hash) return null;
  return row.lock_set_by || journal.created_by || null;
}
export async function mayUnlockJournalWithPasskey(user: Identity, journal: Page) {
  return !user.apiScope && pinSetter(journal, await settingsRow(journal.id)) === user.id;
}
// What the lock screen offers the person: the passkey button only to the
// one who set the PIN, and only with a passkey in their account.
export async function journalLockPasskey(user: Identity, journal: Page) {
  return (await mayUnlockJournalWithPasskey(user, journal)) && !!(await one("SELECT 1 FROM passkeys WHERE user_id=? LIMIT 1", user.id));
}
// Face ID, Touch ID or the fingerprint in the app (lib/app-unlock.ts): the
// same rule as the passkey – only whoever set the PIN.
export async function journalAppUnlock(user: Identity, journal: Page) {
  return await appUnlockInfo(user, { kind: "journal", id: journal.id }, await mayUnlockJournalWithPasskey(user, journal));
}
// After the passkey was confirmed: the journal opens like with the right
// PIN (15 minutes, the lock button ends it). Failed or cancelled passkeys
// never count against the PIN's limits.
export async function unlockJournalWithPasskey(user: Identity, journal: Page, setterOnly = JOURNAL_PASSKEY_SETTER_ONLY) {
  const row = await settingsRow(journal.id);
  if (!row?.lock_hash) throw new HttpError(409, JOURNAL_NO_PIN);
  if (!(await mayUnlockJournalWithPasskey(user, journal))) throw new HttpError(403, setterOnly);
  await unlockUntil(user, journal);
}
// The route's step (POST /api/auth/journal-passkey) once the passkey is
// verified: the journal by its id, readable for the person. The same for
// Face ID in the app (POST /api/auth/journal-app-unlock, lib/app-unlock.ts).
export async function unlockJournalPageWithPasskey(user: Identity, pageId: string, setterOnly = JOURNAL_PASSKEY_SETTER_ONLY) {
  const journal = await requirePage(user, pageId);
  if (journal.kind !== "journal") throw new HttpError(400, "Diese Seite ist kein Journal.");
  await unlockJournalWithPasskey(user, journal, setterOnly);
}
export const JOURNAL_APP_SETTER_ONLY = "Mit Biometrie entsperrt nur, wer die PIN gesetzt hat.";
// Setting up Face ID in the app for a journal (POST
// /api/auth/app-unlock-register): only whoever set the PIN, and only with
// the PIN – checked under its limits like at the lock screen.
export async function proveJournalPin(user: Identity, pageId: string, pin: string) {
  const journal = await requirePage(user, pageId);
  if (journal.kind !== "journal") throw new HttpError(400, "Diese Seite ist kein Journal.");
  if (!(await mayUnlockJournalWithPasskey(user, journal))) throw new HttpError(403, JOURNAL_APP_SETTER_ONLY);
  await unlockJournal(user, journal, pin);
}
export async function lockJournalNow(user: Identity, journal: Page) {
  await run("DELETE FROM journal_unlocks WHERE user_id=? AND page_id=?", user.id, journal.id);
}
// The journals a page lies in – the journal itself, its days and any page
// below, nested journals included – and the protected pages above it or
// the page itself (#950), nearest first.
type EnclosingLock = { id: string; kind: string; protected_at: string | null; space_id: string };
async function enclosingLocks(page: Pick<Page, "id">) {
  return await all<EnclosingLock>(
    `WITH RECURSIVE up(id,parent_id,kind,protected_at,space_id,depth) AS (
       SELECT id,parent_id,kind,protected_at,space_id,0 FROM pages WHERE id=?
       UNION ALL SELECT p.id,p.parent_id,p.kind,p.protected_at,p.space_id,up.depth+1 FROM pages p JOIN up ON p.id=up.parent_id WHERE up.depth<64)
     SELECT id,kind,protected_at,space_id FROM up WHERE kind='journal' OR protected_at IS NOT NULL ORDER BY depth`,
    page.id,
  );
}
// What keeps the page closed for the person: a journal whose PIN they have
// not entered (the page itself, a day or any page below a journal), or a
// protected page whose space this session has not unlocked (#950) – or
// null. API tokens and connected AI clients never count as unlocked: a PIN
// entered in the browser opens the journal there, not to them.
export type PageLock = { id: string; protectedSpace: string | null };
export async function pageLock(user: Identity, page: Pick<Page, "id">): Promise<PageLock | null> {
  for (const lock of await enclosingLocks(page)) {
    if (lock.protected_at) {
      if (!(await spaceUnlocked(user, lock.space_id))) return { id: lock.id, protectedSpace: lock.space_id };
    }
    if (lock.kind !== "journal" || !(await settingsRow(lock.id))?.lock_hash) continue;
    if (user.apiScope) return { id: lock.id, protectedSpace: null };
    const unlock = await one<{ until: number }>("SELECT until FROM journal_unlocks WHERE user_id=? AND page_id=? AND until>?", user.id, lock.id, Date.now());
    // An answer kept for its unchanged refresh ends with the unlock (lib/kept-answers.ts).
    if (unlock) keepUntil(Number(unlock.until));
    else return { id: lock.id, protectedSpace: null };
  }
  return null;
}
// An open page inside a journal with a PIN (the journal, a day, a page
// below): the journal and until when the person's unlock lasts – the
// earliest of nested ones. The client shows the lock screen then, without
// a reload. null: no PIN journal above, or not unlocked.
export async function journalUnlock(user: Identity, page: Pick<Page, "id">) {
  let out: { journalId: string; until: number } | null = null;
  for (const lock of await enclosingLocks(page)) {
    if (lock.kind !== "journal" || !(await settingsRow(lock.id))?.lock_hash) continue;
    if (user.apiScope) return null;
    const unlock = await one<{ until: number }>("SELECT until FROM journal_unlocks WHERE user_id=? AND page_id=? AND until>?", user.id, lock.id, Date.now());
    if (!unlock) return null;
    if (!out || Number(unlock.until) < out.until) out = { journalId: lock.id, until: Number(unlock.until) };
  }
  return out;
}
// The journal (or protected page) that keeps the page closed for the
// person, or null.
export async function lockingJournal(user: Identity, page: Page) {
  return (await pageLock(user, page))?.id || null;
}
// Whether the page is behind a journal PIN the person has not entered, or
// a protected page of a space this session has not unlocked.
export async function journalLocked(user: Identity, page: Page) {
  return !!(await pageLock(user, page));
}
export async function requireUnlocked(user: Identity, page: Page) {
  const lock = await pageLock(user, page);
  if (lock)
    throw new HttpError(423, lock.protectedSpace ? (user.apiScope ? PROTECTED_TOKEN : PROTECTED_LOCKED) : "Dieses Journal ist gesperrt.");
}
// The locks a page lies behind, whoever asks: journals with a PIN
// ("journal:<id>") and protected pages (#950) by their space
// ("protected:<space>" – one unlock opens all of a space's).
export async function pageShields(pageId: string) {
  const out = new Set<string>();
  for (const lock of await enclosingLocks({ id: pageId })) {
    if (lock.protected_at) out.add(`protected:${lock.space_id}`);
    if (lock.kind === "journal" && (await settingsRow(lock.id))?.lock_hash) out.add(`journal:${lock.id}`);
  }
  return out;
}
// Whether a file of page `ownerId` may be shown on page `shownOnId` (a
// media library link, a reused upload, a merge – lib/file-links.ts): every
// lock the owner lies behind keeps the other page shut too. Otherwise its
// readers, API tokens and share links would get the file of a PIN journal
// or a protected page without its PIN or password.
export async function shieldsCover(ownerId: string, shownOnId: string) {
  if (ownerId === shownOnId) return true;
  const own = await pageShields(ownerId);
  if (!own.size) return true;
  const there = await pageShields(shownOnId);
  return [...own].every((shield) => there.has(shield));
}
// Whether a page lies behind a protection password or a journal PIN at all:
// its files are not shown outside such a lock (chat attachments, #951).
export async function pageShielded(pageId: string) {
  return (await pageShields(pageId)).size > 0;
}
export const SHIELDED_FILE ="Diese Datei liegt auf einer geschützten Seite oder in einem Journal mit PIN und lässt sich nur dort verwenden.";
// A notification about a page behind a PIN its recipient has not entered
// shows only this instead of its text (inbox, desktop feed, push, e-mail,
// chat apps): its text may quote a record or a task from there. Security
// notices (wrong PINs, a reset PIN) keep their text.
export const LOCKED_NOTICE = "Dieses Journal ist gesperrt.";
export async function lockedNotification() {
  // Without any PIN or protected page on the instance nothing is checked.
  // A notification never comes with a session: those about protected
  // pages (#950) always show only this notice.
  if (!(await one("SELECT 1 FROM journal_settings WHERE lock_hash IS NOT NULL LIMIT 1")) && !(await anyProtected())) return async () => false;
  const known = new Map<string, boolean>();
  return async (n: { user_id?: string; page_id: string | null; kind: string | null }, userId = n.user_id || "") => {
    if (!n.page_id || n.kind === "security" || n.kind === "incident") return false;
    const key = `${userId}:${n.page_id}`;
    if (!known.has(key)) {
      const page = await one<Page>("SELECT * FROM pages WHERE id=?", n.page_id);
      known.set(key, !!page && await journalLocked({ id: userId } as Identity, page));
    }
    return known.get(key)!;
  };
}
// Ids of all pages behind a PIN the person has not entered (for API tokens
// and AI clients: every PIN journal), or below a protected page of a space
// this session has not unlocked (#950).
// `titles`: protected pages stay in (search, whose index holds only their
// titles – lib/search-index.ts).
export async function lockedPageIds(user: Identity, workspaceId: string, options: { titles?: boolean } = {}) {
  const pinned = (await all<{ id: string }>(
    `SELECT p.id FROM pages p JOIN journal_settings s ON s.page_id=p.id
     WHERE p.workspace_id=? AND s.lock_hash IS NOT NULL
     AND (?=1 OR NOT EXISTS(SELECT 1 FROM journal_unlocks u WHERE u.page_id=p.id AND u.user_id=? AND u.until>?))`,
    workspaceId,
    user.apiScope ? 1 : 0,
    user.id,
    Date.now(),
  )).map((r) => r.id);
  const locked = options.titles ? pinned : [...pinned, ...(await lockedProtectedRoots(user, workspaceId))];
  // Pages of end-to-end encrypted spaces count as locked too: the server
  // holds no plaintext of them for search, exports, previews or the AI
  // (lib/e2ee-server.ts). Their sub-pages are in the same space.
  const encrypted = await encryptedPageIds(workspaceId);
  if (!locked.length) return encrypted;
  // The journals, their days and every page below them.
  const ids = new Set([...locked, ...encrypted]);
  let level = locked;
  for (let depth = 0; level.length && depth < 64; depth++) {
    level = (await all<{ id: string }>(
      `SELECT id FROM pages WHERE parent_id IN (${level.map(() => "?").join(",")})`,
      ...level,
    ))
      .map((r) => r.id)
      .filter((id) => !ids.has(id));
    for (const id of level) ids.add(id);
  }
  return ids;
}

// ---- Appointments of a day ----

export type DayEvent = {
  title: string;
  start: string;
  end: string;
  timed: boolean;
  source: string;
  pageId?: string;
  rowId?: string;
  // Titled by a linked record, named with the reader's rights: no title for a
  // text that others read.
  linked?: boolean;
  // Calendar events: their UID and attendees (meeting notes, lib/meeting-notes.ts).
  uid?: string;
  attendees?: { email: string; name: string }[];
  // The meeting note of this appointment, when there is one the reader can open.
  noteId?: string;
  // An appointment of a calendar (an ICS link, or a database with a calendar
  // view) – not just a dated record such as a sync log or a task (#229: the
  // meeting block's event picker lists the others only on request).
  calendar?: boolean;
};
function shift(date: string, days: number) {
  return Temporal.PlainDate.from(date).add({ days }).toString();
}
function zonedDay(ms: number, zone: string) {
  return Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone).toPlainDate().toString();
}
function covers(range: { timed: boolean; start: string; end: string; startMs: number; endMs: number }, date: string, zone: string) {
  if (!range.timed) return range.start <= date && date <= range.end;
  const first = zonedDay(range.startMs, zone);
  const last = zonedDay(Math.max(range.startMs, range.endMs - 1), zone);
  return first <= date && date <= last;
}
// Which view and date properties make a database's appointments: the
// calendar view's, else the timeline view's, else the first date property –
// or the date property chosen in the journal's settings (#830), then
// without an end.
export function eventSchedule(fields: Field[], views: View[], chosen?: string) {
  const calendar = views.some((v) => v.type === "calendar");
  const base =
    views.find((v) => v.type === "calendar") ||
    views.find((v) => v.type === "timeline") ||
    ({ id: "", type: "table", name: "" } as unknown as View);
  const usual = base.dateField
    ? fields.find((f) => f.id === base.dateField && f.type === "date")
    : fields.find((f) => f.type === "date");
  const picked = chosen ? fields.find((f) => f.id === chosen && f.type === "date") : undefined;
  const start = picked || usual;
  const own = !!start && start === usual;
  const end = own && base.endDateField ? fields.find((f) => f.id === base.endDateField) : undefined;
  const view = { ...base, dateField: start?.id, endDateField: own ? base.endDateField : undefined } as View;
  return { calendar, view, start, end, usual };
}
// The sources a journal's appointments leave out, and the chosen date
// properties (#830).
export type EventChoice = { off?: readonly string[]; dates?: Readonly<Record<string, string>> };
export async function journalEventChoice(journalId: string): Promise<EventChoice> {
  const { eventsOff, eventDates } = (await journalSettings(journalId)).options;
  return { off: eventsOff, dates: eventDates };
}
// Entries of all databases the person may read whose date falls on the day,
// without the databases a journal leaves out (`choice`, #830).
export async function databaseEvents(user: Identity, workspaceId: string, date: string, zone: string, choice: EventChoice = {}) {
  if (!validZone(zone)) zone = "UTC";
  const events: DayEvent[] = [];
  const off = new Set(choice.off || []);
  const pages = (await all<Page & { fields: string; views: string }>(
    "SELECT p.*,d.fields,d.views FROM pages p JOIN databases d ON d.page_id=p.id WHERE p.workspace_id=? AND p.deleted_at IS NULL",
    workspaceId,
  )).filter((page) => !off.has(page.id));
  for (const page of pages) {
    if (!(await pageRole(user, page)) || await journalLocked(user, page)) continue;
    const fields = JSON.parse(page.fields) as Field[];
    const views = JSON.parse(page.views) as View[];
    const { calendar, view, start, end } = eventSchedule(fields, views, choice.dates?.[page.id]);
    if (!start) continue;
    const path = (id: string) => id.replace(/"/g, "");
    // A generous prefilter in SQL; the exact check follows below.
    const candidates = (await all<Row & { cells: string; recurrence: string | null }>(
      `SELECT * FROM rows WHERE page_id=? AND (
        (recurrence IS NOT NULL AND recurrence!='') OR
        substr(${sql.jsonKey("cells")},1,10) BETWEEN ? AND ? OR
        (? != '' AND substr(${sql.jsonKey("cells")},1,10) <= ? AND substr(${sql.jsonKey("cells")},1,10) >= ?)
      ) LIMIT 2000`,
      page.id,
      path(start.id),
      shift(date, -1),
      shift(date, 1),
      end?.id || "",
      path(start.id),
      shift(date, 1),
      path(end?.id || start.id),
      shift(date, -1),
    )).map((r) => ({ ...r, cells: JSON.parse(r.cells as unknown as string) }) as Row & { recurrence: string | null });
    for (const row of await visibleRows(user, page, candidates)) {
      const range = calendarRange(row, fields, view, zone);
      if (!range) continue;
      let hit = covers(range, date, zone);
      const rule = parseRecurrence(row.recurrence);
      if (!hit && rule && !range.timed) {
        const length = Temporal.PlainDate.from(range.start).until(range.end, { largestUnit: "days" }).days;
        hit = occurrenceDates(range.start, rule, shift(date, -length), date, 50).some(
          (d) => d <= date && shift(d, length) >= date,
        );
      } else if (!hit && rule && range.timed) {
        const first = zonedDay(range.startMs, zone);
        hit = first < date && occurrenceDates(first, rule, date, date, 2).includes(date);
      }
      if (!hit) continue;
      events.push({
        title: (await recordTitle(fields, row.cells, undefined, { reader: user })) || "Ohne Titel",
        start: range.start,
        end: range.end,
        timed: range.timed,
        source: page.title || "Datenbank",
        pageId: page.id,
        rowId: row.id,
        ...(fields[0]?.type === "relation" ? { linked: true } : {}),
        calendar,
      });
      if (events.length >= 100) return events;
    }
  }
  return events;
}

// "Termine aus" (#830): the databases with a date property in the journal's
// workspace that the person may read – the same ones databaseEvents goes
// through –, each with its date properties and the one that counts.
export type EventSource = {
  id: string;
  title: string;
  icon: string;
  space: string;
  dateFields: { id: string; name: string }[];
  // The date property the appointments come from without a choice.
  dateField: string;
};
export async function journalEventSources(user: Identity, journal: Page) {
  const sources: EventSource[] = [];
  const pages = await all<Page & { fields: string; views: string; space_name: string | null }>(
    `SELECT p.*,d.fields,d.views,s.name space_name FROM pages p JOIN databases d ON d.page_id=p.id
     LEFT JOIN spaces s ON s.id=p.space_id WHERE p.workspace_id=? AND p.deleted_at IS NULL`,
    journal.workspace_id,
  );
  for (const page of pages) {
    let fields: Field[];
    let views: View[];
    try {
      fields = JSON.parse(page.fields) as Field[];
      views = JSON.parse(page.views) as View[];
    } catch {
      continue;
    }
    const dates = fields.filter((f) => f.type === "date");
    if (!dates.length) continue;
    if (!(await pageRole(user, page)) || await journalLocked(user, page)) continue;
    const { usual } = eventSchedule(fields, views);
    sources.push({
      id: page.id,
      title: page.title,
      icon: page.icon || "",
      space: page.space_name || "",
      dateFields: dates.map((f) => ({ id: f.id, name: f.name })),
      dateField: usual?.id || "",
    });
    if (sources.length >= 500) break;
  }
  return sources.sort((a, b) => a.space.localeCompare(b.space) || a.title.localeCompare(b.title));
}

// External calendar (ICS link) of a journal.
const icsCache = new Map<string, { at: number; events: IcsEvent[] }>();
type IcsEvent = {
  title: string;
  start: string;
  end: string;
  timed: boolean;
  startMs: number;
  endMs: number;
  rule: Recurrence | null;
  exclude: string[];
  uid: string;
  attendees: { email: string; name: string }[];
};
export const icsUrlSchema = z
  .string()
  .trim()
  .max(1000)
  .refine((v) => v === "" || /^(https|webcal):\/\//i.test(v), "Nur https- oder webcal-Adressen.");
export async function setJournalCalendar(journal: Page, url: string) {
  await ensureSettings(journal.id);
  await run(
    "UPDATE journal_settings SET ics_url=? WHERE page_id=?",
    icsUrlSchema.parse(url).replace(/^webcal:/i, "https:") || null,
    journal.id,
  );
}
function unfold(text: string) {
  return text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
}
function icsText(value: string) {
  return value.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
}
function icsDate(value: string, params: string, fallbackZone: string) {
  const date = value.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (date || /VALUE=DATE(?!-)/i.test(params)) {
    const d = value.slice(0, 8);
    const plain = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    return { value: plain, timed: false, ms: 0 };
  }
  const m = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return null;
  const local = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
  let instant: Temporal.Instant;
  if (m[7]) instant = Temporal.Instant.from(`${local}Z`);
  else {
    const zone = params.match(/TZID=([^;:]+)/i)?.[1]?.replace(/^"|"$/g, "");
    const use = zone && validZone(zone) ? zone : fallbackZone;
    instant = Temporal.PlainDateTime.from(local).toZonedDateTime(use).toInstant();
  }
  return { value: instant.toString(), timed: true, ms: instant.epochMilliseconds };
}
export function parseIcs(text: string, zone = "UTC"): IcsEvent[] {
  const events: IcsEvent[] = [];
  let current: Record<string, { params: string; value: string }[]> | null = null;
  for (const line of unfold(text)) {
    if (line === "BEGIN:VEVENT") current = {};
    else if (line === "END:VEVENT" && current) {
      const get = (k: string) => current![k]?.[0];
      const startRaw = get("DTSTART");
      const start = startRaw && icsDate(startRaw.value, startRaw.params, zone);
      if (start) {
        const endRaw = get("DTEND");
        const endParsed = endRaw && icsDate(endRaw.value, endRaw.params, zone);
        let end = endParsed || start;
        // All-day events end on the following day in ICS (exclusive).
        if (!start.timed && endParsed && !endParsed.timed && endParsed.value > start.value)
          end = { ...endParsed, value: shift(endParsed.value, -1) };
        let rule: Recurrence | null = null;
        const rrule = get("RRULE")?.value;
        if (rrule) {
          const parts = Object.fromEntries(rrule.split(";").map((p) => p.split("=")));
          const freq = String(parts.FREQ || "").toLowerCase();
          const until = parts.UNTIL ? `${parts.UNTIL.slice(0, 4)}-${parts.UNTIL.slice(4, 6)}-${parts.UNTIL.slice(6, 8)}` : undefined;
          const parsed = recurrenceSchema.safeParse({
            freq,
            interval: Number(parts.INTERVAL || 1),
            ...(until ? { until } : parts.COUNT ? { count: Math.max(2, Number(parts.COUNT)) } : {}),
          });
          rule = parsed.success ? parsed.data : null;
        }
        const exclude = (current.EXDATE || []).flatMap((e) =>
          e.value.split(",").map((v) => `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`),
        );
        const attendees = (current.ATTENDEE || [])
          .map((a) => ({
            email: a.value.replace(/^mailto:/i, "").trim().toLowerCase(),
            name: icsText(/(?:^|;)CN=("([^"]*)"|[^;]*)/i.exec(a.params)?.[2] ?? /(?:^|;)CN=([^;]*)/i.exec(a.params)?.[1] ?? ""),
          }))
          .filter((a) => /^[^@\s]+@[^@\s]+$/.test(a.email))
          .slice(0, 100);
        events.push({
          title: icsText(get("SUMMARY")?.value || "") || "Termin",
          start: start.value,
          end: end.value,
          timed: start.timed,
          startMs: start.ms,
          endMs: end.ms,
          rule,
          exclude,
          uid: (get("UID")?.value || "").trim().slice(0, 300),
          attendees,
        });
      }
      current = null;
    } else if (current) {
      const colon = line.indexOf(":");
      if (colon < 0) continue;
      const [name, ...params] = line.slice(0, colon).split(";");
      const key = name.toUpperCase();
      (current[key] ||= []).push({ params: params.join(";"), value: line.slice(colon + 1) });
    }
    if (events.length >= 5000) break;
  }
  return events;
}
export function icsEventsOn(events: IcsEvent[], date: string, zone: string): DayEvent[] {
  const out: DayEvent[] = [];
  for (const event of events) {
    const range = { ...event };
    let hit = covers(range, date, zone);
    if (!hit && event.rule) {
      const first = event.timed ? zonedDay(event.startMs, zone) : event.start;
      const length = event.timed
        ? 0
        : Temporal.PlainDate.from(event.start).until(event.end, { largestUnit: "days" }).days;
      hit =
        first < date &&
        occurrenceDates(first, event.rule, shift(date, -length), date, 50).some(
          (d) => d <= date && shift(d, length) >= date && !event.exclude.includes(d),
        );
    }
    if (hit)
      out.push({
        title: event.title,
        start: event.start,
        end: event.end,
        timed: event.timed,
        source: "Kalender",
        calendar: true,
        ...(event.uid ? { uid: event.uid } : {}),
        ...(event.attendees.length ? { attendees: event.attendees } : {}),
      });
  }
  return out.slice(0, 100);
}
export async function calendarEvents(journalId: string, date: string, zone: string) {
  const { icsUrl: url, options } = await journalSettings(journalId);
  if (!url || options.eventsOff.includes(EVENTS_ICS)) return [];
  let cached = icsCache.get(url);
  if (!cached || cached.at < Date.now() - 30 * 60_000) {
    const fetched = await safeFetch(url, {
      maxBytes: 3_000_000,
      timeout: 8000,
      accept: "text/calendar, text/plain;q=0.8",
    });
    const body = fetched.data.toString("utf8");
    if (!body.includes("BEGIN:VCALENDAR"))
      throw new HttpError(502, "Die Adresse liefert keinen Kalender.", { service: "calendar-feed", host: url });
    cached = { at: Date.now(), events: parseIcs(body, validZone(zone) ? zone : "UTC") };
    icsCache.set(url, cached);
    if (icsCache.size > 200) icsCache.delete(icsCache.keys().next().value!);
  }
  return icsEventsOn(cached.events, date, validZone(zone) ? zone : "UTC");
}

// "Verbindung testen" of "Kalender verbinden" (components/calendar-wizard.tsx,
// POST /api/calendar-sync/ics-test): loads an iCal link once, as the
// journal's day bar would, and says how many events it holds – nothing is
// stored but the cache the day bar reads. Each test asks a server of the
// person's choice: not for the demo, at most 30 an hour.
export async function testIcsCalendar(user: Identity, input: unknown, fetcher: typeof safeFetch = safeFetch) {
  if (user.demo || user.apiScope) throw new HttpError(403, "Kalender lassen sich nur im Browser verbinden.");
  const raw = z.object({ url: icsUrlSchema }).parse(input).url;
  if (!raw) throw new HttpError(400, "Gib die Adresse des Kalenders ein.");
  const { allow } = await import("./action-limits");
  if (!allow(`ics-test:${user.id}`, 30, 60 * 60_000)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
  const url = raw.replace(/^webcal:/i, "https:");
  const fetched = await fetcher(url, { maxBytes: 3_000_000, timeout: 8000, accept: "text/calendar, text/plain;q=0.8" });
  const body = fetched.data.toString("utf8");
  if (!body.includes("BEGIN:VCALENDAR")) throw new HttpError(400, "Die Adresse liefert keinen Kalender.");
  const events = parseIcs(body, "UTC");
  icsCache.set(url, { at: Date.now(), events });
  if (icsCache.size > 200) icsCache.delete(icsCache.keys().next().value!);
  return { url, events: events.length };
}

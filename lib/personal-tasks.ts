// Personal tasks (#208): "Aufgabe hinzufügen …" at the top of My tasks
// writes a normal task into the person's own page "Aufgaben" – a document
// in their private space of the workspace, made on first use. Because it is
// a normal document task, everything tasks can do keeps working: states and
// Ctrl/Cmd+L (#201), reminders, the widgets, Siri and Spotlight. The page is
// a normal page (in the sidebar, renamed or moved at will); My tasks
// remembers it by id (personal_task_pages) and makes a new one on the next
// task when it was deleted or the person can no longer edit it.
//
// Where the page goes: the person's first private space of the workspace
// (not an encrypted one: the server writes the task); without one, a new
// private space "Privat" – exactly what "Neuer Bereich → Privat" makes.
// Guests and readers have no such space and cannot add tasks here.
//
// The shorthand of quick capture (lib/capture-parse.ts) applies to the
// text: "Steuer morgen" gets tomorrow as its due date. "@name" gives the
// task to that member only when they may open the page – a private page is
// theirs to read only after it was shared or moved; otherwise the name
// stays in the text and the answer says why.
//
// #457: the person may send these tasks to a task database instead
// (lib/my-task-target.ts); then the task is a record – see addToDatabase.
// #803: or into today's day of a journal – see addToJournal.
//
// #810: a repeat in the text ("jeden Montag", "every 2 weeks", "monatlich
// am letzten Tag", lib/task-repeat-parse.ts) makes it a recurring task: the
// phrase leaves the text, the task gets the rule and – without a date of
// its own – the rule's first day as its due date. Into a task database the
// record gets the repeat rule of records (row.repeat) instead.
import { z } from "zod";
import { all, lockFor, one, run } from "./db";
import { pageRole, requireMember } from "./permissions";
import { ct } from "./content-locale";
import { rewriteDocument, rewriteSchema } from "./document-rewrite";
import { isEncryptedPage } from "./e2ee-server";
import { journalLocked } from "./journal-extras";
import { instantOf, localToInstant, validZone } from "./date-values";
import { quickReminder } from "./task-reminder-parse";
import { allDayRange, findMember, parseCapture, type CaptureMember } from "./capture-parse";
import { repeatInText } from "./task-repeat-parse";
import { firstTaskDue, formatTaskRepeat } from "./task-repeat";
import { syncDocTasks } from "./doc-tasks";
import { TASK_TEXT_MAX } from "./task-text-max";
import { recordPageEdit } from "./page-activity";
import { appendTask, taskItemJson } from "./task-append";
import { SPACE_ORDER } from "./space-order";
import { myTaskTarget, type TaskTargetProblem } from "./my-task-target";
import { rowRole } from "./row-access";
import { ensureRowDocument, selectedRowTemplate } from "./row-documents";
import { databaseSettings } from "./database-settings";
import { taskFields } from "./task-database-fields";
import type { Field, Identity, Page, Row } from "./types";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const api = import("./api");

// The page, when it still exists and the person may write into it.
export async function personalTaskPage(user: Identity, workspaceId: string): Promise<Page | null> {
  const row = await one<{ page_id: string }>("SELECT page_id FROM personal_task_pages WHERE user_id=? AND workspace_id=?", user.id, workspaceId);
  if (!row) return null;
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", row.page_id);
  if (!page || page.workspace_id !== workspaceId || page.kind !== "document" || page.locked) return null;
  const role = await pageRole(user, page);
  if (role !== "editor" && role !== "owner") return null;
  if ((await isEncryptedPage(page)) || (await journalLocked(user, page))) return null;
  return page;
}

// The person's private space for it (also the device calendars,
// lib/device-calendars.ts): the first one they own that the
// server can write into and that is not shown as a library (a page there
// would open as a book, not as the document), else a new one.
export async function privateSpace(user: Identity, workspaceId: string) {
  const own = await one<{ id: string }>(
    `SELECT id FROM spaces WHERE workspace_id=? AND owner_id=? AND visibility='private' AND deleted_at IS NULL AND COALESCE(encrypted,0)=0 AND COALESCE(library,0)=0 AND parent_id IS NULL
     ORDER BY ${SPACE_ORDER} LIMIT 1`,
    workspaceId,
    user.id,
  );
  if (own) return { id: own.id, created: false };
  const made = (await (await api).command(user, { action: "space.create", workspaceId, name: ct("Privat", "Private"), private: true }, true)) as { id: string };
  return { id: made.id, created: true };
}

// The page, made when there is none. Inside a command's transaction.
export async function ensurePersonalTaskPage(user: Identity, workspaceId: string) {
  // Two quick adds at once make one page (PostgreSQL; SQLite writes one at a time).
  await lockFor(`personal-tasks:${user.id}:${workspaceId}`);
  const existing = await personalTaskPage(user, workspaceId);
  if (existing) return { page: existing, created: false, spaceCreated: false };
  await requireMember(user, workspaceId, "editor");
  const space = await privateSpace(user, workspaceId);
  const made = (await (await api).command(user, { action: "page.create", workspaceId, spaceId: space.id, title: ct("Aufgaben", "Tasks"), kind: "document" }, true)) as { id: string };
  await run("UPDATE pages SET icon=? WHERE id=?", "✅", made.id);
  await run(
    `INSERT INTO personal_task_pages(user_id,workspace_id,page_id,created_at) VALUES(?,?,?,?)
     ON CONFLICT(user_id,workspace_id) DO UPDATE SET page_id=excluded.page_id,created_at=excluded.created_at`,
    user.id,
    workspaceId,
    made.id,
    Date.now(),
  );
  return { page: (await one<Page>("SELECT * FROM pages WHERE id=?", made.id))!, created: true, spaceCreated: space.created };
}

// Whether the person can add tasks here (the field in My tasks): a full
// member who may write (guests and readers cannot).
export async function canAddPersonalTask(user: Identity, workspaceId: string) {
  try {
    await requireMember(user, workspaceId, "editor");
    return true;
  } catch {
    return false;
  }
}

// What My tasks knows of the field: the page (its name and icon as they are
// now, #1771 – it may have been renamed), whether the person may add tasks,
// and where they go.
export async function personalTasks(user: Identity, workspaceId: string) {
  const page = await personalTaskPage(user, workspaceId);
  return {
    pageId: page?.id ?? null,
    pageTitle: page?.title ?? "",
    pageIcon: page?.icon ?? "",
    canAdd: await canAddPersonalTask(user, workspaceId),
    target: await myTaskTarget(user, workspaceId),
  };
}

async function members(workspaceId: string): Promise<CaptureMember[]> {
  return await all<CaptureMember>(
    "SELECT u.id,u.name,u.email FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND COALESCE(u.disabled,0)=0 ORDER BY u.name LIMIT 500",
    workspaceId,
  );
}

export const personalTaskInput = z.object({
  workspaceId: z.uuid(),
  text: z.string().trim().min(1).max(TASK_TEXT_MAX),
  // The person's today, for "morgen", "Freitag" … in the text.
  today: z.string().regex(DAY),
  locale: z.enum(["de", "en", "fr"]).optional(),
  // A date picked next to the field wins over one in the text.
  due: z.string().regex(DAY).nullable().optional(),
  // The person's time zone (IANA): which day is today for a journal
  // target (#803); without one, `today`.
  zone: z.string().max(100).optional(),
});

type TaskInput = z.infer<typeof personalTaskInput>;
// The repeat the text names (#810), and the text without it.
const repeatIn = repeatInText;
const asIdentity = (person: CaptureMember) => ({ id: person.id, name: person.name, groups: [], isAdmin: false }) as unknown as Identity;

// The command `task.add`: into the chosen task database (#457), else – also
// when that database can no longer take it (`fallback` says why) – into the
// own page.
export async function addPersonalTask(user: Identity, raw: unknown, afterCommit: (() => unknown)[]) {
  const parsed = personalTaskInput.parse(raw);
  await requireMember(user, parsed.workspaceId, "editor");
  // #973: "!", "!30m", "!1h", "!1d" – a reminder, the token leaves the text.
  const wanted = quickReminder(parsed.text, { today: parsed.today, locale: parsed.locale, due: parsed.due, zone: parsed.zone });
  const input = wanted ? { ...parsed, text: wanted.text } : parsed;
  const target = await myTaskTarget(user, input.workspaceId);
  const added =
    target.kind === "database" && !target.problem
      ? await addToDatabase(user, target.id, input)
      : target.kind === "journal" && !target.problem
        ? await addToJournal(user, target.id, input, afterCommit)
        : { ...(await addToPage(user, input, afterCommit)), fallback: target.kind === "page" ? null : target.problem };
  if (!wanted) return added;
  return { ...added, reminder: await remindOfNewTask(user, added, wanted.wall, input.zone) };
}

// The reminder of a task just added (#973): an ordinary reminder of its
// page or record (lib/page-reminders.ts) with the task's text as it shows in
// My tasks as its note. None when the moment has passed (the answer's
// `reminder` is null then).
// Also quick capture's tasks (#1116, lib/desktop-capture.ts), with `note`
// the task's text when it is known.
export async function remindOfNewTask(user: Identity, added: { pageId: string; rowId: string | null; target?: string; note?: string }, wall: string, zone: string | undefined) {
  const timeZone = zone && validZone(zone) ? zone : "UTC";
  let at: number;
  try {
    at = instantOf(wall, timeZone).epochMilliseconds;
  } catch {
    return null;
  }
  if (at < Date.now()) return null;
  let note = added.note || "";
  if (note) note = note.trim();
  else if (added.target === "database" && added.rowId) {
    // A record: its title.
    const { recordTitle } = await import("./record-title");
    const row = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", added.rowId);
    const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", added.pageId))?.fields || "[]") as Field[];
    note = fields[0] && row ? await recordTitle(fields, JSON.parse(row.cells), undefined, { reader: user }) : "";
  } else {
    // The task appended last.
    const task = await one<{ text: string }>("SELECT text FROM doc_tasks WHERE page_id=? AND row_id=? ORDER BY idx DESC LIMIT 1", added.pageId, added.rowId || "");
    note = task?.text || "";
  }
  const { setPageReminder, PAGE_REMINDER_NOTE_MAX } = await import("./page-reminders");
  const { reminder } = await setPageReminder(user, { pageId: added.pageId, rowId: added.rowId, at, timeZone, note: note.slice(0, PAGE_REMINDER_NOTE_MAX) });
  return reminder.at;
}

// Today's day of the journal (#803), in the person's time zone: made the way
// opening the journal makes it (journal.roll – template, the tasks handed
// over; a journal set to "beim ersten Schreiben" gets the day now, with
// `write`, as the first keystroke would), also when today's day is in the
// trash (a fresh one; the old one stays there). The task as quick capture
// writes it into a journal: the shorthand applies, its date – else today –
// is the due date, "@name" only for someone who may open the day. In a
// journal and a day somebody else made, a task without "@name" is given to
// the person adding it, so it shows in their My tasks.
async function addToJournal(user: Identity, journalId: string, input: TaskInput, afterCommit: (() => unknown)[]) {
  const { command } = await api;
  const zone = input.zone && validZone(input.zone) ? input.zone : undefined;
  const today = zone ? new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()) : input.today;
  const journal = (await one<Page>("SELECT * FROM pages WHERE id=?", journalId))!;
  type Rolled = { dayId: string; changed: boolean; trashed?: boolean };
  const roll = (recreate: boolean) => command(user, { action: "journal.roll", pageId: journal.id, date: today, write: true, recreate, ...(zone ? { zone } : {}) }, true) as Promise<Rolled>;
  let rolled = await roll(false);
  if (rolled.trashed) rolled = await roll(true);
  const day = (await one<Page>("SELECT * FROM pages WHERE id=?", rolled.dayId))!;
  const people = await members(input.workspaceId);
  const context = { today, locale: input.locale, zone: input.zone, task: true, members: people };
  const { text: written, rule } = repeatIn(input.text);
  let parsed = parseCapture(written, context);
  let unassigned: string | null = null;
  let assignee: CaptureMember | null = null;
  if (parsed.assignee && parsed.assignee !== user.id) {
    const person = people.find((m) => m.id === parsed.assignee)!;
    if (await pageRole(asIdentity(person), day)) assignee = person;
    else {
      const chip = parsed.chips.find((c) => c.kind === "person" && c.field);
      parsed = parseCapture(written, { ...context, literal: chip ? [chip.id] : [] });
      unassigned = person.name || person.email;
    }
  } else if (journal.created_by !== user.id && day.created_by !== user.id) {
    assignee = people.find((m) => m.id === user.id) || null;
  }
  const text = (parsed.title || written).slice(0, TASK_TEXT_MAX);
  const due = input.due !== undefined ? input.due : parsed.due ? parsed.due.slice(0, 10) : rule ? firstTaskDue(rule, today) : today;
  const repeat = rule ? formatTaskRepeat(rule) : null;
  const item = taskItemJson(text ? [{ type: "text", text }] : [], { due, repeat, assignee: assignee ? { id: assignee.id, name: assignee.name || assignee.email } : null });
  const changed = (await rewriteDocument(day.id, null, user.id, (doc) => appendTask(doc, rewriteSchema(), item)))!;
  await syncDocTasks(user, day, null, changed.ydoc);
  await recordPageEdit(user, day.id);
  afterCommit.push(changed.publish);
  return {
    pageId: day.id,
    title: journal.title,
    created: rolled.changed,
    spaceCreated: false,
    target: "journal" as const,
    rowId: null,
    journalId: journal.id,
    date: today,
    task: { text, due, assignee: assignee?.id ?? null, ...(repeat ? { repeat } : {}) },
    unassigned,
    unassignedReason: unassigned ? ("access" as const) : null,
    fallback: null as TaskTargetProblem | null,
  };
}

// Dates with a time from the shorthand ("morgen 15:00") as instants in the
// person's zone; without a zone (or an impossible time) only the day.
function cellsAtInstants(cells: Record<string, unknown>, zone: string | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(cells)) {
    if (typeof value === "string" && /T\d{2}:\d{2}$/.test(value)) {
      try {
        out[key] = zone ? localToInstant(value, zone, "earlier") : value.slice(0, 10);
      } catch {
        out[key] = value.slice(0, 10);
      }
    } else out[key] = value;
  }
  return out;
}

// A record of the task database, mapped like "Aufgaben in Datenbank
// verschieben" (#420) and quick capture: the text without the shorthand is
// the title, its date goes into the due date property, "@name" into the
// person property (only someone who may open the database, else the name
// stays in the text), #tag and !priority into their properties; without
// "@name" the person property gets the person adding it, so the task shows
// in their My tasks. A select status gets the database's "open" value
// unless a default value or the default record template sets it. The
// record is made through row.create: field rights, default values, the
// default record template and the database's automations apply.
async function addToDatabase(user: Identity, databaseId: string, input: TaskInput) {
  const { command } = await api;
  const { captureProperties } = await import("./desktop-capture");
  const db = (await one<Page>("SELECT * FROM pages WHERE id=?", databaseId))!;
  const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", db.id))!.fields) as Field[];
  const properties = await captureProperties(user, db);
  const people = await members(input.workspaceId);
  const context = { today: input.today, locale: input.locale, zone: input.zone, properties, members: people };
  const { text: written, rule } = repeatIn(input.text);
  let parsed = parseCapture(written, context);
  let unassigned: string | null = null;
  let unassignedReason: "access" | "property" | null = null;
  const personToken = parsed.chips.find((c) => c.kind === "person");
  // The person property "@name" goes into (the capture shorthand's choice), else the first.
  const personField = properties.find((p) => p.id === personToken?.field?.id) || properties.find((p) => p.type === "person");
  if (personToken?.field && personToken.cell !== user.id) {
    const person = people.find((m) => m.id === personToken.cell)!;
    if (!(await pageRole(asIdentity(person), db))) {
      // The name stays as typed: the record would be invisible to them.
      parsed = parseCapture(written, { ...context, literal: [personToken.id] });
      unassigned = person.name || person.email;
      unassignedReason = "access";
    }
  } else if (personToken && !personToken.field) {
    // "@name" of a member, but no person property they could go into.
    const member = findMember(people, personToken.value as string);
    if (member) {
      unassigned = member.name || member.email;
      unassignedReason = "property";
    }
  }
  const zone = input.zone && validZone(input.zone) ? input.zone : null;
  const cells: Record<string, unknown> = cellsAtInstants(parsed.cells, zone);
  if (personField && cells[personField.id] === undefined) cells[personField.id] = user.id;
  const due = properties.find((p) => p.type === "date" && p.due);
  if (due && input.due !== undefined) {
    if (input.due) cells[due.id] = input.due;
    else delete cells[due.id];
  }
  // A recurring task without a date starts on the rule's first day.
  if (due && rule && cells[due.id] === undefined) cells[due.id] = firstTaskDue(rule, input.today);
  // A day without a time in one end of a range: the other end the same day,
  // an all-day item in the calendar and its sync (#1038).
  Object.assign(cells, allDayRange(properties, cells));
  const found = taskFields(fields, await databaseSettings(db.id), db.id);
  const status = found.status;
  if (status?.type === "select" && found.openValue && cells[status.id] === undefined && status.defaultValue === undefined && properties.some((p) => p.id === status.id)) {
    const template = await selectedRowTemplate(db.id, undefined);
    const preset = template ? (JSON.parse(template.cells) as Record<string, unknown>)[status.id] : undefined;
    if (preset === undefined || preset === null || preset === "") cells[status.id] = found.openValue;
  }
  const text = (parsed.title || written).slice(0, TASK_TEXT_MAX);
  if (fields[0]) cells[fields[0].id] = text;
  const row = (await command(user, { action: "row.create", pageId: db.id, cells }, true)) as { id: string };
  // The repeat as the record's rule (records count from their date).
  if (due && rule) {
    const version = Number((await one<{ version: number }>("SELECT version FROM rows WHERE id=?", row.id))?.version || 1);
    await command(
      user,
      { action: "row.repeat", pageId: db.id, rowId: row.id, version, repeat: { freq: rule.freq, interval: rule.interval, weekdays: rule.weekdays, day: rule.day, field: due.id, ...(zone ? { timeZone: zone } : {}) } },
      true,
    );
  }
  const assignee = personField && typeof cells[personField.id] === "string" ? (cells[personField.id] as string) : null;
  const dueValue = due && typeof cells[due.id] === "string" ? String(cells[due.id]).slice(0, 10) : null;
  return {
    pageId: db.id,
    title: db.title,
    created: false,
    spaceCreated: false,
    target: "database" as const,
    rowId: row.id,
    task: { text, due: dueValue, assignee },
    unassigned,
    unassignedReason,
    fallback: null as TaskTargetProblem | null,
  };
}

// ---- The shorthand for a target ----
//
// How a capture's text (without its repeat and reminder) is read for the
// page it goes to – by saving (addToPage, captureIntoDatabase) and by the
// mobile capture sheet's chips (flowplan#1034, lib/mobile-capture.ts
// captureParse), so the chips say what is saved. "@name" only counts for
// someone who may open the page; otherwise it stays in the text.
// `zone`: "in 2 Stunden" (#1266) counts from now there.
type ShorthandContext = { today: string; locale?: "de" | "en" | "fr"; zone?: string };

// A document: the task's due date and its assignee; with `headings` (the
// capture sheet, #1122) "#word" names a heading of the page the task goes
// under – not for "Aufgabe hinzufügen" in My tasks.
async function pageShorthand(user: Identity, page: Page, written: string, input: ShorthandContext, headings = false, row?: Row) {
  const people = await members(page.workspace_id);
  const { pageHeadingTitles } = await import("./desktop-capture");
  const context = { today: input.today, locale: input.locale, zone: input.zone, task: true, members: people, ...(headings ? { headings: await pageHeadingTitles(page.id, row) } : {}) };
  let parsed = parseCapture(written, context);
  // The member "@name" could not be given the task to (the client says why).
  let unassigned: string | null = null;
  let assignee: CaptureMember | null = null;
  if (parsed.assignee && parsed.assignee !== user.id) {
    const person = people.find((m) => m.id === parsed.assignee)!;
    if (row ? await rowRole(asIdentity(person), page, row) : await pageRole(asIdentity(person), page)) assignee = person;
    else {
      // The name stays as typed: the task would be invisible to them.
      const chip = parsed.chips.find((c) => c.kind === "person" && c.field);
      parsed = parseCapture(written, { ...context, literal: chip ? [chip.id] : [] });
      unassigned = person.name || person.email;
    }
  }
  return { parsed, assignee, unassigned };
}

// A database: its properties the person may write – the due date, #tags,
// @person, !priority – and ">Title" for records of a relation the person
// may read (lib/capture-fields.ts relationProperties, as the desktop app's
// capture, #821).
async function databaseShorthand(user: Identity, db: Page, written: string, input: ShorthandContext) {
  const { captureProperties } = await import("./desktop-capture");
  const { relationProperties } = await import("./capture-fields");
  const properties = await captureProperties(user, db);
  const relations = await relationProperties(user, db, written);
  const people = await members(db.workspace_id);
  const context = { today: input.today, locale: input.locale, zone: input.zone, properties: [...properties, ...relations], members: people };
  let parsed = parseCapture(written, context);
  const personToken = parsed.chips.find((c) => c.kind === "person" && c.field);
  if (personToken && personToken.cell !== user.id) {
    const person = people.find((m) => m.id === personToken.cell);
    if (person && !(await pageRole(asIdentity(person), db))) parsed = parseCapture(written, { ...context, literal: [personToken.id] });
  }
  return { parsed, properties };
}

// `row`: an entry of the database (#1930), written to like a page.
export async function targetShorthand(user: Identity, page: Page, written: string, input: ShorthandContext, row?: Row) {
  if (row) return (await pageShorthand(user, page, written, input, true, row)).parsed;
  return page.kind === "database" ? (await databaseShorthand(user, page, written, input)).parsed : (await pageShorthand(user, page, written, input, true)).parsed;
}

// Into the own page "Aufgaben" – or, from the mobile apps' capture sheet
// (flowplan#1042, captureWithShorthand), into the document or the entry
// (`row`, #1930) chosen there; `body` is more text, kept in the task.
async function addToPage(user: Identity, input: TaskInput, afterCommit: (() => unknown)[], into?: Page, row?: Row, body = "") {
  const { page, created, spaceCreated } = into ? { page: into, created: false, spaceCreated: false } : await ensurePersonalTaskPage(user, input.workspaceId);
  const { text: written, rule } = repeatIn(input.text);
  const { parsed, assignee, unassigned } = await pageShorthand(user, page, written, input, !!into, row);
  const text = (parsed.title || written).slice(0, TASK_TEXT_MAX);
  const due = input.due !== undefined ? input.due : parsed.due ? parsed.due.slice(0, 10) : rule ? firstTaskDue(rule, input.today) : null;
  const repeat = rule ? formatTaskRepeat(rule) : null;
  const item = taskItemJson(text ? [{ type: "text", text }] : [], { due, repeat, assignee: assignee ? { id: assignee.id, name: assignee.name || assignee.email } : null, notes: body });
  const rowId = row?.id ?? null;
  if (row) await ensureRowDocument(row);
  // "#Heading" (#1122): at the end of that heading's section.
  const changed = (await rewriteDocument(page.id, rowId, user.id, (doc) => appendTask(doc, rewriteSchema(), item, "", { under: parsed.heading?.word })))!;
  await syncDocTasks(user, page, rowId, changed.ydoc);
  await recordPageEdit(user, page.id);
  afterCommit.push(changed.publish);
  return {
    pageId: page.id,
    title: page.title,
    created,
    spaceCreated,
    target: "page" as const,
    rowId,
    task: { text, due, assignee: assignee?.id ?? null, ...(repeat ? { repeat } : {}) },
    unassigned,
    unassignedReason: unassigned ? ("access" as const) : null,
  };
}

// ---- The mobile apps' capture sheet (flowplan#1042) ----
//
// "New task" / "New note" of flowplan-app (widgets, controls, Siri and the
// app's own quick capture) with the shorthand of "Aufgabe hinzufügen …":
// "!", "!1h" a reminder (#973), "jeden Montag" a repeat (#978), "morgen
// 15 Uhr" the due date and quick capture's #tag, @name, !priority, >record (#1034) – read
// as task.add reads them, into the target chosen in the sheet (already
// checked with captureTarget by the caller). The sheet's chips come from
// the same parse (lib/task-draft-due.ts captureDraft, targetShorthand). `due` is the sheet's
// "Due today": it wins over a date in the text, as a picked date does in
// My tasks. A database gets a record (capture.record, so the text goes into
// its document), a document a task at its end; a note into a document stays
// a sub page without shorthand (the caller's).
export type ShorthandCapture = { text: string; body?: string; today: string; locale?: "de" | "en" | "fr"; zone?: string; due?: string | null; fields?: Record<string, unknown>; templateId?: string | null };

export async function captureWithShorthand(user: Identity, page: Page, input: ShorthandCapture, afterCommit: (() => unknown)[], row?: Row) {
  const wanted = quickReminder(input.text, { today: input.today, locale: input.locale, due: input.due, zone: input.zone });
  const text = wanted ? wanted.text : input.text;
  const task: TaskInput = { workspaceId: page.workspace_id, text, today: input.today, locale: input.locale, zone: input.zone, ...(input.due !== undefined ? { due: input.due } : {}) };
  const added =
    page.kind === "database" && !row
      ? await captureIntoDatabase(user, page, task, input.body || "", input.fields, input.templateId)
      : await addToPage(user, task, afterCommit, page, row, input.body);
  // With its own text as the note: under a heading it is not the last task.
  const reminder = wanted ? await remindOfNewTask(user, { ...added, ...(added.target === "page" ? { note: added.task.text } : {}) }, wanted.wall, input.zone) : undefined;
  return { pageId: added.pageId, rowId: added.rowId, task: added.task, ...(reminder !== undefined ? { reminder } : {}), ...("skipped" in added ? { skipped: added.skipped } : {}) };
}

// A record as quick capture makes it (title, the text in its document)
// with the shorthand in its properties (">Title" too, #1034): "@name" only for someone who may
// open the database (else it stays in the text, as in addToDatabase), a
// time as the instant it means in the person's zone, a repeat as the
// record's rule on its due date.
// `fields`: set with "+ Property" (#1936), on purpose: over the text's,
// lists together with them, as in lib/desktop-capture.ts.
async function captureIntoDatabase(user: Identity, db: Page, input: TaskInput, body: string, fields?: Record<string, unknown>, templateId?: string | null) {
  const { command } = await api;
  const { text: written, rule } = repeatIn(input.text);
  const { parsed, properties } = await databaseShorthand(user, db, written, input);
  const zone = input.zone && validZone(input.zone) ? input.zone : null;
  const cells = cellsAtInstants(parsed.cells, zone);
  const due = properties.find((p) => p.type === "date" && p.due);
  if (due && input.due !== undefined) {
    if (input.due) cells[due.id] = input.due;
    else delete cells[due.id];
  }
  if (due && rule && cells[due.id] === undefined) cells[due.id] = firstTaskDue(rule, input.today);
  const set = fields ? await (await import("./capture-fields")).captureFieldCells(user, db, fields, zone) : { cells: {}, skipped: [] };
  for (const [key, value] of Object.entries(set.cells)) cells[key] = Array.isArray(value) && Array.isArray(cells[key]) ? [...new Set([...(cells[key] as unknown[]), ...value])] : value;
  Object.assign(cells, allDayRange(properties, cells));
  const title = (parsed.title || written).slice(0, 300);
  const text = [parsed.text, body.trim()].filter(Boolean).join("\n\n");
  const created = (await command(user, { action: "capture.record", pageId: db.id, title, text, ...(templateId !== undefined ? { templateId } : {}) }, true)) as { rowId: string };
  const version = async () => Number((await one<{ version: number }>("SELECT version FROM rows WHERE id=?", created.rowId))?.version || 1);
  if (Object.keys(cells).length) await command(user, { action: "row.update", pageId: db.id, rowId: created.rowId, version: await version(), cells }, true);
  if (due && rule)
    await command(
      user,
      { action: "row.repeat", pageId: db.id, rowId: created.rowId, version: await version(), repeat: { freq: rule.freq, interval: rule.interval, weekdays: rule.weekdays, day: rule.day, field: due.id, ...(zone ? { timeZone: zone } : {}) } },
      true,
    );
  const dueValue = due && typeof cells[due.id] === "string" ? String(cells[due.id]).slice(0, 10) : null;
  return { pageId: db.id, rowId: created.rowId as string | null, target: "database" as const, task: { text: title, due: dueValue, assignee: null as string | null }, skipped: set.skipped };
}

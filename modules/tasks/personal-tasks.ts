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
// The shorthand of quick capture (modules/database-model/capture-parse.ts) applies to the
// text: "Steuer morgen" gets tomorrow as its due date. "@name" gives the
// task to that member only when they may open the page – a private page is
// theirs to read only after it was shared or moved; otherwise the name
// stays in the text and the answer says why.
//
// #457: the person may send these tasks to a task database instead
// (modules/tasks/my-task-target.ts); then the task is a record – see addToDatabase.
// #803: or into today's day of a journal – see addToJournal.
//
// #810: a repeat in the text ("jeden Montag", "every 2 weeks", "monatlich
// am letzten Tag", modules/tasks/task-repeat-parse.ts) makes it a recurring task: the
// phrase leaves the text, the task gets the rule and – without a date of
// its own – the rule's first day as its due date. Into a task database the
// record gets the repeat rule of records (row.repeat) instead.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { lockFor, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { docTasksTable } from "@/modules/platform/db-schema/doc-tasks";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { personalTaskPagesTable } from "@/modules/platform/db-schema/personal-task-pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { cellText } from "@/modules/shared/cell-text";
import { usersTable } from "@/modules/platform/db-schema/users";
import { pageRole, requireMember } from "@/modules/workspaces/permissions";
import { ct } from "@/modules/platform/content-locale";
import { rewriteDocument, rewriteSchema } from "@/modules/document-model/document-rewrite";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { journalLocked } from "@/modules/page-locks/page-locks";
import { instantOf, localToInstant, validZone } from "@/modules/shared/date-values";
import { quickReminder } from "./task-reminder-parse";
import { allDayRange, findMember, parseCapture, type CaptureMember } from "@/modules/database-model/capture-parse";
import { repeatInText } from "./task-repeat-parse";
import { ISO_DAY } from "@/modules/shared/due-range";
import { firstTaskDue, formatTaskRepeat } from "../document-model/task-repeat";
import { syncDocTasks } from "./doc-tasks";
import { TASK_TEXT_MAX } from "./task-text-max";
import { recordPageEdit } from "@/modules/document-model/page-activity";
import { appendTask, taskItemJson } from "./task-append";
import { SPACE_ORDER } from "@/modules/workspaces/space-order";
import { myTaskTarget } from "./my-task-target";
import { selectedRowTemplate } from "@/modules/databases/row-documents";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { taskFields } from "@/modules/database-model/task-database-fields";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { registeredCommandRunner, type CommandRunner } from "@/modules/platform/command-runner";

const createdItem = z.object({ id: z.string() });
const rolledDay = z.object({ dayId: z.string(), changed: z.boolean(), trashed: z.boolean().optional() });
const capturedRecord = z.object({ rowId: z.string() });
const textCell = z.string();

// The page, when it still exists and the person may write into it.
export async function personalTaskPage(user: Identity, workspaceId: string): Promise<Page | null> {
  const t = personalTaskPagesTable;
  const [row] = await orm.select({ page_id: t.page_id }).from(t).where(and(eq(t.user_id, user.id), eq(t.workspace_id, workspaceId))).limit(1);
  if (!row) return null;
  // Raw: read as a Page.
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", row.page_id);
  if (!page || page.workspace_id !== workspaceId || page.kind !== "document" || page.locked) return null;
  const role = await pageRole(user, page);
  if (role !== "editor" && role !== "owner") return null;
  if ((await isEncryptedPage(page)) || (await journalLocked(user, page))) return null;
  return page;
}

// The person's private space for it (also the device calendars,
// modules/calendar/device-calendars.ts): the first one they own that the
// server can write into and that is not shown as a library (a page there
// would open as a book, not as the document), else a new one.
export async function privateSpace(user: Identity, workspaceId: string) {
  // Raw: SPACE_ORDER is a SQL fragment shared by every list of spaces.
  const own = await one<{ id: string }>(
    `SELECT id FROM spaces WHERE workspace_id=? AND owner_id=? AND visibility='private' AND deleted_at IS NULL AND COALESCE(encrypted,0)=0 AND COALESCE(library,0)=0 AND parent_id IS NULL
     ORDER BY ${SPACE_ORDER} LIMIT 1`,
    workspaceId,
    user.id,
  );
  if (own) return { id: own.id, created: false };
  const made = createdItem.parse(await registeredCommandRunner()(user, { action: "space.create", workspaceId, name: ct("Privat", "Private"), private: true }, true));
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
  const made = createdItem.parse(await registeredCommandRunner()(user, { action: "page.create", workspaceId, spaceId: space.id, title: ct("Aufgaben", "Tasks"), kind: "document" }, true));
  await orm.update(pagesTable).set({ icon: "✅" }).where(eq(pagesTable.id, made.id));
  await orm
    .insert(personalTaskPagesTable)
    .values({ user_id: user.id, workspace_id: workspaceId, page_id: made.id, created_at: Date.now() })
    .onConflictDoUpdate({
      target: [personalTaskPagesTable.user_id, personalTaskPagesTable.workspace_id],
      set: { page_id: sql`excluded.page_id`, created_at: sql`excluded.created_at` },
    });
  return { page: (await one<Page>("SELECT * FROM pages WHERE id=?", made.id))!, created: true, spaceCreated: space.created };
}

// Whether the person can add tasks here (the field in My tasks): a full
// member who may write (guests and readers cannot).
export async function canAddPersonalTask(user: Identity, workspaceId: string) {
  try {
    await requireMember(user, workspaceId, "editor");
    return true;
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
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

async function members(workspaceId: string) {
  const u = usersTable;
  return await orm
    .select({ id: u.id, name: u.name, email: u.email, created_at: u.created_at })
    .from(membersTable)
    .innerJoin(u, eq(u.id, membersTable.user_id))
    .where(and(eq(membersTable.workspace_id, workspaceId), sql`coalesce(${u.disabled}, 0) = 0`))
    .orderBy(asc(u.name))
    .limit(500);
}

export const personalTaskInput = z.object({
  workspaceId: z.uuid(),
  text: z.string().trim().min(1).max(TASK_TEXT_MAX),
  // The person's today, for "morgen", "Freitag" … in the text.
  today: z.string().regex(ISO_DAY),
  locale: z.enum(["de", "en", "fr"]).optional(),
  // A date picked next to the field wins over one in the text.
  due: z.string().regex(ISO_DAY).nullable().optional(),
  // The person's time zone (IANA): which day is today for a journal
  // target (#803); without one, `today`.
  zone: z.string().max(100).optional(),
});

type TaskInput = z.infer<typeof personalTaskInput>;
const asIdentity = (person: CaptureMember & { created_at: string | null }): Identity => ({
  ...person,
  created_at: person.created_at ?? "",
  disabled: 0,
  groups: [],
  isAdmin: false,
});

// The command `task.add`: into the chosen task database (#457), else – also
// when that database can no longer take it (`fallback` says why) – into the
// own page.
export async function addPersonalTask(user: Identity, raw: Parameters<CommandRunner>[1], afterCommit: (() => void)[]) {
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
// page or record (modules/notifications/page-reminders.ts) with the task's text as it shows in
// My tasks as its note. None when the moment has passed (the answer's
// `reminder` is null then).
// Also quick capture's tasks (#1116, modules/capture/desktop-capture.ts), with `note`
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
    const [row] = await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.id, added.rowId)).limit(1);
    const [db] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, added.pageId)).limit(1);
    const fields: Field[] = JSON.parse(db?.fields || "[]");
    note = fields[0] && row ? cellText(JSON.parse(row.cells)[fields[0].id]) : "";
  } else {
    // The task appended last.
    const t = docTasksTable;
    const [task] = await orm.select({ text: t.text }).from(t).where(and(eq(t.page_id, added.pageId), eq(t.row_id, added.rowId || ""))).orderBy(desc(t.idx)).limit(1);
    note = task?.text || "";
  }
  // Lazily, as captureProperties: a static import closes an import cycle
  // through modules/auth that breaks module initialisation.
  const { setPageReminder, PAGE_REMINDER_NOTE_MAX } = await import("@/modules/notifications/page-reminders");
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
async function addToJournal(user: Identity, journalId: string, input: TaskInput, afterCommit: (() => void)[]) {
  const command = registeredCommandRunner();
  const zone = input.zone && validZone(input.zone) ? input.zone : undefined;
  const today = zone ? new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()) : input.today;
  const journal = (await one<Page>("SELECT * FROM pages WHERE id=?", journalId))!;
  const roll = async (recreate: boolean) =>
    rolledDay.parse(await command(user, { action: "journal.roll", pageId: journal.id, date: today, write: true, recreate, ...(!!zone && { zone }) }, true));
  let rolled = await roll(false);
  if (rolled.trashed) rolled = await roll(true);
  const day = (await one<Page>("SELECT * FROM pages WHERE id=?", rolled.dayId))!;
  const people = await members(input.workspaceId);
  const context = { today, locale: input.locale, zone: input.zone, task: true, members: people };
  const { text: written, rule } = repeatInText(input.text);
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
    task: { text, due, assignee: assignee?.id ?? null, ...(!!repeat && { repeat }) },
    unassigned,
    unassignedReason: unassigned ? ("access" as const) : null,
    fallback: null,
  };
}

// Dates with a time from the shorthand ("morgen 15:00") as instants in the
// person's zone; without a zone (or an impossible time) only the day.
function cellsAtInstants(cells: Row["cells"], zone: string | null): Row["cells"] {
  const out: Row["cells"] = {};
  for (const [key, value] of Object.entries(cells)) {
    const text = textCell.safeParse(value).data;
    if (text && /T\d{2}:\d{2}$/.test(text)) {
      try {
        out[key] = zone ? localToInstant(text, zone, "earlier") : text.slice(0, 10);
      } catch {
        out[key] = text.slice(0, 10);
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
  const command = registeredCommandRunner();
  const db = (await one<Page>("SELECT * FROM pages WHERE id=?", databaseId))!;
  const [stored] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, db.id)).limit(1);
  const fields: Field[] = JSON.parse(stored!.fields);
  const { captureProperties } = await import("@/modules/databases/capture-properties");
  const properties = await captureProperties(user, db);
  const people = await members(input.workspaceId);
  const context = { today: input.today, locale: input.locale, zone: input.zone, properties, members: people };
  const { text: written, rule } = repeatInText(input.text);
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
    const member = findMember(people, z.string().parse(personToken.value));
    if (member) {
      unassigned = member.name || member.email;
      unassignedReason = "property";
    }
  }
  const zone = input.zone && validZone(input.zone) ? input.zone : null;
  const cells = cellsAtInstants(parsed.cells, zone);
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
    let preset: Row["cells"][string];
    if (template) {
      const defaults: Row["cells"] = JSON.parse(template.cells);
      preset = defaults[status.id];
    }
    if (preset === undefined || preset === null || preset === "") cells[status.id] = found.openValue;
  }
  const text = (parsed.title || written).slice(0, TASK_TEXT_MAX);
  if (fields[0]) cells[fields[0].id] = text;
  const row = createdItem.parse(await command(user, { action: "row.create", pageId: db.id, cells }, true));
  // The repeat as the record's rule (records count from their date).
  if (due && rule) {
    const [current] = await orm.select({ version: rowsTable.version }).from(rowsTable).where(eq(rowsTable.id, row.id)).limit(1);
    const version = Number(current?.version || 1);
    await command(
      user,
      { action: "row.repeat", pageId: db.id, rowId: row.id, version, repeat: { freq: rule.freq, interval: rule.interval, weekdays: rule.weekdays, day: rule.day, field: due.id, ...(!!zone && { timeZone: zone }) } },
      true,
    );
  }
  const assignee = personField ? textCell.safeParse(cells[personField.id]).data ?? null : null;
  const dueValue = due ? textCell.safeParse(cells[due.id]).data?.slice(0, 10) ?? null : null;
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
    fallback: null,
  };
}

// ---- The shorthand for a target ----
//
// How a capture's text (without its repeat and reminder) is read for the
// page it goes to – by saving (addToPage, captureIntoDatabase) and by the
// mobile capture sheet's chips (flowplan#1034, modules/mobile/mobile-capture.ts
// captureParse), so the chips say what is saved. "@name" only counts for
// someone who may open the page; otherwise it stays in the text.
// `zone`: "in 2 Stunden" (#1266) counts from now there.
type ShorthandContext = { today: string; locale?: "de" | "en" | "fr"; zone?: string };

// A document: the task's due date and its assignee; with `headings` (the
// capture sheet, #1122) "#word" names a heading of the page the task goes
// under – not for "Aufgabe hinzufügen" in My tasks.
async function pageShorthand(user: Identity, page: Page, written: string, input: ShorthandContext, headings = false) {
  const people = await members(page.workspace_id);
  const { pageHeadingTitles } = await import("./page-headings");
  const context = { today: input.today, locale: input.locale, zone: input.zone, task: true, members: people, ...(headings && { headings: await pageHeadingTitles(page.id) }) };
  let parsed = parseCapture(written, context);
  // The member "@name" could not be given the task to (the client says why).
  let unassigned: string | null = null;
  let assignee: CaptureMember | null = null;
  if (parsed.assignee && parsed.assignee !== user.id) {
    const person = people.find((m) => m.id === parsed.assignee)!;
    if (await pageRole(asIdentity(person), page)) assignee = person;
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
// may read (modules/capture/capture-relations.ts relationProperties, as the desktop app's
// capture, #821).
async function databaseShorthand(user: Identity, db: Page, written: string, input: ShorthandContext) {
  const { captureProperties } = await import("@/modules/databases/capture-properties");
  const { relationProperties } = await import("@/modules/tasks/capture-relations");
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

export async function targetShorthand(user: Identity, page: Page, written: string, input: ShorthandContext) {
  return page.kind === "database" ? (await databaseShorthand(user, page, written, input)).parsed : (await pageShorthand(user, page, written, input, true)).parsed;
}

// Into the own page "Aufgaben" – or, from the mobile apps' capture sheet
// (flowplan#1042, captureWithShorthand), into the document chosen there.
async function addToPage(user: Identity, input: TaskInput, afterCommit: (() => void)[], into?: Page) {
  const { page, created, spaceCreated } = into ? { page: into, created: false, spaceCreated: false } : await ensurePersonalTaskPage(user, input.workspaceId);
  const { text: written, rule } = repeatInText(input.text);
  const { parsed, assignee, unassigned } = await pageShorthand(user, page, written, input, !!into);
  const text = (parsed.title || written).slice(0, TASK_TEXT_MAX);
  const due = input.due !== undefined ? input.due : parsed.due ? parsed.due.slice(0, 10) : rule ? firstTaskDue(rule, input.today) : null;
  const repeat = rule ? formatTaskRepeat(rule) : null;
  const item = taskItemJson(text ? [{ type: "text", text }] : [], { due, repeat, assignee: assignee ? { id: assignee.id, name: assignee.name || assignee.email } : null });
  // "#Heading" (#1122): at the end of that heading's section.
  const changed = (await rewriteDocument(page.id, null, user.id, (doc) => appendTask(doc, rewriteSchema(), item, "", { under: parsed.heading?.word })))!;
  await syncDocTasks(user, page, null, changed.ydoc);
  await recordPageEdit(user, page.id);
  afterCommit.push(changed.publish);
  return {
    pageId: page.id,
    title: page.title,
    created,
    spaceCreated,
    target: "page" as const,
    rowId: null,
    task: { text, due, assignee: assignee?.id ?? null, ...(!!repeat && { repeat }) },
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
// the same parse (modules/tasks/task-draft-due.ts captureDraft, targetShorthand). `due` is the sheet's
// "Due today": it wins over a date in the text, as a picked date does in
// My tasks. A database gets a record (capture.record, so the text goes into
// its document), a document a task at its end; a note into a document stays
// a sub page without shorthand (the caller's).
export type ShorthandCapture = { text: string; body?: string; today: string; locale?: "de" | "en" | "fr"; zone?: string; due?: string | null };

export async function captureWithShorthand(user: Identity, page: Page, input: ShorthandCapture, afterCommit: (() => void)[]) {
  const wanted = quickReminder(input.text, { today: input.today, locale: input.locale, due: input.due, zone: input.zone });
  const text = wanted ? wanted.text : input.text;
  const task: TaskInput = { workspaceId: page.workspace_id, text, today: input.today, locale: input.locale, zone: input.zone, ...(input.due !== undefined && { due: input.due }) };
  const added =
    page.kind === "database"
      ? await captureIntoDatabase(user, page, task, input.body || "")
      : { ...(await addToPage(user, task, afterCommit, page)), rowId: null };
  const reminder = wanted ? await remindOfNewTask(user, added, wanted.wall, input.zone) : undefined;
  return { pageId: added.pageId, rowId: added.rowId, task: added.task, ...(reminder !== undefined && { reminder }) };
}

// A record as quick capture makes it (title, the text in its document)
// with the shorthand in its properties (">Title" too, #1034): "@name" only for someone who may
// open the database (else it stays in the text, as in addToDatabase), a
// time as the instant it means in the person's zone, a repeat as the
// record's rule on its due date.
async function captureIntoDatabase(user: Identity, db: Page, input: TaskInput, body: string) {
  const command = registeredCommandRunner();
  const { text: written, rule } = repeatInText(input.text);
  const { parsed, properties } = await databaseShorthand(user, db, written, input);
  const zone = input.zone && validZone(input.zone) ? input.zone : null;
  const cells = cellsAtInstants(parsed.cells, zone);
  const due = properties.find((p) => p.type === "date" && p.due);
  if (due && input.due !== undefined) {
    if (input.due) cells[due.id] = input.due;
    else delete cells[due.id];
  }
  if (due && rule && cells[due.id] === undefined) cells[due.id] = firstTaskDue(rule, input.today);
  Object.assign(cells, allDayRange(properties, cells));
  const title = (parsed.title || written).slice(0, 300);
  const text = [parsed.text, body.trim()].filter(Boolean).join("\n\n");
  const created = capturedRecord.parse(await command(user, { action: "capture.record", pageId: db.id, title, text }, true));
  const version = async () => Number((await orm.select({ version: rowsTable.version }).from(rowsTable).where(eq(rowsTable.id, created.rowId)).limit(1))[0]?.version || 1);
  if (Object.keys(cells).length) await command(user, { action: "row.update", pageId: db.id, rowId: created.rowId, version: await version(), cells }, true);
  if (due && rule)
    await command(
      user,
      { action: "row.repeat", pageId: db.id, rowId: created.rowId, version: await version(), repeat: { freq: rule.freq, interval: rule.interval, weekdays: rule.weekdays, day: rule.day, field: due.id, ...(!!zone && { timeZone: zone }) } },
      true,
    );
  const dueValue = due ? textCell.safeParse(cells[due.id]).data?.slice(0, 10) ?? null : null;
  return { pageId: db.id, rowId: created.rowId, target: "database" as const, task: { text: title, due: dueValue, assignee: null } };
}

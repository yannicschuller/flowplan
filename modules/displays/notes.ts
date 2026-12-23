// Live meeting notes on a room's display (#1478, docs/specs/displays.md §9).
//
// - Of the booking that runs now, once its organizer switched on "Show the
//   notes in the room" (room_bookings.show_notes, off by default). Read with
//   the organizer's rights as the background sees them (context.ts): nothing
//   of encrypted spaces, journals with a PIN, protected pages and private
//   records. The meeting's title only where the organizer shows it.
// - Where the notes are: the minutes page of a planned meeting (of the
//   series: of this occurrence), the record's own document, and the
//   organizer's journal note about the record. The meeting block (modules/document-model/meeting-
//   schema.ts) counts; of a minutes page also its sections (modules/calls/
//   meetings.ts minutesHtml), which people write into directly.
// - Never the transcript, never who is invited.
// - `transcribing` is true while anything about this meeting is recorded –
//   its blocks, or its call –, whether or not the notes are shown and
//   whoever records: the people in the room have to know. Then the answer
//   carries that and nothing else.
import { createHash } from "node:crypto";
import type { Node as PMNode } from "@tiptap/pm/model";
import { all, one } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { MEETING_MAX_SECONDS, MEETING_TEXT } from "@/modules/meetings/meeting-core";
import { heldSlots, type BookingRow, type SlotRow } from "@/modules/rooms/store";
import { shownDetails } from "@/modules/rooms/privacy";
import { msToLocal } from "@/modules/shared/time";
import { translate } from "@/modules/i18n/i18n";
import { isClosedStatus, shownStatusOf } from "@/modules/shared/task-status";
import { parseTaskAssignees } from "@/modules/document-model/task-assignee";
import { displayLocale, renderContext } from "./context";
import { nodeBlocks, Reader, within } from "./render";
import { line } from "./render/format";
import { documentNodes } from "./render/nodes";
import { recordName } from "./render/record-name";
import { DisplayError, type DisplayRow } from "./store";
import type { Block, RenderContext } from "./types";

export type DisplayNotes = {
  rev: string;
  title: string;
  agenda: Block[];
  tasks: { text: string; person?: string; due?: string; done: boolean }[];
  decisions: { text: string }[];
  transcribing: boolean;
  summary: Block[];
};
const LIMIT = { maxBlocks: 120, maxText: 12_000 };
const MAX_LINES = 50;

/* ---------- Which meeting ---------- */

type Running = { slot: SlotRow; booking: BookingRow };
async function runningBooking(display: DisplayRow, now: number): Promise<Running | null> {
  if (!display.room_id) return null;
  const slot = (await heldSlots(display.room_id, now, now + 1, now))[0];
  const booking = slot && (await one<BookingRow>("SELECT * FROM room_bookings WHERE id=?", slot.booking_id));
  return booking && !booking.display_id ? { slot, booking } : null;
}
// The pages about it: `own` belong to the meeting itself.
type Place = { page: string; row: string | null; own: boolean };
async function placesOf({ slot, booking }: Running): Promise<{ places: Place[]; events: string[] }> {
  const places: Place[] = [];
  let rowId = booking.row_id,
    rowPage = booking.page_id;
  if (booking.meeting_id) {
    const m = await one<{ page_id: string | null; rrule: string | null; db_page_id: string | null; row_id: string | null }>("SELECT page_id,rrule,db_page_id,row_id FROM sched_meetings WHERE id=?", booking.meeting_id);
    // A series: the page of this occurrence, made when it starts.
    const page = m?.rrule ? (await one<{ page_id: string | null }>("SELECT page_id FROM sched_occurrences WHERE meeting_id=? AND start_ms=?", booking.meeting_id, Number(slot.occurrence_ms)))?.page_id : m?.page_id;
    if (page) places.push({ page, row: null, own: true });
    rowId = m?.row_id ?? null;
    rowPage = m?.db_page_id ?? null;
  }
  if (!rowId || !rowPage) return { places, events: [] };
  places.push({ page: rowPage, row: rowId, own: false });
  // Notes from the journal (modules/meetings/meeting-notes.ts meetingEventKey) and blocks
  // linked to the event (modules/meetings/meeting-reminders.ts) name the record's day.
  return { places, events: [`row:${rowId}@${msToLocal(Number(slot.occurrence_ms), booking.time_zone).slice(0, 10)}`] };
}

/* ---------- "This meeting is being transcribed" ---------- */

// A recording whose tab closed without a word counts until it could be the
// longest one, plus an hour (as in modules/meetings/meetings.ts).
const RECORDING_MS = MEETING_MAX_SECONDS * 1000 + 60 * 60_000;
async function recording({ booking }: Running, { places, events }: Awaited<ReturnType<typeof placesOf>>, now: number): Promise<boolean> {
  if (booking.meeting_id && (await one("SELECT 1 FROM call_recordings WHERE context_kind='meeting' AND context_id=? AND status IN ('recording','stopping') LIMIT 1", booking.meeting_id))) return true;
  const found: { sessions: string }[] = [];
  for (const place of places)
    found.push(
      ...(place.row
        ? await all<{ sessions: string }>("SELECT sessions FROM meetings WHERE page_id=? AND row_id=? AND status='recording'", place.page, place.row)
        : await all<{ sessions: string }>("SELECT sessions FROM meetings WHERE page_id=? AND row_id IS NULL AND status='recording'", place.page)),
    );
  for (const event of events)
    found.push(
      ...(await all<{ sessions: string }>(
        "SELECT sessions FROM meetings WHERE status='recording' AND (page_id IN (SELECT page_id FROM meeting_notes WHERE event_key=?) OR id IN (SELECT meeting_id FROM meeting_reminders WHERE event_key=?))",
        event,
        event,
      )),
    );
  return found.some(({ sessions }) => {
    try {
      return (JSON.parse(sessions) as { state: string; kind?: string; at: number }[]).some((s) => s.state === "recording" && s.kind !== "text" && now - s.at < RECORDING_MS);
    } catch {
      return true;
    }
  });
}

/* ---------- The notes ---------- */

type Source = { host: string; page: string; row: string | null; own: boolean; html: string };
// The documents with the notes the organizer shows, as they may be read now.
async function sourcesOf(running: Running, found: Awaited<ReturnType<typeof placesOf>>, ctx: RenderContext): Promise<Source[]> {
  const { booking } = running;
  const places = [...found.places];
  for (const event of found.events)
    for (const note of await all<{ page_id: string }>("SELECT page_id FROM meeting_notes WHERE event_key=? AND created_by=?", event, booking.organizer_id)) places.push({ page: note.page_id, row: null, own: false });
  const out: Source[] = [];
  for (const place of places) {
    const reader = new Reader(ctx, place.page);
    const page = await reader.page(place.page);
    if (!page || (place.row ? (await recordName(reader, page, place.row)) === null : page.kind !== "document")) continue;
    const html = place.row ? (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", place.row))?.html : (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page.id))?.html;
    // Without a meeting block only a meeting's own page has notes.
    if (html && (place.own || html.includes("data-meeting="))) out.push({ host: page.id, page: page.id, row: place.row, own: place.own, html });
  }
  return out;
}
async function look(display: DisplayRow, now: number) {
  const running = await runningBooking(display, now);
  if (!running) return null;
  const places = await placesOf(running);
  const transcribing = await recording(running, places, now);
  const { booking } = running;
  const ctx = booking.show_notes ? await renderContext({ ...display, workspace_id: booking.workspace_id }, booking.organizer_id, now) : null;
  const sources = ctx ? await within(ctx, () => sourcesOf(running, places, ctx)) : [];
  return sources.length || transcribing ? { booking, transcribing, ctx, sources } : null;
}
// Whether GET /api/display/notes has an answer (`features.notes`).
export const notesAvailable = async (display: DisplayRow, now: number) => !!(await look(display, now));
// Changes when the notes may have changed, without rendering them: what a
// display's stream compares every few seconds.
export async function notesMark(display: DisplayRow, now: number): Promise<string> {
  const found = await look(display, now);
  if (!found) return "";
  const { booking, transcribing, sources } = found;
  return createHash("sha256")
    .update(JSON.stringify([booking.id, booking.show_details, transcribing, sources.map((s) => [s.page, s.row, s.html])]))
    .digest("base64url")
    .slice(0, 16);
}
// Whose pictures a display may load for the notes.
export async function notesHosts(display: DisplayRow, now: number) {
  const found = await look(display, now);
  return found?.ctx && found.sources.length ? { hosts: found.sources.map((s) => s.host), ctx: found.ctx } : null;
}

export async function displayNotes(display: DisplayRow, now = Date.now()): Promise<DisplayNotes> {
  const found = await look(display, now);
  if (!found) throw new DisplayError(404, "no_notes", ct("Für den laufenden Termin gibt es hier keine Notizen.", "There are no notes here for the running event."));
  const { booking, transcribing, ctx, sources } = found;
  const notes: Omit<DisplayNotes, "rev"> = { title: "", agenda: [], tasks: [], decisions: [], transcribing, summary: [] };
  if (ctx && sources.length) {
    notes.title = (await shownDetails(booking, displayLocale(display)))?.title ?? "";
    await within(ctx, async () => {
      for (const source of sources) await collect(source, ctx, notes);
    }).catch((error) => {
      // Taken away while it was read; anything else is a fault.
      if (!(error instanceof HttpError)) throw error;
    });
  }
  return { rev: createHash("sha256").update(JSON.stringify(notes)).digest("hex").slice(0, 16), ...notes };
}

type Notes = Omit<DisplayNotes, "rev">;
async function collect(source: Source, ctx: RenderContext, notes: Notes) {
  const reader = new Reader(ctx, source.host);
  const top: PMNode[] = [];
  const meetings: PMNode[] = [];
  for await (const node of documentNodes(source.html)) {
    if (!node) continue;
    if (node.type.name === "meeting") meetings.push(node);
    else if (node.isTextblock || !hasMeeting(node, meetings)) top.push(node);
  }
  const options = { ...LIMIT, source: { pageId: source.page, ...(source.row ? { rowId: source.row } : {}) } };
  const add = async (nodes: PMNode[], into: "agenda" | "summary") => {
    const parts = sections(nodes, ctx);
    notes[into].push(...(await nodeBlocks(parts.rest, reader, options)));
    for (const item of parts.tasks) if (notes.tasks.length < MAX_LINES) await task(item);
    for (const item of parts.decisions) {
      const text = await textOf(item);
      if (text && notes.decisions.length < MAX_LINES) notes.decisions.push({ text });
    }
  };
  // An item's first line as the display may show it: without suggested
  // text, spoilers and the summary's source chips.
  const textOf = async (item: PMNode) => {
    const [first] = item.firstChild ? await nodeBlocks([item.firstChild], reader, options) : [];
    return first?.type === "paragraph" ? line(first.spans.map((span) => span.text).join(""), 300) : "";
  };
  const task = async (item: PMNode) => {
    const text = await textOf(item);
    if (!text) return;
    const members = await reader.members();
    const people = parseTaskAssignees(item.attrs.assignees).flatMap((person) => members.get(person.id) ?? []);
    const due = String(item.attrs.due || "").slice(0, 10);
    notes.tasks.push({ text, ...(people.length ? { person: people.join(", ") } : {}), ...(/^\d{4}-\d{2}-\d{2}$/.test(due) ? { due } : {}), done: isClosedStatus(shownStatusOf(item.attrs)) });
  };
  if (source.own) await add(top, "agenda");
  for (const meeting of meetings) {
    const part = (name: string) => {
      const nodes: PMNode[] = [];
      meeting.forEach((child) => void (child.type.name === name && child.forEach((node) => void nodes.push(node))));
      return nodes;
    };
    await add(part("meetingAgenda"), "agenda");
    await add(part("meetingSummary"), "summary");
  }
}
// A block that holds meeting blocks (columns, a toggle) gives them away; the
// rest of it is not taken apart.
function hasMeeting(node: PMNode, into: PMNode[]) {
  const before = into.length;
  node.descendants((child) => {
    if (child.type.name !== "meeting") return true;
    into.push(child);
    return false;
  });
  return into.length > before;
}

const names = (ctx: RenderContext, pairs: [string, string][]) =>
  pairs.flatMap(([de, en]) => [de, en, translate(ctx.lang)(de, en)]).map((name) => name.toLowerCase());
const DECISIONS = Object.values(MEETING_TEXT).map((labels) => labels.decisions.toLowerCase());
const holds = (node: PMNode) => {
  let content = !!node.textContent.trim();
  if (!content) node.descendants((child) => void (content ||= child.isAtom && !child.isText && child.type.name !== "hardBreak"));
  return content || (node.isAtom && !node.isText);
};
// Tasks and decisions have fields of their own; what is left keeps its
// headings, without those nothing stands under.
function sections(nodes: PMNode[], ctx: RenderContext) {
  const decided = new Set([...DECISIONS, ...names(ctx, [["Beschlüsse", "Decisions"]])]);
  const invited = new Set(names(ctx, [["Teilnehmende", "Participants"], ["Teilnehmende", "Attendees"]]));
  const rest: PMNode[] = [],
    tasks: PMNode[] = [],
    decisions: PMNode[] = [];
  let waiting: PMNode[] = [];
  let section: "" | "decisions" | "people" = "";
  for (const node of nodes) {
    const name = node.type.name;
    if (name === "heading") {
      const text = node.textContent.trim().toLowerCase();
      section = decided.has(text) ? "decisions" : invited.has(text) ? "people" : "";
      waiting = [...waiting.filter((h) => Number(h.attrs.level) < Number(node.attrs.level)), node];
    } else if (name === "taskList") node.forEach((item) => void tasks.push(item));
    else if (section === "people" || !holds(node) || opensMeeting(node)) continue;
    else if (section === "decisions" && (name === "bulletList" || name === "orderedList")) node.forEach((item) => void decisions.push(item));
    else {
      rest.push(...waiting, node);
      waiting = [];
    }
  }
  return { rest, tasks, decisions };
}
// The line on top of a minutes page that leads to the meeting.
const opensMeeting = (node: PMNode) => node.type.name === "paragraph" && !!node.firstChild?.marks.some((mark) => mark.type.name === "link" && String(mark.attrs.href).startsWith("/#meeting/"));

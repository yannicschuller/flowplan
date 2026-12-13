// Pure helpers of the meeting block's interface (modules/meetings/ui/meeting-block.tsx,
// #229): the pickers' lists, the quiet status line after a recording, and
// small readers of what the server (modules/meetings/meetings.ts) and the
// recorder (modules/meetings/meeting-recorder.ts) report.
import { z } from "zod";
import { MEETING_TRACKS, meetingBusy, meetingProcessing, type MeetingTrack } from "./meeting-core";

// ---- Attendee picker ----

type PickerMember = { id: string; name: string; email?: string | null };
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

// Members not yet in the meeting that match the typed text (name or e-mail;
// a match at the start of a word first), at most `limit`.
export function matchMembers<T extends PickerMember>(members: T[], query: string, taken: { id?: string }[], limit = 50): T[] {
  const q = fold(query.trim());
  const ids = new Set(taken.map((a) => a.id).filter(Boolean));
  const rank = (m: T) => {
    if (!q) return 0;
    const name = fold(m.name);
    if (name.startsWith(q)) return 0;
    if (name.split(/[\s.-]+/).some((word) => word.startsWith(q))) return 1;
    if (name.includes(q)) return 2;
    if (m.email && fold(m.email).includes(q)) return 3;
    return -1;
  };
  return members
    .filter((m) => !ids.has(m.id))
    .map((m) => ({ m, r: rank(m) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.m.name.localeCompare(b.m.name))
    .slice(0, limit)
    .map((x) => x.m);
}
// The typed text as a guest – unless it is empty or names a member exactly.
export function guestName(query: string, members: PickerMember[]): string {
  const name = query.trim().replace(/\s+/g, " ").slice(0, 200);
  if (!name) return "";
  return members.some((m) => fold(m.name) === fold(name)) ? "" : name;
}

// ---- Event picker ----

type PickerEvent = { title: string; start: string; timed: boolean; source?: string; calendar?: boolean };
type EventGroup<T> = { source: string; events: T[] };
// Calendar appointments grouped by their calendar (in order of the first
// appointment), each group by time – all-day ones first. Dated records of
// other databases (sync logs, tasks) come apart as `others`. An event
// without the `calendar` flag (an older server) counts as an appointment.
export function groupEvents<T extends PickerEvent>(events: T[]) {
  const byTime = (a: T, b: T) => Number(a.timed) - Number(b.timed) || a.start.localeCompare(b.start) || a.title.localeCompare(b.title);
  const calendars: EventGroup<T>[] = [];
  const sorted = [...events].sort(byTime);
  for (const event of sorted) {
    if (event.calendar === false) continue;
    const source = event.source || "";
    let group = calendars.find((g) => g.source === source);
    if (!group) calendars.push((group = { source, events: [] }));
    group.events.push(event);
  }
  return { calendars, others: sorted.filter((e) => e.calendar === false) };
}

// ---- Status after a recording ----

export type MeetingStatusLike = {
  status: string;
  error: string | null;
  durationMs: number;
  sessions: { n: number; state: string; by?: string; byName?: string }[];
  audio: unknown[];
  summarizedAt?: number | null;
};
type CalmState =
  | { kind: "new" }
  | { kind: "busy" }
  | { kind: "failed"; error: string }
  // Someone else records right now.
  | { kind: "elsewhere"; name: string }
  // A session of this person never finished (tab closed, connection lost).
  | { kind: "interrupted" }
  | { kind: "done"; durationMs: number; transcribed: boolean; summarized: boolean; note: string };

// What the block shows below its header when no recording runs here: one
// state, of which only "failed" carries a prominent action.
export function calmState<T extends MeetingStatusLike>(status: T | null, o: { userId: string; transcript: boolean; summary: boolean; recordingHere: boolean }): CalmState {
  if (!status || !status.sessions.length || status.status === "new") return { kind: "new" };
  if (meetingProcessing(status.status)) return { kind: "busy" };
  if (status.status === "failed") return { kind: "failed", error: status.error || "" };
  const open = status.sessions.filter((s) => s.state === "recording");
  if (status.status === "recording" && open.length && !o.recordingHere) {
    const mine = open.find((s) => s.by === o.userId);
    if (mine) return { kind: "interrupted" };
    return { kind: "elsewhere", name: open[0].byName || "" };
  }
  return {
    kind: "done",
    durationMs: status.durationMs,
    transcribed: o.transcript,
    summarized: o.summary,
    // "done" with an error: the transcript is there, the summary is not.
    note: status.status === "done" ? status.error || "" : "",
  };
}

// ---- What the server and the recorder report ----

// The technical cause of an error; the server sends it to administrators only.
export const errorDetail = (status: { errorDetail?: string | null } | null) => status?.errorDetail?.trim() || "";
// Whether "Transcribe again" is offered: while the audio is kept
// (POST /api/meetings/{id}/retranscribe), not while it is processed.
// An answer without `audio` (an older server) offers nothing.
export const canRetranscribe = (status: { status: string; audio?: unknown[] } | null) => !!status?.audio?.length && !meetingBusy(status.status);
// The workspace's glossary (names and terms for the speech recognition):
// one entry per line or comma; null when the settings carry none (an older
// server), so the block hides "Add to the glossary" instead of failing.
export function glossaryOf(settings: { glossary?: string } | null): string[] | null {
  const glossary = z.string().safeParse(settings?.glossary).data;
  if (glossary === undefined) return null;
  return glossary
    .split(/[\n,]/)
    .map((v) => v.trim())
    .filter(Boolean);
}
// The glossary with one more entry, in the shape the server keeps it.
export function withGlossaryEntry(settings: { glossary?: string }, entry: string): string {
  const list = glossaryOf(settings) || [];
  return (list.some((v) => v.toLowerCase() === entry.trim().toLowerCase()) ? list : [...list, entry.trim()]).join("\n");
}

// Levels per source, 0…1, from whatever the recorder reports: an object
// ({ me: 0.4, others: 0.1 }), or a track and a level.
export type Levels = Partial<Record<MeetingTrack, number>>;
type LevelReport = Partial<Record<MeetingTrack, number | string | null>>;
export function normalizeLevels(first?: MeetingTrack | (LevelReport & { levels?: LevelReport | null }) | null, second?: number) {
  const clamp = (n: LevelReport[MeetingTrack]) => Math.max(0, Math.min(1, Number(n) || 0));
  const out: Levels = {};
  if (z.util.isObject(first)) {
    const source = first.levels || first;
    for (const track of MEETING_TRACKS) if (track in source) out[track] = clamp(source[track]);
  } else if (first != null && z.util.getParsedType(first) === "string" && (z.util.getParsedType(second) === "number" || Number.isNaN(second))) {
    out[first] = clamp(second);
  }
  return out;
}

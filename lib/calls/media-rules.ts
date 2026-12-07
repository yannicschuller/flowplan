// The rules of the larger call features (#954), pure – no database, no
// network (tests/calls-media.test.ts): who speaks and who moderates,
// recording consent, retention of recordings, breakout room assignment.
import type { CallRight } from "./rights";

// ---- Speaking and moderating ----

// call_members.speaker: 0 listens, 1 speaks by right, 2 let speak in this call.
export const LISTENS = 0,
  BY_RIGHT = 1,
  ADMITTED = 2;
export type SpeakerLevel = typeof LISTENS | typeof BY_RIGHT | typeof ADMITTED;

// A meeting: whoever may comment speaks, the others listen until let speak.
// A webinar (only with the media server): only who started it presents; a
// few more are brought on stage by a moderator – everyone else watches and
// listens, whatever their right, and asks through the Q&A list or the chat.
export function speakerLevel(input: { webinar: boolean; right: CallRight; starter: boolean; admitted: boolean }): SpeakerLevel {
  if (input.webinar) return input.starter ? BY_RIGHT : input.admitted ? ADMITTED : LISTENS;
  return input.right === "speak" ? BY_RIGHT : input.admitted ? ADMITTED : LISTENS;
}

// Who moderates – mutes everyone, lowers all hands, removes someone, opens
// breakout rooms, starts a webinar, brings people on stage: who started the
// call, and whoever the context names (a page's owners and editors; the
// people who manage a meeting, #953).
export const isModerator = (input: { starter: boolean; moderate: boolean; right: CallRight }) => input.right === "speak" && (input.starter || input.moderate);

// A webinar's Q&A: everyone in it asks and votes; moderators mark answered
// and delete; authors delete their own.
export const QUESTION_MAX = 500;
export const QUESTIONS_MAX = 200;
export const mayRemoveQuestion = (input: { moderator: boolean; author: boolean }) => input.moderator || input.author;
// The list as shown: open questions first, by votes, then oldest first.
export function orderQuestions<Q extends { votes: number; at: number; answered: boolean }>(questions: Q[]): Q[] {
  return [...questions].sort((a, b) => Number(a.answered) - Number(b.answered) || b.votes - a.votes || a.at - b.at);
}

// ---- Recording consent ----

// Recording starts only when everyone in the call has agreed. One "no" ends
// the request (nobody learns who said it); someone who leaves no longer
// counts; after CONSENT_MS without everyone's answer it lapses. While a
// recording runs (or is being agreed to), whoever joins agrees first – or
// stays out. Anyone in the call can stop a running recording.
export const CONSENT_MS = 120_000;
export type ConsentState = "pending" | "agreed" | "declined" | "expired";
export function consentOutcome(present: readonly string[], answers: ReadonlyMap<string, boolean>, requestedAt: number, now: number): ConsentState {
  if (present.some((id) => answers.get(id) === false)) return "declined";
  if (present.length > 0 && present.every((id) => answers.get(id) === true)) return "agreed";
  return now - requestedAt >= CONSENT_MS ? "expired" : "pending";
}
export type RecordingStatus = "consent" | "recording" | "stopping" | "processing" | "done" | "failed" | "declined" | "expired";
// While these, a newcomer must agree before joining.
export const joinNeedsConsent = (status: RecordingStatus | null | undefined) => status === "consent" || status === "recording";

// ---- Retention ----

// Recordings are deleted this many days after they ended (0: kept until
// someone deletes them). Administrators set it (default 30).
export const DEFAULT_RECORDING_DAYS = 30;
export const MAX_RECORDING_DAYS = 3650;
export function recordingDeleteAt(endedAt: number, days: number | null | undefined): number | null {
  const d = days === null || days === undefined ? DEFAULT_RECORDING_DAYS : Math.min(MAX_RECORDING_DAYS, Math.max(0, Math.round(days)));
  return d === 0 ? null : endedAt + d * 86_400_000;
}
export const recordingExpired = (deleteAt: number | null, now: number) => deleteAt !== null && deleteAt <= now;

// ---- Breakout rooms ----

export const BREAKOUT_MAX_ROOMS = 20;
export const BREAKOUT_MAX_MINUTES = 240;
export const BREAKOUT_MESSAGE_MAX = 500;
// People into `rooms` rooms (1 … rooms; 0 is the main room). "auto": evenly
// – room sizes differ by one at most – in an order `random` shuffles;
// "manual": as given (unknown people or rooms out of range stay in the main
// room). `keep` (the moderators) stay in the main room in "auto".
export function assignBreakouts(input: {
  people: readonly string[];
  rooms: number;
  mode: "auto" | "manual";
  manual?: Readonly<Record<string, number>>;
  keep?: readonly string[];
  random?: () => number;
}): Map<string, number> {
  const rooms = Math.max(1, Math.min(BREAKOUT_MAX_ROOMS, Math.floor(input.rooms)));
  const out = new Map<string, number>();
  if (input.mode === "manual") {
    for (const id of input.people) {
      const room = input.manual?.[id];
      out.set(id, Number.isInteger(room) && room! >= 0 && room! <= rooms ? room! : 0);
    }
    return out;
  }
  const keep = new Set(input.keep ?? []);
  const random = input.random ?? Math.random;
  const pool = input.people.filter((id) => !keep.has(id));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  for (const id of input.people) if (keep.has(id)) out.set(id, 0);
  pool.forEach((id, i) => out.set(id, (i % rooms) + 1));
  return out;
}
// When the rooms' time is up (null: no timer).
export function breakoutEndsAt(now: number, minutes: number | null | undefined): number | null {
  if (!minutes || minutes <= 0) return null;
  return now + Math.min(BREAKOUT_MAX_MINUTES, Math.round(minutes)) * 60_000;
}

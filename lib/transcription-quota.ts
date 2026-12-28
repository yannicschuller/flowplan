// Transcription minutes per person (#817): voice notes, meeting recordings
// and live transcription count the seconds of audio sent to the
// transcription service, per person and calendar month in UTC ("YYYY-MM";
// the month starts at 00:00 UTC on the 1st for everyone, whatever the
// instance's or the person's time zone).
//
// The limits come from lib/user-limits.ts (`transcriptionMinutes` per month,
// `recordingMaxMinutes` per recording, `liveTranscription`; own value, else
// the most generous group, else the instance default from the environment).
// Administrators are not limited; their minutes are counted all the same.
//
// Like lib/staging-quota.ts: before a request, reserveTranscription()
// checks the month's settled seconds plus the open reservations of the
// person plus this one against the limit, and records the reservation – in
// one transaction under a lock per person (an advisory lock on PostgreSQL,
// the single writer on SQLite), so parallel requests and other instances
// take turns. Afterwards settleTranscription() adds the real duration (the
// service's, else the estimate) to transcription_usage and removes the
// reservation; on failure releaseTranscription() only removes it. A
// reservation of a process that crashed lapses at its `expires` (the
// request's timeout plus a margin) and is swept.
import { randomUUID } from "node:crypto";
import { HttpError } from "./auth";
import { all, lockFor, one, run, transaction } from "./db";
import type { Identity } from "./types";
import { effectiveUserLimits, MAX_RECORDING_MINUTES } from "./user-limits";

export type QuotaUser = Pick<Identity, "id" | "isAdmin">;
export type TranscriptionReservation = { id: string; userId: string; month: string; seconds: number };

// The calendar month in UTC.
export const usageMonth = (now = Date.now()) => new Date(now).toISOString().slice(0, 7);
// When the month of `now` ends (ms, UTC).
export function monthResetAt(now = Date.now()) {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

// The instance's switch for live transcription (MEETING_LIVE_TRANSCRIPTION=off).
export const liveEnabled = () => !/^(0|off|false|no)$/i.test(process.env.MEETING_LIVE_TRANSCRIPTION?.trim() || "");

export type TranscriptionLimits = {
  // Per month; 0 = unlimited.
  minutes: number;
  // Per recording, at most MAX_RECORDING_MINUTES (two hours).
  recordingMaxMinutes: number;
  live: boolean;
  admin: boolean;
};
export async function transcriptionLimits(user: QuotaUser): Promise<TranscriptionLimits> {
  if (user.isAdmin) return { minutes: 0, recordingMaxMinutes: MAX_RECORDING_MINUTES, live: liveEnabled(), admin: true };
  const l = await effectiveUserLimits(user.id);
  return {
    minutes: l.transcriptionMinutes,
    recordingMaxMinutes: l.recordingMaxMinutes ? Math.min(l.recordingMaxMinutes, MAX_RECORDING_MINUTES) : MAX_RECORDING_MINUTES,
    live: liveEnabled() && l.liveTranscription,
    admin: false,
  };
}

// Settled seconds of the month plus open reservations (not lapsed).
export async function usedTranscriptionSeconds(userId: string, now = Date.now()) {
  const month = usageMonth(now);
  const settled = Number((await one<{ n: number | null }>("SELECT seconds n FROM transcription_usage WHERE user_id=? AND month=?", userId, month))?.n || 0);
  const reserved = Number(
    (await one<{ n: number | null }>("SELECT SUM(seconds) n FROM transcription_reservations WHERE user_id=? AND month=? AND expires>?", userId, month, now))?.n || 0,
  );
  return { settled, reserved, used: settled + reserved };
}

// What the person sees (GET /api/transcribe/quota, the recording dialog,
// the meeting block, Settings → Account).
export async function transcriptionQuota(user: QuotaUser, now = Date.now()) {
  const limits = await transcriptionLimits(user);
  const { used } = await usedTranscriptionSeconds(user.id, now);
  const limitSeconds = limits.minutes * 60;
  return {
    month: usageMonth(now),
    // 0 = unlimited.
    minutes: limits.minutes,
    usedSeconds: used,
    // null = unlimited.
    leftSeconds: limits.minutes ? Math.max(0, limitSeconds - used) : null,
    recordingMaxSeconds: limits.recordingMaxMinutes * 60,
    live: limits.live,
    admin: limits.admin,
    resetAt: monthResetAt(now),
  };
}
export type TranscriptionQuotaView = Awaited<ReturnType<typeof transcriptionQuota>>;

// German, as the messages: lib/i18n-errors.ts translates them.
const minutesText = (seconds: number) => String(Math.max(0, Math.floor(seconds / 60)));
export const QUOTA_USED_UP = "Deine Transkriptionsminuten für diesen Monat sind aufgebraucht.";

// A file whose length cannot be read is taken to be as long as its bytes
// can hold (lib/audio-split.ts audioLengthBound): the refusals say so, and
// what helps.
const UNKNOWN_LENGTH = "Die Länge dieser Aufnahme lässt sich nicht aus der Datei bestimmen";
const CONVERT = "Wandle sie in WebM, Ogg, MP3, M4A oder WAV um oder kürze sie.";

export const recordingTooLong = (minutes: number) => `Die Aufnahme ist zu lang: höchstens ${minutes === 1 ? "1 Minute" : `${minutes} Minuten`} je Aufnahme.`;

// Refuses a recording longer than the person may record (413). `bound`:
// `seconds` is only the most the file can hold.
export async function assertRecordingLength(user: QuotaUser, seconds: number, bound = false) {
  const { recordingMaxMinutes } = await transcriptionLimits(user);
  // A second of slack for rounding of the recorder's clock.
  if (seconds <= recordingMaxMinutes * 60 + 1) return;
  if (bound) throw new HttpError(413, `${UNKNOWN_LENGTH} und könnte länger sein als die ${recordingMaxMinutes === 1 ? "erlaubte 1 Minute" : `erlaubten ${recordingMaxMinutes} Minuten`} je Aufnahme. ${CONVERT}`);
  throw new HttpError(413, recordingTooLong(recordingMaxMinutes));
}

// Refuses (429) before a recording is uploaded when nothing is left this month.
export async function assertMinutesLeft(user: QuotaUser, now = Date.now()) {
  const { minutes } = await transcriptionLimits(user);
  if (minutes && (await usedTranscriptionSeconds(user.id, now)).used >= minutes * 60) throw new HttpError(429, QUOTA_USED_UP);
}

// Reserves `seconds` of the person's month, or refuses (429) when they are
// not left. `ttlMs`: how long the request may take at most. `bound`:
// `seconds` is only the most the file can hold.
export async function reserveTranscription(user: QuotaUser, seconds: number, ttlMs: number, now = Date.now(), bound = false): Promise<TranscriptionReservation> {
  const want = Math.max(0, Math.ceil(seconds));
  const { minutes } = await transcriptionLimits(user);
  return await transaction(async () => {
    await lockFor(`transcription:${user.id}`);
    await run("DELETE FROM transcription_reservations WHERE user_id=? AND expires<=?", user.id, now);
    if (minutes) {
      const { used } = await usedTranscriptionSeconds(user.id, now);
      const limit = minutes * 60;
      if (used >= limit) throw new HttpError(429, QUOTA_USED_UP);
      if (used + want > limit)
        throw new HttpError(
          429,
          bound
            ? `${UNKNOWN_LENGTH}; sie könnte bis zu ${want <= 60 ? "1 Minute" : `${Math.ceil(want / 60)} Minuten`} lang sein, dir bleiben noch ${minutesText(limit - used)} von ${minutes} Minuten in diesem Monat. ${CONVERT}`
            : `Deine Transkriptionsminuten reichen für diese Aufnahme nicht (noch ${minutesText(limit - used)} von ${minutes} Minuten in diesem Monat, benötigt ${Math.ceil(want / 60)}).`,
        );
    }
    const reservation = { id: randomUUID(), userId: user.id, month: usageMonth(now), seconds: want };
    await run(
      "INSERT INTO transcription_reservations(id,user_id,month,seconds,at,expires) VALUES(?,?,?,?,?,?)",
      reservation.id,
      user.id,
      reservation.month,
      want,
      now,
      now + Math.max(60_000, ttlMs),
    );
    return reservation;
  });
}

// The request is done: the real duration counts (in the reservation's month).
export async function settleTranscription(reservation: TranscriptionReservation, seconds: number) {
  const real = Math.max(0, Math.ceil(Number.isFinite(seconds) ? seconds : reservation.seconds));
  await transaction(async () => {
    await lockFor(`transcription:${reservation.userId}`);
    await run("DELETE FROM transcription_reservations WHERE id=?", reservation.id);
    // The account may be gone meanwhile (deleted, merged).
    if (!(await one("SELECT 1 FROM users WHERE id=?", reservation.userId))) return;
    await run(
      "INSERT INTO transcription_usage(user_id,month,seconds,requests) VALUES(?,?,?,1) ON CONFLICT(user_id,month) DO UPDATE SET seconds=transcription_usage.seconds+excluded.seconds,requests=transcription_usage.requests+1",
      reservation.userId,
      reservation.month,
      real,
    );
  });
  // The instance's statistics (lib/comms-stats.ts): seconds per day only.
  await (await import("./comms-stats")).noteTranscriptionSeconds(real).catch(() => {});
}

// The request failed: nothing counts.
export async function releaseTranscription(reservation: TranscriptionReservation) {
  await run("DELETE FROM transcription_reservations WHERE id=?", reservation.id);
}

// For the administration: the seconds of the current month per account.
export async function transcriptionUsageByUser(now = Date.now()) {
  return new Map(
    (await all<{ user_id: string; seconds: number }>("SELECT user_id,seconds FROM transcription_usage WHERE month=?", usageMonth(now))).map((r) => [r.user_id, Number(r.seconds)]),
  );
}

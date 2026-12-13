// Transcription minutes per person (#817): voice notes, meeting recordings
// and live transcription count the seconds of audio sent to the
// transcription service, per person and calendar month in UTC ("YYYY-MM";
// the month starts at 00:00 UTC on the 1st for everyone, whatever the
// instance's or the person's time zone).
//
// The limits come from modules/admin/user-limits.ts (`transcriptionMinutes` per month,
// `recordingMaxMinutes` per recording, `liveTranscription`; own value, else
// the most generous group, else the instance default from the environment).
// Administrators are not limited; their minutes are counted all the same.
//
// Like modules/files/staging-quota.ts: before a request, reserveTranscription()
// checks the month's settled seconds plus the open reservations of the
// person plus this one against the limit, and records the reservation – in
// one transaction under a lock per person (an advisory lock on PostgreSQL,
// the single writer on SQLite), so parallel requests and other instances
// take turns. Afterwards settleTranscription() adds the real duration (the
// service's, else the estimate) to transcription_usage and removes the
// reservation; on failure releaseTranscription() only removes it. A
// reservation of a process that crashed lapses at its `expires` (the
// request's timeout plus a margin) and is swept.
import { MAX_RECORDING_MINUTES, type TranscriptionQuotaView } from "@/modules/shared/transcription";
import { randomUUID } from "node:crypto";
import { HttpError } from "@/modules/platform/http-error";
import { and, eq, gt, lte, sql, sum } from "drizzle-orm";
import { lockFor, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { transcriptionUsageTable } from "@/modules/platform/db-schema/transcription-usage";
import { transcriptionReservationsTable } from "@/modules/platform/db-schema/transcription-reservations";
import type { Identity } from "@/modules/shared/types";
import { effectiveUserLimits } from "@/modules/admin/user-limits";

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
  const usage = transcriptionUsageTable;
  const settled = Number(
    (await orm.select({ n: usage.seconds }).from(usage).where(and(eq(usage.user_id, userId), eq(usage.month, month))).limit(1))[0]?.n || 0,
  );
  const r = transcriptionReservationsTable;
  const reserved = Number(
    (await orm.select({ n: sum(r.seconds) }).from(r).where(and(eq(r.user_id, userId), eq(r.month, month), gt(r.expires, now))))[0]?.n || 0,
  );
  return { settled, reserved, used: settled + reserved };
}

// What the person sees (GET /api/transcribe/quota, the recording dialog,
// the meeting block, Settings → Account).
export async function transcriptionQuota(user: QuotaUser, now = Date.now()): Promise<TranscriptionQuotaView> {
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

// German, as the messages: modules/i18n/i18n-errors.ts translates them.
const minutesText = (seconds: number) => String(Math.max(0, Math.floor(seconds / 60)));
export const QUOTA_USED_UP = "Deine Transkriptionsminuten für diesen Monat sind aufgebraucht.";

// A file whose length cannot be read is taken to be as long as its bytes
// can hold (modules/transcription/audio-split.ts audioLengthBound): the refusals say so, and
// what helps.
const UNKNOWN_LENGTH = "Die Länge dieser Aufnahme lässt sich nicht aus der Datei bestimmen";
const CONVERT = "Wandle sie in WebM, Ogg, MP3, M4A oder WAV um oder kürze sie.";

// Refuses a recording longer than the person may record (413). `bound`:
// `seconds` is only the most the file can hold.
export async function assertRecordingLength(user: QuotaUser, seconds: number, bound = false) {
  const { recordingMaxMinutes } = await transcriptionLimits(user);
  // A second of slack for rounding of the recorder's clock.
  if (seconds <= recordingMaxMinutes * 60 + 1) return;
  if (bound) throw new HttpError(413, `${UNKNOWN_LENGTH} und könnte länger sein als die erlaubten ${recordingMaxMinutes} Minuten je Aufnahme. ${CONVERT}`);
  throw new HttpError(413, `Die Aufnahme ist zu lang: höchstens ${recordingMaxMinutes} Minuten je Aufnahme.`);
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
    await orm.delete(transcriptionReservationsTable).where(and(eq(transcriptionReservationsTable.user_id, user.id), lte(transcriptionReservationsTable.expires, now)));
    if (minutes) {
      const { used } = await usedTranscriptionSeconds(user.id, now);
      const limit = minutes * 60;
      if (used >= limit) throw new HttpError(429, QUOTA_USED_UP);
      if (used + want > limit)
        throw new HttpError(
          429,
          bound
            ? `${UNKNOWN_LENGTH}; sie könnte bis zu ${Math.ceil(want / 60)} Minuten lang sein, dir bleiben noch ${minutesText(limit - used)} von ${minutes} Minuten in diesem Monat. ${CONVERT}`
            : `Deine Transkriptionsminuten reichen für diese Aufnahme nicht (noch ${minutesText(limit - used)} von ${minutes} Minuten in diesem Monat, benötigt ${Math.ceil(want / 60)}).`,
        );
    }
    const reservation = { id: randomUUID(), userId: user.id, month: usageMonth(now), seconds: want };
    await orm.insert(transcriptionReservationsTable).values({
      id: reservation.id,
      user_id: user.id,
      month: reservation.month,
      seconds: want,
      at: now,
      expires: now + Math.max(60_000, ttlMs),
    });
    return reservation;
  });
}

// The request is done: the real duration counts (in the reservation's month).
export async function settleTranscription(reservation: TranscriptionReservation, seconds: number) {
  const real = Math.max(0, Math.ceil(Number.isFinite(seconds) ? seconds : reservation.seconds));
  await transaction(async () => {
    await lockFor(`transcription:${reservation.userId}`);
    await orm.delete(transcriptionReservationsTable).where(eq(transcriptionReservationsTable.id, reservation.id));
    // The account may be gone meanwhile (deleted, merged).
    if (!(await orm.select({ one: sql`1` }).from(usersTable).where(eq(usersTable.id, reservation.userId)).limit(1)).length) return;
    const usage = transcriptionUsageTable;
    await orm
      .insert(usage)
      .values({ user_id: reservation.userId, month: reservation.month, seconds: real, requests: 1 })
      .onConflictDoUpdate({
        target: [usage.user_id, usage.month],
        set: { seconds: sql`${usage.seconds} + excluded.seconds`, requests: sql`${usage.requests} + 1` },
      });
  });
  // The instance's statistics (modules/admin/comms-counters.ts): seconds per day only.
  await (await import("@/modules/admin/comms-counters")).noteTranscriptionSeconds(real).catch(() => {
    console.warn("Failed to update transcription statistics");
  });
}

// The request failed: nothing counts.
export async function releaseTranscription(reservation: TranscriptionReservation) {
  await orm.delete(transcriptionReservationsTable).where(eq(transcriptionReservationsTable.id, reservation.id));
}

// For the administration: the seconds of the current month per account.
export async function transcriptionUsageByUser(now = Date.now()) {
  return new Map(
    (await orm
      .select({ user_id: transcriptionUsageTable.user_id, seconds: transcriptionUsageTable.seconds })
      .from(transcriptionUsageTable)
      .where(eq(transcriptionUsageTable.month, usageMonth(now)))).map((r) => [r.user_id, Number(r.seconds)]),
  );
}

// Texts for the transcription minutes (#817, lib/transcription-quota.ts):
// the recording dialog, the meeting block and Settings → Speicher & KI.
// No server imports.
import type { TranscriptionQuotaView } from "./transcription-quota";

// The longest recording Flowplan takes at all (lib/transcribe.ts
// TRANSCRIBE_MAX_SECONDS): two hours.
export const MAX_RECORDING_MINUTES = 120;

type T = (de: string, en: string) => string;
export type TranscriptionQuotaInfo = Pick<TranscriptionQuotaView, "minutes" | "usedSeconds" | "leftSeconds" | "recordingMaxSeconds" | "live" | "admin" | "resetAt">;

const minutes = (seconds: number) => Math.floor(Math.max(0, seconds) / 60);

// "42 von 60 Minuten übrig" / "unbegrenzt"; null without a limit.
export function minutesLeftText(q: TranscriptionQuotaInfo, t: T): string | null {
  if (q.leftSeconds === null) return null;
  const left = minutes(q.leftSeconds);
  return t(`Noch ${left} von ${q.minutes} Transkriptionsminuten diesen Monat`, `${left} of ${q.minutes} transcription minutes left this month`);
}
export const minutesUsedUp = (q: TranscriptionQuotaInfo | null | undefined) => !!q && q.leftSeconds !== null && q.leftSeconds < 1;

// The share used (0–1), null without a limit.
export const minutesShare = (q: TranscriptionQuotaInfo) => (q.minutes ? Math.min(1, q.usedSeconds / (q.minutes * 60)) : null);
export const usedMinutesText = (q: TranscriptionQuotaInfo, t: T) =>
  q.minutes ? t(`${minutes(q.usedSeconds)} von ${q.minutes} Minuten`, `${minutes(q.usedSeconds)} of ${q.minutes} minutes`) : t(`${minutes(q.usedSeconds)} Minuten · unbegrenzt`, `${minutes(q.usedSeconds)} minutes · unlimited`);

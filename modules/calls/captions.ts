// Live captions in a call (calls package) – through the own server's
// Whisper only, never an external service: the instance's speech
// recognition for calls (modules/shared/call-transcription.ts) must resolve to
// "local" (CALLS_WHISPER_URL, or the instance's WHISPER_URL without a key).
//
//   Switching   anyone in the call switches them on (guests too) or off;
//               everyone sees "Untertitel an" while they are. Each person
//               can hide them on their own screen (the browser keeps that).
//   Pipeline    while they are on, each speaker's browser sends short
//               chunks of its own microphone (cut at a pause after about
//               1.5 s of speech, at most about 3 s, only when something was
//               said: modules/calls/caption-chunker.ts) to the own server
//               (POST /api/calls/caption); the text goes to everyone in
//               the call (in their breakout room) with the speaker's name
//               as a "caption" event. Nothing is stored – neither the
//               audio nor the text; captions are gone with the call.
//   Speed       (#1316) captions have their own lane to the service
//               (modules/calls/caption-lane.ts: own slots, too old chunks
//               dropped, only a speaker's newest waiting chunk kept) and
//               their own, smaller model: CALLS_CAPTION_MODEL (default
//               faster-whisper "base"; the transcripts' model when the
//               service does not have it).
//   Not here    in end-to-end encrypted spaces (the server would hear what
//               it must not), where the workspace has the AI switched off,
//               where live transcription is switched off
//               (MEETING_LIVE_TRANSCRIPTION=off) – and without a local
//               Whisper.
//   Limits      the speaker's transcription minutes (modules/transcription/transcription-
//               quota.ts; a guest's count against who switched the
//               captions on), their right to live transcription, and a
//               rate per speaker and per call.
export type { CaptionsState } from "@/modules/document-model/call-view";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, eq } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { callMembersTable } from "@/modules/platform/db-schema/call-members";
import { callsTable } from "@/modules/platform/db-schema/calls";
import { usersTable } from "@/modules/platform/db-schema/users";
import type { Identity } from "@/modules/shared/types";
import { allow } from "@/modules/platform/action-limits";
import { deliver } from "./hub";
import { LOCAL_MODEL, type Transcriber } from "@/modules/shared/call-transcription";
import { captionRecordedAt, inCaptionLane } from "./caption-lane";
import { announce, participant, type CallRow } from "./store";
import { captionsAvailable, localCaptioner, stored } from "./captions-state";
export { captionsAvailable, captionsOf, localCaptioner } from "./captions-state";

export const CAPTION_MAX_BYTES = 32 * 1024;
export const CAPTION_TEXT_MAX = 500;
// At most this many chunks per speaker and per call in a minute (a chunk
// is 1.5 to 3 seconds of speech).
export const CAPTION_RATE_SPEAKER = 45;
export const CAPTION_RATE_CALL = 360;
export const CAPTION_TEXTS = {
  unavailable: "Untertitel gibt es hier nicht: Sie brauchen die eigene Spracherkennung des Servers, eingeschaltete KI und keinen verschlüsselten Bereich.",
  off: "Die Untertitel sind aus.",
  notAllowed: "Live-Transkription ist für dich nicht freigeschaltet.",
  tooMany: "Zu viele Untertitel in kurzer Zeit.",
  tooLarge: "Dieser Abschnitt ist zu lang.",
} as const;

// On or off for everyone (anyone in the call; `who`: an account or a guest).
export async function switchCaptions(row: CallRow, who: { id: string | null; name: string }, on: boolean, now = Date.now()) {
  if (on && !(await captionsAvailable(row))) throw new HttpError(409, CAPTION_TEXTS.unavailable);
  if (on === !!stored(row)) return { ok: true };
  await orm
    .update(callsTable)
    .set({ captions: on ? JSON.stringify({ by: who.name.slice(0, 200), byId: who.id, at: now }) : null })
    .where(eq(callsTable.id, row.id));
  // Raw: the whole row (SELECT *) goes to announce() and the call view.
  const fresh = await one<CallRow>("SELECT * FROM calls WHERE id=?", row.id);
  if (fresh) await announce(fresh);
  return { ok: true };
}
export async function setCaptions(user: Identity, callId: string, clientId: string, on: boolean) {
  const { row } = await participant(user, callId, clientId);
  return await switchCaptions(row, { id: user.id, name: user.name }, on);
}

// The captions' model: CALLS_CAPTION_MODEL (default faster-whisper "base":
// a few times faster than "small" on a CPU), then the transcripts' model –
// alone once the service said it does not have the captions' one (404, as
// speaches answers for a model it has not downloaded), for ten minutes.
export const CAPTION_MODEL = "Systran/faster-whisper-base";
const MISSING_MS = 10 * 60_000;
const captionRuntime: typeof globalThis & { flowplanCaptionModels?: Map<string, number> } = globalThis;
const missingModels = captionRuntime.flowplanCaptionModels ??= new Map();
export function captionModels(whisper: Pick<Transcriber, "url" | "model">, env: Record<string, string | undefined> = process.env, now = Date.now()): string[] {
  const wanted = env.CALLS_CAPTION_MODEL?.trim() || CAPTION_MODEL;
  const fallback = whisper.model || LOCAL_MODEL;
  if (wanted === fallback) return [wanted];
  return (missingModels.get(`${whisper.url} ${wanted}`) ?? 0) > now ? [fallback] : [wanted, fallback];
}
export const captionModelMissing = (whisper: Pick<Transcriber, "url">, model: string, now = Date.now()) => {
  missingModels.set(`${whisper.url} ${model}`, now + MISSING_MS);
};
const missingCaptionModel = z.object({ detail: z.string().regex(/^HTTP 404\b/) });

export const captionInput = z.object({
  audio: z.string().min(1).max(Math.ceil((CAPTION_MAX_BYTES * 4) / 3) + 8),
  mime: z.string().regex(/^audio\/(webm|ogg|mp4)(;\s*codecs=[\w.]+)?$/).default("audio/webm"),
  // How old the chunk is when the browser sends it: milliseconds since its
  // speech ended (modules/calls/caption-lane.ts captionRecordedAt).
  age: z.number().int().min(0).max(3_600_000).optional(),
});
// One chunk of a speaker's microphone: its text to everyone in the call
// (in the speaker's room). `speaker.id`: the account or guest id the others
// know them by; `quota`: whose minutes it counts against.
export async function captionChunk(row: CallRow, speaker: { id: string; name: string; room: number }, quota: { id: string; isAdmin?: boolean } | null, body: Parameters<typeof captionInput.parse>[0], now = Date.now()) {
  const b = captionInput.parse(body);
  const state = stored(row);
  if (!state) throw new HttpError(409, CAPTION_TEXTS.off);
  const whisper = await localCaptioner();
  if (!whisper || !(await captionsAvailable(row))) throw new HttpError(409, CAPTION_TEXTS.unavailable);
  if (quota) {
    const { transcriptionLimits } = await import("@/modules/transcription/transcription-quota");
    if (!(await transcriptionLimits({ id: quota.id, isAdmin: !!quota.isAdmin })).live) throw new HttpError(403, CAPTION_TEXTS.notAllowed);
  }
  const bytes = Buffer.from(b.audio, "base64");
  if (!bytes.length) throw new HttpError(400, "Ungültige Eingabe.");
  if (bytes.length > CAPTION_MAX_BYTES) throw new HttpError(413, CAPTION_TEXTS.tooLarge);
  if (!allow(`caption:${row.id}:${speaker.id}`, CAPTION_RATE_SPEAKER, 60_000, now) || !allow(`caption-call:${row.id}`, CAPTION_RATE_CALL, 60_000, now))
    throw new HttpError(429, CAPTION_TEXTS.tooMany);
  const { transcribe } = await import("@/modules/transcription/transcribe");
  const mime = b.mime.split(";")[0];
  const audio = new Blob([new Uint8Array(bytes)], { type: mime });
  const language = await captionLanguage(row.workspace_id);
  // In the captions' lane: a chunk too old by its turn is dropped (and costs no minutes).
  const outcome = await inCaptionLane(`${row.id}:${speaker.id}`, captionRecordedAt(b.age, now), async () => {
    const models = captionModels(whisper);
    for (const [i, model] of models.entries()) {
      try {
        return await transcribe(audio, `caption.${mime.split("/")[1]}`, {
          endpoint: { url: whisper.url, model },
          lane: "caption",
          ...(!!language && { language }),
          ...(!!quota && { user: { id: quota.id, isAdmin: !!quota.isAdmin }, checkLength: false }),
        });
      } catch (error) {
        if (i === models.length - 1 || !missingCaptionModel.safeParse(error).success) throw error;
        captionModelMissing(whisper, model);
      }
    }
    throw new HttpError(409, CAPTION_TEXTS.unavailable);
  });
  if (!outcome.done) return { ok: true, text: "", dropped: outcome.dropped };
  const text = outcome.value.text.replace(/\s+/g, " ").trim().slice(0, CAPTION_TEXT_MAX);
  if (!text) return { ok: true, text: "" };
  const payload = { type: "caption", from: speaker.id, name: speaker.name.slice(0, 200), text, at: now };
  // Breakout rooms: only the speaker's room hears it (guests sit in the main room).
  if (row.breakout) {
    for (const m of await orm.select({ user_id: callMembersTable.user_id }).from(callMembersTable).where(and(eq(callMembersTable.call_id, row.id), eq(callMembersTable.room, speaker.room)))) deliver({ callId: row.id, to: m.user_id, payload });
    if (speaker.room === 0) {
      const { extraParticipants } = await import("./extras");
      for (const g of await extraParticipants(row.id)) deliver({ callId: row.id, to: g.id, payload });
    }
  } else deliver({ callId: row.id, payload });
  return { ok: true, text };
}
// The workspace's only meeting language, when it has exactly one (the
// instance's WHISPER_LANGUAGE still goes first, modules/transcription/transcribe.ts).
async function captionLanguage(workspaceId: string) {
  try {
    const { meetingSettings } = await import("@/modules/meetings/meetings");
    const { languages } = await meetingSettings(workspaceId);
    return languages.length === 1 ? languages[0] : undefined;
  } catch {
    return undefined;
  }
}
export async function memberCaption(user: Identity, callId: string, clientId: string, body: Parameters<typeof captionChunk>[3]) {
  const { row, member, device } = await participant(user, callId, clientId);
  // Who speaks: their main device (an added one is muted by design).
  if (device || !member.speaker) throw new HttpError(403, CAPTION_TEXTS.notAllowed);
  return await captionChunk(row, { id: user.id, name: user.name, room: Number(member.room) || 0 }, { id: user.id, isAdmin: !!user.isAdmin }, body);
}
// A guest's chunk counts against who switched the captions on (a guest
// did: who started the call).
export async function guestCaption(row: CallRow, guest: { id: string; name: string }, body: Parameters<typeof captionChunk>[3]) {
  const byId = stored(row)?.byId ?? row.started_by;
  const quota = byId ? (await orm.select({ id: usersTable.id }).from(usersTable).where(and(eq(usersTable.id, byId), eq(usersTable.disabled, 0))).limit(1))[0] : undefined;
  if (!quota) throw new HttpError(409, CAPTION_TEXTS.off);
  return await captionChunk(row, { id: guest.id, name: guest.name, room: 0 }, { id: quota.id, isAdmin: false }, body);
}

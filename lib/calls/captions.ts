// Live captions in a call (calls package): recognised on the speaker's own
// device where it can (#1481, lib/calls/device-captions.ts – text instead of
// sound), otherwise here, through the own server's Whisper only, never an
// external service: the instance's speech
// recognition for calls (lib/calls/transcription.ts) must resolve to
// "local" (CALLS_WHISPER_URL, or the instance's WHISPER_URL without a key).
//
//   Switching   anyone in the call switches them on (guests too) or off;
//               everyone sees "Untertitel an" while they are. Each person
//               can hide them on their own screen (the browser keeps that).
//   Pipeline    while they are on, each speaker's browser sends short
//               chunks of its own microphone (cut at a pause after about
//               1.5 s of speech, at most about 3 s, only when something was
//               said: lib/calls/caption-chunker.ts) to the own server
//               (POST /api/calls/caption); the text goes to everyone in
//               the call (in their breakout room) with the speaker's name
//               as a "caption" event. Nothing is stored – neither the
//               audio nor the text; captions are gone with the call.
//   Speed       (#1316) captions have their own lane to the service
//               (lib/calls/caption-lane.ts: own slots, too old chunks
//               dropped, only a speaker's newest waiting chunk kept) and
//               their own, smaller model: CALLS_CAPTION_MODEL (default
//               faster-whisper "base"; the transcripts' model when the
//               service does not have it).
//   Not here    in end-to-end encrypted spaces (the server would hear what
//               it must not; captions there come from devices only),
//               where the workspace has the AI switched off,
//               where live transcription is switched off
//               (MEETING_LIVE_TRANSCRIPTION=off) – and without a local
//               Whisper.
//   Limits      the speaker's transcription minutes (lib/transcription-
//               quota.ts; a guest's count against who switched the
//               captions on), their right to live transcription, and a
//               rate per speaker and per call.
import { z } from "zod";
import { HttpError } from "../auth";
import { all, one, run } from "../db";
import type { Identity } from "../types";
import { allow } from "../action-limits";
import { deliver } from "./hub";
import { callTranscriber, LOCAL_MODEL, type Transcriber } from "./transcription";
import { captionRecordedAt, inCaptionLane } from "./caption-lane";
import { CAPTION_TEXT_MAX } from "./caption-lines";
import { announce, contextOf, participant, type CallRow } from "./store";

export type CaptionsState = { by: string; at: number };
// About five seconds of Opus at 24 kbit/s with the container around it.
export const CAPTION_MAX_BYTES = 32 * 1024;
// At most this many chunks per speaker and per call in a minute (a chunk
// is 1.5 to 3 seconds of speech).
export const CAPTION_RATE_SPEAKER = 45;
export const CAPTION_RATE_CALL = 360;
export const CAPTION_TEXTS = {
  unavailable: "Untertitel gibt es hier gerade nicht: Sie brauchen eingeschaltete KI und die eigene Spracherkennung des Servers oder ein Gerät im Anruf, das Sprache selbst erkennt.",
  off: "Die Untertitel sind aus.",
  notAllowed: "Live-Transkription ist für dich nicht freigeschaltet.",
  tooMany: "Zu viele Untertitel in kurzer Zeit.",
  tooLarge: "Dieser Abschnitt ist zu lang.",
  // Text from a device (lib/calls/device-captions.ts).
  cipherNeeded: "In verschlüsselten Bereichen sind Untertitel verschlüsselt.",
  plainNeeded: "Hier sind Untertitel nicht verschlüsselt.",
  oldKey: "Der Schlüssel des Bereichs hat sich geändert.",
} as const;

type Stored = { by: string; byId: string | null; at: number };
function stored(row: Pick<CallRow, "captions">): Stored | null {
  if (!row.captions) return null;
  try {
    const c = JSON.parse(row.captions) as Partial<Stored>;
    return typeof c.by === "string" && typeof c.at === "number" ? { by: c.by, byId: typeof c.byId === "string" ? c.byId : null, at: c.at } : null;
  } catch {
    return null;
  }
}
export const captionsOf = (row: Pick<CallRow, "captions">): CaptionsState | null => {
  const s = stored(row);
  return s ? { by: s.by, at: s.at } : null;
};

// The local Whisper for captions, or null (an external service never).
export async function localCaptioner() {
  const { instanceSettings } = await import("../instance-settings");
  const transcriber = callTranscriber((await instanceSettings()).callTranscription);
  return transcriber?.kind === "local" ? transcriber : null;
}
// Whether the context is in an end-to-end encrypted space.
export async function encryptedContext(row: CallRow) {
  const { isEncryptedPage, encryptedSpace } = await import("../e2ee-server");
  const context = contextOf(row);
  if (context.kind === "page") return await isEncryptedPage(await one<{ space_id: string }>("SELECT space_id FROM pages WHERE id=?", context.id));
  if (context.kind === "channel" || context.kind === "direct") {
    const channel = await one<{ space_id: string | null }>("SELECT space_id FROM chat_channels WHERE id=?", context.id);
    return !!(await encryptedSpace(channel?.space_id));
  }
  if (context.kind === "meeting") {
    const m = await one<{ space_id: string | null; page_id: string | null }>("SELECT space_id,page_id FROM sched_meetings WHERE id=?", context.id);
    if (await encryptedSpace(m?.space_id)) return true;
    return m?.page_id ? await isEncryptedPage(await one<{ space_id: string }>("SELECT space_id FROM pages WHERE id=?", m.page_id)) : false;
  }
  return true;
}
// Whether the server may recognise a speaker's sound in this call.
export async function serverCaptions(row: CallRow) {
  const { liveEnabled } = await import("../transcription-quota");
  const { moduleOffIn } = await import("../workspace-modules");
  if (!liveEnabled() || !(await localCaptioner())) return false;
  if (await moduleOffIn("ai", row.workspace_id)) return false;
  return !(await encryptedContext(row));
}

// On or off for everyone (anyone in the call; `who`: an account or a guest).
export async function switchCaptions(row: CallRow, who: { id: string | null; name: string }, on: boolean, now = Date.now()) {
  if (on && !(await (await import("./device-captions")).captionsAvailable(row))) throw new HttpError(409, CAPTION_TEXTS.unavailable);
  if (on === !!stored(row)) return { ok: true };
  await run("UPDATE calls SET captions=? WHERE id=?", on ? JSON.stringify({ by: who.name.slice(0, 200), byId: who.id, at: now }) : null, row.id);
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
const missingModels = (globalThis as typeof globalThis & { flowplanCaptionModels?: Map<string, number> }).flowplanCaptionModels ??= new Map();
export function captionModels(whisper: Pick<Transcriber, "url" | "model">, env: Record<string, string | undefined> = process.env, now = Date.now()): string[] {
  const wanted = env.CALLS_CAPTION_MODEL?.trim() || CAPTION_MODEL;
  const fallback = whisper.model || LOCAL_MODEL;
  if (wanted === fallback) return [wanted];
  return (missingModels.get(`${whisper.url} ${wanted}`) ?? 0) > now ? [fallback] : [wanted, fallback];
}
export const captionModelMissing = (whisper: Pick<Transcriber, "url">, model: string, now = Date.now()) => void missingModels.set(`${whisper.url} ${model}`, now + MISSING_MS);
const notThere = (error: unknown) => !!error && typeof error === "object" && /^HTTP 404\b/.test(String((error as { detail?: unknown }).detail ?? ""));

export const captionInput = z.object({
  audio: z.string().min(1).max(Math.ceil((CAPTION_MAX_BYTES * 4) / 3) + 8),
  mime: z.string().regex(/^audio\/(webm|ogg|mp4)(;\s*codecs=[\w.]+)?$/).default("audio/webm"),
  // How old the chunk is when the browser sends it: milliseconds since its
  // speech ended (lib/calls/caption-lane.ts captionRecordedAt).
  age: z.number().int().min(0).max(3_600_000).optional(),
});
// One chunk of a speaker's microphone: its text to everyone in the call
// (in the speaker's room). `speaker.id`: the account or guest id the others
// know them by; `quota`: whose minutes it counts against.
export async function captionChunk(row: CallRow, speaker: { id: string; name: string; room: number }, quota: { id: string; isAdmin?: boolean } | null, body: unknown, now = Date.now()) {
  const b = captionInput.parse(body);
  const state = stored(row);
  if (!state) throw new HttpError(409, CAPTION_TEXTS.off);
  const whisper = await localCaptioner();
  if (!whisper || !(await serverCaptions(row))) throw new HttpError(409, CAPTION_TEXTS.unavailable);
  if (quota) {
    const { transcriptionLimits } = await import("../transcription-quota");
    if (!(await transcriptionLimits({ id: quota.id, isAdmin: !!quota.isAdmin })).live) throw new HttpError(403, CAPTION_TEXTS.notAllowed);
  }
  const bytes = Buffer.from(b.audio, "base64");
  if (!bytes.length) throw new HttpError(400, "Ungültige Eingabe.");
  if (bytes.length > CAPTION_MAX_BYTES) throw new HttpError(413, CAPTION_TEXTS.tooLarge);
  if (!allow(`caption:${row.id}:${speaker.id}`, CAPTION_RATE_SPEAKER, 60_000, now) || !allow(`caption-call:${row.id}`, CAPTION_RATE_CALL, 60_000, now))
    throw new HttpError(429, CAPTION_TEXTS.tooMany);
  const { transcribe } = await import("../transcribe");
  const mime = b.mime.split(";")[0];
  const audio = new Blob([new Uint8Array(bytes)], { type: mime });
  const language = await callLanguage(row.workspace_id);
  // In the captions' lane: a chunk too old by its turn is dropped (and costs no minutes).
  const outcome = await inCaptionLane(`${row.id}:${speaker.id}`, captionRecordedAt(b.age, now), async () => {
    const models = captionModels(whisper);
    for (const [i, model] of models.entries()) {
      try {
        return await transcribe(audio, `caption.${mime.split("/")[1]}`, {
          endpoint: { url: whisper.url, model },
          lane: "caption",
          ...(language ? { language } : {}),
          detect: true,
          ...(quota ? { user: { id: quota.id, isAdmin: !!quota.isAdmin }, checkLength: false } : {}),
        });
      } catch (error) {
        if (i === models.length - 1 || !notThere(error)) throw error;
        captionModelMissing(whisper, model);
      }
    }
    throw new HttpError(409, CAPTION_TEXTS.unavailable);
  });
  if (!outcome.done) return { ok: true, text: "", dropped: outcome.dropped };
  const text = outcome.value.text.replace(/\s+/g, " ").trim().slice(0, CAPTION_TEXT_MAX);
  if (!text) return { ok: true, text: "" };
  await deliverCaption(row, speaker, { type: "caption", from: speaker.id, name: speaker.name.slice(0, 200), text, at: now });
  return { ok: true, text };
}
// A caption to everyone in the speaker's room.
export async function deliverCaption(row: CallRow, speaker: { room: number }, payload: Record<string, unknown>) {
  // Breakout rooms: only the speaker's room hears it (guests sit in the main room).
  if (row.breakout) {
    for (const m of await all<{ user_id: string }>("SELECT user_id FROM call_members WHERE call_id=? AND room=?", row.id, speaker.room)) deliver({ callId: row.id, to: m.user_id, payload });
    if (speaker.room === 0) {
      const { extraParticipants } = await import("./extras");
      for (const g of await extraParticipants(row.id)) deliver({ callId: row.id, to: g.id, payload });
    }
  } else deliver({ callId: row.id, payload });
}
// The workspace's only meeting language, when it has exactly one (the
// instance's WHISPER_LANGUAGE still goes first, lib/transcribe.ts). Without
// one the service detects the language – also for recordings and clips (#1632).
export async function callLanguage(workspaceId: string) {
  try {
    const { meetingSettings } = await import("../meetings");
    const { languages } = await meetingSettings(workspaceId);
    return languages.length === 1 ? languages[0] : undefined;
  } catch {
    return undefined;
  }
}
export async function memberCaption(user: Identity, callId: string, clientId: string, body: unknown): Promise<{ ok: boolean; text?: string; dropped?: string }> {
  const { row, member, device } = await participant(user, callId, clientId);
  // Who speaks: their main device (an added one is muted by design).
  if (device || !member.speaker) throw new HttpError(403, CAPTION_TEXTS.notAllowed);
  const speaker = { id: user.id, name: user.name, room: Number(member.room) || 0 };
  const own = await import("./device-captions");
  if (own.isDeviceCaption(body)) return await own.deviceCaption(row, speaker, body);
  return await captionChunk(row, speaker, { id: user.id, isAdmin: !!user.isAdmin }, body);
}
// A guest's chunk counts against who switched the captions on (a guest
// did: who started the call).
export async function guestCaption(row: CallRow, guest: { id: string; name: string }, body: unknown) {
  const own = await import("./device-captions");
  if (own.isDeviceCaption(body)) return await own.deviceCaption(row, { id: guest.id, name: guest.name, room: 0 }, body);
  const byId = stored(row)?.byId ?? row.started_by;
  const quota = byId ? await one<{ id: string }>("SELECT id FROM users WHERE id=? AND disabled=0", byId) : undefined;
  if (!quota) throw new HttpError(409, CAPTION_TEXTS.off);
  return await captionChunk(row, { id: guest.id, name: guest.name, room: 0 }, { id: quota.id, isAdmin: false }, body);
}

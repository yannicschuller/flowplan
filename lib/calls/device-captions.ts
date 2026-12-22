// Captions recognised on the speaker's device (#1481, docs/specs/
// device-captions.md): the device – through the native apps' bridge
// (lib/native-speech.ts) or an app that runs the call itself – sends text
// instead of sound, and the server passes it on.
//
//   Ordinary spaces    { text }: to everyone in the call as the same
//                      "caption" event the server's own recognition gives
//                      (lib/calls/captions.ts), so every client shows both
//                      alike.
//   Encrypted spaces   { id, cipher }: encrypted in the browser with the
//                      space's key (lib/e2ee.ts encryptCaption), relayed as
//                      it is. Neither sound nor plain text is taken there.
//   Kept               nowhere: not stored, not logged, not counted against
//                      transcription minutes.
//   Limits             the length, and a rate per speaker and per call,
//                      apart from those of the server's recognition.
//
// Captions can be on without the server's Whisper as long as someone who
// may speak has a device that recognises speech; clients say so in their
// media state (`speech`, lib/calls/store.ts mediaSchema).
import { z } from "zod";
import { HttpError } from "../auth";
import { allow } from "../action-limits";
import { all, one } from "../db";
import { CAPTION_TEXT_MAX, cleanCaption } from "./caption-lines";
import { CAPTION_TEXTS, captionsOf, deliverCaption, encryptedContext, serverCaptions, type CaptionsState } from "./captions";
import { contextOf, type CallRow } from "./store";

// CAPTION_TEXT_MAX characters are at most three times as many bytes in
// UTF-8; with the IV, the tag, base64 and the JSON around it.
export const CAPTION_CIPHER_MAX = 2_200;
// A line comes about every three seconds of speech.
export const CAPTION_TEXT_RATE_SPEAKER = 60;
export const CAPTION_TEXT_RATE_CALL = 600;

const cipherText = z
  .string()
  .max(CAPTION_CIPHER_MAX)
  .refine((value) => {
    try {
      const c = JSON.parse(value) as { v?: unknown; d?: unknown };
      return Object.keys(c).length === 2 && Number.isInteger(c.v) && Number(c.v) > 0 && typeof c.d === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(c.d);
    } catch {
      return false;
    }
  });
export const deviceCaptionInput = z.union([z.strictObject({ text: z.string().min(1).max(CAPTION_TEXT_MAX) }), z.strictObject({ id: z.uuid(), cipher: cipherText })]);
// Whether a request to /api/calls/caption carries text instead of sound.
export const isDeviceCaption = (body: unknown) => !!body && typeof body === "object" && ("text" in body || "cipher" in body);

// The space whose key the captions of an encrypted call use.
async function captionSpace(row: CallRow) {
  const { encryptedSpace } = await import("../e2ee-server");
  const context = contextOf(row);
  const ofPage = async (id: string | null | undefined) => (id ? await encryptedSpace((await one<{ space_id: string }>("SELECT space_id FROM pages WHERE id=?", id))?.space_id) : null);
  if (context.kind === "page") return await ofPage(context.id);
  if (context.kind === "meeting") {
    const m = await one<{ space_id: string | null; page_id: string | null }>("SELECT space_id,page_id FROM sched_meetings WHERE id=?", context.id);
    return (await encryptedSpace(m?.space_id)) ?? (await ofPage(m?.page_id));
  }
  return await encryptedSpace((await one<{ space_id: string | null }>("SELECT space_id FROM chat_channels WHERE id=?", context.id))?.space_id);
}

// Whether someone who may speak has a device that recognises speech.
async function anyDevice(row: CallRow) {
  const speaks = (media: string | null) => {
    try {
      return (JSON.parse(media || "{}") as { speech?: unknown }).speech === true;
    } catch {
      return false;
    }
  };
  if ((await all<{ media: string | null }>("SELECT media FROM call_members WHERE call_id=? AND speaker>0", row.id)).some((m) => speaks(m.media))) return true;
  const { extraParticipants } = await import("./extras");
  return (await extraParticipants(row.id)).some((p) => p.media.speech === true);
}
const aiOff = async (row: CallRow) => await (await import("../workspace-modules")).moduleOffIn("ai", row.workspace_id);

// Whether captions can be switched on in this call at all.
export async function captionsAvailable(row: CallRow) {
  if (await serverCaptions(row)) return true;
  return !(await aiOff(row)) && (await anyDevice(row));
}

// What the call's view says about captions (lib/calls/call-features.ts).
// An encrypted call says it in `captionInfo.encrypted` only: a tab from
// before device captions knows `captions` alone and would answer with its
// microphone's sound, which must never leave an encrypted space.
export type CaptionInfo = {
  // The server's own recognition can take a speaker's sound here.
  server: boolean;
  encrypted: { spaceId: string | null; captions: CaptionsState | null; available: boolean } | null;
};
export type CaptionView = { captions: CaptionsState | null; captionsAvailable: boolean; captionInfo: CaptionInfo };
export async function captionView(row: CallRow): Promise<CaptionView> {
  if (await encryptedContext(row)) {
    const encrypted = { spaceId: (await captionSpace(row))?.id ?? null, captions: captionsOf(row), available: await captionsAvailable(row) };
    return { captions: null, captionsAvailable: false, captionInfo: { server: false, encrypted } };
  }
  const server = await serverCaptions(row);
  return { captions: captionsOf(row), captionsAvailable: server || (await captionsAvailable(row)), captionInfo: { server, encrypted: null } };
}

// One line a speaker's device recognised, to everyone in the call (in the
// speaker's room). `speaker.id`: as the others know them.
export async function deviceCaption(row: CallRow, speaker: { id: string; name: string; room: number }, body: unknown, now = Date.now()) {
  const b = deviceCaptionInput.parse(body);
  if (!captionsOf(row)) throw new HttpError(409, CAPTION_TEXTS.off);
  if (await aiOff(row)) throw new HttpError(409, CAPTION_TEXTS.unavailable);
  const encrypted = await encryptedContext(row);
  if (encrypted !== "cipher" in b) throw new HttpError(400, encrypted ? CAPTION_TEXTS.cipherNeeded : CAPTION_TEXTS.plainNeeded);
  if (!allow(`caption-text:${row.id}:${speaker.id}`, CAPTION_TEXT_RATE_SPEAKER, 60_000, now) || !allow(`caption-text-call:${row.id}`, CAPTION_TEXT_RATE_CALL, 60_000, now))
    throw new HttpError(429, CAPTION_TEXTS.tooMany);
  const from = { type: "caption", from: speaker.id, name: speaker.name.slice(0, 200), at: now };
  if ("cipher" in b) {
    // Like an encrypted page (lib/e2ee-server.ts): the current key only, and
    // none while it waits to be renewed after someone left the space.
    const space = await captionSpace(row);
    if (!space) throw new HttpError(409, CAPTION_TEXTS.unavailable);
    if (space.rotate_pending || (JSON.parse(b.cipher) as { v: number }).v !== space.key_version) throw new HttpError(409, CAPTION_TEXTS.oldKey);
    await deliverCaption(row, speaker, { ...from, id: b.id, cipher: b.cipher });
    return { ok: true };
  }
  const text = cleanCaption(b.text);
  if (text) await deliverCaption(row, speaker, { ...from, text });
  return { ok: true };
}

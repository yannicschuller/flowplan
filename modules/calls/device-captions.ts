// Captions recognised on the speaker's device (#1481, docs/specs/
// device-captions.md): the device – through the native apps' bridge
// (modules/ui/native-speech.ts) or an app that runs the call itself – sends text
// instead of sound, and the server passes it on.
//
//   Ordinary spaces    { text }: to everyone in the call as the same
//                      "caption" event the server's own recognition gives
//                      (modules/calls/captions.ts), so every client shows both
//                      alike.
//   Encrypted spaces   { id, cipher }: encrypted in the browser with the
//                      space's key (modules/auth/e2ee.ts encryptCaption), relayed as
//                      it is. Neither sound nor plain text is taken there.
//   Kept               nowhere: not stored, not logged, not counted against
//                      transcription minutes.
//   Limits             the length, and a rate per speaker and per call,
//                      apart from those of the server's recognition.
//
// Captions can be on without the server's Whisper as long as someone who
// may speak has a device that recognises speech; clients say so in their
// media state (`speech`, modules/calls/store.ts mediaSchema).
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { storedObject } from "@/modules/shared/stored-object";
import { CAPTION_TEXT_MAX, cleanCaption } from "./caption-lines";
import { CAPTION_TEXTS, deliverCaption } from "./caption-delivery";
import { captionsAiOff, captionsOf, captionSpace, encryptedContext } from "./captions-state";
import type { CallRow } from "./store";
export { captionsAvailable, captionView } from "./captions-state";
export type { CaptionInfo, CaptionView } from "@/modules/document-model/call-view";

// CAPTION_TEXT_MAX characters are at most three times as many bytes in
// UTF-8; with the IV, the tag, base64 and the JSON around it.
export const CAPTION_CIPHER_MAX = 2_200;
// A line comes about every three seconds of speech.
export const CAPTION_TEXT_RATE_SPEAKER = 60;
export const CAPTION_TEXT_RATE_CALL = 600;

// Of modules/auth/e2ee.ts: the key's version and the encrypted bytes.
const cipherParts = z.strictObject({ v: z.number().int().positive(), d: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/) });
const cipherText = z
  .string()
  .max(CAPTION_CIPHER_MAX)
  .refine((value) => {
    try {
      return cipherParts.safeParse(JSON.parse(value)).success;
    } catch {
      return false;
    }
  });
export const deviceCaptionInput = z.union([z.strictObject({ text: z.string().min(1).max(CAPTION_TEXT_MAX) }), z.strictObject({ id: z.uuid(), cipher: cipherText })]);
// Whether a request to /api/calls/caption carries text instead of sound.
type CaptionBody = Parameters<typeof deviceCaptionInput.parse>[0];
export const isDeviceCaption = (body: CaptionBody) => {
  const members = storedObject.safeParse(body);
  return members.success && ("text" in members.data || "cipher" in members.data);
};

// One line a speaker's device recognised, to everyone in the call (in the
// speaker's room). `speaker.id`: as the others know them.
export async function deviceCaption(row: CallRow, speaker: { id: string; name: string; room: number }, body: CaptionBody, now = Date.now()) {
  const b = deviceCaptionInput.parse(body);
  if (!captionsOf(row)) throw new HttpError(409, CAPTION_TEXTS.off);
  if (await captionsAiOff(row)) throw new HttpError(409, CAPTION_TEXTS.unavailable);
  const encrypted = await encryptedContext(row);
  if (encrypted !== "cipher" in b) throw new HttpError(400, encrypted ? CAPTION_TEXTS.cipherNeeded : CAPTION_TEXTS.plainNeeded);
  if (!allow(`caption-text:${row.id}:${speaker.id}`, CAPTION_TEXT_RATE_SPEAKER, 60_000, now) || !allow(`caption-text-call:${row.id}`, CAPTION_TEXT_RATE_CALL, 60_000, now))
    throw new HttpError(429, CAPTION_TEXTS.tooMany);
  const from = { type: "caption" as const, from: speaker.id, name: speaker.name.slice(0, 200), at: now };
  if ("cipher" in b) {
    // Like an encrypted page (modules/auth/e2ee-server.ts): the current key only, and
    // none while it waits to be renewed after someone left the space.
    const space = await captionSpace(row);
    if (!space) throw new HttpError(409, CAPTION_TEXTS.unavailable);
    if (space.rotate_pending || cipherParts.parse(JSON.parse(b.cipher)).v !== space.key_version) throw new HttpError(409, CAPTION_TEXTS.oldKey);
    await deliverCaption(row, speaker, { ...from, id: b.id, cipher: b.cipher });
    return { ok: true };
  }
  const text = cleanCaption(b.text);
  if (text) await deliverCaption(row, speaker, { ...from, text });
  return { ok: true };
}

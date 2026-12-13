import { z } from "zod";
import { staging } from "@/modules/files/staging";
import { releaseStaged, reserveStaged, sweepStaged } from "@/modules/files/staging-quota";
import { HttpError } from "@/modules/platform/http-error";
import type { Identity } from "@/modules/shared/types";
import { assertMinutesLeft } from "./transcription-quota";
import { transcribe, transcribeMaxBytes } from "./transcribe";

export const TRANSCRIBE_CHUNK_BYTES = 5 * 1024 * 1024;

// The chunks wait in modules/files/staging.ts (the data folder, or the bucket in
// cluster mode, so each chunk may reach another instance): one folder per
// upload with "meta" (who, for which page) and the chunks by index.
const uploadOwner = z.object({ userId: z.string(), pageId: z.string() });
const parts = () => staging("transcribe");
const UPLOAD_TTL = 3 * 60 * 60_000;
const UPLOAD_ID = /^[A-Za-z0-9_-]{1,100}$/;
const runtime: typeof globalThis & { flowplanTranscribeSweep?: number } = globalThis;

async function readUploadMeta(uploadId: string) {
  try {
    const meta = JSON.parse(String((await parts().get(`${uploadId}/meta`)) ?? ""));
    return uploadOwner.safeParse(meta).data ?? null;
  } catch {
    return null;
  }
}

async function uploadedParts(uploadId: string) {
  const list = new Map<number, number>();
  for (const o of await parts().list(uploadId)) if (/^\d+$/.test(o.name)) list.set(Number(o.name), o.size);
  return list;
}

// Unfinished uploads are removed after three hours (looked at no more
// than once a minute).
async function sweep(now = Date.now()) {
  if (runtime.flowplanTranscribeSweep && now - runtime.flowplanTranscribeSweep < 60_000) return;
  runtime.flowplanTranscribeSweep = now;
  for (const folder of await parts().folders("").catch(() => []))
    if (now - folder.at > UPLOAD_TTL) {
      await parts().remove(folder.name);
      await releaseStaged("transcribe", folder.name);
    }
  await sweepStaged("transcribe", now - UPLOAD_TTL);
}

// One chunk of a recording, in order of `index` (0, 1, …). The upload id
// is chosen by the browser and belongs to the person who sent the first chunk.
export async function storeTranscribeChunk(user: Identity, input: { uploadId: string; pageId: string; index: number }, bytes: Uint8Array) {
  await sweep();
  if (!Number.isInteger(input.index) || input.index < 0 || input.index > 999 || !UPLOAD_ID.test(input.uploadId)) throw new HttpError(400, "Ungültige Eingabe.");
  if (!bytes.length || bytes.length > TRANSCRIBE_CHUNK_BYTES) throw new HttpError(413, "Anfrage zu groß.");
  const meta = await readUploadMeta(input.uploadId);
  if (meta && (meta.userId !== user.id || meta.pageId !== input.pageId)) throw new HttpError(403, "Keine Berechtigung.");
  // Open uploads per person and the size of this one, checked and recorded
  // in one step per person (parallel chunks and other instances take
  // turns, #495). Staged chunks also count against the room of the
  // person's notebook and meeting recordings (modules/files/staging-quota.ts).
  const fresh = !meta;
  // Minutes used up this month (#817): refused before the upload.
  if (fresh) await assertMinutesLeft(user);
  await reserveStaged(user, {
    kind: "transcribe",
    upload: input.uploadId,
    part: String(input.index),
    bytes: bytes.length,
    maxOpen: 3,
    staleAfter: UPLOAD_TTL,
    uploadMax: transcribeMaxBytes(),
  });
  try {
    if (!meta) {
      const owner = { userId: user.id, pageId: input.pageId, at: Date.now() };
      await parts().put(`${input.uploadId}/meta`, Buffer.from(JSON.stringify(owner)));
    }
    await parts().put(`${input.uploadId}/${input.index}`, bytes);
  } catch (error) {
    // A new upload that could not be written is not left open.
    if (fresh) {
      await parts().remove(input.uploadId);
      await releaseStaged("transcribe", input.uploadId);
    }
    throw error;
  }
  const have = await uploadedParts(input.uploadId);
  const total = [...have.values()].reduce((sum, n) => sum + n, 0);
  return { ok: true, received: have.size, bytes: total };
}

// Puts the chunks together and transcribes the whole recording; the chunks
// are removed in any case.
export async function finishTranscribeUpload(user: Identity, input: { uploadId: string; pageId: string; parts: number; name: string; type: string; seconds?: number }) {
  const meta = UPLOAD_ID.test(input.uploadId) ? await readUploadMeta(input.uploadId) : null;
  if (!meta || meta.userId !== user.id || meta.pageId !== input.pageId) throw new HttpError(404, "Aufnahme nicht gefunden.");
  try {
    const have = await uploadedParts(input.uploadId);
    if (input.parts < 1 || input.parts !== have.size || ![...Array(input.parts).keys()].every((i) => have.has(i)))
      throw new HttpError(400, "Die Aufnahme ist unvollständig.");
    const chunks: BlobPart[] = [];
    for (let i = 0; i < input.parts; i++) {
      const chunk = await parts().get(`${input.uploadId}/${i}`);
      if (!chunk) throw new HttpError(400, "Die Aufnahme ist unvollständig.");
      chunks.push(new Uint8Array(chunk));
    }
    const audio = new Blob(chunks, { type: input.type });
    return await transcribe(audio, input.name, { user, durationHint: input.seconds });
  } finally {
    await parts().remove(input.uploadId);
    await releaseStaged("transcribe", input.uploadId);
  }
}

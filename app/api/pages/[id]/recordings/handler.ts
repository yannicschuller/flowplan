// Audio recordings of a notebook (modules/notebooks/notebook-audio.ts).
//   GET                                        { recordings, canEdit, room, maxMs, maxBytes, chunkBytes }
//   GET ?upload=R                              { size, finished, recording? } – how much of upload R the server has
//   POST ?upload=R&offset=N&type=T  (raw bytes) { size } – one chunk (application/octet-stream)
//   POST { action: "finish", recId, name, durationMs }   { recording }
//   POST { action: "rename", recId, name }                { recording }
//   POST { action: "delete", recId }                      { ok } – into the trash with its file
//   POST { action: "discard", recId }                     { ok } – drops an unfinished upload
// The audio itself is served by /api/files/{fileId} (range requests).
import { readJsonLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import {
  deleteRecording,
  discardRecordingUpload,
  finishRecording,
  listRecordings,
  recordingUploadStatus,
  renameRecording,
  RECORDING_CHUNK_BYTES,
  storeRecordingChunk,
} from "@/modules/notebooks/notebook-audio";

const noStore = { headers: { "Cache-Control": "private, no-store" } };
type Context = { params: Promise<{ id: string }> };

function failure(cause: unknown) {
  if (cause instanceof z.ZodError || cause instanceof SyntaxError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json(
    { error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: cause instanceof HttpError ? cause.status : serverError(cause) },
  );
}

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const pageId = z.uuid().parse((await params).id);
    const upload = new URL(req.url).searchParams.get("upload");
    if (upload !== null) return Response.json(await recordingUploadStatus(user, pageId, upload), noStore);
    return Response.json(await listRecordings(user, pageId), noStore);
  } catch (e) {
    return failure(e);
  }
});

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
    const pageId = z.uuid().parse((await params).id);
    const url = new URL(req.url);
    const upload = url.searchParams.get("upload");
    if (upload !== null) {
      // The size must be known before anything is read.
      const length = req.headers.get("content-length");
      if (!length || !/^\d+$/.test(length)) throw new HttpError(411, "Die Größe der Anfrage fehlt.");
      if (Number(length) > RECORDING_CHUNK_BYTES) throw new HttpError(413, "Anfrage zu groß.");
      const bytes = new Uint8Array(await req.arrayBuffer());
      if (bytes.length > RECORDING_CHUNK_BYTES) throw new HttpError(413, "Anfrage zu groß.");
      const offset = Number(url.searchParams.get("offset"));
      return Response.json(await storeRecordingChunk(user, pageId, { recId: upload, offset, type: url.searchParams.get("type") || "" }, bytes), noStore);
    }
    const body = z.object({ action: z.enum(["finish", "rename", "delete", "discard"]), recId: z.string().max(64) }).passthrough().parse(await readJsonLimited(req, 16_000));
    if (body.action === "finish") return Response.json(await finishRecording(user, pageId, body), noStore);
    if (body.action === "rename") return Response.json(await renameRecording(user, pageId, body.recId, body.name), noStore);
    if (body.action === "delete") return Response.json(await deleteRecording(user, pageId, body.recId), noStore);
    return Response.json(await discardRecordingUpload(user, pageId, body.recId), noStore);
  } catch (e) {
    return failure(e);
  }
});

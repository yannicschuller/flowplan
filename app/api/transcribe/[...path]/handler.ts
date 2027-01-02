// Long voice notes and meeting recordings: the browser sends the recording
// in chunks (POST /api/transcribe/chunk?upload=…&page=…&index=…, the raw
// bytes as body), then POST /api/transcribe/finish puts them together and
// sends the whole recording to the transcription service (lib/transcribe.ts).
// Short recordings still go in one request to POST /api/transcribe.
// Either with `job` answers at once with the id of a job (lib/transcribe-job.ts):
// GET /api/transcribe/job?id=… has the words, POST cancels it, or an upload
// that does not go on.
// GET /api/transcribe/quota: the person's transcription minutes this month
// (#817, lib/transcription-quota.ts).
import { readBodyLimited } from "@/lib/request-body";
import { serverError } from "@/lib/request-context";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { checkOrigin, HttpError, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { requirePage } from "@/lib/permissions";
import { requireTokenAi } from "@/lib/ai/token-access";
import { requirePlaintext } from "@/lib/e2ee-server";
import { transcriptionQuota } from "@/lib/transcription-quota";
import { cancelJob } from "@/lib/background-jobs";
import { launchTranscription, transcriptionOutcome } from "@/lib/transcribe-job";
import { discardTranscribeUpload, finishTranscribeUpload, storeTranscribeChunk, TRANSCRIBE_CHUNK_BYTES, transcriptionEnabled } from "@/lib/transcribe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuid = z.uuid();
const noStore = { headers: { "Cache-Control": "no-store" } };

const failed = (e: unknown) => {
  if (e instanceof z.ZodError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(e instanceof HttpError)) console.error(e);
  return NextResponse.json(
    { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: e instanceof HttpError ? e.status : serverError(e) },
  );
};

export const GET = withRequestLocale(async (req: Request, { params }: { params: Promise<{ path: string[] }> }) => {
  try {
    const { path } = await params;
    const user = await requireUser();
    await requireTokenAi(user);
    if (path.length === 1 && path[0] === "quota") return NextResponse.json({ enabled: transcriptionEnabled(), ...(await transcriptionQuota(user)) }, noStore);
    if (path.length === 1 && path[0] === "job") {
      const outcome = await transcriptionOutcome(user, uuid.parse(new URL(req.url).searchParams.get("id")));
      if (outcome.status === "running") return NextResponse.json({ status: "running" }, noStore);
      if (outcome.status === "done") return NextResponse.json({ status: "done", result: outcome.value }, noStore);
      const refused = failed(outcome.error);
      return NextResponse.json({ status: "failed", code: refused.status, ...(await refused.json()) }, noStore);
    }
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return failed(e);
  }
});

export const POST = withRequestLocale(async (req: Request, { params }: { params: Promise<{ path: string[] }> }) => {
  try {
    await checkOrigin(req);
    const { path } = await params;
    const user = await requireUser();
    if (user.demo) throw new HttpError(403, "Hier nicht verfügbar.");
    // API tokens only with "KI und Transkription" (#199); read tokens never
    // (like POST /api/transcribe).
    if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
    await requireTokenAi(user);
    if (path.length === 1 && path[0] === "job") {
      const action = z.literal("cancel");
      const b = z.union([z.object({ id: uuid, action }), z.object({ upload: uuid, action })]).parse(await req.json());
      return NextResponse.json({ cancelled: "upload" in b ? await discardTranscribeUpload(user, b.upload) : await cancelJob(user, b.id) });
    }
    if (!transcriptionEnabled()) throw new HttpError(501, "Transkription ist auf diesem Server nicht eingerichtet.");
    if (path.length === 1 && path[0] === "chunk") {
      const url = new URL(req.url);
      const pageId = uuid.parse(url.searchParams.get("page"));
      // The recording would reach the transcription service as plaintext
      // (as for short recordings, app/api/[...path]/handler.ts).
      await requirePlaintext(await requirePage(user, pageId, true));
      const bytes = new Uint8Array(await readBodyLimited(req, TRANSCRIBE_CHUNK_BYTES));
      return NextResponse.json(
        await storeTranscribeChunk(user, { uploadId: uuid.parse(url.searchParams.get("upload")), pageId, index: Number(url.searchParams.get("index")) }, bytes),
      );
    }
    if (path.length === 1 && path[0] === "finish") {
      const b = z
        .object({
          upload: uuid,
          pageId: uuid,
          parts: z.number().int().min(1).max(1000),
          name: z.string().trim().min(1).max(200),
          type: z.string().regex(/^audio\/[\w.+-]+$/),
          // The recording's length as the browser measured it (#817).
          seconds: z.number().min(0).max(24 * 60 * 60).optional(),
          job: z.boolean().optional(),
        })
        .parse(await req.json());
      await requirePlaintext(await requirePage(user, b.pageId, true));
      const finish = (signal: AbortSignal) => finishTranscribeUpload(user, { uploadId: b.upload, pageId: b.pageId, parts: b.parts, name: b.name, type: b.type, seconds: b.seconds }, signal);
      if (b.job) return NextResponse.json({ job: await launchTranscription(user, finish, (task) => after(task), req.signal) }, { status: 202 });
      return NextResponse.json(await finish(req.signal));
    }
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return failed(e);
  }
});

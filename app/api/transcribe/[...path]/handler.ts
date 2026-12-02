// Long voice notes and meeting recordings: the browser sends the recording
// in chunks (POST /api/transcribe/chunk?upload=…&page=…&index=…, the raw
// bytes as body), then POST /api/transcribe/finish puts them together and
// sends the whole recording to the transcription service (lib/transcribe.ts).
// Short recordings still go in one request to POST /api/transcribe.
// GET /api/transcribe/quota: the person's transcription minutes this month
// (#817, lib/transcription-quota.ts).
import { readBodyLimited } from "@/lib/request-body";
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkOrigin, HttpError, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { requirePage } from "@/lib/permissions";
import { requireTokenAi } from "@/lib/ai/token-access";
import { requirePlaintext } from "@/lib/e2ee-server";
import { transcriptionQuota } from "@/lib/transcription-quota";
import { finishTranscribeUpload, storeTranscribeChunk, TRANSCRIBE_CHUNK_BYTES, transcriptionEnabled } from "@/lib/transcribe";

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

export const GET = withRequestLocale(async (_req: Request, { params }: { params: Promise<{ path: string[] }> }) => {
  try {
    const { path } = await params;
    const user = await requireUser();
    await requireTokenAi(user);
    if (path.length === 1 && path[0] === "quota") return NextResponse.json({ enabled: transcriptionEnabled(), ...(await transcriptionQuota(user)) }, noStore);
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
        })
        .parse(await req.json());
      await requirePlaintext(await requirePage(user, b.pageId, true));
      return NextResponse.json(await finishTranscribeUpload(user, { uploadId: b.upload, pageId: b.pageId, parts: b.parts, name: b.name, type: b.type, seconds: b.seconds }));
    }
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return failed(e);
  }
});

import { serverError } from "@/lib/request-context";
import { after } from "next/server";
import { createWriteStream, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireMember } from "@/lib/permissions";
import { requireUser, checkOrigin, HttpError } from "@/lib/auth";
import {
  LARGE_ARCHIVE_LIMIT,
  exportArchiveStream,
  importArchive,
} from "@/lib/archive";
import { blockingJob, launchJob, trackJob, trackStream } from "@/lib/background-jobs";
import { startedExport } from "@/lib/export-route";
import { withIdempotency } from "@/lib/idempotency";
import { downloadBody } from "@/lib/zip-parts";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function error(e: unknown) {
  if (!(e instanceof HttpError) && !(e instanceof z.ZodError)) console.error(e);
  return Response.json(
    {
      error:
        e instanceof HttpError
          ? e.message
          : e instanceof z.ZodError
            ? "Das Archiv entspricht nicht dem unterstützten Flowplan-Format."
            : "Sicherung konnte nicht verarbeitet werden.",
    },
    {
      status:
        e instanceof HttpError ? e.status : e instanceof z.ZodError ? 400 : serverError(e),
    },
  );
}
// Large archives are streamed in both directions and never held in memory.
export async function GET(req: Request) {
  try {
    const user = await requireUser(),
      query = new URL(req.url).searchParams,
      wid = z.string().uuid().parse(query.get("workspace"));
    const answer = (stream: Readable, signal: AbortSignal) =>
      new Response(downloadBody(stream, signal), {
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="flowplan-${new Date().toISOString().slice(0, 10)}.zip"`,
          "Cache-Control": "private, no-store",
        },
      });
    // The web app: reading every page and file before the first byte outlasts
    // a proxy's patience, so a job makes the file (lib/stored-exports.ts).
    if (query.get("background") === "1") {
      await requireMember(user, wid);
      return await startedExport(user, "Flowplan", async (job) => answer(await exportArchiveStream(user, wid, job), job.signal!));
    }
    return answer(await trackStream(user, "archive", "Flowplan", await exportArchiveStream(user, wid, { owner: user.id, signal: req.signal })), req.signal);
  } catch (e) {
    return error(e);
  }
}
// The restore: the ZIP as the body, or `upload`, the id of one that came in
// parts (/api/uploads, target "archive"). background=1 (the web app) answers
// at once with a job, whose state is at GET /api/import/source/job: a large
// archive outlasts a proxy's timeout. Sent again with the same
// Idempotency-Key it is the same restore.
export const POST = withIdempotency(handlePOST, { check: checkOrigin });
async function handlePOST(req: Request) {
  const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "tmp");
  const file = resolve(dir, `upload-${randomUUID()}.zip`);
  let discard = () => rmSync(file, { force: true });
  let launched = false;
  try {
    await checkOrigin(req);
    const user = await requireUser();
    if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
    const query = new URL(req.url).searchParams;
    const wid = z
      .string()
      .uuid()
      .parse(query.get("workspace"));
    await requireMember(user, wid, "editor");
    const run = async (path: string) => {
      const work = () => importArchive(user, wid, path);
      if (query.get("background") !== "1") return Response.json(await trackJob(user, "archive", "Flowplan", work, "import"));
      const running = await blockingJob(user, "archive");
      if (running) return Response.json({ error: "Es läuft schon eine Wiederherstellung.", running }, { status: 409 });
      const job = await launchJob(user, "archive", "Flowplan", () => work().finally(discard), (task) => after(task), { cancellable: true });
      launched = true;
      return Response.json({ job }, { status: 202 });
    };
    const sent = query.get("upload");
    if (sent) {
      const { discardImportUpload, importUploadFile } = await import("@/lib/importers/upload");
      const path = await importUploadFile(user.id, sent);
      discard = () => discardImportUpload(user.id, sent);
      return await run(path);
    }
    if (Number(req.headers.get("content-length") || 0) > LARGE_ARCHIVE_LIMIT)
      throw new HttpError(413, "ZIP darf maximal 2 GB groß sein.");
    if (!req.body) throw new HttpError(400, "Archiv fehlt.");
    mkdirSync(dir, { recursive: true });
    let length = 0;
    const limit = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        length += chunk.length;
        if (length > LARGE_ARCHIVE_LIMIT)
          controller.error(
            new HttpError(413, "ZIP darf maximal 2 GB groß sein."),
          );
        else controller.enqueue(chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(req.body.pipeThrough(limit) as never),
      createWriteStream(file, { flags: "wx" }),
    );
    return await run(file);
  } catch (e) {
    return error(e);
  } finally {
    if (!launched) discard();
  }
}

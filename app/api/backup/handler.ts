import { serverError } from "@/modules/platform/request-context";
import { createWriteStream, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireMember } from "@/modules/workspaces/permissions";
import { requireUser, checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
// A restore applies the pages' tags, which fires the "tag added" trigger (modules/platform/workflow-page-hooks.ts).
import "@/modules/workflows/hooks";
import {
  LARGE_ARCHIVE_LIMIT,
  exportArchiveStream,
  importArchive,
} from "@/modules/import-export/archive";
import { trackJob, trackStream } from "@/modules/platform/background-jobs";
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
      wid = z
        .string()
        .uuid()
        .parse(new URL(req.url).searchParams.get("workspace"));
    const stream = await trackStream(user, "archive", "Flowplan", await exportArchiveStream(user, wid));
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="flowplan-${new Date().toISOString().slice(0, 10)}.zip"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return error(e);
  }
}
export async function POST(req: Request) {
  const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "tmp");
  const file = resolve(dir, `upload-${randomUUID()}.zip`);
  try {
    await checkOrigin(req);
    const user = await requireUser();
    if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
    const wid = z
      .string()
      .uuid()
      .parse(new URL(req.url).searchParams.get("workspace"));
    await requireMember(user, wid, "editor");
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
    return Response.json(await trackJob(user, "archive", "Flowplan", () => importArchive(user, wid, file), "import"));
  } catch (e) {
    return error(e);
  } finally {
    rmSync(file, { force: true });
  }
}

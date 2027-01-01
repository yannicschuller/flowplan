// What the download routes of the document exports share (app/api/export/*):
// the signed-in person, the query, error answers as JSON in the reader's
// language, and the attachment headers.
import { after } from "next/server";
import { bodyLength } from "./body-length";
import { serverError } from "./request-context";
import { z } from "zod";
import { requireUser, HttpError } from "./auth";
import { withRequestLocale } from "./content-locale";
import type { Identity } from "./types";
import { ABORTED_MESSAGE, type PoolJobOptions } from "./worker-pool";

export const uuid = z.string().uuid();
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

// `job` goes to the export (lib/worker-pool.ts, #504): the queue counts the
// person's exports, and one whose request is aborted ends.
export function exportRoute(run: (user: Identity, query: URLSearchParams, job: PoolJobOptions, req: Request) => Promise<Response>) {
  return withRequestLocale(async (req: Request) => {
    try {
      const user = await requireUser();
      return await run(user, new URL(req.url).searchParams, { owner: user.id, signal: req.signal }, req);
    } catch (failure) {
      // A closed tab is no error of the server.
      const error = req.signal.aborted && !(failure instanceof HttpError) ? new HttpError(499, ABORTED_MESSAGE) : failure;
      if (!(error instanceof HttpError) && !(error instanceof z.ZodError)) console.error(error);
      return Response.json(
        {
          error:
            error instanceof HttpError
              ? error.message
              : error instanceof z.ZodError
                ? "Ungültige Exportoptionen."
                : "Export konnte nicht erstellt werden.",
        },
        { status: error instanceof HttpError ? error.status : error instanceof z.ZodError ? 400 : serverError(error), headers },
      );
    }
  });
}

// An export that may take minutes (a space, a page with its sub-pages):
// `prepare` checks what was asked for and answers with the work.
// `?background=1` (the web app) makes that a job and answers with its id at
// once (lib/stored-exports.ts); otherwise the answer is the file.
export function largeExportRoute(label: string, prepare: (user: Identity, query: URLSearchParams, req: Request) => Promise<(job: PoolJobOptions) => Promise<Response>>) {
  return exportRoute(async (user, query, job, req) => {
    const work = await prepare(user, query, req);
    return query.get("background") === "1" ? await startedExport(user, label, work) : await work(job);
  });
}
export async function startedExport(user: Identity, label: string, work: (job: PoolJobOptions) => Promise<Response>) {
  const { launchExport } = await import("./stored-exports");
  return Response.json({ job: await launchExport(user, label, work, (task) => after(task)) }, { status: 202, headers });
}

// The JSON body of a POST, at most `max` bytes.
export async function jsonBody(req: Request, max: number): Promise<unknown> {
  if (!req.body) throw new HttpError(400, "Exportoptionen fehlen.");
  const reader = req.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        await reader.cancel();
        throw new HttpError(413, "Exportanfrage zu groß.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Ungültige Exportoptionen.");
  }
}

// A file to download: the name in the header twice, ASCII and UTF-8.
export function attachment(bytes: Buffer, name: string, mime: string, extension: string) {
  const encoded = encodeURIComponent(name).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return new Response(new Uint8Array(bytes), {
    headers: {
      ...headers,
      ...bodyLength(bytes.length),
      "Content-Type": mime,
      "Content-Disposition": `attachment; filename="flowplan.${extension}"; filename*=UTF-8''${encoded}`,
    },
  });
}

// The selection of a page (with sub-pages) or a space from the query.
export function selection(query: URLSearchParams) {
  const page = query.get("page"),
    space = query.get("space");
  if (!!page === !!space) throw new HttpError(400, "Entweder eine Seite oder einen Bereich exportieren.");
  return {
    pageId: page ? uuid.parse(page) : undefined,
    spaceId: space ? uuid.parse(space) : undefined,
    children: query.get("children") === "1",
  };
}

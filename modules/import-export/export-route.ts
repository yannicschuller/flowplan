// What the download routes of the document exports share (app/api/export/*):
// the signed-in person, the query, error answers as JSON in the reader's
// language, and the attachment headers.
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import type { Identity } from "@/modules/shared/types";
import type { PoolJobOptions } from "@/modules/platform/worker-pool";

export const uuid = z.string().uuid();
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

// `job` goes to the export (modules/platform/worker-pool.ts, #504): the queue counts the
// person's exports, and a waiting one leaves it when the request is aborted.
export function exportRoute(run: (user: Identity, query: URLSearchParams, job: PoolJobOptions, req: Request) => Promise<Response>) {
  return withRequestLocale(async (req: Request) => {
    try {
      const user = await requireUser();
      return await run(user, new URL(req.url).searchParams, { owner: user.id, signal: req.signal }, req);
    } catch (error) {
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

// The JSON body of a POST, at most `max` bytes, read with `schema`.
export async function jsonBody<T extends z.ZodType>(req: Request, max: number, schema: T): Promise<z.infer<T>> {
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
  let parsed: Parameters<T["parse"]>[0];
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Ungültige Exportoptionen.");
  }
  return schema.parse(parsed);
}

// A file to download: the name in the header twice, ASCII and UTF-8.
export function attachment(bytes: Buffer, name: string, mime: string, extension: string) {
  const encoded = encodeURIComponent(name).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return new Response(new Uint8Array(bytes), {
    headers: {
      ...headers,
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

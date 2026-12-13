import { debuglog } from "node:util";
// Request bodies read with a limit. `req.text()` and `req.json()` buffer
// the whole body before any check, and requests that carry a body are not
// seen by proxy.ts (its matcher skips them), so Next's own body cap never
// applies to route handlers. These readers refuse a declared size above the
// limit at once and count the bytes while streaming, stopping at the limit
// – also for chunked bodies without Content-Length.
import { HttpError } from "@/modules/platform/http-error";

const debug = debuglog("flowplan-request-body");
const cancellationFailed = () => debug("Failed to cancel oversized request body");

export async function readBodyLimited(req: Request, maxBytes: number, message = "Anfrage zu groß."): Promise<Buffer> {
  const header = req.headers.get("content-length");
  if (header && /^\d+$/.test(header) && Number(header) > maxBytes) {
    req.body?.cancel().catch(cancellationFailed);
    throw new HttpError(413, message);
  }
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      reader.cancel().catch(cancellationFailed);
      throw new HttpError(413, message);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, size);
}

export async function readTextLimited(req: Request, maxBytes: number, message?: string): Promise<string> {
  return (await readBodyLimited(req, maxBytes, message)).toString("utf8");
}

// JSON with a limit; an empty body is `{}`. Malformed JSON throws a
// SyntaxError, as `req.json()` does.
type JsonBody = string | number | boolean | null | object;
export async function readJsonLimited(req: Request, maxBytes: number, message?: string): Promise<JsonBody> {
  const text = await readTextLimited(req, maxBytes, message);
  return JSON.parse(text || "{}");
}

// A multipart (or urlencoded) form. A body that is no such form – a cut
// one, a wrong or missing boundary – is the sender's mistake: 400, not the
// TypeError `formData()` throws (an answer of 500). A limit of
// limitedRequest keeps its 413.
export async function readFormData(req: Request): Promise<FormData> {
  try {
    return await req.formData();
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (e instanceof TypeError && e.cause instanceof HttpError) throw e.cause;
    throw new HttpError(400, "Ungültige Eingabe.");
  }
}

// The same request with its body limited: a declared size above the limit
// is refused at once, and reading the body (`text()`, `json()`,
// `formData()` …) fails with 413 as soon as more than `maxBytes` arrived –
// for handlers that read the body in many places or as a form.
export function limitedRequest(req: Request, maxBytes: number, message = "Anfrage zu groß."): Request {
  const header = req.headers.get("content-length");
  if (header && /^\d+$/.test(header) && Number(header) > maxBytes) {
    req.body?.cancel().catch(cancellationFailed);
    throw new HttpError(413, message);
  }
  if (!req.body) return req;
  let size = 0;
  const limit = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > maxBytes) controller.error(new HttpError(413, message));
      else controller.enqueue(chunk);
    },
  });
  const init = { body: req.body.pipeThrough(limit), duplex: "half" } satisfies RequestInit & { duplex: "half" };
  return new Request(req, init);
}

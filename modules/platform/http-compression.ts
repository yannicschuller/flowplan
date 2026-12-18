// Compression of the server's own HTML and JSON answers (brotli or gzip, by
// the browser's Accept-Encoding). Next.js compressed them itself; the Start
// server (scripts/start-server.mjs) only serves the build's pre-compressed
// assets, so a 20 MB bootstrap went out as it was. FLOWPLAN_COMPRESS=off
// leaves it to a proxy in front.
import { once } from "node:events"
import { constants, createBrotliCompress, createGzip, type BrotliCompress, type Gzip } from "node:zlib"

type Encoding = "br" | "gzip"

// Below this, the zlib stream costs more than the bytes it saves.
const THRESHOLD = 1024
const TYPES = /^(?:text\/html|application\/(?:[\w.+-]+\+)?json)\s*(?:;|$)/i
// Live streams (each event would cost a flush), and files people uploaded or
// download: they are sent as they are, with their own ranges and lengths.
const KEEP_PATHS = /^\/api\/(?:live|documents\/live|whiteboards\/[^/]+\/cursors|share\/[^/]+\/(?:live|board)|calls\/stream)\/?$|^\/api\/(?:share\/[^/]+\/)?files\//

export function compressionEnabled(env: Record<string, string | undefined> = process.env) {
  return !/^(?:false|0|off|no)$/i.test((env.FLOWPLAN_COMPRESS ?? "").trim())
}

// The encoding the browser takes with the highest weight; brotli wins a tie.
function accepted(header: string | null): Encoding | null {
  const weights = new Map<string, number>()
  for (const part of (header ?? "").split(",")) {
    const [name, ...params] = part.trim().toLowerCase().split(";")
    if (!name) continue
    const q = params.map((param) => /^\s*q\s*=\s*([\d.]+)\s*$/.exec(param)?.[1]).find((value) => value !== undefined)
    weights.set(name, q === undefined ? 1 : Number(q) || 0)
  }
  const weight = (name: Encoding) => weights.get(name) ?? weights.get("*") ?? 0
  const br = weight("br")
  const gzip = weight("gzip")
  if (br > 0 && br >= gzip) return "br"
  return gzip > 0 ? "gzip" : null
}

// Whether the answer may be compressed at all, whatever the browser takes.
function eligible(request: Request, response: Response) {
  const headers = response.headers
  return (
    request.method !== "HEAD" &&
    response.body !== null &&
    response.status >= 200 &&
    response.status !== 204 &&
    response.status !== 206 &&
    TYPES.test(headers.get("content-type") ?? "") &&
    !headers.has("content-encoding") &&
    !headers.has("content-range") &&
    !/^\s*attachment/i.test(headers.get("content-disposition") ?? "") &&
    !/(?:^|,)\s*no-transform\s*(?:,|$)/i.test(headers.get("cache-control") ?? "") &&
    // Set by every live stream so proxies pass each event on at once.
    headers.get("x-accel-buffering")?.trim().toLowerCase() !== "no" &&
    !KEEP_PATHS.test(new URL(request.url).pathname)
  )
}

export function compressionFor(request: Request, response: Response): Encoding | null {
  if (!compressionEnabled() || !eligible(request, response)) return null
  return accepted(request.headers.get("accept-encoding"))
}

function addVary(headers: Headers) {
  const vary = headers.get("vary")
  if (!vary) headers.set("Vary", "Accept-Encoding")
  else if (!/(?:^|,)\s*(?:accept-encoding|\*)\s*(?:,|$)/i.test(vary)) headers.set("Vary", vary + ", Accept-Encoding")
}

function encoder(encoding: Encoding, length: number | undefined) {
  if (encoding === "gzip") return createGzip({ level: 6 })
  return createBrotliCompress({
    params: {
      [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
      // Quality 4: about gzip's speed, a smaller result.
      [constants.BROTLI_PARAM_QUALITY]: 4,
      ...(length !== undefined && { [constants.BROTLI_PARAM_SIZE_HINT]: length }),
    },
  })
}

function flush(zip: BrotliCompress | Gzip, encoding: Encoding) {
  if (encoding === "gzip") zip.flush(constants.Z_SYNC_FLUSH)
  else zip.flush(constants.BROTLI_OPERATION_FLUSH)
}

const IDLE = Symbol("idle")
const idle = () => new Promise<typeof IDLE>((resolve) => setImmediate(resolve, IDLE))

// The source through zlib. Chunks that arrive together are compressed
// together; when the source waits (a streamed page's later part), what came
// so far is flushed, so the browser can show the shell meanwhile.
function compressed(
  head: Uint8Array[],
  reader: ReadableStreamDefaultReader<Uint8Array>,
  pending: Promise<ReadableStreamReadResult<Uint8Array>> | undefined,
  encoding: Encoding,
  length: number | undefined,
) {
  const zip = encoder(encoding, length)
  const stop = new AbortController()
  async function pump() {
    try {
      await feed()
    } catch (error) {
      // A cancel stops the feed on purpose; anything else ends the answer with the error.
      if (!stop.signal.aborted) zip.destroy(error instanceof Error ? error : new Error("The answer's source failed"))
    }
  }
  async function feed() {
    const write = async (chunk: Uint8Array) => {
      if (!zip.write(chunk)) await once(zip, "drain", { signal: stop.signal })
    }
    for (const chunk of head) await write(chunk)
    let next = pending ?? reader.read()
    for (;;) {
      if ((await Promise.race([next, idle()])) === IDLE && !stop.signal.aborted) flush(zip, encoding)
      const { done, value } = await next
      if (stop.signal.aborted) return
      if (done) break
      await write(value)
      next = reader.read()
    }
    zip.end()
  }
  // After a cancel the browser is gone: nothing more to hand over.
  const guard = (step: () => void) => {
    try {
      step()
    } catch {
      zip.destroy()
    }
  }
  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        zip.on("data", (chunk: Buffer) =>
          guard(() => {
            controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength))
            if ((controller.desiredSize ?? 1) <= 0) zip.pause()
          }),
        )
        zip.once("end", () => guard(() => controller.close()))
        zip.on("error", (error) => controller.error(error))
        pump().catch(() => {
          zip.destroy()
        })
      },
      pull() {
        zip.resume()
      },
      cancel(reason) {
        stop.abort()
        zip.destroy()
        return reader.cancel(reason)
      },
    },
    { highWaterMark: 1 },
  )
}

// The answer compressed when it is worth it. Without a declared length it
// reads up to THRESHOLD bytes first: a smaller answer goes out as it is (those
// bytes in one piece). A source that waits before that is a streamed page: it
// is compressed at once, so its shell is flushed and a cancel reaches it.
export async function compressResponse(request: Request, response: Response): Promise<Response> {
  if (!compressionEnabled()) return response
  // A "not modified" stands for the answer that would have been compressed.
  if (response.status === 304) addVary(response.headers)
  if (!eligible(request, response)) return response
  addVary(response.headers)
  const encoding = accepted(request.headers.get("accept-encoding"))
  if (!encoding) return response
  const declared = Number(response.headers.get("content-length") ?? Number.NaN)
  if (declared < THRESHOLD) return response
  const reader = response.body!.getReader()
  const head: Uint8Array[] = []
  let pending: Promise<ReadableStreamReadResult<Uint8Array>> | undefined
  let size = 0
  while (!Number.isFinite(declared) && size < THRESHOLD) {
    const next = reader.read()
    const result = await Promise.race([next, idle()])
    if (result === IDLE) {
      pending = next
      break
    }
    const { done, value } = result
    if (done) {
      const bytes = new Uint8Array(size)
      let at = 0
      for (const chunk of head) bytes.set(chunk, (at += chunk.byteLength) - chunk.byteLength)
      return new Response(bytes, response)
    }
    head.push(value)
    size += value.byteLength
  }
  const headers = new Headers(response.headers)
  headers.delete("content-length")
  headers.set("Content-Encoding", encoding)
  const etag = headers.get("etag")
  // The tag named the uncompressed bytes; the compressed ones are only equivalent.
  if (etag && !etag.startsWith("W/")) headers.set("ETag", "W/" + etag)
  const length = Number.isFinite(declared) ? declared : undefined
  return new Response(compressed(head, reader, pending, encoding, length), { status: response.status, statusText: response.statusText, headers })
}

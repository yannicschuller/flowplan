// Large exports in the background: a space, a page with its sub-pages or the
// workspace's archive takes longer than a reverse proxy waits for an answer.
// The web app starts them with `?background=1` and follows the job (GET
// /api/import/source/job); the finished file waits here until it is fetched
// (GET /api/export/file?id=…). It is removed ten minutes after all of it was
// sent – the Android app, Firefox on the iPhone and download managers ask for
// a file twice –, or after an hour when nobody fetches it. Without
// `background` the answer is the file itself, as scripts with a token expect
// it.
//
// The file lies in pieces in lib/staging.ts (the data folder, in cluster
// mode the bucket, so that any instance can hand it out), sealed like the
// files, in a folder named after the person: nobody else finds it.
import { createHash, randomUUID } from "node:crypto";
import { bodyLength } from "./body-length";
import { HttpError } from "./auth";
import { JOB_CANCELLED, jobProgress, jobStopPoint, jobWrites, launchJob } from "./background-jobs";
import { contentLocale, withContentLocale } from "./content-locale";
import { seal, unseal } from "./encryption";
import { staging, stagingInBucket } from "./staging";
import type { Identity } from "./types";
import { ABORTED_MESSAGE, type PoolJobOptions } from "./worker-pool";

const PIECE_BYTES = 16 * 1024 * 1024;
export const KEEP_MS = 3_600_000;
// After it was sent.
export const AGAIN_MS = 10 * 60_000;
// The print view's policy comes with it: it is a page of its own.
const HEADERS = ["content-type", "content-disposition", "content-security-policy", "referrer-policy", "x-robots-tag"];
const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const area = () => staging("exports");
const folderOf = (userId: string, file: string) => `${createHash("sha256").update(userId).digest("hex").slice(0, 16)}-${file}`;
const piece = (folder: string, index: number) => `${folder}/${String(index).padStart(6, "0")}`;
// The bucket's staging seals by itself.
const put = (path: string, data: Uint8Array) => area().put(path, stagingInBucket() ? data : seal(data));
const get = async (path: string) => {
  const data = await area().get(path);
  return data && !stagingInBucket() ? unseal(data) : data;
};
type Meta = { headers: [string, string][]; size: number; pieces: number };

// `make` is the work of the route, with the same answer. Its job can be
// cancelled until the file is ready; the export's thread ends then.
export async function launchExport(user: Identity, label: string, make: (job: PoolJobOptions) => Promise<Response>, schedule?: (task: () => Promise<void>) => void) {
  await sweepStoredExports();
  const locale = contentLocale();
  const work = async () => {
    const stop = new AbortController();
    const asked = setInterval(() => void jobStopPoint().catch(() => stop.abort()), 1000);
    try {
      return await keep(user.id, await withContentLocale(locale, () => make({ owner: user.id, signal: stop.signal })), stop.signal);
    } finally {
      clearInterval(asked);
    }
  };
  return await launchJob(user, "export", label, work, schedule, { cancellable: true });
}

async function keep(userId: string, made: Response, signal: AbortSignal) {
  const file = randomUUID(),
    folder = folderOf(userId, file);
  const meta: Meta = { headers: HEADERS.flatMap((name) => (made.headers.has(name) ? [[name, made.headers.get(name)!] as [string, string]] : [])), size: 0, pieces: 0 };
  await jobProgress(0.9, { phase: "write", done: 0, total: 1 });
  let waiting: Uint8Array[] = [],
    bytes = 0;
  const write = async () => {
    if (!bytes) return;
    await put(piece(folder, meta.pieces++), waiting.length === 1 ? waiting[0] : Buffer.concat(waiting));
    meta.size += bytes;
    waiting = [];
    bytes = 0;
  };
  try {
    for await (const chunk of made.body as unknown as AsyncIterable<Uint8Array>)
      for (let at = 0; at < chunk.byteLength; ) {
        signal.throwIfAborted();
        const part = chunk.subarray(at, at + PIECE_BYTES - bytes);
        waiting.push(part);
        bytes += part.byteLength;
        at += part.byteLength;
        if (bytes === PIECE_BYTES) await write();
      }
    await write();
    await put(`${folder}/meta.json`, Buffer.from(JSON.stringify(meta)));
    // Cancelled at the last moment: thrown here.
    await jobWrites();
  } catch (error) {
    await area().remove(folder);
    throw signal.aborted ? new HttpError(JOB_CANCELLED, ABORTED_MESSAGE) : error;
  }
  return { file, size: meta.size };
}

// The file for the person who exported it, also a second time (see above).
// Every piece sent leaves its time in the folder, so a download that takes
// longer than the file is kept is not cut off.
export async function storedExport(userId: string, file: string | null) {
  const folder = file && FILE_ID.test(file) ? folderOf(userId, file) : null;
  const stored = folder && (await get(`${folder}/meta.json`));
  if (!folder || !stored) throw new HttpError(410, "Diese Datei ist nicht mehr da. Bitte starte den Export erneut.");
  const meta = JSON.parse(stored.toString("utf8")) as Meta;
  const mark = (name: string) => put(`${folder}/${name}`, Buffer.from("1")).catch(() => {});
  let next = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        await mark("read");
        if (next >= meta.pieces) {
          await mark("sent");
          setTimeout(() => void sweepStoredExports().catch(() => {}), AGAIN_MS + 1000).unref();
          controller.close();
          return;
        }
        const data = await get(piece(folder, next++));
        if (data) controller.enqueue(new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength));
        else controller.error(new Error("Export file incomplete"));
      },
    },
    // Asked for a piece only when the one before went out.
    { highWaterMark: 0 },
  );
  return new Response(body, { headers: [...meta.headers, ...Object.entries(bodyLength(meta.size)), ["cache-control", "private, no-store"], ["x-content-type-options", "nosniff"]] });
}

export async function sweepStoredExports(now = Date.now()) {
  for (const folder of await area().folders("").catch(() => [])) {
    const age = now - folder.at;
    if (age > KEEP_MS || (age > AGAIN_MS && (await area().list(folder.name).catch(() => [])).some((object) => object.name === "sent"))) await area().remove(folder.name);
  }
}

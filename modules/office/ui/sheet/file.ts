// From a file or the state of a session to a workbook, and back. The state
// is the engine's bytes, what a session needs to go on (session.ts) and what
// of the xlsx the engine does not know (read.ts): whoever joins later can
// write the file, too.
import { Model } from "@ironcalc/wasm";
import { z } from "zod";
import { Book, type Engine } from "./book";
import { blobPart, unzip, zip } from "./package";
import { readXlsx, type Kept, type Loss, type Unseen } from "./read";
import type { SessionInfo } from "./session";
import { writeXlsx } from "./write";

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export const engine: Engine = {
  fromBytes(bytes, language) {
    const model = Model.fromBytes(bytes, language);
    try {
      // "Today" is the person's.
      if (model.getTimezone() !== zone()) model.setTimezone(zone());
    } catch {}
    return model;
  },
};

export type Workbook = { bytes: Uint8Array; info: SessionInfo; kept: Kept; unseen: Unseen[]; losses: Loss[] };
type Head = { v: 1; info: SessionInfo; kept: Omit<Kept, "parts">; unseen: Unseen[]; losses: Loss[]; model: number };
// What the state of a session has to have; the rest of it is read as it is.
const envelope = z.object({
  v: z.literal(1),
  info: z.object({ ids: z.array(z.string()), order: z.object({ past: z.array(z.object({ q: z.number() })) }) }),
  kept: z.object({ base: z.object({ size: z.number(), name: z.string() }) }),
  model: z.number(),
});
const stateHead = z.custom<Head>((value) => envelope.safeParse(value).success);

export async function openFile(data: Uint8Array): Promise<Workbook> {
  const { model, info, kept, unseen, losses } = await readXlsx(data, () => new Model("Workbook", "en", "UTC", "en"));
  const bytes = model.toBytes();
  model.free();
  return { bytes, info: { ...info, order: { past: [], behind: {} } }, kept, unseen, losses };
}

const through = async (data: Uint8Array, stream: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([blobPart(data)]).stream().pipeThrough(stream)).arrayBuffer());
const zipped = new WeakMap<Kept, Promise<Uint8Array>>();
export async function packState({ bytes, info, kept, unseen, losses }: Workbook): Promise<Uint8Array> {
  const { parts, ...rest } = kept;
  // The same for the whole session.
  let rests = zipped.get(kept);
  if (!rests) zipped.set(kept, (rests = zip(parts).then(joined)));
  const [model, file] = await Promise.all([through(bytes, new CompressionStream("deflate-raw")), rests]);
  const head = new TextEncoder().encode(JSON.stringify({ v: 1, info, kept: rest, unseen, losses, model: model.length } satisfies Head));
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, head.length);
  return joined([size, head, model, file]);
}
export async function unpackState(state: Uint8Array): Promise<Workbook> {
  const size = new DataView(state.buffer, state.byteOffset).getUint32(0),
    head = stateHead.parse(JSON.parse(new TextDecoder().decode(state.subarray(4, 4 + size)))),
    at = 4 + size;
  const [bytes, parts] = await Promise.all([through(state.subarray(at, at + head.model), new DecompressionStream("deflate-raw")), unzip(state.slice(at + head.model))]);
  return { bytes, info: head.info, kept: { ...head.kept, parts }, unseen: head.unseen, losses: head.losses };
}
function joined(list: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(list.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of list) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// The xlsx, with pauses, so that nobody waits while typing.
export async function writeFile({ bytes, info, kept, unseen }: Workbook): Promise<Blob> {
  const book = Book.open(engine, bytes, info, "en");
  try {
    const parts = await writeXlsx(book, kept, () => new Promise((done) => setTimeout(done)), !unseen.includes("dropdowns"));
    return new Blob(parts.map(blobPart), { type: XLSX });
  } finally {
    book.free();
  }
}

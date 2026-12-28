// The bytes that go through the file's channel (modules/office/office-channel.ts):
// changes as JSON, pictures once on their own, and the whole deck for those
// who come later.
import { z } from "zod";
import type { Deck, El, Op } from "./model";

export type Picture = { type: string; data: Uint8Array };
export type Update = { ops: Op[] } | { key: string; picture: Picture };
// Everybody applies the same changes, so what this version does not know of
// one is no reason to leave it out: only what every deck and change has is
// asked for, and all of it is handed on as it came.
const changes = z.array(z.looseObject({ o: z.string() })),
  opList = z.custom<Op[]>((value) => changes.safeParse(value).success);
const deckParts = z.looseObject({ w: z.number(), h: z.number(), slides: z.array(z.looseObject({ id: z.string(), els: z.array(z.looseObject({ id: z.string(), kind: z.string() })) })), layouts: z.array(z.looseObject({ id: z.string() })) }),
  sentDeck = z.custom<Deck>((value) => deckParts.safeParse(value).success);
const pictureHead = z.object({ key: z.string(), type: z.string() });
const stateHead = z.object({ file: z.number(), deck: z.number(), pictures: z.array(pictureHead.extend({ size: z.number() })) });
const encoder = new TextEncoder(),
  decoder = new TextDecoder();

export const packOps = (ops: Op[]) => join([Uint8Array.of(0), encoder.encode(JSON.stringify(ops))]);
export const packPicture = (key: string, { type, data }: Picture) => {
  const head = encoder.encode(JSON.stringify({ key, type }));
  return join([Uint8Array.of(1, head.length >> 8, head.length & 255), head, data]);
};
export function unpack(bytes: Uint8Array): Update {
  if (bytes[0] === 0) return { ops: opList.parse(JSON.parse(decoder.decode(bytes.subarray(1)))) };
  const end = 3 + (bytes[1] << 8) + bytes[2];
  const { key, type } = pictureHead.parse(JSON.parse(decoder.decode(bytes.subarray(3, end))));
  return { key, picture: { type, data: bytes.slice(end) } };
}
function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// The deck for somebody who joins: the file as it was opened (its parts and
// pictures are needed for showing and saving), the deck as it is now, and
// the pictures added since.
export type State = { file: Uint8Array; deck: Deck; pictures: Map<string, Picture> };
export function packState({ file, deck, pictures }: State): Uint8Array {
  const list = [...pictures],
    body = encoder.encode(JSON.stringify(deck));
  const head = encoder.encode(JSON.stringify({ v: 1, file: file.length, deck: body.length, pictures: list.map(([key, p]) => ({ key, type: p.type, size: p.data.length })) }));
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, head.length);
  return join([size, head, file, body, ...list.map(([, p]) => p.data)]);
}
export function unpackState(bytes: Uint8Array): State {
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
  const head = stateHead.parse(JSON.parse(decoder.decode(bytes.subarray(4, 4 + length))));
  let at = 4 + length;
  const take = (n: number) => bytes.slice(at, (at += n));
  const file = take(head.file),
    deck = sentDeck.parse(JSON.parse(decoder.decode(take(head.deck))));
  return { file, deck, pictures: new Map(head.pictures.map((p) => [p.key, { type: p.type, data: take(p.size) }])) };
}

// Copied elements, for a paste into this or another presentation.
const clipParts = z.looseObject({ from: z.string(), els: z.array(z.looseObject({ id: z.string(), kind: z.string() })) }),
  clip = z.custom<{ from: string; els: El[] }>((value) => clipParts.safeParse(value).success);
export const packClip = (from: string, els: El[]) => JSON.stringify({ from, els });
export const unpackClip = (text: string) => clip.parse(JSON.parse(text));

import { Readable } from "node:stream";

export function webReadable(source: Readable) {
  const stream = Readable.toWeb(source);
  if (stream instanceof ReadableStream) return stream;
  throw new TypeError("Node returned an incompatible web stream");
}

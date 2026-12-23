// Stored documents read block by block, as far as a display needs them
// (documents.ts, and picture.ts to find a drawing again).
import type { Node as PMNode } from "@tiptap/pm/model";
import { htmlChunks, htmlJson } from "@/modules/document-model/document-server";
import { documentSchema } from "@/modules/document-model/document-schema";

const CHUNK = 64 * 1024;
// A single block with more elements than this (a list or table of a whole
// export) is read only up to there: parsing holds the event loop. A long
// attribute (the picture of a diagram) costs little, up to MAX_CHUNK.
const MAX_ELEMENTS = 6000;
const MAX_CHUNK = 12 * 1024 * 1024;
// The part up to its MAX_ELEMENTS-th closing tag; the parser closes what
// stays open.
function readable(part: string) {
  let at = -1;
  for (let n = 0; n <= MAX_ELEMENTS; n++) {
    at = part.indexOf("</", at + 1);
    if (at < 0) return part;
  }
  return part.slice(0, at);
}

// The top-level blocks of stored HTML, part by part; `null` where
// something was left out because it is too large.
export async function* documentNodes(html: string): AsyncGenerator<PMNode | null> {
  if (!html.trim()) return;
  let first = true;
  for (const part of htmlChunks(html, CHUNK)) {
    if (!first) await new Promise((resolve) => setImmediate(resolve));
    first = false;
    if (part.length > MAX_CHUNK) {
      yield null;
      continue;
    }
    const shown = readable(part);
    const doc = ownSchema().nodeFromJSON(htmlJson(shown));
    for (let i = 0; i < doc.childCount; i++) yield doc.child(i);
    if (shown !== part) yield null;
  }
}
let schema: ReturnType<typeof documentSchema> | undefined;
const ownSchema = () => (schema ??= documentSchema());

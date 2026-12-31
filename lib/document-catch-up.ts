// The live channel's "ready" (lib/document-live.ts watchDocument): what an
// editor that opened with a state vector lacks of the stored document, so
// the channel's opening needs no second full load of the page (the editor
// asked GET /api/pages/<id> again on every "ready" before). Only for the
// generation the editor has; otherwise null and the editor checks as before
// (a restored version reloads it).
import * as Y from "yjs";
import { one } from "./db";
import { MAX_VECTOR_CHARS } from "./live-vector";
import { newerLayouts } from "./document-format";


export function vectorParam(value: string | null): Uint8Array | null {
  if (!value || value.length > MAX_VECTOR_CHARS || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return null;
  try {
    const bytes = new Uint8Array(Buffer.from(value, "base64"));
    Y.decodeStateVector(bytes);
    return bytes;
  } catch {
    return null;
  }
}

export async function documentCatchUp(pageId: string, rowId: string | null, generation: string, vector: Uint8Array, older = false) {
  const stored = rowId
    ? await one<{ state: Uint8Array | null; html: string; generation: string }>("SELECT state,html,generation FROM row_documents WHERE row_id=?", rowId)
    : await one<{ state: Uint8Array | null; html: string; generation: string }>("SELECT state,html,generation FROM documents WHERE page_id=?", pageId);
  if (!stored?.state || String(stored.generation) !== generation) return null;
  // Its full check is refused with the reason (lib/document-format.ts).
  if (older && newerLayouts(stored.html)) return null;
  const update = Y.diffUpdate(new Uint8Array(stored.state), vector);
  return { update: Buffer.from(update).toString("base64"), generation };
}

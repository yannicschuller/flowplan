// The open editor's own check with the server (components/editor.tsx sync):
// whether the document has a new generation, and what was missed of it. The
// editor says what it has (its state vector) and hears only what it lacks –
// each check used to load the whole page, text and all, after every change of
// one's own. When the server cannot say (another generation, nothing stored
// yet, a page that is locked now, a server of before this), the page is loaded
// as before; its answer, or its refusal, says why.
import * as Y from "yjs";
import { MAX_VECTOR_CHARS, VECTOR_HEADER } from "@/lib/live-vector";
import { ApiError, apiIfChanged, isTransient } from "./ui";

// `state`: a Yjs update to apply. Unchanged, the very same object.
export type DocumentCheck = { state: string | null; generation: string };
type Lacking = { update?: string; generation?: string };
const answers = new WeakMap<Lacking, DocumentCheck>();

export async function checkDocument(doc: Y.Doc, { pageId, rowId, generation }: { pageId: string; rowId?: string; generation: string }): Promise<DocumentCheck> {
  const vector = Y.encodeStateVector(doc);
  if (vector.length <= (MAX_VECTOR_CHARS / 4) * 3) {
    const params = new URLSearchParams({ page: pageId, generation, ...(rowId ? { row: rowId } : {}) });
    try {
      const lacking = await apiIfChanged<Lacking>(`/api/documents/check?${params}`, { [VECTOR_HEADER]: btoa(String.fromCharCode(...vector)) });
      if (lacking.update && lacking.generation === generation) {
        const known = answers.get(lacking) ?? { state: lacking.update, generation };
        answers.set(lacking, known);
        return known;
      }
    } catch (error) {
      // Nobody answers now: the page would not come either.
      if (!(error instanceof ApiError) || isTransient(error)) throw error;
    }
  }
  return apiIfChanged<DocumentCheck>(rowId ? `/api/pages/${pageId}/rows/${rowId}` : `/api/pages/${pageId}`);
}

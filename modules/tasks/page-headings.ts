// The headings of a page that "#word" in quick capture and in the capture
// sheet may name. Cut out of modules/capture/desktop-capture.ts, which
// re-exports it: here, in tasks, because My tasks (modules/tasks/personal-tasks.ts)
// reads them too and capture imports tasks.
import { yDocToProsemirrorJSON } from "y-prosemirror";
import * as Y from "yjs";
import { one } from "@/modules/platform/db";
import { htmlState } from "@/modules/document-model/document-server";
import { rewriteSchema } from "@/modules/document-model/document-rewrite";
import { documentHeadings } from "./task-append";

// The headings of a page "#word" may name (modules/tasks/task-append.ts
// documentHeadings: top-level h1–h3 in document order), read without
// changing it; the save matches the word again in the document it writes.
export async function pageHeadingTitles(pageId: string): Promise<string[]> {
  const stored = await one<{ state: Uint8Array | null; html: string }>("SELECT state,html FROM documents WHERE page_id=?", pageId);
  if (!stored) return [];
  const ydoc = new Y.Doc();
  try {
    Y.applyUpdate(ydoc, stored.state || htmlState(stored.html));
    const doc = rewriteSchema().nodeFromJSON(yDocToProsemirrorJSON(ydoc, "default"));
    return documentHeadings(doc).map((h) => h.title.slice(0, 200)).slice(0, 200);
  } catch {
    return [];
  } finally {
    ydoc.destroy();
  }
}

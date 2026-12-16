// HTML appended to a stored document as one change, sent like an edit from
// the editor ("document.sync"): the MCP server (modules/mcp/mcp.ts), the
// browser extension (modules/capture/clipper.ts), imports and meeting notes.
import * as Y from "yjs";
import { Node as PMNode } from "@tiptap/pm/model";
import { updateYFragment, yDocToProsemirrorJSON } from "y-prosemirror";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { cleanHtml, htmlState, htmlJson } from "@/modules/document-model/document-server";
import { rewriteSchema } from "@/modules/document-model/document-rewrite";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import type { Identity } from "@/modules/shared/types";

export const pageLink = (id: string) => `${appUrl().replace(/\/$/, "")}/#page=${id}`;

// The Yjs change that appends HTML to a stored document or replaces its
// content, as the editor would send it.
export function documentUpdate(state: Uint8Array | null, html: string, input: string, mode: "append" | "replace") {
  const added = htmlNode(input);
  return documentRewrite(state, html, (doc) => {
    // An empty page starts with the new text instead of a blank line.
    const empty = doc.childCount === 1 && doc.firstChild!.type.name === "paragraph" && !doc.firstChild!.content.size;
    return doc.type.create(doc.attrs, empty || mode === "replace" ? added.content : doc.content.append(added.content));
  });
}
export const htmlNode = (input: string) => PMNode.fromJSON(rewriteSchema(), htmlJson(cleanHtml(input) || "<p></p>"));
// The Yjs change that turns the stored document into `change(doc)`: a diff
// of the content (updateYFragment), so edits made meanwhile merge into it.
export function documentRewrite(state: Uint8Array | null, html: string, change: (doc: PMNode) => PMNode) {
  const ydoc = new Y.Doc();
  try {
    Y.applyUpdate(ydoc, state || htmlState(html));
    const before = Y.encodeStateVector(ydoc);
    const doc = PMNode.fromJSON(rewriteSchema(), yDocToProsemirrorJSON(ydoc, "default"));
    const next = change(doc);
    ydoc.transact(() =>
      updateYFragment(ydoc, ydoc.getXmlFragment("default"), next, { mapping: new Map(), isOMark: new Map() }),
    );
    // Without a stored state the server takes the full state, not a diff.
    return state ? Y.encodeStateAsUpdate(ydoc, before) : Y.encodeStateAsUpdate(ydoc);
  } finally {
    ydoc.destroy();
  }
}
// The same for HTML (highlights from the browser extension, modules/capture/clipper.ts).
export async function appendHtmlToPage(user: Identity, args: { pageId: string; html: string }) {
  const page = await requirePage(user, args.pageId, true);
  await requireUnlocked(user, page);
  if (page.kind !== "document") throw new HttpError(400, "Kein Dokument.");
  const [stored] = await orm
    .select({ state: documentsTable.state, html: documentsTable.html, generation: documentsTable.generation })
    .from(documentsTable)
    .where(eq(documentsTable.page_id, page.id))
    .limit(1);
  if (!stored) throw new HttpError(404, "Dokument nicht gefunden.");
  const update = documentUpdate(stored.state, stored.html ?? "", args.html, "append");
  await registeredCommandRunner()(user, {
    action: "document.sync",
    pageId: page.id,
    generation: stored.generation,
    update: Buffer.from(update).toString("base64"),
  });
  return { ok: true, pageId: page.id, url: pageLink(page.id) };
}

// The files a stored document or whiteboard names. Finding them cleans a
// whole document or decodes a whole board, and a published page asks for
// each of its pictures (lib/publication.ts pageShowsFile()). The content
// alone decides, so the answer is kept under the content's hash: it can
// never be out of date, and it says nothing about who may see a file.
import { createHash } from "node:crypto";
import * as Y from "yjs";
import { cleanHtml } from "./document-server";
import { whiteboardItems } from "./whiteboard";
import { previewPictures } from "./whiteboard-model";

const MAX_KEPT = 1000;
// On globalThis: bundles may hold this module more than once.
const kept = ((globalThis as { flowplanShownFiles?: Map<string, ReadonlySet<string>> }).flowplanShownFiles ??= new Map());

const NONE: ReadonlySet<string> = new Set<string>();
const fileUrl = /^\/api\/files\/([\w-]+)$/;

function keptBy(kind: string, content: string | Uint8Array, find: () => Set<string>): ReadonlySet<string> {
  const key = `${kind}:${createHash("sha256").update(content).digest("base64")}`;
  let files = kept.get(key);
  if (files) kept.delete(key);
  else files = find();
  // The most recently used last.
  kept.set(key, files);
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
  return files;
}

// Pictures, attachments, PDFs and 3D models of a document's HTML.
export function documentFiles(html: string): ReadonlySet<string> {
  if (!html.includes("/api/files/")) return NONE;
  return keptBy("html", html, () => {
    const files = new Set<string>();
    cleanHtml(html, (tagName, attribs) => {
      for (const attr of ["src", "href", "data-pdf", "data-model"]) {
        const file = fileUrl.exec(attribs[attr] || "")?.[1];
        if (file) files.add(file);
      }
      return { tagName, attribs };
    });
    return files;
  });
}
// Images placed on a whiteboard, and the pictures of its link cards and
// table previews (#898).
export function boardFiles(state: Uint8Array): ReadonlySet<string> {
  return keptBy("board", state, () => {
    const files = new Set<string>();
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, state);
      for (const item of whiteboardItems(doc))
        for (const url of [item.src, ...previewPictures(item)]) {
          const file = typeof url === "string" && fileUrl.exec(url)?.[1];
          if (file) files.add(file);
        }
    } finally {
      doc.destroy();
    }
    return files;
  });
}

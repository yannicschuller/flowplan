// Live file names (#1143): a block that shows an uploaded file under its
// name – a file card's title, an image's alternative text, a link whose
// text is the name – shows the file's current name (files.name) wherever
// it is shown, without a copy in the document. The document keeps the name
// the block was made with (what encrypted pages, files the reader may not
// see and other programs show); a label of its own stays and wins.
//
// "No label of its own" is a label equal to the file's current name or to a
// name it had before (files.former_names, kept by a rename,
// modules/databases/file-rename-server.ts). So documents from before need no change, and
// renaming a file changes no document.
//
// Pure: shared by the browser (modules/files/ui/file-live-names.ts, the editor)
// and the server (modules/document-model/file-live-names-server.ts: shared and published
// pages, exports, search).
import { Transform } from "@tiptap/pm/transform";
import type { Attrs, Node as PMNode } from "@tiptap/pm/model";
import { z } from "zod";
import type { JsonValue } from "@/modules/shared/json-value";

export type FileNames = { name: string; former: string[] };

// How many earlier names a file keeps.
export const FORMER_NAMES_MAX = 20;

// The id of an uploaded file's address (/api/files/<id>, also with the view
// of a picture after "?"), or undefined.
const FILE_URL = /^\/api\/files\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[?#].*)?$/i;
const storedText = z.string();
export function liveFileId(url: JsonValue | undefined): string | undefined {
  const text = storedText.safeParse(url).data;
  return text === undefined ? undefined : FILE_URL.exec(text)?.[1]?.toLowerCase();
}

// The ids of the uploaded files a stored document refers to.
export function fileIdsIn(html: string): string[] {
  const ids = new Set<string>();
  for (const match of html.matchAll(/\/api\/files\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi)) ids.add(match[1].toLowerCase());
  return [...ids];
}

// files.former_names (JSON, oldest first) as a list.
const storedNameList = z.array(z.json());
const formerName = z.string().min(1);
export function formerNames(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const list = storedNameList.safeParse(JSON.parse(raw)).data ?? [];
    return list.flatMap((name) => formerName.safeParse(name).data ?? []);
  } catch {
    return [];
  }
}

// files.former_names after renaming from `previous` to `next`: the earlier
// names without the new one, the newest last, at most FORMER_NAMES_MAX.
export function addFormerName(raw: string | null | undefined, previous: string, next: string): string | null {
  const names = [...formerNames(raw).filter((name) => name !== previous && name !== next), ...(previous && previous !== next ? [previous] : [])];
  return names.length ? JSON.stringify(names.slice(-FORMER_NAMES_MAX)) : null;
}

// What a block labelled `label` shows for a file with `names` (unknown:
// the label as stored).
export function shownFileName(label: string, names: FileNames | null | undefined): string {
  if (!names || !names.name || !label || label === names.name) return label;
  return names.former.includes(label) ? names.name : label;
}

// The document with the current names in the blocks that show a file under
// a name it had; null when nothing changes. `names` answers only for files
// the reader may see.
export function liveFileBlocks(doc: PMNode, names: (fileId: string) => FileNames | null | undefined): PMNode | null {
  const attrs: { pos: number; attrs: Attrs }[] = [];
  const texts: { from: number; to: number; node: PMNode; name: string }[] = [];
  const shown = (url: JsonValue | undefined, stored: JsonValue | undefined) => {
    const id = liveFileId(url);
    const label = storedText.safeParse(stored).data;
    if (!id || label === undefined) return null;
    const name = shownFileName(label, names(id));
    return name !== label ? name : null;
  };
  doc.descendants((node, pos) => {
    if (node.type.name === "media") {
      const name = shown(node.attrs.src, node.attrs.title);
      if (name) attrs.push({ pos, attrs: { ...node.attrs, title: name } });
    } else if (node.type.name === "image") {
      const name = shown(node.attrs.src, node.attrs.alt);
      if (name) attrs.push({ pos, attrs: { ...node.attrs, alt: name } });
    } else if (node.isText) {
      const link = node.marks.find((mark) => mark.type.name === "link");
      const name = link ? shown(link.attrs.href, node.text) : null;
      if (name) texts.push({ from: pos, to: pos + node.nodeSize, node, name });
    }
    return true;
  });
  if (!attrs.length && !texts.length) return null;
  const tr = new Transform(doc);
  // Attributes keep every position; the texts go from the end backwards.
  for (const a of attrs) tr.setNodeMarkup(a.pos, undefined, a.attrs);
  for (const x of texts.reverse()) tr.replaceWith(x.from, x.to, doc.type.schema.text(x.name, x.node.marks));
  return tr.doc;
}

// db-dialect-scan: sqlite-only file – reads AFFiNE's own SQLite files.
// Reads an AFFiNE workspace export into a plain model (no Yjs types left)
// that modules/import-export/importers/affine.ts turns into pages. Two exports exist:
//
// 1. The workspace file ".affine" (desktop app: "Export workspace"). It is
//    a SQLite database (verified in AFFiNE's source, packages/frontend/
//    native/schema and apps/electron/src/helper/dialog/dialog.ts, which
//    VACUUMs the workspace database into the chosen file):
//    - version 2 (nbstore, current): tables meta(space_id), snapshots(doc_id,
//      data, created_at, updated_at), updates(doc_id, created_at, data),
//      clocks, blobs(key, data, mime, size, created_at, deleted_at), …
//      A document is its snapshot plus its updates in order of created_at;
//      the workspace's root document has the space id as doc_id.
//    - version 1 (older desktop apps): updates(id, data, timestamp, doc_id),
//      blobs(key, data, timestamp), version_info, …; the root document has
//      no doc_id, the others their sub-document guid.
//    Every "data" is a Yjs update (encoding v1).
// 2. The BlockSuite snapshot ZIP ("Export → Snapshot", ZipTransformer in
//    blocksuite/affine/widgets/linked-doc/src/transformers/zip.ts): one
//    "<title>-<id>.snapshot.json" per document ({type: "page", meta, blocks})
//    and the files as "assets/<blob id>.<ext>" (a blob id with "/" makes a
//    sub-folder). Versions before January 2025 add an info.json with the
//    workspace's tags ({properties: {tags: {options}}}) and keep the tag ids
//    in meta.tags; since then BlockSuite's Transformer writes "tags: []" and
//    no info.json (framework/store/src/transformer/transformer.ts
//    _exportDocMeta). Folders, collections, journals, properties and icons
//    are never part of it (#82).
//
// The Yjs documents (verified against the BlockSuite / AFFiNE sources):
// - root document: map "meta" {name, pages: [{id, title, createDate,
//   updatedDate, tags: [tag id], trash}], properties: {tags: {options:
//   [{id, value, color}]}}}; map "setting" {collections: [{id, name, rules:
//   {filters: [{type, key, method, value}]}, allowList: [doc id]}]} (older:
//   filterList instead of rules); map "affine:workspace-properties"
//   {pageProperties: {<doc id>: {system: {journal: {value}}}}} (legacy
//   journal dates); map "spaces" {<doc id>: sub document} (older versions).
// - a document (doc_id = its id): map "blocks" {<block id>: Y.Map with
//   "sys:id", "sys:flavour", "sys:children" (Y.Array of ids) and "prop:<name>"
//   per property; texts are Y.Text with Quill deltas, objects Y.Map, arrays
//   Y.Array, "Boxed" values a Y.Map {type: "$blocksuite:internal:native$",
//   value}. Blocks with flat data (affine:table) store nested properties as
//   "prop:cells.<row>:<column>.text".
// - workspace database (AFFiNE's ORM on Yjs, one document per table):
//   "db$folders" (folders and the links in them: {id, parentId, type:
//   folder|doc|tag|collection, data: name or target id, index}),
//   "db$docProperties" ({id, journal: "YYYY-MM-DD", primaryMode,
//   isTemplate: boolean (a template, #116), …, "custom:<property id>": value
//   as text}), "db$docCustomPropertyInfo"
//   (the properties: {id, name, type: text|number|checkbox|date|…,
//   isDeleted}), "db$explorerIcon" ({id: "doc|folder|collection|tag:<id>",
//   icon: {type: "emoji", unicode} | {type: "affine-icon", name, color}});
//   every row is a top-level map named by its key, deleted rows carry
//   "$$DELETED". Favourites: "userdata$<user>$favorite" ({key: "doc:<id>"}).
//   Older workspaces keep properties in the root document's map
//   "affine:workspace-properties": schema.pageProperties.custom {<id>: {name,
//   type}} and pageProperties {<doc id>: {custom: {<id>: {value}}}}
//   (packages/frontend/core/src/modules/db/schema/schema.ts,
//   doc/stores/doc-properties.ts, explorer-icon/store/explorer-icon.ts).
//
// Everything here is untrusted: sizes, counts and nesting are bounded, a
// document that cannot be read is skipped with a warning, and object keys
// that could reach a prototype are dropped.
//
// Large workspace files (#76, #82): a file on disk (the upload, streamed
// there) is opened in place; a document is read from it when it is
// converted and its files (blobs) when the import writes them – memory holds
// one document and one file at a time, plus the converted pages.
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { getHeapStatistics, setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { join, posix } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import * as Y from "yjs";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { mimeOf } from "./html";
import { maxImportFiles, tooManyFiles } from "./types";

// How many documents and files an import may bring is set per instance
// (modules/import-export/importers/types.ts maxImportPages, maxImportFiles).
export const AFFINE_LIMITS = {
  docBytes: 32 * 1024 * 1024,
  totalDocBytes: 256 * 1024 * 1024,
  blocks: 20000,
  depth: 60,
  blobBytes: 100 * 1024 * 1024,
  snapshotBytes: 32 * 1024 * 1024,
  textLength: 200_000,
  // Rows of the workspace file read for its documents (snapshots and
  // updates); a crafted file with more is refused.
  parts: 5_000_000,
  // Entries of the document list; far above any import limit.
  metas: 1_000_000,
};
const MB = 1024 * 1024;
// The limits for a workspace file of this size: documents (held in memory
// while they are converted) may grow with the file up to 1 GB, files
// (read one at a time) with the file itself. The base values stay the floor.
export function affineLimitsFor(fileBytes: number) {
  return {
    totalDocBytes: Math.max(AFFINE_LIMITS.totalDocBytes, Math.min(fileBytes, 1024 * MB)),
    blobBytes: Math.max(AFFINE_LIMITS.blobBytes, fileBytes),
  };
}
// Memory (#163): the converted pages of a workspace stay in memory until
// they are written – about three times the bytes of its documents (measured
// with a synthetic workspace of 1,500 documents: 56 MB of documents, about
// 170 MB more live heap at the peak). A workspace that would not fit into
// the heap still free is refused with what helps, instead of the process
// running out of memory and taking the server down. The heap in use counts
// garbage not collected yet: before refusing, it is collected once.
export const AFFINE_MEMORY_FACTOR = 3;
type HeapStats = { heap_size_limit: number; used_heap_size: number };
let gc: (() => void) | null = null;
function collectGarbage() {
  try {
    if (!gc) {
      setFlagsFromString("--expose-gc");
      const collect = z.function().safeParse(runInNewContext("gc"));
      if (!collect.success) return;
      gc = () => collect.data();
    }
    gc();
  } catch {
    /* not available: decide on the numbers as they are */
  }
}
export function requireAffineMemory(docBytes: number, heap: () => HeapStats = getHeapStatistics, collect = collectGarbage) {
  const need = docBytes * AFFINE_MEMORY_FACTOR;
  const freeNow = () => Math.max(0, heap().heap_size_limit - heap().used_heap_size);
  let free = freeNow();
  if (need <= free * 0.9) return;
  collect();
  free = freeNow();
  if (need > free * 0.9)
    throw new HttpError(
      413,
      `Für diesen AFFiNE-Arbeitsbereich reicht der Arbeitsspeicher des Servers nicht: der Import braucht etwa ${Math.ceil(need / MB)} MB, frei sind ${Math.floor(free / MB)} MB. Mehr Arbeitsspeicher für Flowplan (NODE_OPTIONS=--max-old-space-size=…) hilft, oder den Arbeitsbereich in AFFiNE aufteilen.`,
    );
}
const TEXT_ID = "$blocksuite:internal:text$";
const NATIVE_ID = "$blocksuite:internal:native$";
const SURFACE_TEXT_ID = "affine:surface:text";
const SURFACE_YMAP_ID = "affine:surface:ymap";
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export type AValue = string | number | boolean | bigint | null | undefined | AText | AValue[] | AProps;
export type AProps = { [key: string]: AValue };
type StoredValue = AValue | Uint8Array | StoredValue[] | { [key: string]: StoredValue };
type YValue = StoredValue | Y.Doc | Y.Text | Y.Map<YValue> | Y.Array<YValue> | Y.XmlFragment | Y.XmlHook;
export type DeltaOp = {
  insert: YValue;
  attributes?: {
    reference?: AValue;
    link?: AValue;
    latex?: AValue;
    color?: AValue;
    background?: AValue;
    code?: AValue;
    strike?: AValue;
    underline?: AValue;
    italic?: AValue;
    bold?: AValue;
  };
};
// A text (Y.Text or its JSON form) as its Quill delta.
export class AText {
  constructor(readonly delta: DeltaOp[]) {}
  get plain(): string {
    return this.delta.map((op) => (isAffineString(op.insert) ? op.insert : "")).join("");
  }
}
export type ABlock = { id: string; flavour: string; props: AProps; children: ABlock[] };
export type ADocMeta = {
  id: string;
  title: string;
  created?: number;
  updated?: number;
  tags: string[];
  trash: boolean;
};
// A document: its meta data, the blocks read when it is converted (null:
// not readable) – never all documents' blocks at once.
export type ADoc = ADocMeta & { load: () => ABlock | null };
// A property of documents (AFFiNE's "custom" doc properties).
export type AProperty = { name: string; type: string };
export type AFolderNode = { id: string; parentId: string | null; type: string; data: string; index: string };
export type AFilter = { type: string; key: string; method: string; value?: string };
export type ACollection = { id: string; name: string; filters: AFilter[]; allowList: string[] };
// A file of the workspace: its size, the first bytes (to recognise the type)
// and the content, read when needed (from the open workspace file).
export type ABlob = { size: number; mime: string; head: Buffer; read: () => Buffer };
export const memoryBlob = (data: Buffer, mime: string): ABlob => ({ size: data.length, mime, head: data.subarray(0, 16), read: () => data });
export type AffineFormat = "sqlite-v2" | "sqlite-v1" | "snapshot";
export type AWorkspace = {
  format: AffineFormat;
  name: string;
  docs: ADoc[];
  tags: Map<string, { name: string; color?: string }>;
  folders: AFolderNode[];
  collections: ACollection[];
  // Per document: journal date, primary mode (page/edgeless), …
  docProps: Map<string, AProps>;
  // Property definitions by id; values are docProps["custom:<id>"].
  properties: Map<string, AProperty>;
  // Icons by "doc:<id>", "folder:<id>", "collection:<id>": an emoji, or
  // "affine-icon" for one of AFFiNE's own symbols (not taken over).
  icons: Map<string, string>;
  favorites: Set<string>;
  blobs: Map<string, ABlob>;
  warnings: string[];
  // Closes the workspace file once the import no longer reads files from it.
  close?: () => void;
};

const SQLITE_HEADER = Buffer.from("SQLite format 3\0", "latin1");
export const isSqlite = (bytes: Buffer) => bytes.length >= 100 && bytes.subarray(0, 16).equals(SQLITE_HEADER);
export const isSnapshotZip = (entries: Map<string, Buffer>) => [...entries.keys()].some((name) => /\.snapshot\.json$/i.test(name));

/* ---------- plain values from Yjs and from snapshot JSON ---------- */

export const isAffineString = (value: YValue): value is string => z.util.getParsedType(value) === "string";
export const isAffineNumber = (value: AValue): value is number => z.util.getParsedType(value) === "number" || Number.isNaN(value);
export function affineLookup<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return table[key];
}
const record = (): AProps => Object.create(null);
export function propsOf(value: AValue): AProps | undefined {
  return z.util.isObject(value) && !(value instanceof AText) ? value : undefined;
}
export function indexedProps(value: AValue) {
  return Array.isArray(value) ? value : propsOf(value);
}
export function withId(value: AValue): value is AProps & { id: string } {
  return isAffineString(propsOf(value)?.id);
}
export const str = (value: AValue, max = 1000) => (isAffineString(value) ? value.slice(0, max) : "");
export const num = (value: AValue) => (isAffineNumber(value) && Number.isFinite(value) ? value : undefined);
function setPath(target: AProps, path: string[], value: AValue) {
  let node = target;
  for (const [i, part] of path.entries()) {
    if (UNSAFE_KEYS.has(part)) return;
    if (i === path.length - 1) node[part] = value;
    else {
      node = propsOf(node[part]) ?? (node[part] = record());
    }
  }
}
const clipDelta = (delta: z.JSONType | undefined | { insert?: YValue; attributes?: StoredValue }[]): DeltaOp[] => {
  if (!Array.isArray(delta)) return [];
  let left = AFFINE_LIMITS.textLength;
  const out: DeltaOp[] = [];
  for (let i = 0; i < Math.min(delta.length, 20000) && left > 0; i++) {
    const op = delta[i];
    if (!z.util.isObject(op) && !Array.isArray(op)) continue;
    const { insert, attributes } = Array.isArray(op) ? {} : op;
    const text = isAffineString(insert) ? insert.slice(0, left) : insert;
    if (isAffineString(text)) left -= text.length;
    const marks = z.util.isObject(attributes) || Array.isArray(attributes) ? propsOf(plainJson(attributes, 0)) : undefined;
    out.push(marks ? { insert: text, attributes: marks } : { insert: text });
  }
  return out;
};
// Plain JSON values (already decoded); keys that could reach a prototype go.
function plainJson(value: StoredValue, depth: number): AValue {
  if (depth > AFFINE_LIMITS.depth) return undefined;
  if (value === null || value === undefined) return value;
  if (value instanceof AText) return value;
  if (value instanceof Uint8Array) return undefined;
  if (Array.isArray(value)) return value.slice(0, 100000).map((item) => plainJson(item, depth + 1));
  if (!z.util.isObject(value)) {
    const kind = z.util.getParsedType(value);
    return kind === "string" || kind === "boolean" || kind === "number" || kind === "nan" || kind === "bigint" ? value : undefined;
  }
  const out = record();
  for (const [key, item] of Object.entries(value)) if (!UNSAFE_KEYS.has(key)) out[key] = plainJson(item, depth + 1);
  return out;
}
// A Yjs value as plain data; texts become AText, boxed values their content.
export function fromY(value: YValue, depth = 0): AValue {
  if (depth > AFFINE_LIMITS.depth) return undefined;
  if (value instanceof Y.Text) return new AText(clipDelta(value.toDelta()));
  if (value instanceof Y.Map) {
    if (value.get("type") === NATIVE_ID && value.has("value")) return fromY(value.get("value"), depth + 1);
    const out = record();
    for (const [key, item] of value.entries()) if (!UNSAFE_KEYS.has(key)) out[key] = fromY(item, depth + 1);
    return out;
  }
  if (value instanceof Y.Array) return value.toArray().slice(0, 100000).map((item) => fromY(item, depth + 1));
  if (value instanceof Y.AbstractType || value instanceof Y.Doc) return undefined;
  return plainJson(value, depth);
}
// The same for a snapshot's JSON (markers instead of Yjs types).
export function fromSnapshotJson(value: z.JSONType | undefined, depth = 0): AValue {
  if (depth > AFFINE_LIMITS.depth) return undefined;
  if (Array.isArray(value)) return value.slice(0, 100000).map((item) => fromSnapshotJson(item, depth + 1));
  if (!z.util.isObject(value)) return plainJson(value, depth);
  if (value[TEXT_ID] === true || value[SURFACE_TEXT_ID] === true) return new AText(clipDelta(value.delta));
  if (value[NATIVE_ID] === true) return fromSnapshotJson(value.value, depth + 1);
  if (value[SURFACE_YMAP_ID] === true) return fromSnapshotJson(value.json, depth + 1);
  const out = record();
  for (const [key, item] of Object.entries(value)) if (!UNSAFE_KEYS.has(key)) out[key] = fromSnapshotJson(item, depth + 1);
  return out;
}

/* ---------- blocks ---------- */

type BlockNode = { flavour: string; props: AProps; children: string[] };
function blockTree(nodes: Map<string, BlockNode>, rootId: string) {
  const seen = new Set<string>();
  const build = (id: string, depth: number): ABlock | null => {
    const node = nodes.get(id);
    if (!node || seen.has(id) || depth > AFFINE_LIMITS.depth) return null;
    seen.add(id);
    return {
      id,
      flavour: node.flavour,
      props: node.props,
      children: node.children.map((child) => build(child, depth + 1)).filter((b): b is ABlock => !!b),
    };
  };
  return build(rootId, 0);
}
// The block tree of a document's Y.Doc (map "blocks").
export function readDocBlocks(doc: Y.Doc): ABlock | null {
  const blocks = doc.getMap<YValue>("blocks");
  if (blocks.size > AFFINE_LIMITS.blocks) throw new Error("too many blocks");
  const nodes = new Map<string, BlockNode>();
  let rootId: string | null = null;
  for (const [id, value] of blocks.entries()) {
    if (!(value instanceof Y.Map)) continue;
    const flavour = value.get("sys:flavour");
    if (!isAffineString(flavour)) continue;
    const children = value.get("sys:children");
    const props = record();
    for (const [key, item] of value.entries())
      if (key.startsWith("prop:")) setPath(props, key.slice(5).split(".").slice(0, 8), fromY(item));
    nodes.set(id, {
      flavour,
      props,
      children: children instanceof Y.Array ? children.toArray().filter(isAffineString) : [],
    });
    if (flavour === "affine:page" && !rootId) rootId = id;
  }
  return rootId ? blockTree(nodes, rootId) : null;
}
// The block tree of a snapshot ({type: "block", id, flavour, props, children}).
export function readSnapshotBlocks(raw: z.JSONType | undefined): ABlock | null {
  const nodes = new Map<string, BlockNode>();
  let count = 0;
  const visit = (block: z.JSONType | undefined, depth: number): string | null => {
    if (!z.util.isObject(block) && !Array.isArray(block)) return null;
    if (depth > AFFINE_LIMITS.depth || ++count > AFFINE_LIMITS.blocks || Array.isArray(block)) return null;
    if (!isAffineString(block.id) || !isAffineString(block.flavour) || nodes.has(block.id)) return null;
    const entry: BlockNode = { flavour: block.flavour, props: propsOf(fromSnapshotJson(block.props)) ?? record(), children: [] };
    nodes.set(block.id, entry);
    if (Array.isArray(block.children))
      for (const child of block.children) {
        const id = visit(child, depth + 1);
        if (id) entry.children.push(id);
      }
    return block.id;
  };
  const rootId = visit(raw, 0);
  return rootId ? blockTree(nodes, rootId) : null;
}

/* ---------- workspace parts in the root document ---------- */

function strings(values: readonly AValue[], limit: number) {
  const out: string[] = [];
  for (const value of values) {
    if (isAffineString(value)) out.push(value);
    if (out.length === limit) break;
  }
  return out;
}
const snapshotHeader = z.object({
  type: z.literal("page"),
  meta: z.object({
    id: z.string(),
    title: z.string().optional().catch(undefined),
    createDate: z.number().optional().catch(undefined),
    updatedDate: z.number().optional().catch(undefined),
    tags: z.unknown().optional(),
    trash: z.unknown().optional(),
  }),
});
function docMeta(page: (AProps & { id: string }) | z.infer<typeof snapshotHeader>["meta"]): ADocMeta {
  return {
    id: page.id.slice(0, 200),
    title: str(page.title, 500),
    created: num(page.createDate),
    updated: num(page.updatedDate),
    tags: Array.isArray(page.tags) ? strings(page.tags, 200) : [],
    trash: page.trash === true,
  };
}
function docMetas(pages: AValue): ADocMeta[] {
  const docs: ADocMeta[] = [];
  if (!Array.isArray(pages)) return docs;
  for (const page of pages) {
    if (!withId(page)) continue;
    docs.push(docMeta(page));
    if (docs.length >= AFFINE_LIMITS.metas) break;
  }
  return docs;
}
function tagOptions(properties: AValue) {
  const tags = new Map<string, { name: string; color?: string }>();
  const options = propsOf(propsOf(properties)?.tags)?.options;
  if (Array.isArray(options))
    for (const option of options.slice(0, 2000))
      if (withId(option) && isAffineString(option.value) && option.value.trim())
        tags.set(option.id, { name: option.value.trim().slice(0, 100), ...(isAffineString(option.color) && { color: option.color }) });
  return tags;
}
// Collections in the current form ({rules: {filters}}) or the older one
// ({filterList: [{left: {name}, funcName, args}]}).
function collections(raw: AValue): ACollection[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(withId)
    .slice(0, 500)
    .map((c) => {
      const rules = propsOf(c.rules);
      const filters: AFilter[] = [];
      if (Array.isArray(rules?.filters))
        for (const item of rules.filters.slice(0, 50)) {
          if (!z.util.isObject(item) && !Array.isArray(item)) continue;
          const f: AProps = propsOf(item) ?? {};
          filters.push({ type: str(f.type, 50), key: str(f.key, 200), method: str(f.method, 50), ...(f.value !== undefined && { value: String(f.value).slice(0, 2000) }) });
        }
      if (!c.rules && Array.isArray(c.filterList))
        for (const item of c.filterList.slice(0, 50)) {
          const f = propsOf(item);
          const left = str(propsOf(f?.left)?.name, 100);
          const method = str(f?.funcName, 50);
          const args = Array.isArray(f?.args) ? f.args : [];
          let arg: AValue;
          for (const a of args) {
            arg = propsOf(a)?.value;
            if (arg !== null && arg !== undefined) break;
          }
          filters.push(legacyFilter(left, method, arg));
        }
      return {
        id: str(c.id, 200),
        name: str(c.name, 200) || "?",
        filters,
        allowList: Array.isArray(c.allowList) ? strings(c.allowList, 5000) : [],
      };
    });
}
// An old filter as AFFiNE migrates it (CollectionStore.migrateFilterList).
function legacyFilter(left: string, method: string, arg: AValue): AFilter {
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  if ((left === "Created" || left === "Updated") && isAffineNumber(arg)) {
    const key = left === "Created" ? "createdAt" : "updatedAt";
    if (method === "after" || method === "before") return { type: "system", key, method, value: day(arg) };
    if (method === "last") return { type: "system", key, method: "after", value: day(Date.now() - arg * 86400e3) };
  }
  if (left === "Is Favourited" && method === "is") return { type: "system", key: "favorite", method: "is", value: arg ? "true" : "false" };
  if (left === "Is Public" && method === "is") return { type: "system", key: "shared", method: "is", value: arg ? "true" : "false" };
  if (left === "Tags") {
    const list = Array.isArray(arg) ? arg.filter(isAffineString).join(",") : "";
    const tagMethods = {
      "is not empty": "is-not-empty",
      "is empty": "is-empty",
      "contains all": "include-all",
      "contains one of": "include-any-of",
      "does not contains all": "not-include-all",
      "does not contains one of": "not-include-any-of",
    };
    const translated = affineLookup(tagMethods, method);
    if (translated) return { type: "system", key: "tags", method: translated, ...(!!list && { value: list }) };
  }
  return { type: "unknown", key: left || "?", method: method || "?" };
}
// The rows of one table of AFFiNE's Yjs ORM.
function tableRows(doc: Y.Doc) {
  const rows: AProps[] = [];
  for (const key of [...doc.share.keys()].slice(0, 20000)) {
    if (UNSAFE_KEYS.has(key)) continue;
    const row = propsOf(fromY(doc.getMap<YValue>(key)));
    if (!row || row.$$DELETED === true || !Object.keys(row).length) continue;
    rows.push(row);
  }
  return rows;
}

// Icons of the navigation (table "explorerIcon"): emojis, AFFiNE's own
// symbols only as a marker.
function explorerIcons(rows: AProps[]) {
  const icons = new Map<string, string>();
  for (const row of rows.slice(0, 50000)) {
    const icon = propsOf(row.icon);
    if (!withId(row) || !/^(doc|folder|collection|tag):/.test(row.id) || !icon) continue;
    if (icon.type === "emoji" && isAffineString(icon.unicode) && icon.unicode.trim()) icons.set(row.id.slice(0, 220), icon.unicode.trim().slice(0, 32));
    else if (icon.type === "affine-icon" || icon.type === "blob") icons.set(row.id.slice(0, 220), "affine-icon");
  }
  return icons;
}
// The value of a property as Flowplan takes it, or undefined. AFFiNE stores
// every value as text (checkbox "true"/"false", date "YYYY-MM-DD").
export function propertyValue(type: string, raw: AValue): string | number | boolean | undefined {
  if (raw === null || raw === undefined || raw === "") return undefined;
  const text = isAffineString(raw) ? raw.trim().slice(0, 10000) : isAffineNumber(raw) || raw === true || raw === false ? String(raw) : "";
  if (!text) return undefined;
  switch (type) {
    case "number":
    case "progress": {
      const n = Number(text);
      return Number.isFinite(n) ? n : undefined;
    }
    case "checkbox":
      return text === "true";
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : undefined;
    case "text":
      return text;
    default:
      // Tags, journal, mode, people, dates of creation: imported elsewhere
      // or not meaningful outside AFFiNE.
      return undefined;
  }
}

/* ---------- the workspace file (SQLite) ---------- */


// The documents of the workspace file: their keys, and their Yjs updates
// (snapshot first, then the updates in order) read when asked for.
type Sqlite = {
  format: "sqlite-v1" | "sqlite-v2";
  spaceId: string | null;
  keys: string[];
  updates: (key: string) => Uint8Array[] | null;
  blobs: Map<string, ABlob>;
  skippedBlobs: number;
  // Bytes of all documents read (their Yjs updates).
  docBytes: number;
  close: () => void;
};
// The workspace file: a path (opened in place, documents and files read
// when needed until close) or its bytes (copied to a private temp folder,
// everything read at once – the bytes are in memory anyway).
function readSqlite(input: Buffer | string): Sqlite {
  let dir: string | null = null;
  let path: string;
  let db: DatabaseSync | undefined;
  const close = () => {
    try {
      db?.close();
    } catch {
      /* already closed */
    }
    db = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  };
  try {
    const lazy = isAffineString(input);
    if (lazy) path = input;
    else {
      // node:sqlite opens files only.
      dir = mkdtempSync(join(tmpdir(), "flowplan-affine-"));
      path = join(dir, "workspace.affine");
      writeFileSync(path, input, { mode: 0o600 });
    }
    const limits = affineLimitsFor(lazy ? statSync(/*turbopackIgnore: true*/ path).size : input.length);
    try {
      db = new DatabaseSync(path, { readOnly: true });
      db.exec("PRAGMA query_only=1; PRAGMA trusted_schema=0;");
    } catch {
      throw new HttpError(400, "Die AFFiNE-Datei kann nicht gelesen werden.");
    }
    const open = db;
    const tables = new Map<string, Set<string>>();
    try {
      // Only real tables count: views or triggers in a crafted file never run.
      for (const { name } of open.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) {
        if (!isAffineString(name) || !/^[A-Za-z_][A-Za-z0-9_]{0,60}$/.test(name)) continue;
        const columns = new Set(open.prepare(`PRAGMA table_info("${name}")`).all().map((c) => c.name).filter(isAffineString));
        tables.set(name, columns);
      }
    } catch {
      throw new HttpError(400, "Die AFFiNE-Datei kann nicht gelesen werden.");
    }
    const has = (table: string, ...columns: string[]) => columns.every((c) => tables.get(table)?.has(c));
    const v2 = has("snapshots", "doc_id", "data") && has("updates", "doc_id", "data", "created_at") && has("blobs", "key", "data", "mime");
    const v1 = !v2 && has("updates", "id", "data", "doc_id") && has("blobs", "key", "data");
    if (!v1 && !v2) throw new HttpError(400, "Die Datei ist keine AFFiNE-Arbeitsbereichsdatei.");
    // Sizes first, so a huge document is never read into memory.
    const tooLarge = new Set<string>();
    const sizes = v2
      ? `SELECT doc_id, SUM(n) n FROM (SELECT doc_id, length(data) n FROM snapshots UNION ALL SELECT doc_id, length(data) n FROM updates) GROUP BY doc_id`
      : `SELECT doc_id, SUM(length(data)) n FROM updates GROUP BY doc_id`;
    let total = 0;
    for (const row of open.prepare(sizes).all()) {
      if (Number(row.n) > AFFINE_LIMITS.docBytes) tooLarge.add(String(row.doc_id ?? ""));
      else total += Number(row.n) || 0;
    }
    // In memory, all documents together stay within the limit; read from
    // disk one at a time, a document only within its own.
    if (!lazy && total > limits.totalDocBytes) throw new HttpError(413, "Der AFFiNE-Arbeitsbereich ist zu groß.");
    let spaceId: string | null = null;
    if (v2 && has("meta", "space_id")) {
      const id = open.prepare("SELECT space_id FROM meta LIMIT 1").get()?.space_id;
      if (isAffineString(id)) spaceId = id;
    }
    // Where each document's rows are (row ids only, never the data).
    type Part = [table: 0 | 1, row: number];
    const parts = new Map<string, Part[]>();
    let count = 0;
    const note = (docId: SQLOutputValue, table: 0 | 1, row: SQLOutputValue) => {
      const key = docId === null ? "" : String(docId);
      if (tooLarge.has(key)) return;
      if (++count > AFFINE_LIMITS.parts) throw new HttpError(413, "Der AFFiNE-Arbeitsbereich ist zu groß.");
      const list = parts.get(key);
      if (list) list.push([table, Number(row)]);
      else parts.set(key, [[table, Number(row)]]);
    };
    if (v2) {
      for (const row of open.prepare("SELECT rowid r, doc_id FROM snapshots").iterate()) note(row.doc_id, 0, row.r);
      for (const row of open.prepare("SELECT rowid r, doc_id FROM updates ORDER BY doc_id, created_at").iterate()) note(row.doc_id, 1, row.r);
    } else for (const row of open.prepare("SELECT rowid r, doc_id FROM updates ORDER BY id").iterate()) note(row.doc_id, 1, row.r);
    const data = [v2 ? open.prepare("SELECT data FROM snapshots WHERE rowid=?") : null, open.prepare("SELECT data FROM updates WHERE rowid=?")];
    const readDoc = (key: string) => {
      const list = parts.get(key);
      if (!list || !db) return null;
      const out: Uint8Array[] = [];
      for (const [table, row] of list) {
        const value = data[table]?.get(row)?.data;
        if (value instanceof Uint8Array) out.push(value);
      }
      return out;
    };
    // Bytes in memory: everything now.
    const loaded = lazy ? null : new Map([...parts.keys()].map((key) => [key, readDoc(key) || []]));
    // Files: size, type and first bytes now; the content when it is used.
    const blobs = new Map<string, ABlob>();
    let blobBytes = 0,
      skippedBlobs = 0;
    const maxFiles = maxImportFiles();
    const content = open.prepare(`SELECT data FROM blobs WHERE rowid=?`);
    const blobQuery = v2
      ? "SELECT rowid id, key, length(data) size, substr(data, 1, 16) head, mime FROM blobs WHERE deleted_at IS NULL"
      : "SELECT rowid id, key, length(data) size, substr(data, 1, 16) head FROM blobs";
    for (const row of open.prepare(blobQuery).iterate()) {
      if (!(row.head instanceof Uint8Array) || !isAffineString(row.key)) continue;
      if (blobs.size >= maxFiles) {
        skippedBlobs++;
        continue;
      }
      const size = Number(row.size);
      if (blobBytes + size > limits.blobBytes) continue;
      blobBytes += size;
      const mime = isAffineString(row.mime) ? row.mime.slice(0, 100) : "";
      const read = () => {
        if (!db) throw new HttpError(500, "Die AFFiNE-Datei ist schon geschlossen.");
        const value = content.get(row.id)?.data;
        return value instanceof Uint8Array ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : Buffer.alloc(0);
      };
      blobs.set(row.key.slice(0, 200), lazy ? { size, mime, head: Buffer.from(row.head), read } : memoryBlob(read(), mime));
    }
    if (!lazy) close();
    return {
      format: v2 ? "sqlite-v2" : "sqlite-v1",
      spaceId,
      keys: [...parts.keys()],
      updates: (key) => (loaded ? (loaded.get(key) ?? null) : readDoc(key)),
      blobs,
      skippedBlobs,
      docBytes: total,
      close,
    };
  } catch (error) {
    close();
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Die AFFiNE-Datei kann nicht gelesen werden.");
  }
}

function yDoc(updates: Uint8Array[]) {
  const doc = new Y.Doc();
  for (const update of updates) Y.applyUpdate(doc, update);
  return doc;
}

// The workspace file as its bytes or (large uploads) its path on disk; with
// a path, call close() on the result once the import is written.
export function readAffineFile(input: Buffer | string, fallbackName: string): AWorkspace {
  const sqlite = readSqlite(input);
  try {
    requireAffineMemory(sqlite.docBytes);
  } catch (error) {
    sqlite.close();
    throw error;
  }
  let done = false;
  const warnings: string[] = [];
  if (sqlite.skippedBlobs) warnings.push(tooManyFiles(sqlite.skippedBlobs));
  const keys = new Set(sqlite.keys);
  // Opened documents of the workspace (root, tables); destroyed at the end.
  const opened: Y.Doc[] = [];
  const open = (key: string) => {
    const updates = sqlite.updates(key);
    if (!updates) return null;
    try {
      return yDoc(updates);
    } catch {
      warnings.push("Ein Dokument konnte nicht gelesen werden.");
      return null;
    }
  };
  const keep = (doc: Y.Doc | null) => {
    if (doc) opened.push(doc);
    return doc;
  };
  try {
    // The root document: the space id (v2), no id (v1), else the one with
    // the list of documents.
    let root: Y.Doc | null = null;
    if (sqlite.spaceId && keys.has(sqlite.spaceId)) root = keep(open(sqlite.spaceId));
    else if (sqlite.format === "sqlite-v1" && keys.has("")) root = keep(open(""));
    else
      for (const key of keys) {
        if (/^(db|userdata)\$/.test(key)) continue;
        const doc = open(key);
        if (doc?.getMap("meta").has("pages")) {
          root = keep(doc);
          break;
        }
        doc?.destroy();
      }
    if (!root) throw new HttpError(400, "Die AFFiNE-Datei enthält keinen Arbeitsbereich.");
    const meta = propsOf(fromY(root.getMap<YValue>("meta"))) ?? record();
    const metas = docMetas(meta.pages);
    // Older versions keep each document as a sub-document with its own guid.
    const guids = new Map<string, string>();
    for (const [id, sub] of root.getMap<unknown>("spaces").entries()) if (sub instanceof Y.Doc) guids.set(id, sub.guid);
    // A document is read when it is converted, then let go.
    const docs: ADoc[] = metas.map((m) => {
      const key = [m.id, guids.get(m.id), `space:${m.id}`].find((k): k is string => !!k && keys.has(k));
      return {
        ...m,
        load: () => {
          const doc = key !== undefined ? open(key) : null;
          if (!doc) return null;
          try {
            return readDocBlocks(doc);
          } catch {
            warnings.push("Ein Dokument konnte nicht gelesen werden.");
            return null;
          } finally {
            doc.destroy();
          }
        },
      };
    });
    // The workspace database: one document per table.
    const table = (name: string) => {
      const key = [...keys].find((k) => k === `db$${name}` || new RegExp(`^db\\$[^$]+\\$${name}$`).test(k));
      const doc = key ? keep(open(key)) : null;
      return doc ? tableRows(doc) : [];
    };
    const folders = table("folders")
      .filter((r) => withId(r) && isAffineString(r.type) && isAffineString(r.data))
      .slice(0, 20000)
      .map((r) => ({
        id: str(r.id, 200),
        parentId: isAffineString(r.parentId) ? r.parentId : null,
        type: str(r.type, 30),
        data: str(r.data, 500),
        index: str(r.index, 200),
      }));
    const docProps = new Map<string, AProps>();
    const properties = new Map<string, AProperty>();
    // Legacy properties in the root document first, the tables override.
    const legacy = propsOf(fromY(root.getMap<YValue>("affine:workspace-properties")));
    const pageProperties = indexedProps(legacy?.pageProperties);
    if (pageProperties)
      for (const [id, item] of Object.entries(pageProperties).slice(0, AFFINE_LIMITS.metas)) {
        const props = propsOf(item);
        const out = record();
        for (const kind of ["system", "custom"]) {
          const entries = indexedProps(props?.[kind]);
          if (!entries) continue;
          for (const [key, info] of Object.entries(entries)) {
            const value = propsOf(info)?.value;
            if (value != null && !UNSAFE_KEYS.has(key)) out[kind === "custom" ? `custom:${key}` : key] = String(value);
          }
        }
        docProps.set(id, out);
      }
    const schema = propsOf(legacy?.schema);
    const legacyDefs = indexedProps(propsOf(schema?.pageProperties)?.custom);
    if (legacyDefs)
      for (const [id, item] of Object.entries(legacyDefs).slice(0, 500)) {
        const def = propsOf(item);
        if (def && isAffineString(def.type)) properties.set(id, { name: str(def.name, 200), type: str(def.type, 40) });
      }
    for (const row of table("docProperties"))
      if (withId(row)) {
        const out = docProps.get(row.id) || record();
        for (const [key, value] of Object.entries(row)) if (value != null) out[key] = value;
        docProps.set(row.id, out);
      }
    for (const row of table("docCustomPropertyInfo").slice(0, 500))
      if (withId(row) && isAffineString(row.type)) {
        if (row.isDeleted === true) properties.delete(row.id);
        else properties.set(row.id, { name: str(row.name, 200) || properties.get(row.id)?.name || "", type: str(row.type, 40) });
      }
    const favorites = new Set<string>();
    for (const key of keys)
      if (/^userdata\$[^$]+\$favorite$/.test(key)) {
        const doc = keep(open(key));
        for (const row of doc ? tableRows(doc) : []) if (isAffineString(row.key) && row.key.startsWith("doc:")) favorites.add(row.key.slice(4));
      }
    const setting = propsOf(fromY(root.getMap<YValue>("setting")));
    const workspace: AWorkspace = {
      format: sqlite.format,
      name: str(meta.name, 200).trim() || fallbackName,
      docs,
      tags: tagOptions(meta.properties),
      folders,
      collections: collections(setting?.collections),
      docProps,
      properties,
      icons: explorerIcons(table("explorerIcon")),
      favorites,
      blobs: sqlite.blobs,
      warnings,
      close: sqlite.close,
    };
    done = true;
    return workspace;
  } finally {
    for (const doc of opened) doc.destroy();
    if (!done) sqlite.close();
  }
}

/* ---------- the snapshot ZIP ---------- */

export function readSnapshotZip(entries: Map<string, Buffer>, fallbackName: string): AWorkspace {
  const warnings: string[] = [];
  const docs: ADoc[] = [];
  let tags = new Map<string, { name: string; color?: string }>();
  let info = false;
  const blobs = new Map<string, ABlob>();
  const maxFiles = maxImportFiles();
  let skippedBlobs = 0;
  for (const [name, data] of entries) {
    const base = posix.basename(name);
    if (name.includes("__MACOSX") || base.startsWith(".")) continue;
    // "assets/<blob id>.<ext>"; a blob id with "/" is a sub-folder.
    const asset = /(?:^|\/)assets\/(.+)$/.exec(name);
    if (asset) {
      if (blobs.size >= maxFiles) skippedBlobs++;
      else blobs.set(asset[1].replace(/\.[^./]*$/, "").slice(0, 200), memoryBlob(data, mimeOf(base)));
      continue;
    }
    if (base === "info.json") {
      try {
        tags = tagOptions(propsOf(fromSnapshotJson(JSON.parse(data.toString("utf8"))))?.properties);
        info = true;
      } catch {
        /* without tag names */
      }
      continue;
    }
    if (!/\.snapshot\.json$/i.test(base) || docs.length >= AFFINE_LIMITS.metas) continue;
    if (data.length > AFFINE_LIMITS.snapshotBytes) {
      warnings.push("Ein Dokument ist zu groß und wurde übersprungen.");
      continue;
    }
    let snapshot: unknown;
    try {
      snapshot = JSON.parse(data.toString("utf8"));
    } catch {
      warnings.push("Ein Dokument konnte nicht gelesen werden.");
      continue;
    }
    const header = snapshotHeader.safeParse(snapshot);
    if (!header.success) continue;
    const meta = docMeta(header.data.meta);
    // The blocks are read again when the document is converted.
    docs.push({
      ...meta,
      load: () => {
        const page: z.JSONType = JSON.parse(data.toString("utf8"));
        return z.util.isObject(page) ? readSnapshotBlocks(page.blocks) : null;
      },
    });
  }
  if (skippedBlobs) warnings.push(tooManyFiles(skippedBlobs));
  // What only the workspace file carries (#82): since 2025 AFFiNE's
  // snapshots have no tags either.
  warnings.push(
    info
      ? "Ordner, Sammlungen, Journale, Eigenschaften und Symbole von Dokumenten enthält nur die Arbeitsbereichsdatei (.affine)."
      : "Tags, Ordner, Sammlungen, Journale, Eigenschaften und Symbole von Dokumenten enthält nur die Arbeitsbereichsdatei (.affine); AFFiNE schreibt sie nicht in Snapshots.",
  );
  // Nor whether a document is a template (#116): the snapshot's meta is
  // {id, title, createDate, tags} only.
  warnings.push("Ob ein Dokument eine Vorlage ist, steht nur in der Arbeitsbereichsdatei (.affine); aus einem Snapshot werden Vorlagen gewöhnliche Seiten.");
  return {
    format: "snapshot",
    name: fallbackName,
    docs,
    tags,
    folders: [],
    collections: [],
    docProps: new Map(),
    properties: new Map(),
    icons: new Map(),
    favorites: new Set(),
    blobs,
    warnings,
  };
}

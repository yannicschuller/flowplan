// Anytype spaces (#1063): the space export "Any-Block" in its JSON form – a
// ZIP with one snapshot per object (`objects/<id>.pb.json`, also `types/`,
// `relations/`, `relationsOptions/`, `templates/`, `filesObjects/`) and the
// files themselves in `files/`. Each snapshot is anytype-heart's
// pb.SnapshotWithType written by jsonpb (core/converter/pbjson,
// core/block/export/export.go): `sbType` ("Page", "STType", "STRelation",
// "STRelationOption", "FileObject", "Template", "Workspace" …) and
// `snapshot.data` with `blocks` (model.Block: id, childrenIds and one
// content – text with style and marks, file, link, bookmark, div, layout,
// latex, table/tableRow/tableColumn, dataview, relation …), `details` (the
// object's relations by key: name, iconEmoji, type, layout, createdDate …),
// `objectTypes` and `collections` (a collection's `objects`). Mark ranges
// count UTF-16 code units, as JavaScript strings do.
//
// - Pages, notes, tasks and other objects become pages with their blocks
//   (paragraphs, headings, lists and checkboxes nested, toggles, quotes,
//   code, callouts, dividers, tables, LaTeX and Mermaid, images and files,
//   bookmarks, links and mentions of other objects). Their relations become
//   page properties, the relation "Tag" the page's tags with Anytype's
//   colours, an emoji the page's icon.
// - Sets and collections become databases: a collection its objects, a set
//   the objects of its types (or with its relation); fields from the
//   relations of its views and of its objects (status and tag with their
//   options and colours), the views as tables, lists, galleries, boards
//   (Kanban) and calendars with their columns, widths and sorts. An object
//   is the content of its record in the first database that holds it
//   (collections first); other databases link to it.
// - Objects of other types than page and note that no set or collection
//   holds are grouped into one database per type (tasks, bookmarks, people …).
// - Templates become templates of the workspace.
// - A page that exactly one other page links to goes below it (as AFFiNE's
//   "nestLinked", switchable in the preview).
// Unknown blocks become a short note and an entry of the import report.
// Older exports (#1088) are read as well: snapshots at the top of the ZIP
// instead of in folders (before anytype-heart 0.36), types, relations and
// options as "SubObject"s, a snapshot without sbType (its kind from its
// folder), names with backslashes (written on Windows, lib/zip-names.ts).
// The protobuf form (`*.pb`) and the new AnyBlock 2.0 bundle are recognised
// and refused with what to do instead, as is an export none of whose
// snapshots is readable. Snapshots are parsed twice – once
// for the index of all objects, once per object when it is converted – so
// only one object's blocks are in memory at a time.
import { randomUUID } from "node:crypto";
import { posix } from "node:path";
import { HttpError } from "../auth";
import { ct } from "../content-locale";
import { calloutIcon } from "../callout-types";
import { newGallery } from "../database-gallery";
import { foldName, tagColorFrom, type PagePropertyType } from "../page-properties";
import { canGroupField } from "../database-groups";
import { zipText, type ZipData } from "../zip-file";
import { ANYBLOCK_V2, ANYTYPE_JSON_SNAPSHOT, ANYTYPE_PB_SNAPSHOT, isAnytypeNames } from "./anytype-names";
import type { FrontmatterValue } from "../frontmatter";
import type { PropertyHints } from "../frontmatter-types";
import type { Field, View } from "../types";
import { codeBlockHtml, esc, fileRef, mimeOf, pageRef, withBlockId } from "./html";
import {
  importReport,
  maxImportFiles,
  maxImportPages,
  tooManyFiles,
  warningList,
  zipImportFile,
  MAX_IMPORT_ROWS,
  type ImportDatabase,
  type ImportFile,
  type ImportPage,
  type ImportTemplate,
  type ImportTree,
  type ReportKind,
} from "./types";

/* ---------- recognising the export ---------- */

const JSON_SNAPSHOT = ANYTYPE_JSON_SNAPSHOT;
const PB_SNAPSHOT = ANYTYPE_PB_SNAPSHOT;
export const isAnytypeExport = (entries: Map<string, unknown>) => isAnytypeNames([...entries.keys()]);

export const ANYTYPE_PROTOBUF =
  "Diese Anytype-Exportdatei ist im Protobuf-Format. Bitte exportiere den Bereich in Anytype noch einmal als „Any-Block“ im Format JSON.";
export const ANYTYPE_V2 =
  "Das Anytype-Format AnyBlock 2.0 (*.anyblock.json) kann Flowplan noch nicht lesen. Bitte exportiere den Bereich in Anytype als „Any-Block“ im Format JSON.";
export const ANYTYPE_EMPTY = "Im Anytype-Export wurden keine Objekte gefunden.";
export const ANYTYPE_UNREADABLE =
  "Die Objekte dieses Anytype-Exports haben eine Form, die Flowplan nicht lesen kann. Bitte aktualisiere Anytype und exportiere den Bereich noch einmal als „Any-Block“ im Format JSON.";

/* ---------- the snapshot ---------- */

type Json = Record<string, unknown>;
type Mark = { range?: { from?: number; to?: number }; type?: string | number; param?: string };
type Block = {
  id: string;
  childrenIds?: string[];
  backgroundColor?: string;
  fields?: Json | null;
  text?: { text?: string; style?: string | number; marks?: { marks?: Mark[] }; checked?: boolean; color?: string; iconEmoji?: string };
  file?: { name?: string; type?: string | number; mime?: string; targetObjectId?: string; hash?: string };
  link?: { targetBlockId?: string };
  bookmark?: { url?: string; title?: string; targetObjectId?: string };
  div?: Json;
  layout?: { style?: string | number };
  latex?: { text?: string; processor?: string | number };
  table?: Json;
  tableRow?: { isHeader?: boolean };
  tableColumn?: Json;
  tableOfContents?: Json;
  dataview?: Dataview;
  relation?: { key?: string };
  smartblock?: Json;
  featuredRelations?: Json;
  [content: string]: unknown;
};
type DvRelation = { key?: string; isVisible?: boolean; width?: number };
type DvSort = { RelationKey?: string; relationKey?: string; type?: string | number };
type DvFilter = Json;
type DvView = { id?: string; type?: string | number; name?: string; relations?: DvRelation[]; sorts?: DvSort[]; filters?: DvFilter[]; groupRelationKey?: string; coverRelationKey?: string };
type Dataview = { source?: string[]; views?: DvView[]; relationLinks?: { key?: string; format?: string | number }[]; TargetObjectId?: string; targetObjectId?: string; isCollection?: boolean; objectOrders?: { viewId?: string; objectIds?: string[] }[] };
type SnapshotData = { blocks?: Block[]; details?: Json; objectTypes?: string[]; collections?: Json | null };
type Snapshot = { sbType?: string | number; snapshot?: { data?: SnapshotData }; data?: SnapshotData };

const str = (v: unknown) => (typeof v === "string" ? v : "");
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" && v ? [v] : []);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : null);

// The enums as jsonpb writes them (names); numbers as a fallback.
const SB_TYPES: Record<number, string> = { 16: "Page", 17: "ProfilePage", 288: "Template", 515: "SubObject", 518: "Workspace", 521: "STRelation", 528: "STType", 529: "STRelationOption", 533: "FileObject" };
const TEXT_STYLES = ["Paragraph", "Header1", "Header2", "Header3", "Header4", "Quote", "Code", "Title", "Checkbox", "Marked", "Numbered", "Toggle", "Description", "Callout", "ToggleHeader1", "ToggleHeader2", "ToggleHeader3"];
const MARK_TYPES = ["Strikethrough", "Keyboard", "Italic", "Bold", "Underscored", "Link", "TextColor", "BackgroundColor", "Mention", "Emoji", "Object"];
const VIEW_TYPES = ["Table", "List", "Gallery", "Kanban", "Calendar", "Graph"];
const LAYOUT_STYLES = ["Row", "Column", "Div", "Header", "TableRows", "TableColumns"];
const LATEX = ["Latex", "Mermaid", "Chart", "Youtube", "Vimeo", "Soundcloud", "GoogleMaps", "Miro", "Figma", "Twitter", "OpenStreetMap", "Reddit", "Facebook", "Instagram", "Telegram", "GithubGist", "Codepen", "Bilibili", "Excalidraw", "Kroki", "Graphviz", "Sketchfab", "Image", "Drawio", "Spotify"];
const FILE_TYPES = ["None", "File", "Image", "Video", "Audio", "PDF"];
const enumName = (v: unknown, names: string[], fallback = "") => (typeof v === "string" ? v : typeof v === "number" ? names[v] ?? fallback : fallback);
const sbTypeOf = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? SB_TYPES[v] ?? String(v) : "");

// Relation formats (model.RelationFormat): numbers in details.
const FORMAT: Record<number, string> = { 0: "longtext", 1: "shorttext", 2: "number", 3: "status", 4: "date", 5: "file", 6: "checkbox", 7: "url", 8: "email", 9: "phone", 10: "emoji", 11: "tag", 100: "object" };
const formatOf = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? FORMAT[v] ?? "longtext" : "longtext");
// Object layouts (model.ObjectType.Layout).
const LAYOUT = { basic: 0, profile: 1, todo: 2, set: 3, note: 9, bookmark: 11, collection: 14 } as const;

// Relations of Anytype's own (the object's machinery, not its content).
const INTERNAL = new Set(
  ("id name type layout resolvedLayout layoutAlign layoutWidth iconEmoji iconImage iconOption iconName coverId coverType coverX coverY coverScale " +
    "creator lastModifiedBy lastOpenedDate lastOpenedBy lastUsedDate lastMessageDate links backlinks mentions featuredRelations snippet spaceId " +
    "isFavorite isArchived isDeleted isHidden isHiddenDiscovery isReadonly internalFlags restrictions setOf sourceObject origin importType " +
    "sourceFilePath workspaceId smartblockTypes targetObjectType templateIsBundled uniqueKey addedDate syncStatus syncDate syncError " +
    "defaultTemplateId spaceDashboardId recommendedRelations recommendedFeaturedRelations recommendedHiddenRelations recommendedFileRelations " +
    "recommendedLayout recommendedLayoutWidth globalName identity identityProfileLink fileExt fileMimeType fileId fileIndexingStatus fileSyncStatus " +
    "fileBackupStatus fileVariantIds sizeInBytes widthInPixels heightInPixels relationKey relationFormat relationOptionColor relationFormatObjectTypes " +
    "relationMaxCount relationReadonlyValue relationDefaultValue revision oldAnytypeID timestamp apiObjectKey pluralName source " +
    "spaceAccessType spaceAccountStatus spaceLocalStatus spaceRemoteStatus spaceShareableStatus spaceUxType participantPermissions " +
    "participantStatus profileOwnerIdentity chatId hasChat headerRelationsLayout autoWidgetTargets autoWidgetDisabled sourceIcon " +
    "isMainChat mentionRead orderId spaceOrder tag")
    .split(" "),
);
// A relation's format as a page property's type.
const PROPERTY_TYPES: Record<string, PagePropertyType> = { number: "number", checkbox: "checkbox", date: "date", url: "url", email: "email", phone: "phone", status: "select", tag: "multiselect" };
// Anytype's own relations a person sees, in case the export lacks their
// relation object.
const BUNDLED: Record<string, { name: string; format: string }> = {
  description: { name: "Description", format: "longtext" },
  done: { name: "Done", format: "checkbox" },
  dueDate: { name: "Due date", format: "date" },
  status: { name: "Status", format: "status" },
  tag: { name: "Tag", format: "tag" },
  createdDate: { name: "Creation date", format: "date" },
  lastModifiedDate: { name: "Last modified date", format: "date" },
};
// Types that are no content of their own (or are pages anyway).
const NO_TYPE_DATABASE = new Set(
  ("page note set collection file image audio video pdf objectType relation relationOption template dashboard date space spaceView " +
    "participant chat chatDerived chatDerivedObject discussion tag profile").split(" "),
);

// Anytype's colours (lib/text-marks.ts palettes; option colours as ours).
const TEXT_COLORS: Record<string, string> = {
  grey: "#8b8a92", yellow: "#d9a400", orange: "#ec6c0e", red: "#e03131", pink: "#d6336c", purple: "#8f4ad9", blue: "#1c7ed6", ice: "#1c7ed6", teal: "#2f9e44", lime: "#2f9e44",
};
const HIGHLIGHTS: Record<string, string> = {
  grey: "#e2e1dd", yellow: "#ffec99", orange: "#ffd8a8", red: "#ffcaca", pink: "#fcc9dc", purple: "#e3d3fa", blue: "#c5e0fa", ice: "#c5e0fa", teal: "#c3eecb", lime: "#c3eecb",
};
const OPTION_COLORS: Record<string, string> = { grey: "gray", yellow: "yellow", orange: "orange", red: "red", pink: "pink", purple: "purple", blue: "blue", ice: "blue", teal: "teal", lime: "green" };
export const anytypeColor = (raw: unknown) => tagColorFrom(OPTION_COLORS[str(raw).toLowerCase()] || "gray");
const CALLOUTS: Record<string, string> = { red: "caution", orange: "warning", yellow: "warning", lime: "tip", teal: "tip", blue: "note", ice: "note", purple: "important", pink: "important" };

// A link a browser opens safely; Anytype's own links to objects
// ("anytype://object?objectId=…") lead to their page.
function safeHref(url: string, objectLink: (id: string) => string | null): string | null {
  if (!url || url.length > 4000) return null;
  const own = /^anytype:\/\/object\?(?:.*&)?objectId=([A-Za-z0-9]+)/i.exec(url.trim());
  if (own) return objectLink(own[1]);
  try {
    const parsed = new URL(url.trim());
    return ["http:", "https:", "mailto:"].includes(parsed.protocol) ? parsed.href : null;
  } catch {
    return /^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(url.trim()) ? `https://${url.trim()}` : null;
  }
}

/* ---------- the index of all objects ---------- */

type ObjectInfo = { id: string; sbType: string; path: string; details: Json; layout: number; typeId: string; dataview?: Dataview; members?: string[] };
type TypeInfo = { id: string; name: string; uniqueKey: string; emoji: string; relations: string[] };
type RelationInfo = { key: string; name: string; format: string; hidden: boolean };
type OptionInfo = { name: string; color: string; relationKey: string };
type FileInfo = { id: string; name: string; mime: string; path: string | null };

// The kind of object a snapshot without (or with an older) sbType holds:
// by its folder, or a "SubObject" of the workspace (older exports: types,
// relations and options) by its layout.
const SB_BY_FOLDER: Record<string, string> = { objects: "Page", types: "STType", relations: "STRelation", relationsOptions: "STRelationOption", templates: "Template", filesObjects: "FileObject" };
const SB_BY_LAYOUT: Record<number, string> = { 4: "STType", 5: "STRelation", 13: "STRelationOption" };
function kindOf(snap: Snapshot, data: SnapshotData, path: string) {
  const own = sbTypeOf(snap.sbType);
  if (own === "SubObject") return SB_BY_LAYOUT[num((data.details as Json | undefined)?.layout) ?? -1] ?? own;
  // "Set" was a kind of its own before sets became pages with layout set.
  if (own === "Set" || own === "Collection") return "Page";
  return own || SB_BY_FOLDER[posix.basename(posix.dirname(path))] || "";
}
function readSnapshot(data: ZipData): Snapshot | null {
  try {
    const parsed = JSON.parse(zipText(data)) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Snapshot) : null;
  } catch {
    return null;
  }
}
// The object's own block: the one with its id, or the one no block names
// as a child.
function rootBlock(blocks: Block[], id: string) {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  if (byId.has(id)) return byId.get(id)!;
  const children = new Set(blocks.flatMap((b) => b.childrenIds || []));
  return blocks.find((b) => b.smartblock !== undefined) ?? blocks.find((b) => !children.has(b.id)) ?? null;
}

export type AnytypeOptions = { nestLinked?: boolean };

export function parseAnytype(entries: Map<string, ZipData>, fallbackTitle: string, options: AnytypeOptions = {}): ImportTree {
  const names = [...entries.keys()];
  const snapshots = names.filter((n) => JSON_SNAPSHOT.test(n));
  if (!snapshots.length) {
    // Also an older protobuf export: `<id>.pb` at the top beside `profile`.
    if (names.some((n) => PB_SNAPSHOT.test(n)) || (names.includes("profile") && names.some((n) => /^[^/]+\.pb$/.test(n)))) throw new HttpError(400, ANYTYPE_PROTOBUF);
    if (names.some((n) => ANYBLOCK_V2.test(n))) throw new HttpError(400, ANYTYPE_V2);
    throw new HttpError(400, ANYTYPE_EMPTY);
  }
  const warnings = warningList();
  const report = importReport();
  const untitled = ct("Ohne Titel", "Untitled");

  const objects = new Map<string, ObjectInfo>();
  const types = new Map<string, TypeInfo>();
  const relations = new Map<string, RelationInfo>();
  const relationKeyById = new Map<string, string>();
  const optionsById = new Map<string, OptionInfo>();
  const fileObjects = new Map<string, FileInfo>();
  let spaceName = "";
  let unreadable = 0,
    archived = 0;
  for (const path of snapshots) {
    const snap = readSnapshot(entries.get(path)!);
    // pb.SnapshotWithType ({sbType, snapshot: {data}}); a bare
    // pb.ChangeSnapshot ({data}) as well.
    const data = snap?.snapshot?.data ?? snap?.data;
    if (!snap || !data || typeof data !== "object") {
      unreadable++;
      continue;
    }
    const details = (data.details && typeof data.details === "object" ? data.details : {}) as Json;
    const id = str(details.id) || posix.basename(path).replace(/\.pb\.json$/, "");
    const sbType = kindOf(snap, data, path);
    if (details.isDeleted === true) continue;
    switch (sbType) {
      case "STType":
        types.set(id, {
          id,
          name: str(details.name),
          uniqueKey: str(details.uniqueKey),
          emoji: str(details.iconEmoji),
          relations: [...list(details.recommendedFeaturedRelations), ...list(details.recommendedRelations)],
        });
        continue;
      case "STRelation": {
        const key = str(details.relationKey);
        if (!key) continue;
        relationKeyById.set(id, key);
        relations.set(key, { key, name: str(details.name) || key, format: formatOf(details.relationFormat), hidden: details.isHidden === true });
        continue;
      }
      case "STRelationOption":
        optionsById.set(id, { name: str(details.name).slice(0, 200), color: str(details.relationOptionColor), relationKey: str(details.relationKey) });
        continue;
      case "FileObject":
      case "File": {
        const ext = str(details.fileExt);
        const base = str(details.name) || id;
        const name = ext && !base.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? `${base}.${ext}` : base;
        // A path written on Windows may carry backslashes (#1088).
        fileObjects.set(id, { id, name: name.slice(0, 200), mime: str(details.fileMimeType) || mimeOf(name), path: str(details.source).replaceAll("\\", "/") || null });
        continue;
      }
      case "Workspace":
      case "SpaceView":
        spaceName ||= str(details.name);
        continue;
      case "Page":
      case "Template":
        break;
      default:
        // Profile, participants, widgets, dates, chats: not content.
        continue;
    }
    if (details.isArchived === true) {
      archived++;
      continue;
    }
    const blocks = Array.isArray(data.blocks) ? data.blocks : [];
    const layout = num(details.resolvedLayout) ?? num(details.layout) ?? 0;
    const info: ObjectInfo = { id, sbType, path, details, layout, typeId: str(details.type) };
    if (sbType === "Page" && (layout === LAYOUT.set || layout === LAYOUT.collection)) {
      const root = rootBlock(blocks, id);
      const dv = blocks.find((b) => b.dataview && (root?.childrenIds || []).includes(b.id))?.dataview ?? blocks.find((b) => b.dataview)?.dataview;
      info.dataview = dv ?? {};
      if (layout === LAYOUT.collection) info.members = list((data.collections as Json | null | undefined)?.objects);
    }
    objects.set(id, info);
  }
  // Nothing readable at all: a form of export this importer does not know.
  if (unreadable === snapshots.length) throw new HttpError(400, ANYTYPE_UNREADABLE);
  if (unreadable) warnings.add(unreadable === 1 ? "1 Anytype-Objekt konnte nicht gelesen werden." : `${unreadable} Anytype-Objekte konnten nicht gelesen werden.`);
  if (archived) warnings.add(archived === 1 ? "1 archiviertes Anytype-Objekt wird nicht übernommen." : `${archived} archivierte Anytype-Objekte werden nicht übernommen.`);
  // Older exports keep the type as a key ("ot-task") in objectTypes only.
  const typeByKey = new Map([...types.values()].map((t) => [t.uniqueKey, t]));
  const typeOf = (o: ObjectInfo) => types.get(o.typeId) ?? typeByKey.get(o.typeId);
  const typeKey = (t: TypeInfo | undefined) => (t?.uniqueKey || "").replace(/^ot-/, "");
  const relation = (key: string): RelationInfo | null => relations.get(key) ?? (BUNDLED[key] ? { key, ...BUNDLED[key], hidden: false } : null);
  const shownRelation = (key: string) => {
    const r = relation(key);
    return r && !r.hidden && (!INTERNAL.has(key) || key === "tag") ? r : null;
  };

  const pagesOf = [...objects.values()].filter((o) => o.sbType === "Page" && o.layout !== LAYOUT.set && o.layout !== LAYOUT.collection);
  const setsOf = [...objects.values()].filter((o) => o.sbType === "Page" && (o.layout === LAYOUT.set || o.layout === LAYOUT.collection));
  const templatesOf = [...objects.values()].filter((o) => o.sbType === "Template");
  const pageIds = new Set(pagesOf.map((o) => o.id));
  const objKey = (id: string) => `obj:${id}`;
  const dbKey = (id: string) => `db:${id}`;
  // The title of an object (a note has none: its first words).
  const titleOf = (id: string): string => {
    const o = objects.get(id);
    if (!o) return types.get(id)?.name || fileObjects.get(id)?.name || untitled;
    const own = str(o.details.name).trim() || (o.layout === LAYOUT.note ? str(o.details.snippet).trim().split("\n")[0].slice(0, 80) : "");
    return own.slice(0, 200) || untitled;
  };

  /* ---------- databases: sets, collections, types ---------- */

  type Db = { key: string; title: string; icon?: string; source: ObjectInfo | null; type: TypeInfo | null; members: string[]; claimed: Set<string> };
  const dbs: Db[] = [];
  const claimedBy = new Map<string, Db>();
  const ordered = (dv: Dataview | undefined, ids: string[]) => {
    const order = dv?.objectOrders?.find((o) => o.viewId === dv.views?.[0]?.id)?.objectIds || [];
    if (!order.length) return ids;
    const rank = new Map(order.map((id, i) => [id, i]));
    return [...ids].sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity));
  };
  const claim = (db: Db) => {
    for (const id of db.members)
      if (!claimedBy.has(id)) {
        claimedBy.set(id, db);
        db.claimed.add(id);
      }
  };
  const byCreation = (a: string, b: string) => (num(objects.get(a)?.details.createdDate) ?? 0) - (num(objects.get(b)?.details.createdDate) ?? 0);
  // Collections first (their objects were put there by hand), then sets.
  for (const o of [...setsOf].sort((a, b) => (a.layout === b.layout ? 0 : a.layout === LAYOUT.collection ? -1 : 1))) {
    let members: string[];
    if (o.layout === LAYOUT.collection) members = (o.members || []).filter((id) => pageIds.has(id));
    else {
      const setOf = list(o.details.setOf).length ? list(o.details.setOf) : list(o.dataview?.source);
      const typeIds = new Set(setOf.filter((id) => types.has(id) || typeByKey.has(id)));
      const relKeys = setOf.map((id) => relationKeyById.get(id)).filter((k): k is string => !!k);
      members = pagesOf
        .filter((p) => typeIds.has(p.typeId) || relKeys.some((k) => { const v = p.details[k]; return v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length); }))
        .map((p) => p.id)
        .sort(byCreation);
      if (!setOf.length) warnings.add("Ein Anytype-Set ohne Quelle wird eine leere Datenbank.");
    }
    const db: Db = { key: dbKey(o.id), title: titleOf(o.id), ...(str(o.details.iconEmoji) ? { icon: str(o.details.iconEmoji) } : {}), source: o, type: null, members: ordered(o.dataview, members), claimed: new Set() };
    claim(db);
    dbs.push(db);
  }
  // Objects of their own types that no set or collection holds: one
  // database per type.
  for (const type of [...types.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    if (NO_TYPE_DATABASE.has(typeKey(type))) continue;
    const members = pagesOf.filter((p) => typeOf(p) === type && !claimedBy.has(p.id)).map((p) => p.id).sort(byCreation);
    if (!members.length) continue;
    const db: Db = { key: `type:${type.id}`, title: (type.name || untitled).slice(0, 200), ...(type.emoji ? { icon: type.emoji } : {}), source: null, type, members, claimed: new Set() };
    claim(db);
    dbs.push(db);
  }
  const dbOfObject = new Map(dbs.filter((d) => d.source).map((d) => [d.source!.id, d]));
  const typeDb = new Map(dbs.filter((d) => d.type).map((d) => [d.type!.id, d]));

  // More pages than one import may bring: counted, not converted.
  const count = 1 + pagesOf.length + dbs.length;
  if (count > maxImportPages()) {
    return {
      source: "anytype",
      title: (spaceName || fallbackTitle).slice(0, 200) || "Anytype",
      pages: pagesOf.map((o) => ({ key: objKey(o.id), parent: null, title: titleOf(o.id), html: "" })),
      files: new Map(),
      warnings: warnings.list(),
      tooMany: true,
    };
  }

  /* ---------- files ---------- */

  const files = new Map<string, ImportFile>();
  const maxFiles = maxImportFiles();
  let skippedFiles = 0,
    missingFiles = 0;
  // Where a file lies in the ZIP: the path the export wrote into its
  // object ("files/<name>"), also below a folder ("spaces/<id>/files/…").
  const byBase = new Map<string, string>();
  for (const n of names) if (/(^|\/)files\/[^/]+$/.test(n)) byBase.set(posix.basename(n).toLowerCase(), n);
  const located = (info: FileInfo | undefined, name?: string) => {
    const path = info?.path;
    if (path) {
      if (entries.has(path)) return path;
      const suffix = names.find((n) => n.endsWith(`/${path}`));
      if (suffix) return suffix;
      const base = byBase.get(posix.basename(path).toLowerCase());
      if (base) return base;
    }
    const byName = name || info?.name;
    return byName ? byBase.get(byName.toLowerCase()) ?? null : null;
  };
  let current: string | null = null;
  const fileOf = (id: string | undefined, fallbackName?: string): { href: string; name: string; mime: string } | null => {
    const info = id ? fileObjects.get(id) : undefined;
    const path = located(info, fallbackName);
    const name = (info?.name || fallbackName || (path ? posix.basename(path) : "") || ct("Datei", "File")).slice(0, 200);
    if (!path) {
      missingFiles++;
      if (current) report.add("file", ct(`„${name}“ fehlt im Export`, `“${name}” is missing from the export`), current);
      return null;
    }
    if (!files.has(path)) {
      if (files.size >= maxFiles) {
        skippedFiles++;
        return null;
      }
      const mime = info?.mime || mimeOf(name);
      files.set(path, zipImportFile(path, name, mime, entries.get(path)!));
    }
    return { href: fileRef(path), name, mime: files.get(path)!.mime };
  };

  /* ---------- links between objects ---------- */

  const templateIds = new Set(templatesOf.map((t) => t.id));
  let linkFrom: Set<string> | null = null;
  // The page (or record) an object of the import became.
  const objectLink = (id: string): string | null => {
    if (templateIds.has(id)) return null;
    if (pageIds.has(id)) {
      linkFrom?.add(objKey(id));
      return pageRef(objKey(id));
    }
    if (dbOfObject.has(id)) {
      linkFrom?.add(dbOfObject.get(id)!.key);
      return pageRef(dbOfObject.get(id)!.key);
    }
    if (typeDb.has(id)) return pageRef(typeDb.get(id)!.key);
    return null;
  };

  /* ---------- relation values ---------- */

  const optionName = (id: string) => optionsById.get(id)?.name ?? (/^bafy[a-z0-9]{20,}$/i.test(id) ? null : id.slice(0, 200));
  const dayOf = (v: unknown): string | null => {
    const n = num(v);
    if (n !== null && n > 0 && n < 8.64e12) return new Date(Math.round(n * 1000 + 12 * 3600e3)).toISOString().slice(0, 10);
    if (typeof v === "string" && !Number.isNaN(new Date(v).getTime())) return new Date(v).toISOString().slice(0, 10);
    return null;
  };
  const iso = (v: unknown) => {
    const n = num(v);
    return n !== null && n > 0 && n < 8.64e12 ? new Date(n * 1000).toISOString() : undefined;
  };
  // A value as a page property (or a text cell): null when empty.
  function plainValue(r: RelationInfo, raw: unknown): FrontmatterValue | null {
    switch (r.format) {
      case "number":
        return num(raw);
      case "checkbox":
        return raw === true ? true : raw === false ? false : null;
      case "date":
        return dayOf(raw);
      case "status":
        return list(raw).map(optionName).find((n): n is string => !!n) ?? null;
      case "tag": {
        const names = list(raw).map(optionName).filter((n): n is string => !!n);
        return names.length ? names : null;
      }
      case "object": {
        const titles = list(raw).filter((id) => objects.has(id) || types.has(id)).map(titleOf);
        return titles.length ? titles.join(", ").slice(0, 2000) : null;
      }
      case "file": {
        const titles = list(raw).map((id) => fileObjects.get(id)?.name).filter((n): n is string => !!n);
        return titles.length ? titles.join(", ").slice(0, 2000) : null;
      }
      default: {
        const text = typeof raw === "string" ? raw : typeof raw === "number" ? String(raw) : "";
        return text.trim() ? text.slice(0, 10000) : null;
      }
    }
  }
  const hints: PropertyHints = new Map();
  const tagColors: Record<string, string> = {};
  const optionsOf = (key: string) => {
    const found = [...optionsById.entries()].filter(([, o]) => o.relationKey === key);
    return { names: [...new Set(found.map(([, o]) => o.name).filter(Boolean))].slice(0, 300), colors: Object.fromEntries(found.filter(([, o]) => o.name && o.color).map(([, o]) => [o.name, anytypeColor(o.color)])) };
  };
  for (const o of optionsById.values()) if (o.relationKey === "tag" && o.name && o.color) tagColors[o.name] = OPTION_COLORS[o.color.toLowerCase()] || "gray";

  /* ---------- blocks ---------- */

  type Ctx = { key: string; blocks: Map<string, Block>; embed: (dv: Dataview, block: Block) => string };
  const note = (kind: ReportKind, detail: string) => current && report.add(kind, detail, current);
  const missingBlock = (what: string) => `<p><em>${esc(ct(`[Anytype: ${what} nicht übernommen]`, `[Anytype: ${what} not imported]`))}</em></p>`;

  function inline(text: string, marks: Mark[]): string {
    const length = text.length;
    const valid = marks
      .map((m) => ({ type: enumName(m.type, MARK_TYPES), from: Math.max(0, Math.min(length, num(m.range?.from) ?? 0)), to: Math.max(0, Math.min(length, num(m.range?.to) ?? 0)), param: str(m.param) }))
      .filter((m) => m.to > m.from);
    const points = [...new Set([0, length, ...valid.flatMap((m) => [m.from, m.to])])].sort((a, b) => a - b);
    let html = "",
      open: string | null = null,
      group = "";
    const flush = () => {
      html += open ? `<a href="${esc(open)}">${group}</a>` : group;
      group = "";
    };
    for (let i = 0; i + 1 < points.length; i++) {
      const [a, b] = [points[i], points[i + 1]];
      const active = valid.filter((m) => m.from <= a && m.to >= b);
      const has = (type: string) => active.find((m) => m.type === type);
      const emoji = has("Emoji");
      let part = esc(emoji?.param ? emoji.param.slice(0, 16) : text.slice(a, b)).replace(/\n/g, "<br>");
      if (has("Keyboard")) part = `<code>${part}</code>`;
      if (has("Strikethrough")) part = `<s>${part}</s>`;
      if (has("Underscored")) part = `<u>${part}</u>`;
      if (has("Italic")) part = `<em>${part}</em>`;
      if (has("Bold")) part = `<strong>${part}</strong>`;
      const color = TEXT_COLORS[(has("TextColor")?.param || "").toLowerCase()];
      if (color) part = `<span style="color: ${color}">${part}</span>`;
      const background = HIGHLIGHTS[(has("BackgroundColor")?.param || "").toLowerCase()];
      if (background) part = `<mark style="background-color: ${background}">${part}</mark>`;
      const target = has("Mention") || has("Object");
      const link = has("Link");
      let href: string | null = null;
      if (target?.param) href = objectLink(target.param);
      else if (link?.param) href = safeHref(link.param, objectLink);
      if (href !== open) {
        flush();
        open = href;
      }
      group += part;
    }
    flush();
    return html;
  }
  const textOf = (b: Block) => inline(str(b.text?.text), Array.isArray(b.text?.marks?.marks) ? b.text!.marks!.marks! : []);
  const plain = (b: Block) => str(b.text?.text);
  const styleOf = (b: Block) => enumName(b.text?.style, TEXT_STYLES, "Paragraph");
  const LIST_STYLES = new Set(["Marked", "Numbered", "Checkbox"]);

  function renderChildren(block: Block, ctx: Ctx, depth: number): string {
    if (depth > 40) return "";
    const kids = (block.childrenIds || []).map((id) => ctx.blocks.get(id)).filter((b): b is Block => !!b);
    let html = "";
    for (let i = 0; i < kids.length; i++) {
      const b = kids[i];
      const style = b.text ? styleOf(b) : "";
      if (b.text && LIST_STYLES.has(style)) {
        const items: Block[] = [];
        while (i < kids.length && kids[i].text && styleOf(kids[i]) === style) items.push(kids[i++]);
        i--;
        const body = items
          .map((item) => {
            const inner = `<p>${textOf(item)}</p>${renderChildren(item, ctx, depth + 1)}`;
            return withBlockId(style === "Checkbox" ? `<li data-type="taskItem" data-checked="${item.text?.checked === true}">${inner}</li>` : `<li>${inner}</li>`, item.id);
          })
          .join("");
        html += style === "Checkbox" ? `<ul data-type="taskList">${body}</ul>` : style === "Numbered" ? `<ol>${body}</ol>` : `<ul>${body}</ul>`;
        continue;
      }
      html += withBlockId(renderBlock(b, ctx, depth), b.id);
    }
    return html;
  }

  function renderTable(block: Block, ctx: Ctx) {
    const [colsId, rowsId] = block.childrenIds || [];
    const columns = (ctx.blocks.get(colsId)?.childrenIds || []).slice(0, 50);
    const rows = (ctx.blocks.get(rowsId)?.childrenIds || []).slice(0, 500);
    if (!columns.length || !rows.length) return "";
    return `<table><tbody>${rows
      .map((rowId) => {
        const row = ctx.blocks.get(rowId);
        const cells = new Map((row?.childrenIds || []).map((id) => [id.slice(rowId.length + 1), ctx.blocks.get(id)]));
        const tag = row?.tableRow?.isHeader ? "th" : "td";
        return `<tr>${columns.map((c) => { const cell = cells.get(c); return `<${tag}><p>${cell?.text ? textOf(cell) : ""}</p></${tag}>`; }).join("")}</tr>`;
      })
      .join("")}</tbody></table>`;
  }

  function renderBlock(b: Block, ctx: Ctx, depth: number): string {
    const children = () => renderChildren(b, ctx, depth + 1);
    if (b.text) {
      const style = styleOf(b);
      const text = textOf(b);
      switch (style) {
        case "Title":
        case "Description":
          return "";
        case "Header1":
        case "Header2":
        case "Header3":
        case "Header4":
          return `<h${style.slice(-1)}>${text}</h${style.slice(-1)}>${children()}`;
        case "Quote":
          return `<blockquote><p>${text}</p>${children()}</blockquote>`;
        case "Code": {
          const lang = str(b.fields?.lang);
          return codeBlockHtml(plain(b), /^[\w+#.-]{1,30}$/.test(lang) ? lang : null);
        }
        case "Toggle":
        case "ToggleHeader1":
        case "ToggleHeader2":
        case "ToggleHeader3":
          return `<details><summary>${esc(plain(b).slice(0, 500) || "…")}</summary><div>${children() || "<p></p>"}</div></details>`;
        case "Callout": {
          const emoji = str(b.text.iconEmoji);
          const symbol = calloutIcon(emoji);
          const type = CALLOUTS[str(b.backgroundColor).toLowerCase()] || "note";
          const own = `${!symbol && emoji ? `${esc(emoji.slice(0, 16))} ` : ""}${text}`;
          return `<aside data-callout="${type}"${symbol ? ` data-callout-icon="${esc(symbol)}"` : ""}>${own ? `<p>${own}</p>` : ""}${children() || (own ? "" : "<p></p>")}</aside>`;
        }
        default:
          return `<p>${text}</p>${children()}`;
      }
    }
    if (b.layout) {
      const style = enumName(b.layout.style, LAYOUT_STYLES, "Row");
      return style === "Header" ? "" : children();
    }
    if (b.smartblock !== undefined || b.featuredRelations !== undefined || b.relation !== undefined) return b.smartblock !== undefined ? children() : "";
    if (b.div !== undefined) return "<hr>";
    if (b.file) {
      const type = enumName(b.file.type, FILE_TYPES, "File");
      const found = fileOf(str(b.file.targetObjectId) || undefined, str(b.file.name) || undefined);
      if (!found) return str(b.file.name) ? `<p>${esc(str(b.file.name).slice(0, 200))}</p>` : "";
      if (type === "Image" && /^image\//.test(found.mime)) return `<img src="${found.href}">`;
      return `<div data-import-file="${found.href}" data-title="${esc(found.name)}"></div>`;
    }
    if (b.link) {
      const target = str(b.link.targetBlockId);
      if (fileObjects.has(target)) {
        const found = fileOf(target);
        return found ? `<div data-import-file="${found.href}" data-title="${esc(found.name)}"></div>` : "";
      }
      const href = objectLink(target);
      const shown = titleOf(target);
      if (!href) note("relation", ct(`Link auf „${shown}“: nicht im Export`, `Link to “${shown}”: not in the export`));
      return href ? `<p><a href="${esc(href)}">${esc(shown)}</a></p>` : objects.has(target) ? `<p>${esc(shown)}</p>` : "";
    }
    if (b.bookmark) {
      const url = str(b.bookmark.url) || str(objects.get(str(b.bookmark.targetObjectId))?.details.source);
      const href = safeHref(url, objectLink);
      const shown = (str(b.bookmark.title) || url).slice(0, 500);
      if (!href) return shown ? `<p>${esc(shown)}</p>` : "";
      note("embed", `bookmark: ${url.slice(0, 200)}`);
      return `<p><a href="${esc(href)}">${esc(shown)}</a></p>`;
    }
    if (b.latex) {
      const processor = enumName(b.latex.processor, LATEX, "Latex");
      const text = str(b.latex.text).trim().slice(0, 20000);
      if (!text) return "";
      if (processor === "Latex") return `<div data-math="${esc(text)}"></div>`;
      if (processor === "Mermaid") return codeBlockHtml(text, "mermaid");
      if (processor === "Graphviz") return codeBlockHtml(text, "dot");
      if (processor === "Kroki" || processor === "Chart") return codeBlockHtml(text, null);
      // Embeds of other sites (YouTube, Figma, Miro …): their address as a link.
      const url = /https?:\/\/[^\s"'<>]+/.exec(text)?.[0];
      const href = url ? safeHref(url, objectLink) : null;
      note("embed", `${processor}: ${(url || text).slice(0, 200)}`);
      return href ? `<p><a href="${esc(href)}">${esc(url!)}</a></p>` : missingBlock(processor);
    }
    if (b.table) return renderTable(b, ctx);
    if (b.tableOfContents !== undefined) return `<div data-toc-block="3"></div>`;
    if (b.dataview) return ctx.embed(b.dataview, b);
    const kind = Object.keys(b).find((k) => !["id", "childrenIds", "fields", "restrictions", "backgroundColor", "align", "verticalAlign"].includes(k)) || "block";
    if (kind === "widget" || kind === "chat") return "";
    warnings.add(`Block „${kind.slice(0, 60)}“ wird nicht übernommen.`);
    note("block", kind.slice(0, 60));
    return missingBlock(kind.slice(0, 60)) + children();
  }

  // An object's content: its blocks below its own block, without the header
  // (title, description, featured relations).
  function convert(o: ObjectInfo, key: string, embed: Ctx["embed"]) {
    const snap = readSnapshot(entries.get(o.path)!);
    const blocks = ((snap?.snapshot?.data ?? snap?.data)?.blocks || []).filter((b): b is Block => !!b && typeof b === "object" && typeof (b as Block).id === "string");
    const root = rootBlock(blocks, o.id);
    current = key;
    const ctx: Ctx = { key, blocks: new Map(blocks.map((b) => [b.id, b])), embed };
    let html = root ? renderChildren(root, ctx, 0) : "";
    // A bookmark object: its address first.
    if (o.layout === LAYOUT.bookmark) {
      const href = safeHref(str(o.details.source), objectLink);
      if (href) html = `<p><a href="${esc(href)}">${esc(str(o.details.source).slice(0, 500))}</a></p>${html}`;
    }
    current = null;
    return html;
  }

  /* ---------- fields and views of the databases ---------- */

  type Built = { database: ImportDatabase; fieldOfKey: Map<string, Field>; objectFields: { field: Field; key: string }[] };
  const built = new Map<string, Built>();
  let viewFilters = 0,
    graphViews = 0;
  const hasValue = (v: unknown) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length);
  function buildFields(db: Db): Built {
    const dv = db.source?.dataview;
    const keys: string[] = [];
    const add = (key: string | undefined) => key && key !== "name" && !keys.includes(key) && keys.push(key);
    for (const r of dv?.views?.[0]?.relations || []) add(r.key);
    for (const view of dv?.views || []) for (const r of view.relations || []) add(r.key);
    for (const r of dv?.relationLinks || []) add(r.key);
    for (const id of db.type?.relations || []) add(relationKeyById.get(id));
    // Relations the records have values for, as further fields.
    for (const id of db.members) for (const [key, value] of Object.entries(objects.get(id)?.details || {})) if (hasValue(value) && shownRelation(key)) add(key);
    const fields: Field[] = [{ id: "title", name: ct("Name", "Name"), type: "text" }];
    const fieldOfKey = new Map<string, Field>([["name", fields[0]]]);
    const objectFields: Built["objectFields"] = [];
    let n = 0;
    for (const key of keys.slice(0, 80)) {
      if (key === "createdDate" || key === "lastModifiedDate") {
        const field: Field = { id: `f${++n}`, name: relation(key)!.name.slice(0, 200), type: key === "createdDate" ? "created_at" : "updated_at" };
        fields.push(field);
        fieldOfKey.set(key, field);
        continue;
      }
      const r = shownRelation(key);
      if (!r) continue;
      const id = `f${++n}`,
        name = r.name.slice(0, 200);
      let field: Field;
      switch (r.format) {
        case "number":
          field = { id, name, type: "number" };
          break;
        case "checkbox":
          field = { id, name, type: "checkbox" };
          break;
        case "date":
          field = { id, name, type: "date", noTime: true };
          break;
        case "url":
          field = { id, name, type: "url" };
          break;
        case "email":
          field = { id, name, type: "email" };
          break;
        case "phone":
          field = { id, name, type: "phone" };
          break;
        case "status":
        case "tag": {
          const { names, colors } = optionsOf(key);
          field = { id, name, type: r.format === "status" ? "select" : "multiselect", options: names, ...(Object.keys(colors).length ? { optionColors: colors } : {}) };
          break;
        }
        case "object":
          field = { id, name, type: "text" };
          objectFields.push({ field, key });
          break;
        case "file":
          note("property", ct(`Eigenschaft „${name}“ (Dateien) als Text`, `Property “${name}” (files) as text`));
          field = { id, name, type: "text" };
          break;
        default:
          field = { id, name, type: "text" };
      }
      fields.push(field);
      fieldOfKey.set(key, field);
    }
    return { database: { fields, views: [], rows: [] }, fieldOfKey, objectFields };
  }
  function buildViews(db: Db, b: Built): View[] {
    const views: View[] = [];
    const fieldIds = b.database.fields.map((f) => f.id);
    for (const view of (db.source?.dataview?.views || []).slice(0, 20)) {
      const kind = enumName(view.type, VIEW_TYPES, "Table");
      const name = (str(view.name).trim() || ct("Ansicht", "View")).slice(0, 100);
      const fieldOf = (key: string | undefined) => (key ? b.fieldOfKey.get(key) : undefined);
      const listed = (view.relations || []).filter((r) => fieldOf(r.key));
      const order = ["title", ...listed.map((r) => fieldOf(r.key)!.id).filter((id) => id !== "title")];
      const fieldOrder = [...new Set([...order, ...fieldIds])];
      const visible = new Set(["title", ...listed.filter((r) => r.isVisible !== false).map((r) => fieldOf(r.key)!.id)]);
      const hiddenFields = listed.length ? fieldIds.filter((id) => !visible.has(id)) : [];
      const columnWidths = Object.fromEntries(listed.filter((r) => num(r.width)).map((r) => [fieldOf(r.key)!.id, Math.max(80, Math.min(800, Math.round(num(r.width)!)))]));
      const sorts = (view.sorts || [])
        .map((s) => ({ field: fieldOf(s.RelationKey || s.relationKey)?.id, direction: enumName(s.type, ["Asc", "Desc", "Custom"], "Asc") === "Desc" ? ("desc" as const) : ("asc" as const) }))
        .filter((s): s is { field: string; direction: "asc" | "desc" } => !!s.field);
      if ((view.filters || []).length) viewFilters++;
      const group = fieldOf(view.groupRelationKey);
      const base = { id: randomUUID(), name, filters: [], sorts, ...(fieldOrder.length > 1 ? { fieldOrder } : {}), ...(hiddenFields.length ? { hiddenFields } : {}) };
      if (kind === "Kanban" && group && canGroupField(group) && ["select", "multiselect", "checkbox"].includes(group.type)) views.push({ ...base, type: "board", groupBy: group.id });
      else if (kind === "Calendar") {
        const date = group?.type === "date" ? group : b.database.fields.find((f) => f.type === "date");
        views.push(date ? { ...base, type: "calendar", dateField: date.id } : { ...base, type: "table" });
      } else if (kind === "Gallery") views.push({ ...base, type: "gallery", gallery: newGallery });
      else if (kind === "List") views.push({ ...base, type: "list" });
      else {
        if (kind === "Graph") graphViews++;
        views.push({ ...base, type: "table", ...(Object.keys(columnWidths).length ? { columnWidths } : {}) });
      }
    }
    if (!views.length) views.push({ id: randomUUID(), name: ct("Tabelle", "Table"), type: "table", filters: [], sorts: [] });
    return views;
  }
  for (const db of dbs) {
    const b = buildFields(db);
    b.database.views = buildViews(db, b);
    built.set(db.key, b);
  }
  // A relation to objects becomes a relation to a database when its
  // objects are records of one; otherwise their titles as text.
  for (const db of dbs) {
    const b = built.get(db.key)!;
    for (const { field, key } of b.objectFields) {
      const counts = new Map<string, number>();
      for (const id of db.members) for (const target of list(objects.get(id)?.details[key])) if (claimedBy.has(target)) counts.set(claimedBy.get(target)!.key, (counts.get(claimedBy.get(target)!.key) || 0) + 1);
      const best = [...counts].sort((x, y) => y[1] - x[1])[0]?.[0];
      if (best) {
        field.type = "relation";
        field.relationPage = pageRef(best);
      } else note("property", ct(`Eigenschaft „${field.name}“ (Objekte) als Text`, `Property “${field.name}” (objects) as text`));
    }
  }

  /* ---------- converting ---------- */

  const embedOf = (dv: Dataview) => {
    const target = str(dv.TargetObjectId) || str(dv.targetObjectId);
    const db = dbOfObject.get(target);
    if (!db) {
      note("block", ct("Eingebettetes Set ohne Quelle im Export", "Embedded set without its source in the export"));
      return missingBlock("Set");
    }
    linkFrom?.add(db.key);
    const views = JSON.stringify(built.get(db.key)!.database.views.slice(0, 1).map((v) => ({ ...v, id: randomUUID() })));
    return `<div data-linked-database="${randomUUID()}" data-linked-source="${esc(pageRef(db.key))}" data-linked-views="${esc(views)}" data-linked-version="1"></div>`;
  };
  const pages: ImportPage[] = [];
  const ROOT = "anytype:root";
  const root: ImportPage = { key: ROOT, parent: null, title: (spaceName || fallbackTitle).slice(0, 200) || "Anytype", html: "", folder: true };
  pages.push(root);
  const linksFrom = new Map<string, Set<string>>();
  let iconImages = 0;
  const sortedPages = [...pagesOf].sort((a, b) => titleOf(a.id).localeCompare(titleOf(b.id)));
  const converted = new Map<string, ImportPage>();
  for (const o of sortedPages) {
    const key = objKey(o.id);
    const links = new Set<string>();
    linkFrom = links;
    const html = convert(o, key, embedOf);
    linkFrom = null;
    links.delete(key);
    linksFrom.set(key, links);
    const properties: Record<string, FrontmatterValue> = {};
    const tags: string[] = [];
    for (const [rk, value] of Object.entries(o.details)) {
      if (!hasValue(value)) continue;
      if (rk === "tag") {
        for (const name of list(value).map(optionName)) if (name && !tags.includes(name)) tags.push(name);
        continue;
      }
      if (rk === "createdDate" || rk === "lastModifiedDate") continue;
      const r = shownRelation(rk);
      if (!r) continue;
      const v = plainValue(r, value);
      if (v === null || r.name in properties) continue;
      properties[r.name.slice(0, 100)] = v;
      const type: PagePropertyType = PROPERTY_TYPES[r.format] ?? "text";
      if (!hints.has(foldName(r.name))) hints.set(foldName(r.name), type === "select" || type === "multiselect" ? { type, options: optionsOf(rk).names } : { type });
    }
    if (str(o.details.iconImage)) iconImages++;
    const cover = num(o.details.coverType) === 1 ? fileOf(str(o.details.coverId)) : null;
    const page: ImportPage = {
      key,
      parent: ROOT,
      title: titleOf(o.id),
      html,
      ...(iso(o.details.createdDate) ? { created: iso(o.details.createdDate) } : {}),
      ...(iso(o.details.lastModifiedDate) ? { updated: iso(o.details.lastModifiedDate) } : {}),
      ...(tags.length ? { tags } : {}),
      ...(Object.keys(properties).length ? { properties } : {}),
      ...(str(o.details.iconEmoji) ? { icon: str(o.details.iconEmoji).slice(0, 16) } : {}),
      ...(cover ? { cover: decodeURIComponent(cover.href.slice("fp-import://file/".length)) } : {}),
    };
    converted.set(o.id, page);
    pages.push(page);
  }
  // The databases with their records: an object is its record's content in
  // the database that claimed it; elsewhere the record links to it.
  for (const db of dbs) {
    const b = built.get(db.key)!;
    const members = db.members.slice(0, MAX_IMPORT_ROWS);
    if (db.members.length > MAX_IMPORT_ROWS) warnings.add(`Maximal ${MAX_IMPORT_ROWS} Einträge je Tabelle.`);
    b.database.rows = members.map((id) => {
      const o = objects.get(id)!;
      const page = converted.get(id)!;
      const cells: Record<string, unknown> = { title: page.title };
      for (const [key, field] of b.fieldOfKey) {
        if (field.id === "title" || field.type === "created_at" || field.type === "updated_at") continue;
        const raw = o.details[key];
        if (!hasValue(raw)) continue;
        let value: unknown;
        if (field.type === "relation") value = list(raw).filter((t) => claimedBy.get(t)?.key === decodeURIComponent(field.relationPage!.slice("fp-import://page/".length))).map((t) => pageRef(objKey(t)));
        else if (field.type === "multiselect") value = list(raw).map(optionName).filter((x): x is string => !!x && (field.options || []).includes(x));
        else if (field.type === "select") value = list(raw).map(optionName).find((x) => !!x && (field.options || []).includes(x)) ?? null;
        else if (field.type === "date") value = dayOf(raw);
        else value = plainValue(shownRelation(key) ?? { key, name: key, format: "longtext", hidden: false }, raw);
        if (value !== null && value !== undefined && !(Array.isArray(value) && !value.length)) cells[field.id] = value;
      }
      const own = db.claimed.has(id);
      if (own) page.inRecord = true;
      return {
        cells,
        html: own ? page.html : `<p><a href="${esc(pageRef(objKey(id)))}">${esc(page.title)}</a></p>`,
        ...(page.created ? { created: page.created } : {}),
        ...(page.updated ? { updated: page.updated } : {}),
        ...(own ? { key: page.key } : {}),
        ...(page.icon ? { icon: page.icon } : {}),
      };
    });
    pages.push({ key: db.key, parent: ROOT, title: db.title, html: "", kind: "database", database: b.database, ...(db.icon ? { icon: db.icon } : {}) });
    linksFrom.set(db.key, new Set());
  }
  // Records' pages hang below their database (not written in "pages" mode).
  for (const page of pages) if (page.inRecord) page.parent = claimedBy.get(page.key.slice(4))!.key;
  // Template objects: templates of the workspace.
  const templates: ImportTemplate[] = [];
  for (const o of templatesOf) {
    const html = convert(o, `tpl:${o.id}`, () => "");
    templates.push({ key: `tpl:${o.id}`, name: titleOf(o.id), kind: "document", html, ...(str(o.details.iconEmoji) ? { icon: str(o.details.iconEmoji).slice(0, 16) } : {}) });
  }

  /* ---------- the tree ---------- */

  // A page or database that exactly one other page links to goes below it
  // (#167 as for AFFiNE), without cycles.
  const byKey = new Map(pages.map((p) => [p.key, p]));
  const linkers = new Map<string, string[]>();
  for (const [from, targets] of linksFrom) {
    const page = byKey.get(from);
    if (!page || page.inRecord || page.kind) continue;
    for (const to of targets) linkers.set(to, [...(linkers.get(to) || []), from]);
  }
  const moves = new Map<string, string>();
  const parentOf = (key: string) => moves.get(key) ?? byKey.get(key)?.parent ?? null;
  // Newer pages first: of two pages linking to each other, the one made
  // later goes below the older (in Anytype a new page is mostly made from
  // a link on the page it belongs to).
  const createdOf = (key: string) => num(objects.get(key.slice(key.indexOf(":") + 1))?.details.createdDate) ?? 0;
  for (const [to, from] of [...linkers].sort((a, b) => createdOf(b[0]) - createdOf(a[0]))) {
    const target = byKey.get(to);
    if (from.length !== 1 || !target || target.inRecord || target.parent !== ROOT) continue;
    let up: string | null = from[0],
      depth = 0;
    while (up && up !== to && depth++ < 60) up = parentOf(up);
    if (up === to || depth >= 50) continue;
    moves.set(to, from[0]);
  }
  if (options.nestLinked !== false) for (const [key, parent] of moves) byKey.get(key)!.parent = parent;

  if (missingFiles) warnings.add(missingFiles === 1 ? "1 Bild oder Anhang fehlt in der Datei." : `${missingFiles} Bilder oder Anhänge fehlen in der Datei.`);
  if (skippedFiles) warnings.add(tooManyFiles(skippedFiles, maxFiles));
  if (iconImages) warnings.add(iconImages === 1 ? "1 Bild als Symbol eines Anytype-Objekts wird nicht übernommen (nur Emojis)." : `${iconImages} Bilder als Symbole von Anytype-Objekten werden nicht übernommen (nur Emojis).`);
  if (viewFilters) warnings.add(viewFilters === 1 ? "1 Ansicht hat in Anytype Filter; sie wird ohne Filter übernommen." : `${viewFilters} Ansichten haben in Anytype Filter; sie werden ohne Filter übernommen.`);
  if (graphViews) warnings.add(graphViews === 1 ? "1 Graph-Ansicht wird eine Tabelle." : `${graphViews} Graph-Ansichten werden Tabellen.`);
  if (!pagesOf.length && !dbs.length) warnings.add("Keine Dokumente gefunden.");
  // The space page only when more than one page is at the top.
  const wrap = pages.filter((p) => p.parent === ROOT && !p.inRecord).length > 1;
  if (!wrap) {
    pages.splice(pages.indexOf(root), 1);
    for (const page of pages) if (page.parent === ROOT) page.parent = null;
  }
  return {
    source: "anytype",
    title: root.title,
    pages,
    files,
    warnings: warnings.list(),
    report,
    tagColors,
    ...(hints.size ? { propertyTypes: hints } : {}),
    ...(moves.size ? { linkedBelow: moves.size } : {}),
    ...(templates.length ? { templates } : {}),
    ...(wrap ? { wrapper: ROOT } : {}),
  };
}

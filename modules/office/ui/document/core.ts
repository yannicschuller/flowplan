// What is used of the library behind a text document (view.ts opens it).
import type { DocJson } from "@/modules/office/office-doc-repair";
import type { XmlNode } from "@/modules/office/office-doc-footer";
import type { SuperDoc } from "superdoc";
import type { SuperDocUI, SuperDocUIState } from "superdoc/ui";
import type { Doc } from "yjs";
import type { Schema } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { PageMargins, PageSize } from "@/modules/office/office-doc-page";
import type { JsonMembers, JsonValue } from "@/modules/shared/json-value";

export type SearchMatch = { from: number; to: number };
export type SearchState = { matches: SearchMatch[]; activeMatchIndex: number };
type LinkedStyle = { id: string; type: string; definition?: { attrs?: { name?: string; outlineLevel?: number | null } } };
export type Notes = { id: string; content?: DocJson[] }[];
export type CommentRow = { commentId?: string; importedId?: string; parentCommentId?: string; trackedChange?: boolean; resolvedTime?: number | string | null; [field: string]: JsonValue | undefined };
// What is used of the editor behind it (its types are looser than this).
type Heard = { transaction: { transaction: Transaction }; update: object };
type Done = { success: boolean };
type PageStyles = { pageSize?: Record<string, number>; pageMargins?: Record<string, number> };
export type DocCore = {
  commands: {
    setSearchSession: (query: string, options: { caseSensitive?: boolean; ignoreDiacritics?: boolean; searchModel?: "visible" }) => SearchState;
    clearSearchSession: () => void;
    goToSearchResult: (match: SearchMatch) => boolean;
    nextSearchMatch: () => SearchState;
    previousSearchMatch: () => SearchState;
    replaceSearchMatch: (text: string) => SearchState;
    replaceAllSearchMatches: (text: string) => { replacedCount: number };
    insertPageBreak: () => boolean;
    setImage: (image: { src: string; alt?: string; size?: { width: number; height: number } }) => boolean;
    toggleLink: (link: { href: string; text?: string }) => boolean;
    unsetLink: () => boolean;
    setLinkedStyle: (style: LinkedStyle) => boolean;
    setTextSelection: (at: { from: number; to: number }) => boolean;
  };
  converter?: { getSchema: (editor: DocCore) => DocJson | null; exportToDocx: <Rest extends (object | string | boolean | undefined)[]>(json: DocJson, ...rest: Rest) => Promise<string> | string; linkedStyles?: LinkedStyle[]; comments?: CommentRow[]; footnotes?: Notes; endnotes?: Notes; commentAuthorSource?: { names?: Set<string> }; convertedXml?: Record<string, XmlNode>; pageStyles?: PageStyles; bodySectPr?: JsonMembers | null };
  state: EditorState;
  schema: Schema;
  view: { dispatch: (tr: Transaction) => void; dom: HTMLElement; focus: () => void };
  doc: { info: (input: Record<string, never>) => { counts: { words: number; characters?: number } } } & PageApi & TocApi & NotesApi;
  getJSON: () => DocJson;
  storage?: { image?: { media?: Record<string, string> }; tableOfContents?: { pageMap?: Map<string, number> | null; pageMapDoc?: EditorState["doc"] } };
  presentationEditor?: { scrollToPositionAsync: (pos: number, options: { block?: "start" | "center"; behavior?: "auto" | "smooth" }) => Promise<boolean>; getActiveStoryLocator?: () => { storyType: string; noteId?: string } | null; exitActiveStorySurface?: () => void; setZoom?: (factor: number) => void };
  exportDocx: (options: { exportXmlOnly: boolean }) => Promise<Blob | string | null | undefined>;
  on: <Name extends keyof Heard>(event: Name, listener: (payload: Heard[Name]) => void) => void;
  emit: (event: "commentsUpdate", payload: Record<string, never>) => void;
  off: <Name extends keyof Heard>(event: Name, listener: (payload: Heard[Name]) => void) => void;
};
export type DocView = {
  superdoc: SuperDoc;
  ui: SuperDocUI;
  core: () => DocCore;
  element: HTMLElement;
  // What is being written in a footnote, for the others and the file: the
  // library itself waits until the note is left.
  keepNote: () => void;
  // The document everybody shares; null: only looking.
  shared: Doc | null;
  // A comment is resolved (or open again), or gone together with its answers.
  settleComment: (id: string, resolved: boolean) => void;
  removeComment: (id: string) => void;
  destroy: () => void;
};
// The library's own types are looser, and wider: what is there of it is asked
// once, here. (Asking for "commands" this way does not make them.)
const MEMBERS = ["commands", "state", "schema", "on", "off"];
export const isCore = <T>(editor: T): editor is T & DocCore => editor instanceof Object && MEMBERS.every((name) => name in editor);
export const inNote = (core: DocCore) => (core.presentationEditor?.getActiveStoryLocator?.()?.storyType ?? "").endsWith("note");

export type Refs = { default?: string; first?: string; even?: string };
type Address = { kind: "section"; sectionId: string };
export type Section = { address: Address; pageSetup?: Partial<PageSize>; margins?: Partial<PageMargins>; headerFooterMargins?: { header?: number; footer?: number }; oddEvenHeadersFooters?: boolean; footerRefs?: Refs };
export type PageApi = {
  sections: {
    list: () => { items: Section[] };
    setPageSetup: (input: { target: Address; width: number; height: number; orientation: "portrait" | "landscape" }) => Done;
    setPageMargins: (input: { target: Address } & PageMargins) => Done;
    setHeaderFooterRef: (input: { target: Address; kind: "footer"; variant: keyof Refs; refId: string }) => Done;
  };
  headerFooters: { parts: { create: (input: { kind: "footer"; sourceRefId?: string }) => { success: boolean; refId?: string }; list: (input: { kind: "footer" }) => { items: { refId: string; partPath: string }[] } } };
};

type TocAddress = { kind: "block"; nodeType: "tableOfContents"; nodeId: string };
export type Block = { kind: "block"; nodeType: "paragraph" | "heading" | "listItem"; nodeId: string };
export type TocApi = {
  toc: { list: () => { items: { address: TocAddress }[] }; update: (input: { target: TocAddress; mode: "all" | "pageNumbers" }) => Done; remove: (input: { target: TocAddress }) => Done };
  create: { tableOfContents: (input: { at: { kind: "documentStart" } | { kind: "before"; target: Block }; config: { rightAlignPageNumbers: boolean } }) => { success: boolean } };
};

type NoteAddress = { kind: "entity"; entityType: "footnote"; noteId: string };
export type NotesApi = { footnotes: { insert: (input: { type: "footnote"; content: string }) => { success: boolean }; remove: (input: { target: NoteAddress }) => { success: boolean } } };

export type Commands = SuperDocUIState["toolbar"]["commands"];

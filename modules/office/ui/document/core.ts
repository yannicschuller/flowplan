// What is used of the library behind a text document (view.ts opens it).
import type { Marked } from "./replaced";
import type { DocJson, repairDocument } from "@/modules/office/office-doc-repair";
import type { XmlNode } from "@/modules/office/office-doc-footer";
import type { SuperDoc } from "superdoc";
import type { SuperDocUI, SuperDocUIState } from "superdoc/ui";
import type { Doc } from "yjs";
import type { PageMargins, PageSize } from "@/modules/office/office-doc-page";

export type SearchState = { matches: unknown[]; activeMatchIndex: number };
type LinkedStyle = { id: string; type: string; definition?: { attrs?: { name?: string } } };
export type CommentRow = { commentId?: string; importedId?: string; parentCommentId?: string; trackedChange?: boolean; resolvedTime?: unknown; [field: string]: unknown };
// What is used of the editor behind it (its types are looser than this).
export type Step = { toJSON: () => unknown; constructor: { fromJSON: (schema: unknown, json: unknown) => unknown } };
export type Transaction = { docChanged: boolean; steps: Step[]; step: (step: unknown) => Transaction; setSelection: (selection: unknown) => Transaction; setMeta: (key: string, value: unknown) => Transaction };
type PageStyles = { pageSize?: Record<string, number>; pageMargins?: Record<string, number> };
export type DocNode = Marked & { textContent: string; check: () => void };
export type DocCore = {
  commands: {
    setSearchSession: (query: string, options: { caseSensitive?: boolean; ignoreDiacritics?: boolean; searchModel?: "visible" }) => SearchState;
    clearSearchSession: () => void;
    goToSearchResult: (match: unknown) => boolean;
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
  } & Record<string, (...args: never[]) => unknown>;
  converter?: { getSchema: (editor: unknown) => DocJson | null; exportToDocx: (json: DocJson, ...rest: unknown[]) => unknown; linkedStyles?: LinkedStyle[]; comments?: CommentRow[]; commentAuthorSource?: { names?: Set<string> }; convertedXml?: Record<string, XmlNode>; pageStyles?: PageStyles; bodySectPr?: unknown };
  state: { tr: Transaction; doc: DocNode; plugins: { key: string; spec: { filterTransaction?: (...args: unknown[]) => boolean } }[]; selection: { from: number; to: number; empty: boolean; toJSON: () => unknown } };
  schema: Parameters<typeof repairDocument>[1] & { nodeFromJSON: (json: DocJson) => DocNode };
  view: { dispatch: (tr: Transaction) => void; dom: HTMLElement; focus: () => void; state: DocCore["state"] };
  doc: { info: (input: Record<string, never>) => { counts: { words: number; characters?: number } } } & PageApi & TocApi & NotesApi;
  storage?: { tableOfContents?: { pageMap?: Map<string, number> | null; pageMapDoc?: unknown } };
  presentationEditor?: { scrollToPositionAsync: (pos: number, options: { block?: "start" | "center"; behavior?: "auto" | "smooth" }) => Promise<boolean>; getActiveStoryLocator?: () => { storyType: string; noteId?: string } | null; exitActiveStorySurface?: () => void; setZoom?: (factor: number) => void };
  exportDocx: (options: { exportXmlOnly: boolean }) => Promise<unknown>;
  on: (event: string, listener: (payload: never) => void) => void;
  emit: (event: string, payload: object) => void;
  off: (event: string, listener: (payload: never) => void) => void;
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
export const inNote = (core: DocCore) => /note$/.test(core.presentationEditor?.getActiveStoryLocator?.()?.storyType ?? "");

export type Refs = { default?: string; first?: string; even?: string };
type Address = { kind: "section"; sectionId: string };
export type Section = { address: Address; pageSetup?: Partial<PageSize>; margins?: Partial<PageMargins>; headerFooterMargins?: { header?: number; footer?: number }; oddEvenHeadersFooters?: boolean; footerRefs?: Refs };
export type PageApi = {
  sections: {
    list: () => { items: Section[] };
    setPageSetup: (input: { target: Address; width: number; height: number; orientation: "portrait" | "landscape" }) => unknown;
    setPageMargins: (input: { target: Address } & PageMargins) => unknown;
    setHeaderFooterRef: (input: { target: Address; kind: "footer"; variant: keyof Refs; refId: string }) => unknown;
  };
  headerFooters: { parts: { create: (input: { kind: "footer"; sourceRefId?: string }) => { success: boolean; refId?: string }; list: (input: { kind: "footer" }) => { items: { refId: string; partPath: string }[] } } };
};

type TocAddress = { kind: "block"; nodeType: "tableOfContents"; nodeId: string };
export type Block = { kind: "block"; nodeType: "paragraph" | "heading" | "listItem"; nodeId: string };
export type TocApi = {
  toc: { list: () => { items: { address: TocAddress }[] }; update: (input: { target: TocAddress; mode: "all" | "pageNumbers" }) => unknown; remove: (input: { target: TocAddress }) => unknown };
  create: { tableOfContents: (input: { at: { kind: "documentStart" } | { kind: "before"; target: Block }; config: { rightAlignPageNumbers: boolean } }) => { success: boolean } };
};

type NoteAddress = { kind: "entity"; entityType: "footnote"; noteId: string };
export type NotesApi = { footnotes: { insert: (input: { type: "footnote"; content: string }) => { success: boolean }; remove: (input: { target: NoteAddress }) => { success: boolean } } };

export type Commands = SuperDocUIState["toolbar"]["commands"];

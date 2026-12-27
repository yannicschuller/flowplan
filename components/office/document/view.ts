// One SuperDoc editor on one Yjs document (components/office/document-editor.tsx).
// Of the library only the pages are used; its toolbar, comment column, link
// window and menus stay off, Flowplan's own drive it through `ui` and the
// editor's commands.
import { Map as YMap, type Doc } from "yjs";
import type { SuperDoc } from "superdoc";
import type { SuperDocUI } from "superdoc/ui";
import { keepEndnotes, repairDocument, type DocJson } from "@/lib/office-doc-repair";
import { inOrder } from "@/lib/office-doc-page";
import type { OfficeAwareness } from "./awareness";
import { lazyCommands } from "./commands";
import type { TocApi } from "./contents";
import type { NotesApi } from "./notes";
import type { PageApi } from "./page";
import type { Marked } from "./replaced";
import { followUndo, textFirst } from "./shared";
import type { XmlNode } from "@/lib/office-doc-footer";

export const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export type SearchState = { matches: unknown[]; activeMatchIndex: number };
type LinkedStyle = { id: string; type: string; definition?: { attrs?: { name?: string } } };
type CommentRow = { commentId?: string; importedId?: string; parentCommentId?: string; trackedChange?: boolean; resolvedTime?: unknown; [field: string]: unknown };
// What is used of the editor behind it (its types are looser than this).
type Step = { toJSON: () => unknown; constructor: { fromJSON: (schema: unknown, json: unknown) => unknown } };
type Transaction = { docChanged: boolean; steps: Step[]; step: (step: unknown) => Transaction; setSelection: (selection: unknown) => Transaction; setMeta: (key: string, value: unknown) => Transaction };
type PageStyles = { pageSize?: Record<string, number>; pageMargins?: Record<string, number> };
type DocNode = Marked & { textContent: string; check: () => void };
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

type ViewOptions = {
  host: HTMLElement;
  // The docx. A document with content already takes the text and its parts
  // from there, and from the file what Yjs does not carry. (That is what the
  // library does with "isNewFile" and both; without it, it drops the file
  // and then lacks the styles for the toolbar, embedded files …)
  file: ArrayBuffer;
  // null: only looking at a file nobody edits.
  room: { doc: Doc; awareness: OfficeAwareness } | null;
  me: { name: string };
  color: string;
  // Also until it is shown: two editors that both take what is typed pass it
  // back and forth between them.
  readOnly: boolean;
  phone: boolean;
  label: string;
  // Only to be printed (print.ts): every page is there, in its own size, and
  // tracked changes look accepted.
  printed?: boolean;
};
export async function openView({ host, file, room, me, color, readOnly, phone, label, printed }: ViewOptions): Promise<DocView> {
  const [{ SuperDoc }, { createSuperDocUI }] = await Promise.all([import("superdoc"), import("superdoc/ui")]);
  const element = host.appendChild(document.createElement("div"));
  element.className = "office-doc-view";
  if (room) textFirst(room.doc);
  const gate = provider(room?.awareness);
  let read = null as ReturnType<typeof careful> | null;
  const superdoc = await new Promise<SuperDoc>((done, failed) => {
    const made: SuperDoc = new SuperDoc({
      selector: element,
      documents: [{ id: "document", type: "docx", name: "document.docx", data: new File([file], "document.docx", { type: DOCX }), isNewFile: true }],
      documentMode: readOnly ? "viewing" : "editing",
      allowSelectionInViewMode: true,
      comments: { visible: !printed },
      // The name alone: an address (or an account's id) would go into the file.
      user: { name: me.name, email: "", color },
      telemetry: { enabled: false },
      // Flowplan's own is pointer-menu.tsx; the one behind "/" goes with it.
      disableContextMenu: true,
      uiDisplayFallbackFont: "var(--font-ui)",
      ...(printed
        ? { zoom: { mode: "manual", initial: 100 }, layoutEngineOptions: { virtualization: { enabled: false } } }
        : { zoom: { mode: "fit-width", fitWidth: { min: 25, max: 100, padding: phone ? 16 : 48 } } }),
      modules: {
        // Off they would not reach the others. Its own column and window
        // for them are out of sight (office-document.css), review.tsx shows
        // them.
        comments: { displayMode: "inline" },
        whiteboard: false,
        links: { popoverResolver: () => ({ type: "none" }) },
        trackChanges: printed ? { visible: true, mode: "final" } : { visible: true },
        ...(room ? { collaboration: { ydoc: room.doc, provider: gate as never } } : {}),
      } as never,
      onEditorCreate: ({ editor }) => {
        lazyCommands(editor);
        if (read || !room) return;
        read = careful(editor as unknown as DocCore);
        try {
          gate.open();
        } catch (error) {
          failed(error);
        }
      },
      onContentError: ({ error }) => failed(error),
      onReady: () => done(made),
      onException: (problem) => {
        const error = "error" in problem ? problem.error : problem;
        console.error("office document", error);
        failed(error);
      },
    });
  });
  const core = () => superdoc.activeEditor as unknown as DocCore;
  try {
    read?.verify(core());
  } catch (error) {
    superdoc.destroy();
    element.remove();
    throw error;
  }
  const ui = createSuperDocUI({ superdoc: superdoc as never });
  // The library calls it a document, whose attributes (several lines, read
  // only) belong to a text field – and that is what it is.
  core().view.dom.setAttribute("role", "textbox");
  core().view.dom.setAttribute("aria-label", label);
  // The caret begins at the top; at the end, as the library has it, the first
  // change somebody else makes would scroll there.
  const { state, view } = core();
  const { atStart } = state.selection.constructor as unknown as { atStart: (doc: unknown) => unknown };
  view.dispatch(state.tr.setSelection(atStart(state.doc)).setMeta("addToHistory", false));
  if (room) followUndo(room.doc, core());
  // The library knows one set of pages per document id: once the view shown
  // before is gone, zooming would reach none.
  const unzoom = ui.zoom.observe(({ value }) => core()?.presentationEditor?.setZoom?.(value / 100));
  const converter = core().converter;
  let onlyNotes = false;
  if (converter) {
    const write = converter.exportToDocx.bind(converter);
    converter.exportToDocx = (json, ...rest) => {
      if (onlyNotes) return "";
      paperAsShown(core());
      return write(sectionsInOrder(keepEndnotes(json)), ...rest);
    };
  }
  const unfollow = room && followComments(room.doc, core);
  // The library tells the others (and its own export) of new comments only.
  const change = (id: string, how: ((row: CommentRow) => CommentRow) | null) => {
    if (!room) return;
    const shared = room.doc.getArray<YMap<unknown>>("comments");
    room.doc.transact(() => {
      const rows = shared.toJSON() as CommentRow[];
      const root = rows.find((row) => row.commentId === id || row.importedId === id);
      const names = [id, root?.commentId, root?.importedId];
      for (let i = rows.length - 1; i >= 0; i--) {
        const own = rows[i] === root;
        if (!own && (how || !rows[i].parentCommentId || !names.includes(rows[i].parentCommentId))) continue;
        shared.delete(i, 1);
        if (how) shared.insert(i, [new YMap(Object.entries(how(rows[i])))]);
      }
    });
  };
  let over = false;
  return {
    superdoc,
    ui,
    core,
    element,
    shared: room?.doc ?? null,
    keepNote() {
      // An empty note would go, and its mark in the text with it.
      if (!inNote(core()) || !document.activeElement?.textContent?.trim()) return;
      // Its first step, before anything is made of the text.
      onlyNotes = true;
      void core().exportDocx({ exportXmlOnly: true });
      onlyNotes = false;
    },
    settleComment(id, resolved) {
      if (resolved) ui.comments.resolve(id);
      else ui.comments.reopen(id);
      change(id, (row) => ({ ...row, resolvedTime: resolved ? Date.now() : null, resolvedByName: resolved ? me.name : null }));
    },
    removeComment(id) {
      ui.comments.delete(id);
      change(id, null);
    },
    destroy() {
      if (over) return;
      over = true;
      unfollow?.();
      unzoom();
      ui.destroy();
      superdoc.destroy();
      element.remove();
    },
  };
}
// The library asks its "provider" only whether the document is there, and
// does not take the file into it before `open`.
function provider(awareness?: OfficeAwareness) {
  const waiting = new Set<(synced: boolean) => void>();
  return {
    awareness,
    synced: false,
    isSynced: false,
    on(event: string, listener: (synced: boolean) => void) {
      if (event === "synced" && !this.synced) waiting.add(listener);
    },
    off(_event: string, listener: (synced: boolean) => void) {
      waiting.delete(listener);
    },
    connect() {},
    disconnect() {},
    destroy() {},
    open() {
      this.synced = this.isSynced = true;
      for (const listener of [...waiting]) listener(true);
      waiting.clear();
    },
  };
}
// Taking a file into a shared document goes wrong in the library, without a
// word, with a chart in it (it refuses the insertion as a change of the
// chart) or with nodes that do not fit (lib/office-doc-repair.ts): the
// document is empty then, and saving would write that into the file.
function careful(editor: DocCore) {
  const converter = editor.converter!;
  const make = converter.getSchema.bind(converter);
  let expected: DocNode | null = null;
  const filters = editor.state.plugins.map(({ spec }) => [spec, spec.filterTransaction] as const).filter(([, filter]) => filter);
  converter.getSchema = (from) => {
    const json = make(from);
    if (!json) return json;
    const fitting = repairDocument(json, editor.schema);
    expected = editor.schema.nodeFromJSON(fitting);
    expected.check();
    return fitting;
  };
  for (const [spec] of filters) spec.filterTransaction = () => true;
  return {
    verify(now: DocCore) {
      converter.getSchema = make;
      for (const [spec, filter] of filters) spec.filterTransaction = filter;
      if (expected && now.state.doc.textContent.length < expected.textContent.length) throw new Error("The document was not read completely.");
    },
  };
}

function sectionsInOrder(json: DocJson): DocJson {
  const { bodySectPr, paragraphProperties } = (json.attrs ?? {}) as { bodySectPr?: unknown; paragraphProperties?: { sectPr?: unknown } };
  const attrs = bodySectPr ? { ...json.attrs, bodySectPr: inOrder(bodySectPr) } : paragraphProperties?.sectPr ? { ...json.attrs, paragraphProperties: { ...paragraphProperties, sectPr: inOrder(paragraphProperties.sectPr) } } : json.attrs;
  return { ...json, ...(attrs ? { attrs } : {}), ...(json.content ? { content: json.content.map(sectionsInOrder) } : {}) };
}
// Paper and margins somebody else has set are shown, but written with those
// the file had when it was opened here.
function paperAsShown({ converter, doc }: DocCore) {
  const last = doc.sections.list().items.at(-1);
  if (!converter?.pageStyles || !last) return;
  const known = (values: object = {}) => Object.fromEntries(Object.entries(values).filter(([, value]) => typeof value === "number")) as Record<string, number>;
  converter.bodySectPr = inOrder(converter.bodySectPr);
  const { width, height } = known(last.pageSetup);
  Object.assign((converter.pageStyles.pageSize ??= {}), known({ width, height }));
  Object.assign((converter.pageStyles.pageMargins ??= {}), { ...known(last.margins), ...known(last.headerFooterMargins) });
}

// Comments go to the others through the shared document, but the list the
// library answers with (`ui.comments`) knows only this window's and the
// file's. It is brought up to date here with every change.
function followComments(doc: Doc, core: () => DocCore) {
  const shared = doc.getArray<{ toJSON: () => CommentRow }>("comments");
  const take = () => {
    const converter = core().converter;
    if (!converter) return;
    const list = (converter.comments ??= []);
    const rows = (shared.toJSON() as CommentRow[]).filter((row) => row.commentId && (!row.trackedChange || row.parentCommentId));
    const same = (a: CommentRow, b: CommentRow) => a.commentId === b.commentId || (!!a.importedId && a.importedId === b.importedId);
    for (let i = list.length - 1; i >= 0; i--) if ((!list[i].trackedChange || list[i].parentCommentId) && !rows.some((row) => same(row, list[i]))) list.splice(i, 1);
    for (const row of rows) {
      const known = list.find((entry) => same(row, entry));
      const given = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== undefined));
      const entry = { ...given, commentId: row.commentId, isDone: !!row.resolvedTime, resolvedTime: row.resolvedTime ?? null };
      if (known) Object.assign(known, entry);
      else list.push(entry);
    }
    core().emit("commentsUpdate", {});
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(take, 50);
  };
  // Nothing there yet: the file's own are the ones that count.
  if (shared.length) later();
  shared.observeDeep(later);
  return () => {
    clearTimeout(timer);
    shared.unobserveDeep(later);
  };
}

// The document as docx.
export async function exportDocx({ superdoc, core }: DocView): Promise<Blob> {
  // A name that is already in the file (one's own from yesterday) would get a
  // number behind it.
  core().converter?.commentAuthorSource?.names?.clear();
  const made = (await superdoc.export({ exportType: ["docx"], triggerDownload: false })) as Blob | undefined;
  if (!made?.size) throw new Error("export");
  return made.type === DOCX ? made : new Blob([made], { type: DOCX });
}
// What is done in a view, as steps another view of the same document can take.
// Transaction by transaction: only the person's own steps are heard of, not
// what the library adds to each (the first letter in an empty paragraph gets
// a run around it), and the next one counts on that.
export type Recorded = { make: Step["constructor"]; json: unknown }[][];
export function record(view: Pick<DocView, "core">, into: Recorded, counts: () => boolean): () => void {
  const editor = view.core();
  const hear = ({ transaction }: { transaction: Transaction }) => {
    if (transaction.docChanged && counts()) into.push(transaction.steps.map((step) => ({ make: step.constructor, json: step.toJSON() })));
  };
  editor.on("transaction", hear as never);
  return () => editor.off("transaction", hear as never);
}
// False: something did not fit any more and is missing, which is told.
export function replay(view: Pick<DocView, "core">, transactions: Recorded): boolean {
  let all = true;
  for (const steps of transactions) {
    const { state, schema, view: pm } = view.core();
    const tr = state.tr;
    for (const { make, json } of steps)
      try {
        tr.step(make.fromJSON(schema, json));
      } catch {
        // The rest may fit.
        all = false;
      }
    if (tr.docChanged) pm.dispatch(tr);
  }
  return all;
}

// What is selected in one view, in another of the same document. The library's
// own command for it also takes the focus: from an open menu, which closes
// then, although only somebody else wrote.
export function sameSelection(from: Pick<DocCore, "state">, { state, view }: Pick<DocCore, "state" | "view">) {
  const { fromJSON } = Object.getPrototypeOf(state.selection.constructor) as { fromJSON?: (doc: unknown, json: unknown) => unknown };
  try {
    if (fromJSON) view.dispatch(state.tr.setSelection(fromJSON(state.doc, from.state.selection.toJSON())).setMeta("addToHistory", false));
  } catch {
    // No such place here: the caret stays at the top.
  }
}

// Whether something happens in the text: the library shows the pages in the
// view, but what is typed goes to a hidden editor at the end of the body.
export const inText = (target: EventTarget | null) => target instanceof Element && !!target.closest('.office-doc-view, [class*="presentation-editor__hidden"]');

export const inNote = (core: DocCore) => /note$/.test(core.presentationEditor?.getActiveStoryLocator?.()?.storyType ?? "");

// What Flowplan lists as comments: the library also keeps one for every
// tracked change.
export const isComment = (comment: { trackedChange?: boolean; parentCommentId?: string }) => !comment.trackedChange || !!comment.parentCommentId;

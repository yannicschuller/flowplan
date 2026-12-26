// One SuperDoc editor on one Yjs document (components/office/document-editor.tsx).
// Of the library only the pages are used; its toolbar, comment column, link
// window and menus stay off, Flowplan's own drive it through `ui` and the
// editor's commands.
import type { Doc } from "yjs";
import type { SuperDoc } from "superdoc";
import type { SuperDocUI } from "superdoc/ui";
import type { OfficeAwareness } from "./awareness";

export const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export type SearchState = { matches: unknown[]; activeMatchIndex: number };
type LinkedStyle = { id: string; type: string; definition?: { attrs?: { name?: string } } };
// What is used of the editor behind it (its types are looser than this).
type Step = { toJSON: () => unknown; constructor: { fromJSON: (schema: unknown, json: unknown) => unknown } };
type Transaction = { docChanged: boolean; steps: Step[]; step: (step: unknown) => Transaction; setMeta: (key: string, value: unknown) => Transaction };
export type DocCore = {
  commands: {
    setSearchSession: (query: string, options: { caseSensitive?: boolean; ignoreDiacritics?: boolean; searchModel?: "visible" }) => SearchState;
    clearSearchSession: () => void;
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
  converter?: { linkedStyles?: LinkedStyle[] };
  state: { tr: Transaction; doc: { textBetween: (from: number, to: number, block?: string) => string }; selection: { from: number; to: number; empty: boolean } };
  schema: unknown;
  view: { dispatch: (tr: Transaction) => void; dom: HTMLElement; focus: () => void; state: DocCore["state"] };
  doc: { info: (input: Record<string, never>) => { counts: { words: number; characters?: number } } };
  on: (event: string, listener: (payload: never) => void) => void;
  off: (event: string, listener: (payload: never) => void) => void;
};
export type DocView = { superdoc: SuperDoc; ui: SuperDocUI; core: () => DocCore; element: HTMLElement; destroy: () => void };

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
};
export async function openView({ host, file, room, me, color, readOnly, phone, label }: ViewOptions): Promise<DocView> {
  const [{ SuperDoc }, { createSuperDocUI }] = await Promise.all([import("superdoc"), import("superdoc/ui")]);
  const element = host.appendChild(document.createElement("div"));
  element.className = "office-doc-view";
  const superdoc = await new Promise<SuperDoc>((done, failed) => {
    const made: SuperDoc = new SuperDoc({
      selector: element,
      documents: [{ id: "document", type: "docx", name: "document.docx", data: new File([file], "document.docx", { type: DOCX }), isNewFile: true }],
      documentMode: readOnly ? "viewing" : "editing",
      allowSelectionInViewMode: true,
      comments: { visible: true },
      // The name alone: an address (or an account's id) would go into the file.
      user: { name: me.name, email: "", color },
      telemetry: { enabled: false },
      // Its way of switching them off fails in a development build.
      disablePiniaDevtools: false,
      uiDisplayFallbackFont: "var(--font-ui)",
      zoom: { mode: "fit-width", fitWidth: { min: 25, max: 100, padding: phone ? 16 : 48 } },
      modules: {
        comments: false,
        contextMenu: false,
        whiteboard: false,
        links: { popoverResolver: () => ({ type: "none" }) },
        trackChanges: { visible: true },
        ...(room ? { collaboration: { ydoc: room.doc, provider: provider(room.awareness) as never } } : {}),
      } as never,
      onReady: () => done(made),
      onException: (problem) => {
        const error = "error" in problem ? problem.error : problem;
        console.error("office document", error);
        failed(error);
      },
    });
  });
  const core = () => superdoc.activeEditor as unknown as DocCore;
  const ui = createSuperDocUI({ superdoc: superdoc as never });
  core().view.dom.setAttribute("aria-label", label);
  let over = false;
  return {
    superdoc,
    ui,
    core,
    element,
    destroy() {
      if (over) return;
      over = true;
      ui.destroy();
      superdoc.destroy();
      element.remove();
    },
  };
}
// The library asks its "provider" only whether the document is there.
const provider = (awareness: OfficeAwareness) => ({ awareness, synced: true, isSynced: true, on() {}, off() {}, connect() {}, disconnect() {}, destroy() {} });

// The document as docx.
export async function exportDocx({ superdoc }: DocView): Promise<Blob> {
  const made = (await superdoc.export({ exportType: ["docx"], triggerDownload: false })) as Blob | undefined;
  if (!made?.size) throw new Error("export");
  return made.type === DOCX ? made : new Blob([made], { type: DOCX });
}
// What is done in a view, as steps another view of the same document can take.
export type Recorded = { make: Step["constructor"]; json: unknown }[];
export function record(view: DocView, into: Recorded, counts: () => boolean): () => void {
  const editor = view.core();
  const hear = ({ transaction }: { transaction: Transaction }) => {
    if (transaction.docChanged && counts()) for (const step of transaction.steps) into.push({ make: step.constructor, json: step.toJSON() });
  };
  editor.on("transaction", hear as never);
  return () => editor.off("transaction", hear as never);
}
export function replay(view: DocView, steps: Recorded) {
  const { state, schema, view: pm } = view.core();
  const tr = state.tr;
  for (const { make, json } of steps)
    try {
      tr.step(make.fromJSON(schema, json));
    } catch {
      // Does not fit any more: the rest may.
    }
  if (tr.docChanged) pm.dispatch(tr);
}

// Whether something happens in the text: the library shows the pages in the
// view, but what is typed goes to a hidden editor at the end of the body.
export const inText = (target: EventTarget | null) => target instanceof Element && !!target.closest('.office-doc-view, [class*="presentation-editor__hidden"]');

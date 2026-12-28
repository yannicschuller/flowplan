"use client";
// Live file names in the editor (#1143, modules/files/file-live-names.ts): file
// cards, images and links that name an uploaded file under a name it had
// show its current name. The names come from GET /api/file-names, asked in
// batches for the files on screen; a file the person may not read, or one
// never renamed, is not answered and its block shows what is stored.
// Renamed on this page (FILE_RENAMED_EVENT) or elsewhere (the workspace's
// live signal names the pages that show the file): asked again.
//
// The document is never changed: file cards take the name in their React
// view (useLiveFileName), images get it as their alternative text and
// links show it in place of the stored text (LiveFileNames, decorations).
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { useSyncExternalStore } from "react";
import { z } from "zod";
import type { JsonValue } from "@/modules/shared/json-value";
import { liveFileId, shownFileName, type FileNames } from "@/modules/files/file-live-names";
import { fileContentChanged, onFileReplaced } from "@/modules/ui/ui/file-content";
import { FILE_RENAMED_EVENT } from "./file-rename";

const fileNamesAnswer = z.object({ files: z.array(z.object({ id: z.string(), name: z.string(), former: z.array(z.string()), content: z.string().optional() })).optional() });
const renamedDetail = z.object({ url: z.string() });
const storedLabel = z.string().min(1);

// Per request: ids in the address (a uuid and a comma each, well below the
// server's 200).
const BATCH = 40;
// Files asked about after a signal, at most.
const SHOWN_MAX = 400;
// null: asked, not renamed or not readable.
const known = new Map<string, FileNames | null>();
const asking = new Set<string>();
const wanted = new Set<string>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let version = 0;
let afterSignal = false;

function changed() {
  version++;
  for (const listener of listeners) listener();
}

// The mark of each file's content as last heard (GET /api/file-names): a
// new one means a new version (#1659, modules/ui/ui/file-content.ts). After a
// signal also for files first asked about then: they may have been replaced
// since this page showed them.
const contents = new Map<string, string | null>();
function heard(id: string, content: string | null, signal: boolean) {
  const before = contents.get(id);
  contents.set(id, content);
  if (before === undefined ? signal && content : before !== content) fileContentChanged(id);
}

async function ask(ids: string[], signal: boolean) {
  for (let i = 0; i < ids.length; i += BATCH) {
    const part = ids.slice(i, i + BATCH);
    for (const id of part) asking.add(id);
    try {
      const r = await fetch(`/api/file-names?ids=${part.join(",")}`, { cache: "no-store", credentials: "same-origin" });
      const answer = r.ok ? fileNamesAnswer.parse(await r.json()) : null;
      const found = new Map((answer?.files ?? []).map((file) => [file.id.toLowerCase(), { name: file.name, former: file.former }]));
      for (const id of part) known.set(id, found.get(id) ?? null);
      if (answer) {
        const marks = new Map((answer.files ?? []).map((file) => [file.id.toLowerCase(), file.content ?? null]));
        for (const id of part) heard(id, marks.get(id) ?? null, signal);
      }
    } catch {
      // Offline or refused: what is stored, until the next signal.
      for (const id of part) if (!known.has(id)) known.set(id, null);
    } finally {
      for (const id of part) asking.delete(id);
    }
  }
  changed();
}

function schedule() {
  if (timer !== null || typeof window === "undefined") return;
  timer = setTimeout(() => {
    timer = null;
    const ids = [...wanted].filter((id) => !known.has(id) && !asking.has(id));
    if (ids.length) ask(ids, afterSignal).catch(console.error);
    afterSignal = false;
  }, 30);
}

// The names of file `id`, asked for when not yet known.
export function liveFileNames(id: string): FileNames | null | undefined {
  wanted.add(id);
  if (!known.has(id)) schedule();
  return known.get(id);
}

// Asks again for the files shown (after a rename here or elsewhere).
function refresh(ids?: string[]) {
  for (const id of ids ?? [...known.keys()]) known.delete(id);
  schedule();
  changed();
}

let watching = false;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
function watch() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  window.addEventListener(FILE_RENAMED_EVENT, (event) => {
    const id = liveFileId(event instanceof CustomEvent ? renamedDetail.safeParse(event.detail).data?.url : undefined);
    if (id) refresh([id]);
  });
  // Another content, made on this page: already shown.
  onFileReplaced((file) => {
    const id = liveFileId(file.url);
    if (!id) return;
    contents.delete(id);
    refresh([id]);
  });
  // Pages changed elsewhere (a rename signals the pages that show the
  // file): asked again, at most every few seconds.
  window.addEventListener("flowplan:workspace-changed", () => {
    if (refreshTimer !== null) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      // Pictures and videos outside of documents too (records, covers).
      for (const element of document.querySelectorAll('[src*="/api/files/"]')) {
        const id = liveFileId(element.getAttribute("src")?.split("?")[0]);
        if (id && wanted.size < SHOWN_MAX) wanted.add(id);
      }
      afterSignal = true;
      refresh();
    }, 2000);
  });
}

function subscribe(listener: () => void) {
  watch();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// The name a file card labelled `label` for the file at `src` shows.
export function useLiveFileName(src: JsonValue | undefined, label: string): string {
  // The compiler would keep the first name: only the version says it is another one.
  "use no memo";
  useSyncExternalStore(subscribe, () => version, () => 0);
  const id = liveFileId(src);
  return id ? shownFileName(label, liveFileNames(id)) : label;
}

// What a node or link shows for the file at `url` under `label`, or null
// when it shows the label (also before the names are known).
function shownFor(url: JsonValue | undefined, stored: JsonValue | undefined) {
  const id = liveFileId(url);
  if (!id) return null;
  // Asked for without a label too: another content is heard of (#1659).
  const names = liveFileNames(id);
  const label = storedLabel.safeParse(stored).data;
  if (label === undefined) return null;
  const name = shownFileName(label, names);
  return name !== label ? name : null;
}

const key = new PluginKey<DecorationSet>("liveFileNames");

function decorations(doc: PMNode) {
  const found: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText) return true;
    const link = node.marks.find((mark) => mark.type.name === "link");
    const name = link ? shownFor(link.attrs.href, node.text) : null;
    // The stored text stays in the document (and is what is edited), hidden
    // (app/globals.css); the current name is shown in its place, inside the
    // same link – real text, so it is read out and found on the page.
    if (name) {
      found.push(
        Decoration.widget(
          pos,
          () => {
            const shown = document.createElement("span");
            shown.className = "file-live-name";
            shown.textContent = name;
            return shown;
          },
          { side: -1, marks: node.marks, key: `file-live-name:${name}`, ignoreSelection: true },
        ),
        Decoration.inline(pos, pos + node.nodeSize, { class: "file-live-name-stored" }),
      );
    }
    return false;
  });
  return DecorationSet.create(doc, found);
}

// Images: the current name as their alternative text, set on the picture
// the node view drew (it is drawn again from the stored one on a change).
function imageNames(view: EditorView) {
  view.state.doc.descendants((node, pos) => {
    if (node.type.name !== "image") return true;
    const name = shownFor(node.attrs.src, node.attrs.alt);
    const dom = view.nodeDOM(pos);
    const img = dom instanceof HTMLImageElement ? dom : dom instanceof HTMLElement ? dom.querySelector("img") : null;
    if (img) {
      const alt = name ?? String(node.attrs.alt || "");
      if (img.getAttribute("alt") !== alt) img.setAttribute("alt", alt);
    }
    return false;
  });
}

export const LiveFileNames = Extension.create({
  name: "liveFileNames",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, state) => decorations(state.doc),
          apply: (tr, current) => (tr.docChanged || tr.getMeta(key) ? decorations(tr.doc) : current.map(tr.mapping, tr.doc)),
        },
        props: { decorations: (state) => key.getState(state) },
        view: (view) => {
          // Names arrived or changed: links and images again.
          const stop = (() => {
            const listener = () => {
              if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, true).setMeta("addToHistory", false));
            };
            watch();
            listeners.add(listener);
            return () => listeners.delete(listener);
          })();
          imageNames(view);
          return {
            update: () => imageNames(view),
            destroy: () => {
              stop();
            },
          };
        },
      }),
    ];
  },
});

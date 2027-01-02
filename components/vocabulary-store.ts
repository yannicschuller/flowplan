"use client";
// The terms of the open workspace's vocabularies in this tab (#1799,
// lib/vocabulary.ts). The app hands over what the bootstrap says: whether
// there is a vocabulary this person may read, and whether they want the
// marks. Only then are the terms asked for (GET /api/vocabulary, with an
// ETag) and the matcher loaded; other workspaces load nothing.
//
// Read by the editor's plugin (components/vocabulary-plugin.ts), read-only
// documents (markVocabulary), whiteboards and "Zum Vokabular hinzufügen".
// A vocabulary may apply in some spaces only (#1879): what marks a text is
// asked for with its space – the one of the page the text belongs to, so two
// pages side by side and a page embedded in another each keep their own.
// Published pages and share links never fill this store: nothing is marked
// there. When the live signal names a vocabulary, its terms are asked for
// again after a second; another database may have become one, so any other
// change asks again at most once a minute.
import { createContext, useContext, useSyncExternalStore } from "react";
import { requestOpen } from "@/lib/open-place";
import { foreignPageLink, pageLocationHash, parsePageLocation } from "@/lib/page-location";
import type { VocabularyAnswer, VocabularyList } from "@/lib/vocabulary-mark";
import type { VocabularyMatcher } from "@/lib/vocabulary-match";
import { knownPage } from "./page-link-icons-store";
import { apiIfChanged } from "./ui";

type PagePlace = { id: string; space_id: string };
type Loaded = { answer: VocabularyAnswer; matcher: VocabularyMatcher };
let workspace: string | null = null;
let marks = true;
let pages: readonly PagePlace[] = [];
let spaces: Map<string, string> | null = null;
let loaded: Loaded | null = null;
let loadedAt = 0;
let loading: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  listeners.forEach((listener) => listener());
};
const SOON = 1000;
const SELDOM = 60_000;

export function configureVocabulary(next: { workspaceId: string | null; marks: boolean; pages: readonly PagePlace[] }) {
  if (pages !== next.pages) {
    pages = next.pages;
    spaces = null;
    // A page may have moved: the texts ask again; the same terms are not
    // looked for twice.
    if (loaded?.answer.vocabularies.some((v) => v.spaces)) notify();
  }
  setVocabularyMarksLocal(next.marks);
  if (workspace !== next.workspaceId) {
    workspace = next.workspaceId;
    loading = null;
    if (timer) clearTimeout(timer);
    timer = null;
    if (loaded) {
      loaded = null;
      notify();
    }
    if (workspace) void refreshVocabulary();
  }
}

// Asks again now (after a change of one's own); resolves once it is in.
export async function refreshVocabulary(): Promise<void> {
  const wanted = workspace;
  if (!wanted) return;
  // An answer already on its way may be from before the change.
  if (loading) await loading;
  if (workspace !== wanted) return;
  const run = (async () => {
    try {
      const [answer, { compileVocabulary }] = await Promise.all([
        apiIfChanged<VocabularyAnswer>(`/api/vocabulary?workspace=${encodeURIComponent(wanted)}`),
        import("@/lib/vocabulary-match"),
      ]);
      if (workspace !== wanted) return;
      loadedAt = Date.now();
      if (loaded?.answer === answer) return;
      loaded = { answer, matcher: compileVocabulary(answer) };
      notify();
    } catch {
      // Offline or not allowed any more: what is there stays until the
      // next signal; the bootstrap takes it away with the workspace.
    }
  })();
  loading = run;
  await run;
  if (loading === run) loading = null;
}
function refreshIn(delay: number) {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    void refreshVocabulary();
  }, delay);
}
if (typeof window !== "undefined")
  window.addEventListener("flowplan:workspace-changed", (event) => {
    if (!workspace) return;
    const detail = (event as CustomEvent<unknown>).detail;
    const named = Array.isArray(detail) ? detail : [];
    if (loaded?.answer.vocabularies.some((v) => named.includes(v.id))) {
      if (timer) clearTimeout(timer);
      timer = null;
      refreshIn(SOON);
    } else refreshIn(Math.max(SOON, loadedAt + SELDOM - Date.now()));
  });

export function subscribeVocabulary(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
// The space of a page this person sees; undefined for others.
export function vocabularySpaceOf(pageId: string | undefined): string | undefined {
  if (!pageId) return undefined;
  spaces ??= new Map(pages.map((p) => [p.id, p.space_id]));
  return spaces.get(pageId);
}
// What marks terms now in a text of this space, or null: none loaded, none
// that applies there, or switched off by the person.
export function vocabularyMatcher(space: string | undefined): VocabularyMatcher | null {
  const matcher = marks && loaded ? loaded.matcher.within(space) : null;
  return matcher?.size ? matcher : null;
}
// The page whose text the components below show (whiteboards).
export const VocabularyPage = createContext<string | undefined>(undefined);
export function useVocabularyMatcher(): VocabularyMatcher | null {
  const pageId = useContext(VocabularyPage);
  return useSyncExternalStore(
    subscribeVocabulary,
    () => vocabularyMatcher(vocabularySpaceOf(pageId)),
    () => null,
  );
}

// The person's "Vokabular markieren" (Settings → Appearance & language).
export function setVocabularyMarksLocal(on: boolean) {
  if (marks === on) return;
  marks = on;
  notify();
}
export const useVocabularyMarks = () =>
  useSyncExternalStore(
    subscribeVocabulary,
    () => marks,
    () => true,
  );

// ---- Adding a term from a selection ----
// `space`: where the text stands. Vocabularies that apply there come first.
export type AddTerm = { text: string; space?: string };
export const marksIn = (list: VocabularyList, space: string | undefined) => !list.spaces || (!!space && list.spaces.includes(space));
export function addableVocabularies(space?: string): VocabularyList[] {
  const lists = loaded?.answer.vocabularies.filter((v) => v.add) ?? [];
  return [...lists.filter((v) => marksIn(v, space)), ...lists.filter((v) => !marksIn(v, space))];
}
// The term of this name that applies there, or the one in `list`.
export const knownTerm = (name: string, space: string | undefined, list?: string) =>
  loaded ? (loaded.matcher.within(space).exact(name) ?? (list ? loaded.matcher.exact(name, list) : null)) : null;
export const ADD_TERM_EVENT = "flowplan:vocabulary-add";
// The selected text as a term's title: one line of 2 to 100 characters;
// null where the entry has no place.
export function termToAdd(text: string): string | null {
  if (!addableVocabularies().length || text.includes("\n")) return null;
  const name = text.replace(/\s+/g, " ").trim();
  return name.length >= 2 && name.length <= 100 && /[\p{L}\p{N}]/u.test(name) ? name : null;
}

// The record of a vocabulary a link or a pin on a whiteboard points to
// (#2146): it shows its explanation like a marked term. Null for everything
// else, also a link to one block of the record.
export function linkedTerm(target: Element | null): { pageId: string; rowId: string } | null {
  const href = target?.getAttribute("href") || target?.getAttribute("data-page-preview") || "";
  if (!loaded || !href.includes("#page=") || foreignPageLink(href, window.location.origin, knownPage)) return null;
  const place = parsePageLocation(href.slice(href.indexOf("#")));
  if (!place?.rowId || place.blockId || !loaded.answer.vocabularies.some((v) => v.id === place.pageId)) return null;
  return { pageId: place.pageId, rowId: place.rowId };
}

export function openTerm(pageId: string, rowId: string) {
  const hash = pageLocationHash({ pageId, rowId });
  // Beside the text where there is room for two, else in its place.
  if (window.matchMedia("(min-width: 1025px)").matches && requestOpen(hash, "side")) return;
  location.hash = hash;
}

// ---- Read-only documents ----
// Marks the terms in read-only HTML and keeps the marks up to date;
// returns the cleanup. The part that touches the DOM loads with the first
// vocabulary (components/vocabulary-dom.ts). `pageId`: the page the text
// belongs to.
export function markVocabulary(root: HTMLElement, pageId?: string, skip?: string): () => void {
  let stop = false;
  let undo = () => {};
  let drawn: VocabularyMatcher | null = null;
  const draw = () => {
    const matcher = vocabularyMatcher(vocabularySpaceOf(pageId));
    if (matcher === drawn) return;
    drawn = matcher;
    undo();
    undo = () => {};
    if (!matcher) return;
    void import("./vocabulary-dom").then(({ decorateVocabulary }) => {
      if (stop || drawn !== matcher) return;
      undo();
      undo = decorateVocabulary(root, matcher, skip);
    });
  };
  draw();
  const unsubscribe = subscribeVocabulary(draw);
  return () => {
    stop = true;
    unsubscribe();
    undo();
  };
}

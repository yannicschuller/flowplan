"use client";
// The terms of the open workspace's vocabularies in this tab (#1799,
// modules/document-model/vocabulary.ts). The app hands over what the bootstrap says: whether
// there is a vocabulary this person may read, and whether they want the
// marks. Only then are the terms asked for (GET /api/vocabulary, with an
// ETag) and the matcher loaded; other workspaces load nothing.
//
// Read by the editor's plugin (modules/vocabulary/ui/vocabulary-plugin.ts), read-only
// documents (markVocabulary), whiteboards and "Zum Vokabular hinzufügen".
// Published pages and share links never fill this store: nothing is marked
// there. When the live signal names a vocabulary, its terms are asked for
// again after a second; another database may have become one, so any other
// change asks again at most once a minute.
import { useSyncExternalStore } from "react";
import { requestOpen } from "@/modules/settings-kit/open-place";
import { pageLocationHash } from "@/modules/ui/page-location";
import type { VocabularyAnswer } from "@/modules/shared/vocabulary-mark";
import type { VocabularyMatcher } from "@/modules/shared/vocabulary-match";
import { conditionalGet } from "@/modules/ui/ui/ui";

const answerIfChanged = conditionalGet<VocabularyAnswer>();

type Loaded = { answer: VocabularyAnswer; matcher: VocabularyMatcher };
let workspace: string | null = null;
let marks = true;
let loaded: Loaded | null = null;
let version = 0;
let loadedAt = 0;
let loading: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  version++;
  listeners.forEach((listener) => listener());
};
const SOON = 1000;
const SELDOM = 60_000;

export function configureVocabulary(next: { workspaceId: string | null; marks: boolean }) {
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
    if (workspace) refreshVocabulary().catch(console.error);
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
        answerIfChanged(`/api/vocabulary?workspace=${encodeURIComponent(wanted)}`),
        import("@/modules/shared/vocabulary-match"),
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
    refreshVocabulary().catch(console.error);
  }, delay);
}
if (typeof window !== "undefined")
  window.addEventListener("flowplan:workspace-changed", (event) => {
    if (!workspace) return;
    const named: string[] = event instanceof CustomEvent && Array.isArray(event.detail) ? event.detail : [];
    if (loaded?.answer.vocabularies.some((v) => named.includes(v.id))) {
      if (timer) clearTimeout(timer);
      timer = null;
      refreshIn(SOON);
    } else refreshIn(Math.max(SOON, loadedAt + SELDOM - Date.now()));
  });

export function subscribeVocabulary(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
// What marks terms now, or null: none loaded, or switched off by the person.
export const vocabularyMatcher = () => (marks && loaded?.matcher.size ? loaded.matcher : null);
export const vocabularyVersion = () => version;
export function useVocabularyMatcher(): VocabularyMatcher | null {
  return useSyncExternalStore(subscribeVocabulary, vocabularyMatcher, () => null);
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
export const addableVocabularies = () => loaded?.answer.vocabularies.filter((v) => v.add) ?? [];
export const knownTerm = (name: string) => loaded?.matcher.exact(name) ?? null;
export const ADD_TERM_EVENT = "flowplan:vocabulary-add";
// The selected text as a term's title: one line of 2 to 100 characters;
// null where the entry has no place.
export function termToAdd(text: string): string | null {
  if (!addableVocabularies().length || text.includes("\n")) return null;
  const name = text.replace(/\s+/g, " ").trim();
  return name.length >= 2 && name.length <= 100 && /[\p{L}\p{N}]/u.test(name) ? name : null;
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
// vocabulary (modules/vocabulary/ui/vocabulary-dom.ts).
export function markVocabulary(root: HTMLElement, skip?: string): () => void {
  let stop = false;
  let undo = () => {};
  const draw = () => {
    const matcher = vocabularyMatcher();
    undo();
    undo = () => {};
    if (!matcher) return;
    import("./vocabulary-dom")
      .then(({ decorateVocabulary }) => {
        if (stop || vocabularyMatcher() !== matcher) return;
        undo();
        undo = decorateVocabulary(root, matcher, skip);
      })
      .catch((error) => console.error("Vocabulary marks", error));
  };
  draw();
  const unsubscribe = subscribeVocabulary(draw);
  return () => {
    stop = true;
    unsubscribe();
    undo();
  };
}

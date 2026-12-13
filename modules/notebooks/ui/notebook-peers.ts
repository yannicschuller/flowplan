"use client";
// The pages of the notebook's workspace for the pickers of the overview
// (modules/notebooks/notebook-organize.ts notebookPeers): notebooks to copy or move
// sheets into, pages a link may point to. Loaded once when first needed.
import { useCallback, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { api } from "@/modules/ui/ui/ui";

export type NotebookPeer = { id: string; title: string; kind: string; icon: string | null; parentId: string | null; writable: boolean };

const cache = new Map<string, { at: number; promise: Promise<NotebookPeer[]> }>();
export function loadPeers(pageId: string) {
  const hit = cache.get(pageId);
  if (hit && Date.now() - hit.at < 60_000) return hit.promise;
  const promise = api<{ pages: NotebookPeer[] }>(`/api/pages/${pageId}/notebook?part=peers`).then((r) => r.pages);
  cache.set(pageId, { at: Date.now(), promise });
  promise.catch(() => cache.delete(pageId));
  return promise;
}
export function usePeers(pageId: string, wanted: boolean) {
  const [result, setResult] = useState<{ pageId: string; peers: NotebookPeer[] | null; error: string } | null>(null);
  const read = useCallback(() => wanted ? loadPeers(pageId) : Promise.resolve(null), [pageId, wanted]);
  useAbortableTask(read, {
    onSuccess: (peers) => {
      if (peers) setResult({ pageId, peers, error: "" });
    },
    onError: (error) => setResult({ pageId, peers: null, error: error.message }),
  });
  return { peers: result?.pageId === pageId ? result.peers : null, error: result?.pageId === pageId ? result.error : "" };
}
// "Parent / Child" for a page in a list.
export function peerPath(peers: NotebookPeer[], peer: NotebookPeer) {
  const byId = new Map(peers.map((p) => [p.id, p]));
  const names: string[] = [];
  let at: NotebookPeer | undefined = peer;
  const seen = new Set<string>();
  while (at && !seen.has(at.id) && names.length < 4) {
    seen.add(at.id);
    names.unshift(at.title || "…");
    at = at.parentId ? byId.get(at.parentId) : undefined;
  }
  return names.join(" / ");
}

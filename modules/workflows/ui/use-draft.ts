"use client";
// The draft of a workflow as a live Yjs document (modules/workflows/draft.ts),
// exchanged with the server like a whiteboard (modules/whiteboards/ui):
// `workflow.sync` every second with the own changes since the last answer
// and the state vector, so the answer holds only what others changed.
// The people editing along come back with every answer (presence).
// Edits go through `change(graph => graph)`: the new graph is written into
// the document as changes (writeGraph), undo and redo cover only the own.
import { useCallback, useEffectEvent, useRef, useState } from "react";
import { errorText } from "@/modules/platform/error-message";
import * as Y from "yjs";
import { api, ApiError, sessionEnded } from "@/modules/ui/ui/ui";
import { useInterval } from "@/modules/ui/ui/browser-effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useQuerySession } from "@/modules/ui/ui/query-boundary";
import { accountHeaders, openPartWriter, waitingParts, type BoardPart, type PartWriter } from "@/modules/unsent/ui/unsent-store";
import { draftGraph, writeGraph } from "@/modules/workflows/draft";
import type { WorkflowGraph } from "@/modules/workflows/graph";

const to64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const from64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const LOCAL = "local";

export type SaveState = "saved" | "pending" | "saving" | "failed" | "offline";
export type Presence = { user_id: string; name: string };

export function useWorkflowDraft(input: { pageId: string; state: string; generation: string; editable: boolean; canSave?: () => boolean; onReload: () => void; onError: (message: string) => void }) {
  const { pageId, generation, editable, canSave } = input;
  const session = useQuerySession();
  const currentRef = useLiveRef(input);
  const [doc] = useState(() => {
    const d = new Y.Doc();
    try {
      Y.applyUpdate(d, from64(input.state), "remote");
    } catch {}
    return d;
  });
  const [graph, setGraph] = useState<WorkflowGraph>(() => draftGraph(doc));
  const [save, setSave] = useState<SaveState>("saved");
  const [presence, setPresence] = useState<Presence[]>([]);
  const [history, setHistory] = useState({ undo: false, redo: false });
  const dirty = useRef(false),
    inflight = useRef(false),
    // Own changes are on their way: not on the server yet, no longer dirty.
    travelling = useRef(false),
    keepTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    lastVector = useRef<Uint8Array>(Y.encodeStateVector(doc));
  // Changes the server does not have yet are kept on this device and sent
  // in the background once the page is closed (#1561), as for a whiteboard.
  const part = useRef<PartWriter<BoardPart> | null>(null);
  const kept = useRef<Y.Snapshot | null>(null);
  const keep = useCallback(() => {
    clearTimeout(keepTimer.current);
    keepTimer.current = undefined;
    const now = Y.snapshot(doc);
    if (kept.current && Y.equalSnapshots(kept.current, now)) return;
    kept.current = now;
    part.current?.keep({ update: Y.encodeStateAsUpdate(doc, lastVector.current) }).catch(console.error);
  }, [doc]);
  // Made in an effect (not during render): React may run effects twice and
  // a destroyed manager would track nothing.
  const undoRef = useRef<Y.UndoManager | null>(null);
  useSubscription(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setGraph(draftGraph(doc)));
    };
    const onUpdate = (_u: Uint8Array, origin: typeof LOCAL | "remote" | Y.UndoManager | null) => {
      update();
      if (origin !== "remote") {
        dirty.current = true;
        setSave("pending");
        // The browser may be ended before the next save.
        keepTimer.current ??= setTimeout(keep, 200);
      }
    };
    const undo = new Y.UndoManager([doc.getMap("nodes"), doc.getMap("edges"), doc.getMap("settings")], { trackedOrigins: new Set([LOCAL]), captureTimeout: 400 });
    undoRef.current = undo;
    const stack = () => setHistory({ undo: undo.undoStack.length > 0, redo: undo.redoStack.length > 0 });
    doc.on("update", onUpdate);
    undo.on("stack-item-added", stack);
    undo.on("stack-item-popped", stack);
    return () => {
      cancelAnimationFrame(frame);
      doc.off("update", onUpdate);
      undo.destroy();
      if (undoRef.current === undo) undoRef.current = null;
    };
  }, [doc, keep]);

  const active = useCallback(() => {
    const latest = currentRef.current;
    if (latest?.pageId !== pageId || latest.generation !== generation || session?.signal.aborted || sessionEnded()) return false;
    return !editable || (latest.editable && canSave?.() !== false);
  }, [currentRef, pageId, generation, session, editable, canSave]);
  // Kept by an earlier window and not sent yet: shown here, sent by the sender.
  const showKept = useEffectEvent((draft: Y.Doc, name: string, writer: PartWriter<BoardPart> | null) => {
    waitingParts<BoardPart>(name, writer?.key)
      .then((waiting) => {
        if (part.current !== writer) return;
        for (const p of waiting) Y.applyUpdate(draft, p.content.update, "remote");
      })
      .catch(console.error);
  });
  useSubscription(() => {
    part.current = null;
    if (!editable) return () => {};
    const name = `flowplan-workflow:${pageId}:${generation}`;
    const writer = openPartWriter<BoardPart>({ kind: "workflow", name, pageId, generation });
    part.current = writer;
    showKept(doc, name, writer);
    // Closed, not forgotten: the save on leaving (below) runs after this and still keeps its changes.
    return () => writer?.close();
  }, [doc, editable, generation, pageId]);

  const sync = useCallback(async () => {
    if (inflight.current || !active()) return;
    inflight.current = true;
    const send = editable && dirty.current;
    const vector = Y.encodeStateVector(doc);
    const update = send ? Y.encodeStateAsUpdate(doc, lastVector.current) : null;
    if (send) {
      dirty.current = false;
      travelling.current = true;
      setSave("saving");
    }
    const work = async () => {
      try {
        const result = await api<{ state: string; presence: (Presence & { x: number; y: number })[] }>(
          "/api/command",
          {
            action: "workflow.sync",
            pageId,
            generation,
            vector: to64(vector),
            ...(!!update && { update: to64(update) }),
            // Present while the page is open (the position is not used here).
            ...(editable && { cursor: document.visibilityState === "visible" ? { x: 0, y: 0 } : null }),
          },
          accountHeaders(),
        );
        // The server has them, also when the page was left meanwhile.
        if (send) {
          lastVector.current = vector;
          // Everything is on the server – or changed while it was sent: kept anew.
          if (dirty.current) {
            if (keepTimer.current) keep();
          } else {
            clearTimeout(keepTimer.current);
            keepTimer.current = undefined;
            kept.current = null;
            part.current?.drop().catch(console.error);
          }
        }
        if (!active()) return;
        Y.applyUpdate(doc, from64(result.state), "remote");
        setPresence(result.presence.map((p) => ({ user_id: p.user_id, name: p.name })));
        setSave(dirty.current ? "pending" : "saved");
      } catch (e) {
        if (send) {
          dirty.current = true;
          keep();
        }
        if (!active()) return;
        // A new generation of the draft (restored, replaced): load it again.
        if (e instanceof ApiError && e.status === 409) currentRef.current?.onReload();
        else {
          setSave(navigator.onLine ? "failed" : "offline");
          if (navigator.onLine && send) currentRef.current?.onError(errorText(e));
        }
      }
    };
    await work().finally(() => {
      inflight.current = false;
      if (send) travelling.current = false;
    });
  }, [active, currentRef, doc, editable, generation, keep, pageId]);
  // As for a whiteboard: also what a save still carries (the browser drops
  // that request with the page), asked while the page still runs, and kept
  // on this device before a phone ends the app in the background.
  const unsent = useCallback(() => editable && (dirty.current || travelling.current), [editable]);
  const left = useRef<Y.Snapshot | null>(null);
  const leave = useCallback(() => {
    if (!unsent() || (left.current && Y.equalSnapshots(left.current, Y.snapshot(doc)))) return;
    const writer = part.current;
    const sent = Y.snapshot(doc);
    keep();
    if (session?.signal.aborted || sessionEnded() || canSave?.() === false) return;
    left.current = sent;
    const body = JSON.stringify({ action: "workflow.sync", pageId, generation, update: to64(Y.encodeStateAsUpdate(doc, lastVector.current)), cursor: null });
    fetch("/api/command", { method: "POST", headers: { "Content-Type": "application/json", ...accountHeaders() }, body, keepalive: body.length < 60000 })
      .then((r) => (r.ok && Y.equalSnapshots(Y.snapshot(doc), sent) ? writer?.drop() : undefined))
      .catch(console.error);
  }, [canSave, doc, generation, keep, pageId, session, unsent]);
  const hide = useEffectEvent(() => {
    if (document.visibilityState !== "hidden" || !unsent()) return;
    keep();
    sync().catch(console.error);
  });
  useAbortableTask(sync, { onError: console.error });
  useInterval(() => { sync().catch(console.error); }, 1000);
  useSubscription(() => {
    const leaving = (event: BeforeUnloadEvent) => {
      if (!unsent()) return;
      leave();
      event.preventDefault();
    };
    const hidden = () => hide();
    window.addEventListener("beforeunload", leaving);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("beforeunload", leaving);
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hidden);
      leave();
    };
  }, [leave, unsent]);

  // An edit: the next graph from the current one, written as changes.
  const change = useCallback((fn: (graph: WorkflowGraph) => WorkflowGraph) => {
    if (!editable || !active()) return;
    const next = fn(draftGraph(doc));
    doc.transact(() => writeGraph(doc, next), LOCAL);
    // At once (not on the next frame): controlled fields keep their caret.
    setGraph(draftGraph(doc));
  }, [active, doc, editable]);
  // Writes now (before a test run or activation reads the stored draft).
  const flush = useCallback(async () => {
    for (let i = 0; i < 20 && inflight.current; i++) await new Promise((r) => setTimeout(r, 100));
    if (dirty.current) await sync();
    if (!active() || inflight.current || dirty.current) throw new Error("Workflow draft was not saved");
  }, [active, sync]);
  return {
    doc,
    graph,
    save,
    presence,
    change,
    flush,
    canUndo: history.undo,
    canRedo: history.redo,
    undo: () => { undoRef.current?.undo(); },
    redo: () => { undoRef.current?.redo(); },
    // Starts a new undo step for the next edit.
    stopCapturing: () => undoRef.current?.stopCapturing(),
  };
}
export type Draft = ReturnType<typeof useWorkflowDraft>;

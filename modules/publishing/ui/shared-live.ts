"use client";
import { ApiError } from "@/modules/ui/ui/ui";
import { checkShareResponse, publishingError } from "./publishing-action";
import { registerSave, takeRide, type Ride } from "@/modules/editor-kit/cursor-ride";
import { guestPresenceKey, PRESENCE_EVENT } from "@/modules/editor-kit/live-state";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useCallback, useRef, useState } from "react";
import * as Y from "yjs";

const to64 = (bytes: Uint8Array) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
const from64 = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

// Live editing through a share link: the guest's Yjs document is exchanged
// with the server's projection (see modules/document-model/shared-live.ts) shortly after
// typing and whenever the push channel reports a change; the interval is
// the fallback when the channel is down.
export function useSharedLive({
  token,
  pageId,
  rowId,
  active,
  clientId: editClient,
  onVersion,
}: {
  token: string;
  pageId: string;
  rowId?: string;
  active: boolean;
  clientId?: string;
  onVersion: (version: string) => void;
}) {
  const [doc, setDoc] = useState<Y.Doc | null>(null),
    [docKey, setDocKey] = useState(0),
    [state, setState] = useState<"connecting" | "saving" | "saved" | "error">(
      "connecting",
    ),
    [error, setError] = useState("");
  const [resetRequired, setResetRequired] = useState(false);
  const blocked = useRef(false);
  const [defaultClient] = useState(() => crypto.randomUUID());
  const clientId = editClient ?? defaultClient;
  const live = useRef(false),
    lastRun = useRef(0),
    soon = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    soonAt = useRef(0),
    runRef = useRef<() => void>(() => {}),
    session = useRef<AbortController | null>(null);
  const current = useRef<Y.Doc | null>(null),
    pgen = useRef(""),
    dirty = useRef(false),
    refused = useRef(false),
    inflight = useRef<Promise<void> | null>(null),
    failure = useRef(""),
    versionRef = useLiveRef(onVersion);
  const attach = useCallback((next: Y.Doc) => {
    next.on("update", (_update, origin) => {
      if (!blocked.current && origin !== "remote") {
        dirty.current = true;
        refused.current = false;
        setState("saving");
        // Sent shortly after typing instead of on the next interval.
        if (!soon.current) {
          soonAt.current = Date.now() + 100;
          soon.current = setTimeout(() => {
            soon.current = undefined;
            runRef.current();
          }, 100);
        }
      }
    });
    current.current?.destroy();
    current.current = next;
    setDoc(next);
    setDocKey((k) => k + 1);
  }, []);
  const sync = useCallback(async (signal: AbortSignal) => {
    const d = current.current;
    const send = !!d && dirty.current && !!pgen.current;
    if (send) {
      dirty.current = false;
      clearTimeout(soon.current);
      soon.current = undefined;
    }
    // The guest's cursor waiting to go out rides along with a save (#418).
    let ride: Ride | null = null;
    const transfer = async () => {
        if (send) ride = takeRide(clientId);
        const response = await fetch(`/api/share/${token}`, {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "live",
            pageId,
            rowId,
            pgen: pgen.current || undefined,
            ...(!!d && { vector: to64(Y.encodeStateVector(d)) }),
            ...(send && { update: to64(Y.encodeStateAsUpdate(d!)) }),
            ...(!!ride && { presence: ride.presence }),
          }),
        });
        const result = await response.json();
        if (signal.aborted) return;
        ride?.done((response.ok && result.peers) || null);
        ride = null;
        checkShareResponse(response, result);
        if (!result?.pgen || !result.update || !result.version) throw new Error();
        if (pgen.current && (result.reset || result.pgen !== pgen.current)) {
          blocked.current = true;
          setResetRequired(true);
          throw new ApiError("Entwurf konnte nicht gespeichert werden.", 409);
        }
        if (result.reset || !pgen.current || !d) {
          // A new projection (first load or restored version) replaces the doc.
          const next = new Y.Doc();
          Y.applyUpdate(next, from64(result.update), "remote");
          pgen.current = result.pgen;
          attach(next);
        } else Y.applyUpdate(d, from64(result.update), "remote");
        versionRef.current?.(result.version);
        refused.current = false;
        failure.current = "";
        setError("");
        setState(dirty.current ? "saving" : "saved");
    };
    await transfer()
      .catch((e) => {
        if (!signal.aborted && send) dirty.current = true;
        throw e;
      })
      .finally(() => {
        ride?.done(null);
      });
  }, [token, pageId, rowId, attach, clientId, versionRef]);
  const run = useCallback(() => {
    const signal = session.current?.signal;
    if (blocked.current || !signal || signal.aborted) return Promise.resolve();
    lastRun.current = Date.now();
    if (!inflight.current)
      inflight.current = sync(signal).finally(() => {
        if (!signal.aborted) inflight.current = null;
      });
    return inflight.current;
  }, [sync]);
  const failed = useCallback((cause: unknown) => {
    refused.current = cause instanceof ApiError && cause.status < 500 && cause.status !== 429;
    failure.current = publishingError(cause, token);
    setError(failure.current);
    setState("error");
  }, [token]);
  useSubscription(() => {
    const unregister = registerSave(clientId, () => (soon.current ? soonAt.current : Infinity));
    if (!active) return unregister;
    const controller = new AbortController();
    session.current = controller;
    pgen.current = "";
    dirty.current = false;
    refused.current = false;
    failure.current = "";
    const check = () => {
      if (blocked.current || controller.signal.aborted || (dirty.current && refused.current)) return;
      run().catch((cause) => {
        if (!controller.signal.aborted) failed(cause);
      });
    };
    runRef.current = check;
    check();
    // With the push channel open a full check every 10 s is enough.
    const timer = setInterval(() => {
      if (!live.current || dirty.current || Date.now() - lastRun.current > 10_000) check();
    }, 1200);
    const params = new URLSearchParams({ pageId, client: clientId });
    if (rowId) params.set("rowId", rowId);
    const source = globalThis.EventSource ? new EventSource(`/api/share/${token}/live?${params}`) : null;
    if (source) {
      source.onmessage = (event) => {
        let type = "";
        try {
          type = JSON.parse(event.data).type;
        } catch {
          return;
        }
        if (type === "ready") live.current = true;
        else if (type === "check") check();
        else if (type === "presence")
          window.dispatchEvent(new CustomEvent(PRESENCE_EVENT, { detail: guestPresenceKey(pageId, rowId) }));
        else if (type === "revoked") {
          live.current = false;
          source.close();
        }
      };
      source.onerror = () => {
        live.current = false;
      };
    }
    return () => {
      unregister();
      controller.abort();
      blocked.current = false;
      setResetRequired(false);
      inflight.current = null;
      source?.close();
      live.current = false;
      clearTimeout(soon.current);
      soon.current = undefined;
      clearInterval(timer);
      current.current?.destroy();
      current.current = null;
      setDoc(null);
      setError("");
      setState("connecting");
    };
  }, [active, run, failed, token, pageId, rowId, clientId]);
  // Sends pending changes before saving the title or properties.
  const flush = useCallback(async () => {
    const signal = session.current?.signal;
    if (blocked.current || !signal || signal.aborted) return false;
    try {
      if (inflight.current) await inflight.current;
      else if (failure.current && !dirty.current) await run();
      for (let i = 0; i < 5 && !blocked.current && dirty.current && !signal.aborted; i++) await run();
      if (signal.aborted) return false;
      if (dirty.current || failure.current || !current.current) {
        failed(new Error());
        return false;
      }
      return true;
    } catch (cause) {
      if (!signal.aborted) failed(cause);
      return false;
    }
  }, [run, failed]);
  return { doc, docKey, resetRequired, state, error, flush, clientId };
}

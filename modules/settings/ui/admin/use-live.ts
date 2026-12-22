"use client";
// Live data for the monitoring: loads the address now and every `every` ms
// while the page is visible; pauses when the tab is hidden and loads again
// as soon as it shows. `state` drives the "Live" indicator.
import { useSubscription } from "@/modules/ui/ui/effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { adminRequestError } from "../admin-directory";
import { useCallback, useRef, useState } from "react";
import { conditionalGet } from "@/modules/ui/ui/ui";

export type LiveState = "loading" | "live" | "paused" | "error";

export function useLive<T>(url: string, every = 15_000) {
  const t = useT();
  const [reading, setReading] = useState<{ url: string; data: T; at: number } | null>(null);
  const [failure, setFailure] = useState<{ url: string; message: string } | null>(null);
  const [paused, setPaused] = useState(false);
  const [get] = useState(() => conditionalGet<T>());
  const pending = useRef<AbortController | null>(null);
  const setData = useCallback((data: T) => {
    pending.current?.abort();
    pending.current = null;
    setReading({ url, data, at: Date.now() });
    setFailure(null);
    setPaused(document.visibilityState !== "visible");
  }, [url]);
  const load = useCallback(async () => {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    try {
      // Conditional: an unchanged answer is a 304 without a body (the
      // monitoring's polled views carry an ETag) and the same object, so
      // nothing renders again.
      const answer = await get(url);
      // A newer address (another range) was asked meanwhile, or the page
      // closed: drop this one.
      if (request.signal.aborted) return;
      pending.current = null;
      setData(answer);
    } catch (error) {
      if (request.signal.aborted) return;
      pending.current = null;
      throw error;
    }
  }, [url, get, setData]);

  useSubscription(() => {
    const refresh = () => {
      load().catch((error) => setFailure({ url, message: adminRequestError(error, t) }));
    };
    refresh();
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(timer);
      timer = setInterval(refresh, every);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        refresh();
        start();
      } else {
        clearInterval(timer);
        setPaused(true);
      }
    };
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      pending.current?.abort();
      pending.current = null;
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [every, load, url, t]);
  const current = reading?.url === url ? reading : null;
  const error = failure?.url === url ? failure.message : "";
  const state: LiveState = error ? "error" : !current ? "loading" : paused ? "paused" : "live";
  const reload = useCallback(() => load().catch((cause) => setFailure({ url, message: adminRequestError(cause, t) })), [load, url, t]);
  return { data: current?.data ?? null, setData, state, error, updatedAt: current?.at ?? null, reload };
}

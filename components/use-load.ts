"use client";
// What a settings section (or any small view) shows from the server, with
// its states kept apart: `data` is null until the first answer, `error` is
// set when there is nothing to show because loading failed. Both go to
// <LoadState error={error} onRetry={reload}> (components/load-state.tsx);
// "empty" is a successful answer without entries, never one of these.
//   - only the newest request counts, a late older answer is dropped;
//   - a refresh that fails keeps what is shown and goes to `onError`;
//   - `key` names what is loaded (a workspace): another one starts anew.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

// Counts the presses of "Aktualisieren" over an instance section
// (components/settings.tsx AdminRefresh): what loads here loads again.
export const RefreshSignal = createContext(0);

type Held<T> = { key: string; data: T | null; error: unknown };
type Options = {
  key?: string;
  onError?: (message: string) => void;
  // Another key shows what was there until its answer (a filter, a period).
  keep?: boolean;
  // "Aktualisieren" leaves this alone for now (unsaved changes).
  hold?: () => boolean;
};

export function useLoad<T>(load: () => Promise<T>, { key = "", onError, keep = false, hold }: Options = {}) {
  const [held, setHeld] = useState<Held<T>>({ key, data: null, error: null });
  const signal = useContext(RefreshSignal);
  const latest = useRef({ load, key, onError, keep, hold, held });
  latest.current = { load, key, onError, keep, hold, held };
  const asked = useRef(0);
  const reload = useCallback(async () => {
    const request = ++asked.current;
    const { load, key } = latest.current;
    const shown = () => latest.current.held.key === key && latest.current.held.data !== null;
    if (!shown()) setHeld((h) => (latest.current.keep && h.data !== null ? h : { key, data: null, error: null }));
    try {
      const data = await load();
      if (request === asked.current) setHeld({ key, data, error: null });
    } catch (error) {
      if (request !== asked.current) return;
      if (shown()) latest.current.onError?.((error as Error).message);
      else setHeld({ key, data: null, error: error ?? new Error() });
    }
  }, []);
  // An answer that came another way (a change that returns the new state).
  const set = useCallback((next: T | ((now: T) => T)) => {
    asked.current++;
    setHeld((h) => {
      const data = typeof next === "function" ? (h.data === null ? null : (next as (now: T) => T)(h.data)) : next;
      return data === null ? h : { key: latest.current.key, data, error: null };
    });
  }, []);
  useEffect(() => {
    void reload();
    return () => void asked.current++;
  }, [key, reload]);
  const seen = useRef(signal);
  useEffect(() => {
    if (seen.current === signal) return;
    seen.current = signal;
    if (!latest.current.hold?.()) void reload();
  }, [signal, reload]);
  const own = held.key === key || (keep && held.data !== null);
  return { data: own ? held.data : null, error: own ? held.error : null, reload, set };
}

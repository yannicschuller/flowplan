"use client";
// Lists the workflow editor offers (webhooks, templates, tags): what was
// read last shows at once, and it is read again whenever a field with it
// opens or something changes in the workspace – it used to stay as first
// read until the app was reloaded (#1827).
import { useCallback, useEffect, useRef, useState } from "react";
import { useWorkspaceChanges } from "../use-workspace-changes";

const known = new Map<string, unknown>();
const reading = new Map<string, Promise<unknown>>();

export function useKept<T>(key: string | undefined, read: () => Promise<T>, none: T) {
  const [shown, setShown] = useState<{ key: string; value: T } | null>(null);
  const latest = useRef({ read, none });
  useEffect(() => {
    latest.current = { read, none };
  });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  useWorkspaceChanges(reload, undefined, !!key);
  useEffect(() => {
    if (!key) return;
    let live = true;
    // Several fields with the same list open at once: one read. After a
    // change (`tick`) an answer under way may be older than it.
    const own =
      (!tick && reading.get(key)) ||
      latest.current
        .read()
        .then((value) => void known.set(key, value))
        // Without an answer what is known stays.
        .catch(() => undefined);
    reading.set(key, own);
    void own.then(() => {
      if (reading.get(key) === own) reading.delete(key);
      if (live) setShown({ key, value: known.has(key) ? (known.get(key) as T) : latest.current.none });
    });
    return () => {
      live = false;
    };
  }, [key, tick]);
  const value = key === undefined ? null : shown?.key === key ? shown.value : known.has(key) ? (known.get(key) as T) : null;
  return { value, reload };
}

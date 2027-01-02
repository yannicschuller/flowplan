// The state of the import panels (Settings → Import & Export,
// components/import-sources.tsx and the ZIP import in
// components/settings/user/data.tsx) kept outside them (#855): an import
// runs on after another settings section is opened, or the settings are
// closed – the upload in the browser, the work on the server – and coming
// back shows its progress, preview or outcome instead of an empty panel
// that looked as if the import had been cancelled. Kept for as long as the
// app is open; a reload starts afresh (and asks first while a file is
// still uploading, see uploading()).
import { useCallback, useSyncExternalStore, type SetStateAction } from "react";

const values = new Map<string, unknown>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

// useState under a key that outlives the component.
export function useImportState<S>(key: string, initial: S) {
  if (!values.has(key)) values.set(key, initial);
  const value = useSyncExternalStore(
    subscribe,
    () => values.get(key) as S,
    () => initial,
  );
  const set = useCallback(
    (next: SetStateAction<S>) => {
      const before = values.get(key) as S;
      const after = typeof next === "function" ? (next as (before: S) => S)(before) : next;
      if (Object.is(before, after)) return;
      values.set(key, after);
      for (const listener of [...listeners]) listener();
    },
    [key],
  );
  return [value, set] as const;
}

// Leaving or reloading the page while a file uploads would stop the
// upload: the browser asks first. Not tied to the panel – the upload goes
// on when the panel is gone. `uploading()` returns the call that ends it.
let uploads = 0;
const warn = (event: BeforeUnloadEvent) => event.preventDefault();
export function uploading() {
  if (uploads++ === 0) window.addEventListener("beforeunload", warn);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    if (--uploads === 0) window.removeEventListener("beforeunload", warn);
  };
}

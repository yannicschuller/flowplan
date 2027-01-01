// Single uploads whose place has no room for their progress: a picture for a
// whiteboard, a PDF for a notebook, the files of a form. A line per upload,
// drawn by components/upload-lines.tsx – but only once it takes a moment, so
// a quick one shows nothing.
import { wholePercents, type Watch } from "./progress-fetch";

export const LINE_AFTER_MS = 400;
// `total` 0: not known (yet). Everything sent: nothing left to cancel.
export type UploadLine = { key: number; name: string; loaded: number; total: number; cancel: () => void };

export function uploadLines(after = LINE_AFTER_MS) {
  let lines: readonly UploadLine[] = [];
  let serial = 0;
  const listeners = new Set<() => void>();
  const controls = new Set<AbortController>();
  const set = (next: readonly UploadLine[]) => {
    lines = next;
    for (const listener of listeners) listener();
  };
  return {
    // `work` ends its request when `signal` says so and then rejects with
    // UploadCancelled (lib/progress-fetch.ts).
    async run<T>(name: string, size: number, work: (watch: Watch) => Promise<T>): Promise<T> {
      const control = new AbortController();
      controls.add(control);
      let line: UploadLine = { key: ++serial, name, loaded: 0, total: size, cancel: () => control.abort() };
      let shown = false;
      const timer = setTimeout(() => {
        shown = true;
        set([...lines, line]);
      }, after);
      try {
        return await work({
          signal: control.signal,
          onProgress: wholePercents(({ loaded, total }) => {
            line = { ...line, loaded, total: total || line.total };
            if (shown) set(lines.map((l) => (l.key === line.key ? line : l)));
          }),
        });
      } finally {
        clearTimeout(timer);
        controls.delete(control);
        if (shown) set(lines.filter((l) => l.key !== line.key));
      }
    },
    cancelAll() {
      for (const control of controls) control.abort();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get: () => lines,
  };
}
export type UploadLineStore = ReturnType<typeof uploadLines>;

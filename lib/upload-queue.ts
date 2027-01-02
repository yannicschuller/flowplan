// Files of a message or a comment on their way to the server, one after the
// other: each with its share and a way to give it up. A refused one stays
// with its reason and does not hold up the next. Kept apart from React
// (components/upload-queue.tsx) so the tests can drive it.
import { isCancelled, UploadCancelled, wholePercents, type Watch } from "./progress-fetch";

export type QueuedUpload = {
  key: number;
  name: string;
  size: number;
  loaded: number;
  state: "waiting" | "uploading" | "failed";
  // Why it failed, and whether sending it again can help.
  error?: string;
  again?: boolean;
};
type Entry<T> = { item: QueuedUpload; file: File; control: AbortController; settle?: { done: (value: T) => void; fail: (error: unknown) => void } };

export function uploadQueue<T>(options: {
  send: (file: File, watch: Watch) => Promise<T>;
  // The file is stored; its entry is gone.
  onStored: (stored: T, file: File) => void;
  onChange: (items: QueuedUpload[]) => void;
  explain: (error: unknown) => { text: string; again: boolean };
}) {
  let entries: Entry<T>[] = [];
  let serial = 0;
  let running = false;
  const changed = () => options.onChange(entries.map((e) => e.item));
  const patch = (entry: Entry<T>, change: Partial<QueuedUpload>) => {
    if (!entries.includes(entry)) return;
    entry.item = { ...entry.item, ...change };
    changed();
  };
  const drop = (entry: Entry<T>) => {
    if (!entries.includes(entry)) return;
    entries = entries.filter((e) => e !== entry);
    changed();
  };
  async function run() {
    if (running) return;
    running = true;
    for (let entry = next(); entry; entry = next()) {
      const now: Entry<T> = entry;
      const { signal } = now.control;
      patch(now, { state: "uploading", loaded: 0 });
      try {
        const stored = await options.send(now.file, { signal, onProgress: wholePercents(({ loaded, total }) => patch(now, { loaded, size: total || now.item.size })) });
        // Given up while the answer was on its way: not attached after all.
        if (signal.aborted) throw new UploadCancelled();
        drop(now);
        if (now.settle) now.settle.done(stored);
        else options.onStored(stored, now.file);
      } catch (error) {
        const over = signal.aborted || isCancelled(error);
        if (now.settle || over) drop(now);
        if (now.settle) now.settle.fail(over ? new UploadCancelled() : error);
        else if (!over) {
          const { text, again } = options.explain(error);
          patch(now, { state: "failed", error: text, again });
        }
      }
    }
    running = false;
  }
  const next = () => entries.find((e) => e.item.state === "waiting");
  const put = (file: File, settle?: Entry<T>["settle"]) => {
    entries = [...entries, { item: { key: ++serial, name: file.name, size: file.size, loaded: 0, state: "waiting" }, file, control: new AbortController(), settle }];
  };
  const cancel = (key: number) => {
    const entry = entries.find((e) => e.item.key === key);
    if (!entry) return;
    drop(entry);
    entry.control.abort();
    if (entry.item.state === "waiting") entry.settle?.fail(new UploadCancelled());
  };
  return {
    add(files: File[]) {
      if (!files.length) return;
      for (const file of files) put(file);
      changed();
      void run();
    },
    // One file whose caller waits for it and keeps it when it fails: its
    // entry does not stay.
    one: (file: File) =>
      new Promise<T>((done, fail) => {
        put(file, { done, fail });
        changed();
        void run();
      }),
    // Ends the request of one under way, takes a failed one off the list.
    cancel,
    again(key: number) {
      const entry = entries.find((e) => e.item.key === key);
      if (entry?.item.state !== "failed") return;
      patch(entry, { state: "waiting", loaded: 0, error: undefined });
      void run();
    },
    cancelAll() {
      for (const { item } of entries) cancel(item.key);
    },
  };
}
export const underWay = (items: readonly QueuedUpload[]) => items.some((i) => i.state !== "failed");
